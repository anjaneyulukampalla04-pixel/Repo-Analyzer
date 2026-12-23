import { redactSecrets } from '../quality/classifier.js';
import { enforcePrivacyPolicy } from './security.js';

/**
 * Build an in-memory search index from scanned/parsed files, architecture graph, and quality report.
 */
export function createRepositoryContextIndex({ scan, parsedFiles = [], graph, qualityReport = null }) {
  const filesByPath = new Map((scan?.files || []).map((f) => [f.relPath, f]));
  const parsedByPath = new Map((parsedFiles || []).map((p) => [p.relPath, p]));
  const nodeById = new Map((graph?.nodes || []).map((n) => [n.id, n]));
  const findings = qualityReport?.findings || [];

  return {
    repoName: graph?.repoName || scan?.repoName || 'Repository',
    rootDir: graph?.rootDir || scan?.rootDir || '',
    repoMeta: scan?.repoMeta || graph?.repoMeta || {},
    packageJson: scan?.packageJson || null,
    filesByPath,
    parsedByPath,
    nodeById,
    graph,
    findings,
  };
}

function extractMatchingSnippet(file, parsed, keywords) {
  if (!file?.content) return null;
  const lines = file.content.split(/\r?\n/);

  // Prefer matching a line containing one of the keywords
  let hitIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const low = lines[i].toLowerCase();
    if (keywords.some((kw) => low.includes(kw))) {
      hitIdx = i;
      break;
    }
  }

  // Fallback to first symbol span or top of file
  if (hitIdx === -1 && parsed?.symbolSpans?.length > 0) {
    const span = parsed.symbolSpans[0];
    const startLine = span.startLine;
    const endLine = Math.min(lines.length, Math.max(startLine, Math.min(span.endLine, startLine + 14)));
    return {
      file: file.relPath,
      startLine,
      endLine,
      symbol: span.name,
      snippet: redactSecrets(lines.slice(startLine - 1, endLine).join('\n')),
      fileHash: file.fileHash || null,
    };
  }

  const center = hitIdx !== -1 ? hitIdx + 1 : 1;
  const startLine = Math.max(1, center - 2);
  const endLine = Math.min(lines.length, center + 8);
  const enclosing = (parsed?.symbolSpans || []).find((s) => center >= s.startLine && center <= s.endLine);

  return {
    file: file.relPath,
    startLine,
    endLine,
    symbol: enclosing?.name || null,
    snippet: redactSecrets(lines.slice(startLine - 1, endLine).join('\n')),
    fileHash: file.fileHash || null,
  };
}

/**
 * Retrieve relevant modules, code snippets, dependency impact, data flows, and findings
 * for a parsed user intent without loading unnecessary files.
 */
export function retrieveRepositoryContext(index, parsedIntent, options = {}) {
  const topK = options.topK ?? 5;
  const keywords = parsedIntent.keywords || [];
  const followUpTargets = new Set(parsedIntent.resolvedTargets || []);
  const nodes = index.graph?.nodes || [];
  const edges = index.graph?.edges || [];

  // Score every module by lexical, symbol, route, pattern, and follow-up relevance
  const scoredModules = nodes.map((node) => {
    let score = 0;
    const pf = index.parsedByPath.get(node.id);
    const file = index.filesByPath.get(node.id);

    if (followUpTargets.has(node.id)) score += 25;

    // Boost modules surfaced by the Hybrid RAG Engine
    const ragMatches = (options.ragHits || []).filter((h) => h.filePath === node.id);
    if (ragMatches.length > 0) {
      score += Math.max(8, Math.round(ragMatches[0].score * 20));
    }

    const hayPath = `${node.id} ${node.label} ${node.kind} ${node.layer}`.toLowerCase();
    const hayMeta = `${node.purpose} ${(node.responsibilities || []).join(' ')} ${(node.patterns || []).join(' ')} ${(
      node.exports || []
    ).join(' ')}`.toLowerCase();
    const hayRoutes = (pf?.routes || []).map((r) => `${r.method} ${r.path}`).join(' ').toLowerCase();

    for (const kw of keywords) {
      if (hayPath.includes(kw)) score += 10;
      if (hayRoutes.includes(kw)) score += 9;
      if (hayMeta.includes(kw)) score += 5;
      if (file?.content && file.content.toLowerCase().includes(kw)) score += 4;
    }

    // Boost central entry points & services slightly for broad architectural queries
    if (parsedIntent.intent === 'architecture_overview' && !node.external) {
      if (node.kind === 'entrypoint') score += 6;
      else if (node.kind === 'controller' || node.kind === 'service') score += 4;
      score += Math.min(4, node.metrics?.couplingScore || 0);
    }
    if (parsedIntent.intent === 'risk_assessment' && (node.metrics?.inCycle || node.metrics?.isHighlyCoupled)) {
      score += 6;
    }

    return { node, score, pf, file };
  });

  scoredModules.sort((a, b) => b.score - a.score || a.node.id.localeCompare(b.node.id));
  const maxScore = scoredModules[0]?.score || 0;

  // Only include positively matched modules (or core overview modules when overview intent)
  const relevant = scoredModules
    .filter((m) => (parsedIntent.intent === 'architecture_overview' ? !m.node.external : m.score > 0))
    .slice(0, topK);

  const selectedIds = new Set(relevant.map((r) => r.node.id));

  // Dependency & impact neighborhoods for the top selected modules
  const directDependencies = [];
  const dependentModules = [];
  for (const e of edges) {
    if (selectedIds.has(e.source)) directDependencies.push(e);
    if (selectedIds.has(e.target)) dependentModules.push(e);
  }

  // Transitive blast radius for dependency_impact / change_guidance
  const impactedModules = computeTransitiveDependents(
    relevant[0]?.node.id,
    edges
  );

  // Relevant data flows
  const relevantFlows = (index.graph?.dataFlows || []).filter((flow) => {
    if (parsedIntent.intent === 'flow_trace' || parsedIntent.intent === 'architecture_overview') {
      if (selectedIds.size === 0) return true;
      return flow.steps.some((s) => selectedIds.has(s.nodeId)) || keywords.length === 0;
    }
    return flow.steps.some((s) => selectedIds.has(s.nodeId));
  });

  // Relevant findings
  const relevantFindings = (index.findings || []).filter((f) => {
    if (parsedIntent.intent === 'risk_assessment' && keywords.length <= 2) return true;
    const hitFile = (f.affectedFiles || []).some((af) => selectedIds.has(af));
    const hitText = keywords.some((kw) => `${f.title} ${f.description} ${f.category}`.toLowerCase().includes(kw));
    return hitFile || hitText;
  });

  // Extract bounded code snippets from RAG hits first, then relevant internal files
  const rawSnippets = [];
  const seenSnippetKeys = new Set();
  for (const hit of options.ragHits || []) {
    if (!hit.filePath || !hit.text) continue;
    if (hit.symbolType === 'module') continue; // Prefer concrete symbol/file excerpts over synthetic module headers for citations
    const key = `${hit.filePath}:${hit.startLine}-${hit.endLine}`;
    if (seenSnippetKeys.has(key)) continue;
    seenSnippetKeys.add(key);
    const rawBody = hit.text.replace(/^\/\/ File: [^\n]*\n/, '');
    rawSnippets.push({
      file: hit.filePath,
      startLine: hit.startLine,
      endLine: hit.endLine,
      symbol: ['function', 'class', 'method', 'interface'].includes(hit.symbolType) ? hit.symbolName : null,
      snippet: rawBody,
      fileHash: hit.fileHash || null,
    });
  }
  for (const r of relevant) {
    if (!r.file) continue;
    const snip = extractMatchingSnippet(r.file, r.pf, keywords);
    if (snip) {
      const key = `${snip.file}:${snip.startLine}-${snip.endLine}`;
      if (!seenSnippetKeys.has(key)) {
        seenSnippetKeys.add(key);
        rawSnippets.push(snip);
      }
    }
  }

  const secured = enforcePrivacyPolicy({ snippets: rawSnippets }, options.privacyPolicy);

  return {
    repoName: index.repoName,
    intent: parsedIntent.intent,
    hasRelevantEvidence: maxScore > 0 || parsedIntent.intent === 'architecture_overview' || relevantFindings.length > 0,
    matchedModules: relevant.map((r) => ({
      id: r.node.id,
      label: r.node.label,
      kind: r.node.kind,
      layer: r.node.layer,
      purpose: r.node.purpose,
      responsibilities: r.node.responsibilities,
      patterns: r.node.patterns,
      entryPoints: r.node.entryPoints || [],
      exports: r.node.exports || [],
      evidence: r.node.evidence || [],
      metrics: r.node.metrics,
      score: r.score,
    })),
    directDependencies,
    dependentModules,
    impactedModules,
    dataFlows: relevantFlows.slice(0, 5),
    findings: relevantFindings.slice(0, 8),
    snippets: secured.snippets,
    injectionWarnings: secured.injectionWarnings,
    cycles: index.graph?.cycles || [],
    summary: index.graph?.summary || {},
  };
}

function computeTransitiveDependents(targetId, edges) {
  if (!targetId) return [];
  const revAdj = new Map();
  for (const e of edges) {
    if (!revAdj.has(e.target)) revAdj.set(e.target, []);
    revAdj.get(e.target).push(e.source);
  }
  const visited = new Set([targetId]);
  const queue = [targetId];
  const impacted = [];
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const caller of revAdj.get(cur) || []) {
      if (!visited.has(caller)) {
        visited.add(caller);
        impacted.push(caller);
        queue.push(caller);
      }
    }
  }
  return impacted;
}
