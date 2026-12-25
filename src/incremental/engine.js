import fs from 'node:fs';
import path from 'node:path';
import { scanRepository, readJsonSafe } from '../extractor/scanner.js';
import { parseSourceFile } from '../extractor/parsers.js';
import { buildArchitectureGraph } from '../graph/builder.js';
import { analyzeGraphMetrics } from '../graph/metrics.js';
import { extractDataFlows } from '../graph/dataflow.js';
import { renderArchitectureMermaid, renderDataFlowMermaid } from '../renderers/mermaid.js';
import { renderArchitectureSvg } from '../renderers/svg.js';
import { renderInteractiveHtml } from '../renderers/html.js';
import { assessCodeQuality, detectCodeDuplication } from '../quality/codeQuality.js';
import { assessArchitectureRisks } from '../quality/architectureRisks.js';
import { assessSecurityRisks } from '../quality/securityRisks.js';
import { assessPerformanceRisks } from '../quality/performanceRisks.js';
import { assessMaintainability } from '../quality/maintainability.js';
import { runOptionalLocalTools } from '../quality/externalTools.js';
import { buildQualityAssessmentReport, renderQualityMarkdownReport } from '../quality/healthSummary.js';
import { createFinding, redactSecrets } from '../quality/classifier.js';
import { crossValidateRepository, renderCrossValidationMarkdown } from '../evidence/crossValidator.js';
import { buildDashboardViewModel } from '../dashboard/viewModel.js';
import { renderDashboardHtml } from '../dashboard/renderer.js';
import { resolveDepthProfile } from '../validation/depthProfiles.js';
import { computeAnalysisCoverage } from '../validation/coverage.js';
import { validateAgentOutput } from '../validation/agentValidator.js';
import { checkCrossAgentConsistency } from '../validation/consistency.js';
import { createAnalysisPlan, defaultModuleWorker, renderCoverageAndValidationMarkdown } from '../orchestrator/runner.js';
import { ANALYZER_VERSION, DEFAULT_PROMPT_VERSION, IncrementalCacheStore, computeRepoKey } from './cacheStore.js';
import { computeConfigAndManifestFingerprint, detectRepositoryChanges } from './changeDetector.js';
import { analyzeChangeImpact, buildModuleContextHash, selectTargetedModules } from './impactAnalyzer.js';

export const ANALYSIS_STRATEGIES = ['full', 'incremental', 'targeted', 'validation-only'];

function resolveStrategy(raw = 'incremental') {
  const s = String(raw || 'incremental').trim().toLowerCase();
  if (ANALYSIS_STRATEGIES.includes(s)) return s;
  return 'incremental';
}

function assessSingleFileStatic(file, parsedFile, nodeKind = null) {
  const cq = assessCodeQuality([file], [parsedFile]);
  const nonDupCodeFindings = cq.findings.filter((f) => !(f.evidence || []).some((e) => e.rule === 'code-duplication'));
  const sec = assessSecurityRisks([file], null);
  const perf = assessPerformanceRisks([file], {
    nodes: [{ id: file.relPath, kind: nodeKind || parsedFile.kind }],
  });
  return {
    nodeKind: nodeKind || parsedFile.kind,
    codeQualityFindings: nonDupCodeFindings,
    codeQualityStats: {
      totalFunctions: cq.stats.totalFunctions,
      complexFunctionsCount: cq.stats.complexFunctionsCount,
      maxComplexityObserved: cq.stats.maxComplexityObserved,
    },
    securityFindings: sec.findings,
    performanceFindings: perf.findings,
  };
}

function buildSnapshotPayload(scan, manifestState, gitState, { depthMode, includeTests, modelId, promptVersion }) {
  const filesObj = {};
  for (const f of scan.files) {
    filesObj[f.relPath] = {
      relPath: f.relPath,
      ext: f.ext,
      loc: f.loc,
      lineCount: f.lineCount,
      fileHash: f.fileHash,
      cluster: f.cluster,
    };
  }
  return {
    rootDir: scan.rootDir,
    repoName: scan.repoName,
    gitRevision: gitState?.currentRevision || scan.repoMeta?.revision || null,
    gitDirty: Boolean(gitState?.isDirty),
    analyzerVersion: ANALYZER_VERSION,
    depthMode,
    includeTests: Boolean(includeTests),
    configFingerprint: manifestState.configFingerprint,
    manifestFingerprint: manifestState.manifestFingerprint,
    configHashes: manifestState.configHashes,
    manifestHashes: manifestState.manifestHashes,
    promptVersion,
    modelId,
    files: filesObj,
    skipped: scan.skipped,
    coverageRaw: scan.coverageRaw,
    packageJson: scan.packageJson,
    repoMeta: scan.repoMeta,
  };
}

async function runWithTimeout(promiseFactory, timeoutMs) {
  let timer = null;
  try {
    return await Promise.race([
      Promise.resolve().then(promiseFactory),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Task timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runIncrementalModuleWorkers({
  store,
  repoKey,
  scan,
  graph,
  findings,
  depthProfile,
  affectedSet,
  bypassModuleCache = false,
  invalidateAllWorkers = false,
  manifestFingerprint,
  configFingerprint,
  modelId,
  promptVersion,
  concurrency = 4,
  maxRetries = 2,
  timeoutMs = 5000,
  worker = null,
}) {
  const startTime = Date.now();
  const plan = createAnalysisPlan({ scan, graph, depthMode: depthProfile.id });
  const nodeById = new Map((graph.nodes || []).map((n) => [n.id, n]));
  const fileByPath = new Map((scan.files || []).map((f) => [f.relPath, f]));
  const parsedByPath = new Map((graph.parsedFiles || []).map((p) => [p.relPath, p]));

  const findingsByFile = new Map();
  for (const f of findings) {
    const primary = f.affectedFiles?.[0];
    if (primary) {
      if (!findingsByFile.has(primary)) findingsByFile.set(primary, []);
      findingsByFile.get(primary).push(f);
    }
  }
  const technologies = Object.keys({
    ...(scan.packageJson?.dependencies || {}),
    ...(scan.packageJson?.devDependencies || {}),
  }).slice(0, 12);

  const workerFn = worker || defaultModuleWorker;
  const events = [];
  const logEvent = (level, message, meta = {}) => {
    events.push({
      timestamp: new Date().toISOString(),
      level,
      message: redactSecrets(message),
      ...meta,
    });
  };

  const agentStatuses = [];
  const agentOutputs = [];
  const agentValidationResults = [];
  const failedTasks = [];
  const reusedModules = [];
  const refreshedModules = [];
  const toSaveModuleEntries = [];
  let cacheHits = 0;
  let cacheMisses = 0;
  let llmCallsAvoided = 0;
  let totalRetries = 0;

  const safeMaxRetries = Math.max(0, Math.min(5, Number(maxRetries ?? 2)));
  const safeConcurrency = Math.max(1, Math.min(16, Number(concurrency ?? 4)));
  const queue = [...plan.tasks];

  async function runNextTask() {
    while (queue.length > 0) {
      const task = queue.shift();
      const moduleFindings = findingsByFile.get(task.moduleId) || [];
      const contextHash = buildModuleContextHash({
        moduleId: task.moduleId,
        fileByPath,
        parsedByPath,
        dependencies: task.dependencies,
        depthMode: depthProfile.id,
        modelId,
        promptVersion,
        findingsForModule: moduleFindings,
        manifestFingerprint,
        configFingerprint,
      });

      const mustRefresh =
        bypassModuleCache || invalidateAllWorkers || (affectedSet ? affectedSet.has(task.moduleId) : false);

      if (!mustRefresh) {
        const cachedMod = await store.getModuleEntry(repoKey, task.moduleId, contextHash, {
          depthMode: depthProfile.id,
          modelId,
          promptVersion,
          analyzerVersion: ANALYZER_VERSION,
        });
        if (cachedMod?.output && cachedMod?.validation) {
          cacheHits += 1;
          llmCallsAvoided += 1;
          reusedModules.push(task.moduleId);
          agentValidationResults.push(cachedMod.validation);
          agentOutputs.push(cachedMod.output);
          agentStatuses.push({
            taskId: task.taskId,
            agentId: task.agentId,
            moduleId: task.moduleId,
            status: 'cached',
            cacheHit: true,
            attempts: 0,
            retriesUsed: 0,
            durationMs: 0,
          });
          continue;
        }
      }

      cacheMisses += 1;
      refreshedModules.push(task.moduleId);
      let attempts = 0;
      let lastError = null;
      let output = null;
      const taskStart = Date.now();

      while (attempts <= safeMaxRetries) {
        attempts += 1;
        if (attempts > 1) totalRetries += 1;
        try {
          output = await runWithTimeout(
            () =>
              workerFn(task, {
                nodeById,
                fileByPath,
                findingsByFile,
                technologies,
                depthProfile,
                attempt: attempts,
              }),
            timeoutMs
          );
          break;
        } catch (err) {
          lastError = redactSecrets(err?.message || String(err));
          logEvent('warn', `Task ${task.taskId} (${task.moduleId}) attempt ${attempts} failed: ${lastError}`, {
            taskId: task.taskId,
            attempt: attempts,
          });
        }
      }

      if (!output) {
        failedTasks.push({
          taskId: task.taskId,
          agentId: task.agentId,
          moduleId: task.moduleId,
          attempts,
          error: lastError || 'Unknown worker failure',
        });
        const fallback = await defaultModuleWorker(task, {
          nodeById,
          fileByPath,
          findingsByFile,
          technologies,
          depthProfile,
        });
        fallback.status = 'recovered';
        fallback.recoveryNote = `Recovered from worker error after ${attempts} attempt(s): ${lastError}`;
        agentOutputs.push(fallback);
        agentStatuses.push({
          taskId: task.taskId,
          agentId: task.agentId,
          moduleId: task.moduleId,
          status: 'failed_recovered',
          cacheHit: false,
          attempts,
          retriesUsed: attempts - 1,
          durationMs: Date.now() - taskStart,
          error: lastError,
        });
      } else {
        const validation = validateAgentOutput(output, {
          rootDir: scan.rootDir,
          depthProfile,
          isCoreModule: task.isCore,
        });
        const normalized = validation.normalizedOutput || output;
        agentValidationResults.push(validation);
        agentOutputs.push(normalized);
        agentStatuses.push({
          taskId: task.taskId,
          agentId: task.agentId,
          moduleId: task.moduleId,
          status: validation.valid ? 'completed' : 'schema_invalid',
          cacheHit: false,
          attempts,
          retriesUsed: attempts - 1,
          durationMs: Date.now() - taskStart,
          validationErrors: validation.errors,
          validationWarnings: validation.warnings,
        });
        if (validation.valid) {
          toSaveModuleEntries.push({
            moduleId: task.moduleId,
            effectiveContextHash: contextHash,
            depthMode: depthProfile.id,
            modelId,
            promptVersion,
            analyzerVersion: ANALYZER_VERSION,
            payload: { output: normalized, validation },
          });
        }
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(safeConcurrency, Math.max(1, plan.tasks.length)) }, () => runNextTask())
  );

  if (toSaveModuleEntries.length > 0) {
    await store.saveModuleEntries(repoKey, toSaveModuleEntries);
  }

  const consistency = checkCrossAgentConsistency({ agentOutputs, graph });
  const coverage = computeAnalysisCoverage({ scan, graph, agentOutputs, failedTasks, depthProfile });
  const durationMs = Date.now() - startTime;
  const completedCount = agentStatuses.filter((s) => s.status === 'completed' || s.status === 'cached').length;

  logEvent(
    'info',
    `Processed ${plan.tasks.length} modules: ${cacheHits} reused from cache, ${refreshedModules.length} refreshed (${failedTasks.length} failed/recovered) in ${durationMs}ms.`
  );

  const orchestration = {
    schemaVersion: '1.0.0',
    metadata: {
      toolVersion: ANALYZER_VERSION,
      nodeVersion: process.version,
      repoName: plan.repoName,
      repoRevision: scan.repoMeta?.revision || null,
      branch: scan.repoMeta?.branch || null,
      depthMode: depthProfile.id,
      modelInfo: modelId,
      promptVersion,
      executedAt: new Date().toISOString(),
      durationMs,
    },
    plan,
    coverage,
    agentValidation: {
      totalValidated: agentValidationResults.length,
      validOutputs: agentValidationResults.filter((v) => v.valid).length,
      invalidOutputs: agentValidationResults.filter((v) => !v.valid).length,
      results: agentValidationResults,
    },
    consistency,
    observability: {
      progressPercent: 100,
      completedTasks: completedCount,
      failedTasksCount: failedTasks.length,
      failedTasks,
      retryCount: totalRetries,
      durationMs,
      agentStatuses,
      events,
    },
  };

  return {
    orchestration,
    moduleStats: {
      reusedModules: reusedModules.sort(),
      refreshedModules: refreshedModules.sort(),
      cacheHits,
      cacheMisses,
      llmCallsAvoided,
    },
  };
}

/**
 * Render human-readable Markdown report summarizing incremental strategy, change detection,
 * impact propagation, cache performance, and historical runs.
 */
export function renderIncrementalAnalysisMarkdown(res) {
  const inc = res.incremental || {};
  const lines = [
    `# Incremental Analysis & Caching Report — ${res.scan?.repoName || 'Repository'}`,
    '',
    `- **Requested Strategy:** \`${inc.requestedStrategy}\` | **Executed Strategy:** \`${inc.executedStrategy}\` | **Depth Mode:** \`${inc.depthMode}\``,
    `- **Fallback Reason:** ${inc.fallbackReason || 'None (Cache & Impact Valid)'}`,
    `- **Duration:** ${inc.durationMs}ms | **Cache Hit Ratio:** ${inc.metrics?.cacheHitRatioPercent ?? 0}%`,
    `- **Files Reused:** ${inc.metrics?.filesReused ?? 0} | **Files Reanalyzed:** ${inc.metrics?.filesReanalyzed ?? 0}`,
    `- **Modules Reused:** ${inc.metrics?.modulesReused ?? 0} | **Modules Refreshed:** ${inc.metrics?.modulesRefreshed ?? 0}`,
    `- **Worker/LLM Calls Avoided:** ${inc.metrics?.llmCallsAvoided ?? 0} | **Embedding Ops Avoided:** ${inc.metrics?.embeddingOpsAvoided ?? 0}`,
    '',
    '## 1. Change Detection Summary',
    '',
    `- **Added:** ${(inc.changes?.added || []).length}`,
    `- **Modified:** ${(inc.changes?.modified || []).length}`,
    `- **Deleted:** ${(inc.changes?.deleted || []).length}`,
    `- **Renamed:** ${(inc.changes?.renamed || []).length}`,
    `- **Manifest Changed:** ${inc.changes?.manifestChanged ? `Yes (${(inc.changes?.changedManifestFiles || []).join(', ')})` : 'No'}`,
    `- **Config Changed:** ${inc.changes?.configChanged ? `Yes (${(inc.changes?.changedConfigFiles || []).join(', ')})` : 'No'}`,
    '',
  ];

  if ((inc.changes?.renamed || []).length > 0) {
    lines.push('### Detected File Renames', '');
    for (const r of inc.changes.renamed) {
      lines.push(`- \`${r.from}\` -> \`${r.to}\` *(via ${r.via})*`);
    }
    lines.push('');
  }

  lines.push('## 2. Change Impact & Affected Modules', '');
  lines.push(`- **Directly Changed Modules:** ${(inc.impact?.directChangedModules || []).join(', ') || 'None'}`);
  lines.push(`- **Impacted Dependent Modules:** ${(inc.impact?.dependentModules || []).join(', ') || 'None'}`);
  lines.push(`- **Boundary / Interface Changed:** ${inc.impact?.boundaryChanged ? 'Yes' : 'No'}`);
  lines.push('');

  if ((inc.history || []).length > 0) {
    lines.push('## 3. Recent Analysis History', '');
    lines.push('| Timestamp | Strategy | Depth | Changed Files | Cache Hits / Misses | LLM Calls Avoided | Duration |');
    lines.push('| :--- | :--- | :--- | :---: | :---: | :---: | :---: |');
    for (const h of inc.history.slice(0, 10)) {
      const chCount =
        (h.changedFiles?.added?.length || 0) +
        (h.changedFiles?.modified?.length || 0) +
        (h.changedFiles?.deleted?.length || 0) +
        (h.changedFiles?.renamed?.length || 0);
      lines.push(
        `| ${h.timestamp} | ${h.strategy} | ${h.depthMode} | ${chCount} | ${h.cacheHits} / ${h.cacheMisses} | ${h.llmCallsAvoided} | ${h.durationMs}ms |`
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Run incremental, full, targeted, or validation-only repository analysis with persistent SQLite/JSON caching,
 * dependency-aware invalidation, selective RAG updates, and full execution history logging.
 */
export async function runIncrementalAnalysis(repoPath, options = {}) {
  const totalStart = Date.now();
  const absRoot = path.resolve(repoPath);
  const requestedStrategy = resolveStrategy(options.forceFull ? 'full' : options.strategy || 'incremental');
  const depthProfile = resolveDepthProfile(options.depthMode || 'standard');
  const modelId = options.modelId || options.modelInfo || 'deterministic-local-engine';
  const promptVersion = options.promptVersion || DEFAULT_PROMPT_VERSION;
  const includeTests = Boolean(options.includeTests);

  const cacheDir =
    options.cacheDir || (options.outDir ? path.join(path.resolve(options.outDir), '.repo-analyzer-cache') : ':memory:');
  const ownsStore = !options.cacheStore;
  const store = options.cacheStore || new IncrementalCacheStore({ cacheDir });
  const repoKey = computeRepoKey(absRoot);

  try {
    // -----------------------------------------------------------------------
    // Strategy 1: Validation-Only Analysis (live evidence & line/hash checks)
    // -----------------------------------------------------------------------
    if (requestedStrategy === 'validation-only') {
      const cachedArtifacts = await store.getArtifacts(repoKey);
      const snapshot = await store.getSnapshot(repoKey);
      const graph =
        cachedArtifacts?.graph ||
        (options.outDir ? readJsonSafe(path.join(path.resolve(options.outDir), 'architecture-graph.json')) : null);
      const qualityReport =
        cachedArtifacts?.qualityReport ||
        (options.outDir ? readJsonSafe(path.join(path.resolve(options.outDir), 'quality-assessment.json')) : null);

      if (!graph || !qualityReport) {
        throw new Error('Validation-only strategy requires existing cached analysis or output artifacts.');
      }

      const { validatedFindings, traceability } = crossValidateRepository({
        rootDir: absRoot,
        graph,
        findings: qualityReport.findings || [],
        repoMeta: graph.repoMeta || snapshot?.repoMeta || null,
        refresh: Boolean(options.refresh),
      });

      const updatedQuality = { ...qualityReport, findings: validatedFindings, traceability };
      const crossValidationMarkdown = renderCrossValidationMarkdown(traceability);
      const durationMs = Date.now() - totalStart;
      const totalModules = (graph.nodes || []).filter((n) => !n.external).length;

      const historyEntry = await store.appendHistory(repoKey, {
        strategy: 'validation-only',
        requestedStrategy,
        depthMode: depthProfile.id,
        gitRevision: snapshot?.gitRevision || graph.repoMeta?.revision || null,
        fallbackReason: null,
        changedFiles: { added: [], modified: [], deleted: [], renamed: [] },
        affectedModules: [],
        reusedModules: [],
        refreshedModules: [],
        cacheHits: totalModules,
        cacheMisses: 0,
        llmCallsAvoided: totalModules,
        embeddingOpsAvoided: 0,
        durationMs,
        failures: [],
      });

      return {
        scan: { repoName: graph.repoName || path.basename(absRoot), rootDir: absRoot, files: [], repoMeta: graph.repoMeta || {} },
        graph,
        qualityReport: updatedQuality,
        orchestration: cachedArtifacts?.orchestration || null,
        viewModel: null,
        artifacts: { crossValidationMarkdown },
        incremental: {
          requestedStrategy,
          executedStrategy: 'validation-only',
          depthMode: depthProfile.id,
          fallbackReason: null,
          durationMs,
          changes: { added: [], modified: [], deleted: [], renamed: [], manifestChanged: false, configChanged: false },
          impact: { directChangedModules: [], dependentModules: [], affectedModules: [], boundaryChanged: false },
          metrics: {
            filesReused: (snapshot ? Object.keys(snapshot.files || {}).length : 0),
            filesReanalyzed: 0,
            modulesReused: totalModules,
            modulesRefreshed: 0,
            cacheHits: totalModules,
            cacheMisses: 0,
            cacheHitRatioPercent: 100,
            llmCallsAvoided: totalModules,
            embeddingOpsAvoided: 0,
          },
          history: await store.getHistory(repoKey, 20),
          currentHistoryEntry: historyEntry,
        },
      };
    }

    // -----------------------------------------------------------------------
    // Scan current working tree + manifest/config fingerprints + change detector
    // -----------------------------------------------------------------------
    const scan = scanRepository(absRoot, {
      includeTests,
      maxFileSizeBytes: options.maxFileSizeBytes,
    });
    const manifestState = computeConfigAndManifestFingerprint(absRoot, {
      includeTests,
      runTools: options.runTools,
      clusterThreshold: options.clusterThreshold,
    });
    const baselineSnapshot = await store.getSnapshot(repoKey);
    const baselineArtifacts = await store.getArtifacts(repoKey);

    const changes = detectRepositoryChanges({
      absRoot,
      baselineSnapshot,
      scan,
      manifestState,
      depthMode: depthProfile.id,
      includeTests,
      modelId,
      promptVersion,
      forceFull: requestedStrategy === 'full',
    });

    const knownFiles = new Set(scan.files.map((f) => f.relPath));
    const currentFilesMap = new Map(scan.files.map((f) => [f.relPath, f]));

    // -----------------------------------------------------------------------
    // Strategy 2: Targeted Analysis (`--strategy targeted --targets <paths>`)
    // -----------------------------------------------------------------------
    if (requestedStrategy === 'targeted') {
      const targetList = Array.isArray(options.targets)
        ? options.targets
        : typeof options.targets === 'string'
          ? options.targets.split(',')
          : [];
      const parsedAll = scan.files.map((file) =>
        parseSourceFile(file, { knownFiles, packageJson: scan.packageJson })
      );
      const enrichment =
        options.enrichment || (options.enrichPath ? readJsonSafe(path.resolve(options.enrichPath)) : null);
      const graph = buildArchitectureGraph({
        repoName: scan.repoName,
        rootDir: scan.rootDir,
        repoMeta: scan.repoMeta,
        parsedFiles: parsedAll,
        skipped: scan.skipped,
        enrichment,
      });
      analyzeGraphMetrics(graph, {
        clusterThreshold: options.clusterThreshold,
        maxIndirectHops: options.maxIndirectHops ?? depthProfile.maxIndirectHops,
      });
      extractDataFlows(graph, {
        maxFlows: options.maxFlows ?? depthProfile.maxFlows,
        maxDepth: options.maxFlowDepth,
      });

      const selection = selectTargetedModules({
        targets: targetList,
        graph,
        files: scan.files,
      });
      const targetedSet = new Set(selection.allTargeted);
      const targetedFiles = scan.files.filter((f) => targetedSet.has(f.relPath));
      const targetedParsed = parsedAll.filter((p) => targetedSet.has(p.relPath));

      const codeQuality = assessCodeQuality(targetedFiles, targetedParsed);
      const targetedGraph = {
        ...graph,
        nodes: graph.nodes.filter((n) => n.external || targetedSet.has(n.id)),
        edges: graph.edges.filter((e) => targetedSet.has(e.source) || targetedSet.has(e.target)),
      };
      const architectureRisks = assessArchitectureRisks(targetedGraph, targetedFiles);
      const securityRisks = assessSecurityRisks(targetedFiles, scan.packageJson);
      const performanceRisks = assessPerformanceRisks(targetedFiles, graph);
      const maintainability = assessMaintainability({
        files: targetedFiles,
        parsedFiles: targetedParsed,
        packageJson: scan.packageJson,
        repoMeta: scan.repoMeta,
      });
      const externalTools = { findings: [], stats: {} };

      const qualityReport = buildQualityAssessmentReport({
        repoName: scan.repoName,
        rootDir: scan.rootDir,
        graph,
        parsedFiles: targetedParsed,
        files: targetedFiles,
        repoMeta: scan.repoMeta,
        codeQuality,
        architectureRisks,
        securityRisks,
        performanceRisks,
        maintainability,
        externalTools,
      });

      const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
      const nonTargetedCount = Math.max(0, scan.files.length - targetedFiles.length);
      const { orchestration, moduleStats } = await runIncrementalModuleWorkers({
        store,
        repoKey,
        scan: { ...scan, files: targetedFiles },
        graph: { ...targetedGraph, parsedFiles: targetedParsed },
        findings: qualityReport.findings,
        depthProfile,
        affectedSet: targetedSet,
        bypassModuleCache: true,
        manifestFingerprint: manifestState.manifestFingerprint,
        configFingerprint: manifestState.configFingerprint,
        modelId,
        promptVersion,
        concurrency: options.concurrency,
        maxRetries: options.maxRetries,
        timeoutMs: options.timeoutMs,
        worker: options.worker,
      });

      const mermaidArch = renderArchitectureMermaid(graph, { clustered: options.clustered });
      const mermaidDataFlow = renderDataFlowMermaid(graph);
      const svg = renderArchitectureSvg(graph, { mode: 'auto' });
      const interactiveHtml = renderInteractiveHtml(graph, { mermaidArch, mermaidDataFlow, qualityReport });
      const qualityMarkdown = renderQualityMarkdownReport(qualityReport);
      const crossValidationMarkdown = renderCrossValidationMarkdown(qualityReport.traceability);
      const coverageValidationMarkdown = renderCoverageAndValidationMarkdown(orchestration);
      const viewModel = buildDashboardViewModel({
        graph,
        qualityReport,
        traceability: qualityReport.traceability,
        mermaidArch,
        mermaidDataFlow,
        qualityMarkdown,
        packageJson: scan.packageJson,
        repoMeta: scan.repoMeta,
        files: targetedFiles,
        analysisDepth: `${depthProfile.label} (Targeted: ${targetedFiles.length} modules)`,
      });
      const dashboardHtml = renderDashboardHtml(viewModel);
      const durationMs = Date.now() - totalStart;

      const historyEntry = await store.appendHistory(repoKey, {
        strategy: 'targeted',
        requestedStrategy,
        depthMode: depthProfile.id,
        gitRevision: scan.repoMeta?.revision || null,
        fallbackReason: null,
        changedFiles: { added: [], modified: [], deleted: [], renamed: [] },
        affectedModules: selection.allTargeted,
        reusedModules: [],
        refreshedModules: selection.allTargeted,
        cacheHits: nonTargetedCount,
        cacheMisses: targetedFiles.length,
        llmCallsAvoided: nonTargetedCount,
        embeddingOpsAvoided: 0,
        durationMs,
        failures: orchestration.observability.failedTasks,
      });

      return {
        scan,
        graph,
        qualityReport,
        orchestration,
        viewModel,
        artifacts: {
          mermaidArch,
          mermaidDataFlow,
          svg,
          interactiveHtml,
          qualityMarkdown,
          crossValidationMarkdown,
          coverageValidationMarkdown,
          dashboardHtml,
        },
        incremental: {
          requestedStrategy,
          executedStrategy: 'targeted',
          depthMode: depthProfile.id,
          fallbackReason: null,
          durationMs,
          targetedSelection: selection,
          changes,
          impact: {
            directChangedModules: selection.directTargets,
            dependentModules: selection.contextNeighbors,
            affectedModules: selection.allTargeted,
            boundaryChanged: false,
          },
          metrics: {
            filesReused: nonTargetedCount,
            filesReanalyzed: targetedFiles.length,
            modulesReused: moduleStats.reusedModules.length,
            modulesRefreshed: moduleStats.refreshedModules.length,
            cacheHits: nonTargetedCount,
            cacheMisses: targetedFiles.length,
            cacheHitRatioPercent: scan.files.length > 0 ? Math.round((nonTargetedCount / scan.files.length) * 1000) / 10 : 0,
            llmCallsAvoided: nonTargetedCount,
            embeddingOpsAvoided: 0,
          },
          nodeCount: nodeById.size,
          history: await store.getHistory(repoKey, 20),
          currentHistoryEntry: historyEntry,
        },
      };
    }

    // -----------------------------------------------------------------------
    // Strategy 3 & 4: Full vs. Incremental Analysis (with automatic fallback)
    // -----------------------------------------------------------------------
    let executedStrategy = requestedStrategy === 'full' || changes.fullFallbackReason ? 'full' : 'incremental';
    let fallbackReason = changes.fullFallbackReason || null;

    if (executedStrategy === 'incremental' && (!baselineArtifacts?.graph || !baselineArtifacts?.qualityReport)) {
      executedStrategy = 'full';
      fallbackReason = fallbackReason || 'missing-baseline-artifacts';
    }

    // Purge deleted & old-renamed cache entries immediately
    const removedPaths = [...changes.deleted, ...changes.renamed.map((r) => r.from)];
    if (removedPaths.length > 0) {
      await store.deleteFileEntries(repoKey, removedPaths);
      await store.deleteModuleEntries(repoKey, removedPaths);
    }

    const removedOrChangedSet = new Set([
      ...changes.added,
      ...changes.modified,
      ...changes.deleted,
      ...changes.renamed.map((r) => r.from),
      ...changes.renamed.map((r) => r.to),
    ]);
    const pathTopologyChangedSet = new Set([
      ...changes.added,
      ...changes.deleted,
      ...changes.renamed.map((r) => r.from),
      ...changes.renamed.map((r) => r.to),
    ]);

    const prevParsedByPath = new Map();
    for (const p of baselineArtifacts?.parsedFiles || []) {
      prevParsedByPath.set(p.relPath, p);
    }

    // Decide per-file cache hits vs re-parses
    const parsedFiles = [];
    const perFileStaticByPath = new Map();
    const toSaveFileEntries = [];
    let filesReused = 0;
    let filesReanalyzed = 0;

    for (const file of scan.files) {
      let reusedEntry = null;
      if (executedStrategy === 'incremental' && !removedOrChangedSet.has(file.relPath)) {
        const candidate = await store.getFileEntry(
          repoKey,
          file.relPath,
          file.fileHash,
          manifestState.configFingerprint,
          ANALYZER_VERSION
        );
        if (candidate?.parsedFile) {
          // Only re-parse an unchanged file if its path topology changed (an added/deleted/renamed target) or manifest changed
          const importsAffected =
            changes.manifestChanged ||
            (pathTopologyChangedSet.size > 0 &&
              (candidate.parsedFile.imports || []).some(
                (imp) =>
                  pathTopologyChangedSet.has(imp.resolvedPath) ||
                  (!imp.resolvedPath && imp.source && imp.source.startsWith('.'))
              ));
          if (!importsAffected) {
            reusedEntry = candidate;
          }
        }
      }

      if (reusedEntry) {
        filesReused += 1;
        parsedFiles.push(reusedEntry.parsedFile);
        perFileStaticByPath.set(file.relPath, reusedEntry.staticAnalysis);
      } else {
        filesReanalyzed += 1;
        const pf = parseSourceFile(file, { knownFiles, packageJson: scan.packageJson });
        const staticAnalysis = assessSingleFileStatic(file, pf);
        parsedFiles.push(pf);
        perFileStaticByPath.set(file.relPath, staticAnalysis);
        toSaveFileEntries.push({
          relPath: file.relPath,
          fileHash: file.fileHash,
          configFingerprint: manifestState.configFingerprint,
          analyzerVersion: ANALYZER_VERSION,
          payload: { parsedFile: pf, staticAnalysis },
        });
      }
    }

    const currentParsedByPath = new Map(parsedFiles.map((p) => [p.relPath, p]));

    // Impact analysis on baseline graph (used to select impacted dependent modules)
    let impact =
      executedStrategy === 'incremental'
        ? analyzeChangeImpact({
            changes,
            baselineGraph: baselineArtifacts.graph,
            currentFilesMap,
            prevParsedByPath,
            currentParsedByPath,
            options,
          })
        : {
            confident: true,
            recommendFullRefresh: false,
            fallbackReason: null,
            directChangedModules: scan.files.map((f) => f.relPath),
            dependentModules: [],
            affectedModules: scan.files.map((f) => f.relPath),
            boundaryChanged: true,
            boundaryChangedFiles: [],
            invalidateAllFileEntries: false,
            invalidateAllModuleWorkers: false,
            impactEdges: [],
          };

    if (executedStrategy === 'incremental' && impact.recommendFullRefresh) {
      executedStrategy = 'full';
      fallbackReason = impact.fallbackReason || 'impact-escalation';
      // Ensure any remaining files not yet reanalyzed stay accurate (their AST parse is already done above if unchanged & cached)
      for (const file of scan.files) {
        const pf = currentParsedByPath.get(file.relPath);
        if (!perFileStaticByPath.has(file.relPath)) {
          perFileStaticByPath.set(file.relPath, assessSingleFileStatic(file, pf));
        }
      }
    }

    if (toSaveFileEntries.length > 0) {
      await store.saveFileEntries(repoKey, toSaveFileEntries);
    }

    // Build / update canonical Architecture Graph + Metrics + DataFlow
    const enrichment =
      options.enrichment || (options.enrichPath ? readJsonSafe(path.resolve(options.enrichPath)) : null);
    let graph;
    if (executedStrategy === 'incremental' && !changes.hasAnyChange && !enrichment && baselineArtifacts?.graph) {
      graph = baselineArtifacts.graph;
    } else {
      graph = buildArchitectureGraph({
        repoName: scan.repoName,
        rootDir: scan.rootDir,
        repoMeta: scan.repoMeta,
        parsedFiles,
        skipped: scan.skipped,
        enrichment,
      });
      analyzeGraphMetrics(graph, {
        clusterThreshold: options.clusterThreshold,
        maxIndirectHops: options.maxIndirectHops ?? depthProfile.maxIndirectHops,
      });
      extractDataFlows(graph, {
        maxFlows: options.maxFlows ?? depthProfile.maxFlows,
        maxDepth: options.maxFlowDepth,
      });
    }

    // Verify graph node kind matches cached performance check; refresh file static perf if node role shifted
    const graphNodeMap = new Map((graph.nodes || []).map((n) => [n.id, n]));
    const perFileRefreshes = [];
    for (const file of scan.files) {
      const staticEntry = perFileStaticByPath.get(file.relPath);
      const node = graphNodeMap.get(file.relPath);
      if (node && staticEntry && staticEntry.nodeKind !== node.kind) {
        const pf = currentParsedByPath.get(file.relPath);
        const refreshed = assessSingleFileStatic(file, pf, node.kind);
        perFileStaticByPath.set(file.relPath, refreshed);
        perFileRefreshes.push({
          relPath: file.relPath,
          fileHash: file.fileHash,
          configFingerprint: manifestState.configFingerprint,
          analyzerVersion: ANALYZER_VERSION,
          payload: { parsedFile: pf, staticAnalysis: refreshed },
        });
      }
    }
    if (perFileRefreshes.length > 0) {
      await store.saveFileEntries(repoKey, perFileRefreshes);
    }

    // Assemble deterministic quality & risk findings with 100% parity to full analysis
    let codeQuality;
    let securityRisks;
    let performanceRisks;

    if (executedStrategy === 'full') {
      codeQuality = assessCodeQuality(scan.files, parsedFiles);
      securityRisks = assessSecurityRisks(scan.files, scan.packageJson);
      performanceRisks = assessPerformanceRisks(scan.files, graph);
    } else {
      const cqFindings = [];
      const secFindings = [];
      const perfFindings = [];
      let totalFunctions = 0;
      let complexFunctionsCount = 0;
      let maxComplexityObserved = 0;

      for (const file of scan.files) {
        const sa = perFileStaticByPath.get(file.relPath);
        cqFindings.push(...(sa.codeQualityFindings || []));
        totalFunctions += sa.codeQualityStats?.totalFunctions || 0;
        complexFunctionsCount += sa.codeQualityStats?.complexFunctionsCount || 0;
        if ((sa.codeQualityStats?.maxComplexityObserved || 0) > maxComplexityObserved) {
          maxComplexityObserved = sa.codeQualityStats.maxComplexityObserved;
        }
        secFindings.push(...(sa.securityFindings || []));
        perfFindings.push(...(sa.performanceFindings || []));
      }

      const duplicates = detectCodeDuplication(scan.files);
      for (const dup of duplicates) {
        cqFindings.push(
          createFinding({
            category: 'Code Quality',
            classification: 'Confirmed Issue',
            severity: 'Medium',
            confidence: 'High',
            title: `Duplicated logic detected across ${dup.locations.map((l) => l.file).join(', ')}`,
            description: `Identical normalized code block (${dup.locations[0].endLine - dup.locations[0].startLine + 1}+ lines) repeated in multiple locations.`,
            evidence: dup.locations.map((l) => ({
              file: l.file,
              line: l.startLine,
              snippet: `${l.preview} (lines ${l.startLine}-${l.endLine})`,
              rule: 'code-duplication',
            })),
            whyItMatters: 'Duplicated business logic diverges over time when bug fixes are applied to only one copy.',
            potentialImpact: 'Inconsistent behavior and multiplied maintenance cost.',
            recommendedSolution: 'Extract the shared logic into a single parameterized helper function or shared service.',
            verificationSteps: ['Extract shared helper, replace duplicate blocks, and verify existing tests pass.'],
          })
        );
      }

      const pkgSec = assessSecurityRisks([], scan.packageJson);
      secFindings.push(...pkgSec.findings);

      codeQuality = {
        findings: cqFindings,
        stats: { totalFunctions, complexFunctionsCount, maxComplexityObserved, duplicationCount: duplicates.length },
      };
      securityRisks = {
        findings: secFindings,
        stats: {
          securityFindingsCount: secFindings.length,
          criticalOrHighCount: secFindings.filter((f) => f.severity === 'Critical' || f.severity === 'High').length,
        },
      };
      performanceRisks = {
        findings: perfFindings,
        stats: { performanceFindingsCount: perfFindings.length },
      };
    }

    const architectureRisks = assessArchitectureRisks(graph, scan.files);
    const maintainability = assessMaintainability({
      files: scan.files,
      parsedFiles,
      packageJson: scan.packageJson,
      repoMeta: scan.repoMeta,
    });

    const externalTools =
      executedStrategy === 'incremental' && !changes.configChanged && baselineArtifacts?.externalTools
        ? baselineArtifacts.externalTools
        : runOptionalLocalTools(scan.rootDir, { runTools: options.runTools });

    const aiFindingsRaw =
      options.aiFindings ||
      (options.aiFindingsPath ? readJsonSafe(path.resolve(options.aiFindingsPath))?.findings || [] : []);

    const qualityReport = buildQualityAssessmentReport({
      repoName: scan.repoName,
      rootDir: scan.rootDir,
      graph,
      parsedFiles,
      files: scan.files,
      repoMeta: scan.repoMeta,
      codeQuality,
      architectureRisks,
      securityRisks,
      performanceRisks,
      maintainability,
      externalTools,
      aiFindings: aiFindingsRaw,
    });

    // Incremental module worker orchestration
    const affectedSet = new Set(impact.affectedModules || []);
    const { orchestration, moduleStats } = await runIncrementalModuleWorkers({
      store,
      repoKey,
      scan,
      graph: { ...graph, parsedFiles },
      findings: qualityReport.findings,
      depthProfile,
      affectedSet,
      bypassModuleCache: executedStrategy === 'full',
      invalidateAllWorkers: impact.invalidateAllModuleWorkers,
      manifestFingerprint: manifestState.manifestFingerprint,
      configFingerprint: manifestState.configFingerprint,
      modelId,
      promptVersion,
      concurrency: options.concurrency,
      maxRetries: options.maxRetries,
      timeoutMs: options.timeoutMs,
      worker: options.worker,
    });

    // Optional selective RAG index sync (supports both createRagEngine facade and RagIndexManager)
    let embeddingOpsAvoided = 0;
    let ragSync = null;
    if (options.ragEngine) {
      const repoId = options.ragRepoId || scan.repoName || path.basename(absRoot);
      const isFacade = typeof options.ragEngine.indexRepository === 'function';
      const ragRes =
        executedStrategy === 'full'
          ? await (isFacade
              ? options.ragEngine.indexRepository(absRoot, { repoId, includeTests, graph })
              : options.ragEngine.createIndex(absRoot, { repoId, includeTests, graph }))
          : await (isFacade
              ? options.ragEngine.updateRepositoryIndex(repoId, absRoot, { includeTests, graph })
              : options.ragEngine.updateIndex(repoId, absRoot, { includeTests, graph }));
      if (executedStrategy === 'incremental') {
        const totalChunks = ragRes.totalChunks ?? ragRes.chunkCount ?? 0;
        const recomputed = ragRes.computedEmbeddings ?? 0;
        embeddingOpsAvoided = Math.max(ragRes.cacheHits || 0, Math.max(0, totalChunks - recomputed));
      } else {
        embeddingOpsAvoided = ragRes.cacheHits || 0;
      }
      ragSync = ragRes;
    }

    // Persist refreshed snapshot & canonical artifacts
    const nextSnapshot = buildSnapshotPayload(scan, manifestState, changes.gitState, {
      depthMode: depthProfile.id,
      includeTests,
      modelId,
      promptVersion,
    });
    await store.saveSnapshot(repoKey, nextSnapshot);
    await store.saveArtifacts(repoKey, {
      analyzerVersion: ANALYZER_VERSION,
      depthMode: depthProfile.id,
      configFingerprint: manifestState.configFingerprint,
      graph,
      parsedFiles,
      qualityReport,
      orchestration,
      externalTools,
    });

    // Render diagrams & dashboard
    const mermaidArch = renderArchitectureMermaid(graph, { clustered: options.clustered });
    const mermaidDataFlow = renderDataFlowMermaid(graph);
    const svg = renderArchitectureSvg(graph, {
      mode: options.clustered === true ? 'clustered' : options.clustered === false ? 'full' : 'auto',
    });
    const interactiveHtml = renderInteractiveHtml(graph, {
      mermaidArch,
      mermaidDataFlow,
      qualityReport,
    });
    const qualityMarkdown = renderQualityMarkdownReport(qualityReport);
    const crossValidationMarkdown = renderCrossValidationMarkdown(qualityReport.traceability);
    const coverageValidationMarkdown = renderCoverageAndValidationMarkdown(orchestration);
    const viewModel = buildDashboardViewModel({
      graph,
      qualityReport,
      traceability: qualityReport.traceability,
      mermaidArch,
      mermaidDataFlow,
      qualityMarkdown,
      packageJson: scan.packageJson,
      repoMeta: scan.repoMeta,
      files: scan.files,
      analysisDepth: `${depthProfile.label} (${executedStrategy}, ${orchestration.coverage.supportedCoveragePercentage}% supported files)`,
    });
    const dashboardHtml = renderDashboardHtml(viewModel);

    const durationMs = Date.now() - totalStart;
    const totalCacheChecks = filesReused + filesReanalyzed + moduleStats.cacheHits + moduleStats.cacheMisses;
    const totalCacheHits = filesReused + moduleStats.cacheHits;
    const cacheHitRatioPercent =
      totalCacheChecks > 0 ? Math.round((totalCacheHits / totalCacheChecks) * 1000) / 10 : 0;

    const historyEntry = await store.appendHistory(repoKey, {
      strategy: executedStrategy,
      requestedStrategy,
      depthMode: depthProfile.id,
      gitRevision: changes.gitState?.currentRevision || scan.repoMeta?.revision || null,
      fallbackReason,
      changedFiles: {
        added: changes.added,
        modified: changes.modified,
        deleted: changes.deleted,
        renamed: changes.renamed,
      },
      affectedModules: impact.affectedModules,
      reusedModules: moduleStats.reusedModules,
      refreshedModules: moduleStats.refreshedModules,
      cacheHits: totalCacheHits,
      cacheMisses: filesReanalyzed + moduleStats.cacheMisses,
      llmCallsAvoided: moduleStats.llmCallsAvoided,
      embeddingOpsAvoided,
      durationMs,
      failures: orchestration.observability.failedTasks,
    });

    const history = await store.getHistory(repoKey, 25);
    const incremental = {
      requestedStrategy,
      executedStrategy,
      depthMode: depthProfile.id,
      fallbackReason,
      durationMs,
      cacheDir: cacheDir === ':memory:' ? ':memory:' : path.resolve(cacheDir),
      configFingerprint: manifestState.configFingerprint,
      manifestFingerprint: manifestState.manifestFingerprint,
      changes,
      impact,
      ragSync,
      metrics: {
        filesReused,
        filesReanalyzed,
        modulesReused: moduleStats.reusedModules.length,
        modulesRefreshed: moduleStats.refreshedModules.length,
        cacheHits: totalCacheHits,
        cacheMisses: filesReanalyzed + moduleStats.cacheMisses,
        cacheHitRatioPercent,
        llmCallsAvoided: moduleStats.llmCallsAvoided,
        embeddingOpsAvoided,
      },
      history,
      currentHistoryEntry: historyEntry,
    };

    const resultPayload = {
      scan,
      graph,
      qualityReport,
      orchestration: { ...orchestration, incremental },
      viewModel,
      artifacts: {
        mermaidArch,
        mermaidDataFlow,
        svg,
        interactiveHtml,
        qualityMarkdown,
        crossValidationMarkdown,
        coverageValidationMarkdown,
        dashboardHtml,
      },
      incremental,
    };
    resultPayload.artifacts.incrementalMarkdown = renderIncrementalAnalysisMarkdown(resultPayload);

    return resultPayload;
  } finally {
    if (ownsStore) store.close();
  }
}
