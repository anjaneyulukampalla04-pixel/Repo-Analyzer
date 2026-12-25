import crypto from 'node:crypto';
import { parseQueryIntent } from './intent.js';
import { createRepositoryContextIndex, retrieveRepositoryContext } from './retriever.js';
import { DEFAULT_PRIVACY_POLICY } from './security.js';
import { generateAssistantResponse } from './llmProvider.js';
import { validateAssistantAnswer } from './answerValidator.js';

/**
 * Manages repository-isolated multi-turn conversations, session memory,
 * intent resolution, context retrieval, LLM generation, and evidence validation.
 */
export class ConversationManager {
  /**
   * @param {object} [options]
   * @param {object} [options.providerConfig]
   * @param {object} [options.privacyPolicy]
   */
  constructor(options = {}) {
    this.repositories = new Map(); // repoId -> { index, rootDir, repoMeta }
    this.sessions = new Map(); // sessionId -> { sessionId, repoId, turns, activeModules, activeTopic }
    this.providerConfig = options.providerConfig || { provider: 'local' };
    this.privacyPolicy = { ...DEFAULT_PRIVACY_POLICY, ...(options.privacyPolicy || {}) };
    this.ragEngine = options.ragEngine || null;
  }

  /**
   * Register an analyzed repository index so it can be queried in isolated sessions.
   */
  registerRepository(repoId, analysisBundle) {
    const index = createRepositoryContextIndex(analysisBundle);
    this.repositories.set(repoId, {
      repoId,
      index,
      rootDir: index.rootDir,
      repoMeta: index.repoMeta,
    });
    return repoId;
  }

  listRepositories() {
    return [...this.repositories.values()].map((r) => ({
      repoId: r.repoId,
      repoName: r.index.repoName,
      moduleCount: r.index.graph?.nodes?.length || 0,
    }));
  }

  createSession(repoId, sessionId = null) {
    if (!this.repositories.has(repoId)) {
      throw new Error(`Repository "${repoId}" is not registered.`);
    }
    const id = sessionId || `sess-${crypto.randomUUID().slice(0, 8)}`;
    const session = {
      sessionId: id,
      repoId,
      createdAt: new Date().toISOString(),
      turns: [],
      activeModules: [],
      activeTopic: null,
    };
    this.sessions.set(id, session);
    return session;
  }

  getSession(sessionId) {
    return this.sessions.get(sessionId) || null;
  }

  clearSession(sessionId) {
    return this.sessions.delete(sessionId);
  }

  exportSession(sessionId) {
    const s = this.sessions.get(sessionId);
    return s ? JSON.parse(JSON.stringify(s)) : null;
  }

  importSession(sessionData) {
    if (!sessionData || !sessionData.sessionId || !sessionData.repoId) {
      throw new Error('Invalid session payload.');
    }
    if (!this.repositories.has(sessionData.repoId)) {
      throw new Error(`Session isolation error: repository "${sessionData.repoId}" is not registered.`);
    }
    const restored = {
      sessionId: sessionData.sessionId,
      repoId: sessionData.repoId,
      createdAt: sessionData.createdAt || new Date().toISOString(),
      turns: Array.isArray(sessionData.turns) ? sessionData.turns : [],
      activeModules: Array.isArray(sessionData.activeModules) ? sessionData.activeModules : [],
      activeTopic: sessionData.activeTopic || null,
    };
    this.sessions.set(restored.sessionId, restored);
    return restored;
  }

  /**
   * Process a conversational question inside an isolated repository session.
   */
  async ask({ sessionId, repoId, query, onToken = null }) {
    if (!query || !String(query).trim()) {
      throw new Error('Question cannot be empty.');
    }

    let session = sessionId ? this.sessions.get(sessionId) : null;
    if (session && repoId && session.repoId !== repoId) {
      throw new Error(
        `Session isolation error: session "${sessionId}" belongs to repository "${session.repoId}", not "${repoId}".`
      );
    }

    if (!session) {
      const targetRepoId = repoId || [...this.repositories.keys()][0];
      if (!targetRepoId) throw new Error('No repository registered in ConversationManager.');
      session = this.createSession(targetRepoId, sessionId);
    }

    const repoEntry = this.repositories.get(session.repoId);
    if (!repoEntry) {
      throw new Error(`Registered repository "${session.repoId}" is no longer available.`);
    }

    // 1-2. Intent understanding & follow-up resolution
    const parsedIntent = parseQueryIntent(query, {
      activeModules: session.activeModules,
      activeTopic: session.activeTopic,
      history: session.turns,
    });

    // 3-4. Optional Hybrid RAG retrieval + context retrieval + privacy/injection sanitization
    let ragHits = [];
    let ragDiagnostics = null;
    if (this.ragEngine) {
      try {
        const ragRes = await this.ragEngine.search(session.repoId, query, {
          topK: 6,
          expandContext: true,
          graph: repoEntry.index.graph,
          tokenBudget: Math.floor((this.privacyPolicy.maxContextChars || 12000) / 4),
        });
        ragHits = ragRes.expanded?.chunks || ragRes.results || [];
        ragDiagnostics = ragRes.diagnostics || null;
      } catch {
        ragHits = [];
      }
    }

    const context = retrieveRepositoryContext(repoEntry.index, parsedIntent, {
      privacyPolicy: this.privacyPolicy,
      ragHits,
    });

    // 5-6. Build prompt & generate grounded response
    const rawAnswer = await generateAssistantResponse({
      query,
      parsedIntent,
      context,
      history: session.turns,
      providerConfig: this.providerConfig,
      privacyPolicy: this.privacyPolicy,
      onToken,
    });

    // 7. Validate all cited references & score evidence confidence before displaying
    const validated = validateAssistantAnswer({
      rawAnswer,
      context,
      rootDir: repoEntry.rootDir,
      repoMeta: repoEntry.repoMeta,
      graph: repoEntry.index?.graph || null,
      ragDiagnostics: ragDiagnostics || (ragHits.length > 0 ? { retrievedCount: ragHits.length, contextExpanded: true } : null),
    });

    // 8. Update isolated session memory (bounded by retentionTurns)
    if (context.matchedModules.length > 0) {
      session.activeModules = context.matchedModules.slice(0, 3).map((m) => m.id);
    }
    session.activeTopic = parsedIntent.keywords.slice(0, 4).join(' ') || session.activeTopic;

    session.turns.push(
      { role: 'user', content: String(query).trim(), timestamp: new Date().toISOString() },
      {
        role: 'assistant',
        content: validated.answer,
        sourceReferences: validated.sourceReferences,
        verificationStatus: validated.verificationStatus,
        timestamp: new Date().toISOString(),
      }
    );

    const maxMessages = Math.max(2, (this.privacyPolicy.retentionTurns || 20) * 2);
    if (session.turns.length > maxMessages) {
      session.turns = session.turns.slice(session.turns.length - maxMessages);
    }

    return {
      sessionId: session.sessionId,
      repoId: session.repoId,
      repoName: repoEntry.index.repoName,
      intent: parsedIntent.intent,
      isFollowUp: parsedIntent.isFollowUp,
      provider: rawAnswer.providerName,
      snippets: context.snippets,
      ragDiagnostics,
      ...validated,
    };
  }
}
