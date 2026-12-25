import fs from 'node:fs';
import path from 'node:path';
import { scanRepository, readJsonSafe } from './extractor/scanner.js';
import { parseSourceFile } from './extractor/parsers.js';
import { buildArchitectureGraph } from './graph/builder.js';
import { analyzeGraphMetrics } from './graph/metrics.js';
import { extractDataFlows } from './graph/dataflow.js';
import { renderArchitectureMermaid, renderDataFlowMermaid } from './renderers/mermaid.js';
import { renderArchitectureSvg } from './renderers/svg.js';
import { renderInteractiveHtml } from './renderers/html.js';
import { exportPngWithFallback } from './renderers/png.js';
import { assessCodeQuality } from './quality/codeQuality.js';
import { assessArchitectureRisks } from './quality/architectureRisks.js';
import { assessSecurityRisks } from './quality/securityRisks.js';
import { assessPerformanceRisks } from './quality/performanceRisks.js';
import { assessMaintainability } from './quality/maintainability.js';
import { runOptionalLocalTools } from './quality/externalTools.js';
import { buildQualityAssessmentReport, renderQualityMarkdownReport } from './quality/healthSummary.js';
import { createEvidenceRecord, enrichEvidenceList } from './evidence/collector.js';
import { classifyFindingEvidence } from './evidence/classifier.js';
import { validateEvidenceItem, validateFinding } from './evidence/validator.js';
import { crossValidateRepository, renderCrossValidationMarkdown } from './evidence/crossValidator.js';
import { createFinding } from './quality/classifier.js';
import { buildDashboardViewModel } from './dashboard/viewModel.js';
import { renderDashboardHtml } from './dashboard/renderer.js';
import { DEPTH_PROFILES, resolveDepthProfile } from './validation/depthProfiles.js';
import { computeAnalysisCoverage } from './validation/coverage.js';
import { REQUIRED_AGENT_FIELDS, validateAgentOutput } from './validation/agentValidator.js';
import { checkCrossAgentConsistency } from './validation/consistency.js';
import {
  createAnalysisPlan,
  defaultModuleWorker,
  runOrchestratedAnalysis,
  renderCoverageAndValidationMarkdown,
} from './orchestrator/runner.js';
import { evaluateBenchmarkCase, runBenchmarkSuite } from './validation/benchmark.js';
import { INTENTS, extractKeywords, parseQueryIntent } from './assistant/intent.js';
import { DEFAULT_PRIVACY_POLICY, sanitizeUntrustedCode, enforcePrivacyPolicy } from './assistant/security.js';
import { createRepositoryContextIndex, retrieveRepositoryContext } from './assistant/retriever.js';
import { buildRepositoryContextPrompt, generateAssistantResponse } from './assistant/llmProvider.js';
import { validateAssistantAnswer } from './assistant/answerValidator.js';
import { ConversationManager } from './assistant/conversationManager.js';
import { startChatServer } from './assistant/server.js';
import {
  DEFAULT_LOCAL_DIMS,
  tokenizeCodeText,
  computeLocalEmbedding,
  cosineSimilarity,
  createEmbeddingProvider,
} from './rag/embeddings.js';
import {
  detectLanguage,
  isSecretOrExcludedFile,
  extractFileStructures,
  ingestRepositoryCode,
} from './rag/ingestor.js';
import { hashChunkText, chunkRepositoryFiles } from './rag/chunker.js';
import {
  INDEX_SCHEMA_VERSION,
  RagIndexManager,
  createRagEngine,
  hybridSearch,
  expandRetrievedContext,
  evaluateRetrievalQuality,
} from './rag/index.js';
import {
  ANALYZER_VERSION,
  DEFAULT_PROMPT_VERSION,
  computeRepoKey,
  IncrementalCacheStore,
} from './incremental/cacheStore.js';
import {
  CONFIDENCE_CATEGORIES,
  RELIABILITY_VERIFICATION_STATUSES,
  CONFIDENCE_METHODOLOGY,
  evaluateFindingConfidence,
} from './reliability/confidenceScorer.js';
import { detectHallucinations } from './reliability/hallucinationDetector.js';
import { buildRepositoryReliabilityOverview } from './reliability/overview.js';
import { FEEDBACK_VERDICTS, DeveloperFeedbackStore } from './reliability/feedbackStore.js';
import { evaluateConfidenceBenchmark } from './reliability/benchmark.js';
import {
  MANIFEST_FILES,
  CONFIG_FILES,
  computeConfigAndManifestFingerprint,
  detectGitChanges,
  detectRepositoryChanges,
} from './incremental/changeDetector.js';
import {
  buildModuleContextHash,
  analyzeChangeImpact,
  selectTargetedModules,
} from './incremental/impactAnalyzer.js';
import {
  ANALYSIS_STRATEGIES,
  renderIncrementalAnalysisMarkdown,
  runIncrementalAnalysis,
} from './incremental/engine.js';
import { loadOrAnalyzeRepository } from './compare/resolver.js';
import { COMPARISON_DIMENSIONS, buildComparisonModel } from './compare/comparator.js';
import { generateComparativeReasoning } from './compare/reasoning.js';
import { renderComparisonMarkdown } from './compare/reporter.js';
import { renderComparisonDashboardHtml } from './compare/dashboard.js';

function buildScannedGraph(repoPath, options = {}) {
  const depthProfile = resolveDepthProfile(options.depthMode || 'standard');
  const scan = scanRepository(repoPath, {
    includeTests: options.includeTests,
    maxFileSizeBytes: options.maxFileSizeBytes,
  });

  const knownFiles = new Set(scan.files.map((f) => f.relPath));
  const parsedFiles = scan.files.map((file) =>
    parseSourceFile(file, {
      knownFiles,
      packageJson: scan.packageJson,
    })
  );

  const enrichment =
    options.enrichment || (options.enrichPath ? readJsonSafe(path.resolve(options.enrichPath)) : null);

  const graph = buildArchitectureGraph({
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

  return { scan, parsedFiles, graph, depthProfile };
}

/**
 * Analyze a repository and generate canonical architecture graph + all visualizations in memory.
 * @param {string} repoPath
 * @param {object} [options]
 */
export function analyzeRepositoryArchitecture(repoPath, options = {}) {
  const { graph } = buildScannedGraph(repoPath, options);
  return renderAllFromGraph(graph, options);
}

/**
 * Render Mermaid, SVG, and interactive HTML from an already-constructed architecture graph.
 * @param {object} graph
 * @param {object} [options]
 */
export function renderAllFromGraph(graph, options = {}) {
  const mermaidArch = renderArchitectureMermaid(graph, { clustered: options.clustered });
  const mermaidDataFlow = renderDataFlowMermaid(graph);
  const svg = renderArchitectureSvg(graph, {
    mode: options.clustered === true ? 'clustered' : options.clustered === false ? 'full' : 'auto',
  });
  const html = renderInteractiveHtml(graph, {
    mermaidArch,
    mermaidDataFlow,
    qualityReport: options.qualityReport || null,
  });

  return {
    graph,
    mermaidArch,
    mermaidDataFlow,
    svg,
    html,
  };
}

/**
 * Run the deterministic + optional AI-contextual Code Quality & Risk Assessment Engine.
 * @param {string} repoPath
 * @param {object} [options]
 */
export function assessRepositoryQuality(repoPath, options = {}) {
  const { scan, parsedFiles, graph } = buildScannedGraph(repoPath, options);

  const codeQuality = assessCodeQuality(scan.files, parsedFiles);
  const architectureRisks = assessArchitectureRisks(graph, scan.files);
  const securityRisks = assessSecurityRisks(scan.files, scan.packageJson);
  const performanceRisks = assessPerformanceRisks(scan.files, graph);
  const maintainability = assessMaintainability({
    files: scan.files,
    parsedFiles,
    packageJson: scan.packageJson,
    repoMeta: scan.repoMeta,
  });
  const externalTools = runOptionalLocalTools(scan.rootDir, { runTools: options.runTools });

  const aiFindingsRaw =
    options.aiFindings ||
    (options.aiFindingsPath ? readJsonSafe(path.resolve(options.aiFindingsPath))?.findings || [] : []);

  const report = buildQualityAssessmentReport({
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

  const markdown = renderQualityMarkdownReport(report);
  const crossValidationMarkdown = renderCrossValidationMarkdown(report.traceability);
  return { report, markdown, crossValidationMarkdown, graph };
}

/**
 * Write quality assessment JSON, `QUALITY_AND_RISK_REPORT.md`, `evidence-traceability.json`,
 * and `CROSS_VALIDATION_REPORT.md` to disk.
 * @param {string} repoPath
 * @param {string} outDir
 * @param {object} [options]
 */
export function writeQualityAssessmentArtifacts(repoPath, outDir, options = {}) {
  const { report, markdown, crossValidationMarkdown, graph } = assessRepositoryQuality(repoPath, options);
  const absOut = path.resolve(outDir);
  fs.mkdirSync(absOut, { recursive: true });

  const jsonPath = path.join(absOut, 'quality-assessment.json');
  const markdownPath = path.join(absOut, 'QUALITY_AND_RISK_REPORT.md');
  const traceabilityJsonPath = path.join(absOut, 'evidence-traceability.json');
  const crossValidationPath = path.join(absOut, 'CROSS_VALIDATION_REPORT.md');

  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(markdownPath, markdown + '\n', 'utf8');
  fs.writeFileSync(traceabilityJsonPath, JSON.stringify(report.traceability, null, 2), 'utf8');
  fs.writeFileSync(crossValidationPath, crossValidationMarkdown + '\n', 'utf8');

  return {
    outDir: absOut,
    healthOverview: report.healthOverview,
    traceabilitySummary: report.traceability.summary,
    files: {
      jsonPath,
      markdownPath,
      traceabilityJsonPath,
      crossValidationPath,
    },
    graphSummary: graph.summary,
  };
}

/**
 * Cross-validate an existing repository's graph, quality findings, and/or external claims against live files.
 */
export function verifyRepositoryEvidence(repoPath, options = {}) {
  const absRoot = path.resolve(repoPath);
  const graph = options.graph || (options.graphPath ? readJsonSafe(path.resolve(options.graphPath)) : null);
  const quality = options.quality || (options.qualityPath ? readJsonSafe(path.resolve(options.qualityPath)) : null);
  const extraClaimsRaw =
    options.claims || (options.claimsPath ? readJsonSafe(path.resolve(options.claimsPath))?.findings || readJsonSafe(path.resolve(options.claimsPath))?.claims || [] : []);

  const normalizedExtra = (Array.isArray(extraClaimsRaw) ? extraClaimsRaw : []).map((c) => createFinding(c));
  const allFindings = [...(quality?.findings || []), ...normalizedExtra];

  const { validatedFindings, traceability } = crossValidateRepository({
    rootDir: absRoot,
    graph,
    findings: allFindings,
    repoMeta: graph?.repoMeta || null,
    refresh: Boolean(options.refresh),
  });

  const markdown = renderCrossValidationMarkdown(traceability);

  if (options.outDir) {
    const absOut = path.resolve(options.outDir);
    fs.mkdirSync(absOut, { recursive: true });
    const traceabilityPath = path.join(absOut, 'evidence-traceability.json');
    const reportPath = path.join(absOut, 'CROSS_VALIDATION_REPORT.md');
    fs.writeFileSync(traceabilityPath, JSON.stringify(traceability, null, 2), 'utf8');
    fs.writeFileSync(reportPath, markdown + '\n', 'utf8');
    if (options.refresh && quality && options.qualityPath) {
      const updatedQuality = { ...quality, findings: validatedFindings, traceability };
      fs.writeFileSync(path.resolve(options.qualityPath), JSON.stringify(updatedQuality, null, 2), 'utf8');
    }
    return {
      validatedFindings,
      traceability,
      markdown,
      files: { traceabilityPath, reportPath },
    };
  }

  return { validatedFindings, traceability, markdown };
}

/**
 * Build the complete Professional HTML Report Dashboard in memory from a repository path
 * or pre-computed Repo-Analyzer artifacts (`--from-dir` mode).
 */
export function buildDashboardReport(target, options = {}) {
  if (options.fromDir) {
    const dir = path.resolve(target);
    const graph = readJsonSafe(path.join(dir, 'architecture-graph.json')) || {};
    const qualityReport = readJsonSafe(path.join(dir, 'quality-assessment.json')) || null;
    const traceability = readJsonSafe(path.join(dir, 'evidence-traceability.json')) || qualityReport?.traceability || null;
    const mermaidArch = fs.existsSync(path.join(dir, 'diagrams', 'architecture.mmd'))
      ? fs.readFileSync(path.join(dir, 'diagrams', 'architecture.mmd'), 'utf8')
      : renderArchitectureMermaid(graph);
    const mermaidDataFlow = fs.existsSync(path.join(dir, 'diagrams', 'dataflow.mmd'))
      ? fs.readFileSync(path.join(dir, 'diagrams', 'dataflow.mmd'), 'utf8')
      : renderDataFlowMermaid(graph);
    const analysisReportMarkdown = fs.existsSync(path.join(dir, 'ANALYSIS_REPORT.md'))
      ? fs.readFileSync(path.join(dir, 'ANALYSIS_REPORT.md'), 'utf8')
      : fs.existsSync(path.join(dir, 'QUALITY_AND_RISK_REPORT.md'))
        ? fs.readFileSync(path.join(dir, 'QUALITY_AND_RISK_REPORT.md'), 'utf8')
        : '';

    const prevDashData = readJsonSafe(path.join(dir, 'dashboard-data.json'));
    const viewModel = buildDashboardViewModel({
      graph,
      qualityReport,
      traceability,
      mermaidArch,
      mermaidDataFlow,
      analysisReportMarkdown,
      files: Array.isArray(prevDashData?.assistantSnippets)
        ? prevDashData.assistantSnippets.map((s) => ({ relPath: s.file, lineCount: s.endLine, content: s.snippet }))
        : undefined,
      analysisDepth: options.analysisDepth,
    });
    const html = renderDashboardHtml(viewModel);
    return { viewModel, html };
  }

  const { scan, parsedFiles, graph } = buildScannedGraph(target, options);
  const mermaidArch = renderArchitectureMermaid(graph, { clustered: options.clustered });
  const mermaidDataFlow = renderDataFlowMermaid(graph);

  const codeQuality = assessCodeQuality(scan.files, parsedFiles);
  const architectureRisks = assessArchitectureRisks(graph, scan.files);
  const securityRisks = assessSecurityRisks(scan.files, scan.packageJson);
  const performanceRisks = assessPerformanceRisks(scan.files, graph);
  const maintainability = assessMaintainability({
    files: scan.files,
    parsedFiles,
    packageJson: scan.packageJson,
    repoMeta: scan.repoMeta,
  });
  const externalTools = runOptionalLocalTools(scan.rootDir, { runTools: options.runTools });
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

  const qualityMarkdown = renderQualityMarkdownReport(qualityReport);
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
    analysisDepth: options.analysisDepth,
  });
  const html = renderDashboardHtml(viewModel);
  return { viewModel, html };
}

/**
 * Write `DASHBOARD_REPORT.html` and `dashboard-data.json` to disk.
 */
export function writeDashboardArtifacts(target, outDir, options = {}) {
  const { viewModel, html } = buildDashboardReport(target, options);
  const absOut = path.resolve(outDir);
  fs.mkdirSync(absOut, { recursive: true });

  const dashboardPath = path.join(absOut, 'DASHBOARD_REPORT.html');
  const dashboardJsonPath = path.join(absOut, 'dashboard-data.json');
  fs.writeFileSync(dashboardPath, html, 'utf8');
  fs.writeFileSync(dashboardJsonPath, JSON.stringify(viewModel, null, 2), 'utf8');

  return {
    outDir: absOut,
    overview: viewModel.overview,
    files: {
      dashboardPath,
      dashboardJsonPath,
    },
  };
}

/**
 * Run the full end-to-end validated multi-agent analysis pipeline:
 * Scan -> Graph -> Quality/Risk -> Evidence Traceability -> Parallel Orchestration & Retries
 * -> Coverage & Consistency Validation -> Dashboard & Reports.
 */
export async function runValidatedAnalysis(repoPath, options = {}) {
  if (
    options.strategy ||
    options.cacheDir ||
    options.cacheStore ||
    options.forceFull ||
    options.targets ||
    options.ragEngine
  ) {
    return runIncrementalAnalysis(repoPath, options);
  }
  const depthProfile = resolveDepthProfile(options.depthMode || 'standard');
  const { scan, parsedFiles, graph } = buildScannedGraph(repoPath, { ...options, depthMode: depthProfile.id });

  const codeQuality = assessCodeQuality(scan.files, parsedFiles);
  const architectureRisks = assessArchitectureRisks(graph, scan.files);
  const securityRisks = assessSecurityRisks(scan.files, scan.packageJson);
  const performanceRisks = assessPerformanceRisks(scan.files, graph);
  const maintainability = assessMaintainability({
    files: scan.files,
    parsedFiles,
    packageJson: scan.packageJson,
    repoMeta: scan.repoMeta,
  });
  const externalTools = runOptionalLocalTools(scan.rootDir, { runTools: options.runTools });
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

  const orchestration = await runOrchestratedAnalysis({
    scan,
    graph,
    findings: qualityReport.findings,
    depthMode: depthProfile.id,
    concurrency: options.concurrency,
    maxRetries: options.maxRetries,
    timeoutMs: options.timeoutMs,
    worker: options.worker,
    modelInfo: options.modelInfo,
  });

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
    analysisDepth: `${depthProfile.label} (${orchestration.coverage.supportedCoveragePercentage}% supported files)`,
  });
  const dashboardHtml = renderDashboardHtml(viewModel);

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
  };
}

/**
 * Write all Repo-Analyzer artifacts (graph, diagrams, quality, traceability, coverage/validation, dashboard) to disk.
 */
export async function writeFullAnalysisArtifacts(repoPath, outDir, options = {}) {
  const absOut = path.resolve(outDir);
  const ownedRagEngine =
    !options.ragEngine && options.ragDir ? await createRagEngine({ storageDir: path.resolve(options.ragDir) }) : null;
  const ragEngine = options.ragEngine || ownedRagEngine;
  try {
    const res = await runValidatedAnalysis(repoPath, {
      ...options,
      outDir: absOut,
      ragEngine,
    });

    if (res.incremental?.executedStrategy === 'validation-only') {
      fs.mkdirSync(absOut, { recursive: true });
      const traceabilityJsonPath = path.join(absOut, 'evidence-traceability.json');
      const crossValidationPath = path.join(absOut, 'CROSS_VALIDATION_REPORT.md');
      const incrementalMdPath = path.join(absOut, 'INCREMENTAL_ANALYSIS_REPORT.md');
      const historyJsonPath = path.join(absOut, 'analysis-history.json');

      fs.writeFileSync(traceabilityJsonPath, JSON.stringify(res.qualityReport.traceability, null, 2), 'utf8');
      fs.writeFileSync(crossValidationPath, res.artifacts.crossValidationMarkdown + '\n', 'utf8');
      fs.writeFileSync(incrementalMdPath, renderIncrementalAnalysisMarkdown(res) + '\n', 'utf8');
      fs.writeFileSync(historyJsonPath, JSON.stringify(res.incremental.history || [], null, 2), 'utf8');

      return {
        outDir: absOut,
        strategy: 'validation-only',
        incremental: res.incremental,
        traceabilitySummary: res.qualityReport.traceability.summary,
        files: {
          traceabilityJsonPath,
          crossValidationPath,
          incrementalMdPath,
          historyJsonPath,
        },
      };
    }

    const vizFiles = persistRenderedBundle(
      {
        graph: res.graph,
        mermaidArch: res.artifacts.mermaidArch,
        mermaidDataFlow: res.artifacts.mermaidDataFlow,
        svg: res.artifacts.svg,
        html: res.artifacts.interactiveHtml,
      },
      absOut,
      { skipPng: options.skipPng }
    );

    const qualityJsonPath = path.join(absOut, 'quality-assessment.json');
    const qualityMdPath = path.join(absOut, 'QUALITY_AND_RISK_REPORT.md');
    const traceabilityJsonPath = path.join(absOut, 'evidence-traceability.json');
    const crossValidationPath = path.join(absOut, 'CROSS_VALIDATION_REPORT.md');
    const runSummaryPath = path.join(absOut, 'RUN_SUMMARY.json');
    const coverageMdPath = path.join(absOut, 'COVERAGE_AND_VALIDATION_REPORT.md');
    const dashboardPath = path.join(absOut, 'DASHBOARD_REPORT.html');
    const dashboardJsonPath = path.join(absOut, 'dashboard-data.json');

    fs.writeFileSync(qualityJsonPath, JSON.stringify(res.qualityReport, null, 2), 'utf8');
    fs.writeFileSync(qualityMdPath, res.artifacts.qualityMarkdown + '\n', 'utf8');
    fs.writeFileSync(traceabilityJsonPath, JSON.stringify(res.qualityReport.traceability, null, 2), 'utf8');
    fs.writeFileSync(crossValidationPath, res.artifacts.crossValidationMarkdown + '\n', 'utf8');
    fs.writeFileSync(runSummaryPath, JSON.stringify(res.orchestration, null, 2), 'utf8');
    fs.writeFileSync(coverageMdPath, res.artifacts.coverageValidationMarkdown + '\n', 'utf8');
    fs.writeFileSync(dashboardPath, res.artifacts.dashboardHtml, 'utf8');
    fs.writeFileSync(dashboardJsonPath, JSON.stringify(res.viewModel, null, 2), 'utf8');

    const extraFiles = {};
    if (res.incremental) {
      const incrementalMdPath = path.join(absOut, 'INCREMENTAL_ANALYSIS_REPORT.md');
      const historyJsonPath = path.join(absOut, 'analysis-history.json');
      fs.writeFileSync(
        incrementalMdPath,
        (res.artifacts.incrementalMarkdown || renderIncrementalAnalysisMarkdown(res)) + '\n',
        'utf8'
      );
      fs.writeFileSync(historyJsonPath, JSON.stringify(res.incremental.history || [], null, 2), 'utf8');
      extraFiles.incrementalMdPath = incrementalMdPath;
      extraFiles.historyJsonPath = historyJsonPath;
    }

    return {
      outDir: absOut,
      metadata: res.orchestration.metadata,
      coverage: res.orchestration.coverage,
      consistency: res.orchestration.consistency,
      incremental: res.incremental || null,
      observability: {
        completedTasks: res.orchestration.observability.completedTasks,
        failedTasksCount: res.orchestration.observability.failedTasksCount,
        retryCount: res.orchestration.observability.retryCount,
        durationMs: res.orchestration.observability.durationMs,
      },
      files: {
        ...vizFiles.files,
        qualityJsonPath,
        qualityMdPath,
        traceabilityJsonPath,
        crossValidationPath,
        runSummaryPath,
        coverageMdPath,
        dashboardPath,
        dashboardJsonPath,
        ...extraFiles,
      },
    };
  } finally {
    if (ownedRagEngine) ownedRagEngine.close();
  }
}

/**
 * Create a repository-aware Conversational Assistant (`ConversationManager`)
 * preloaded with one or more analyzed repositories.
 * @param {string|string[]} repoPaths
 * @param {object} [options]
 */
export function createRepositoryAssistant(repoPaths, options = {}) {
  const paths = Array.isArray(repoPaths) ? repoPaths : [repoPaths];
  const manager = new ConversationManager({
    providerConfig: options.providerConfig,
    privacyPolicy: options.privacyPolicy,
    ragEngine: options.ragEngine || null,
  });

  let primaryDashboardHtml = null;

  for (const rp of paths) {
    const { scan, parsedFiles, graph } = buildScannedGraph(rp, options);
    const codeQuality = assessCodeQuality(scan.files, parsedFiles);
    const architectureRisks = assessArchitectureRisks(graph, scan.files);
    const securityRisks = assessSecurityRisks(scan.files, scan.packageJson);
    const performanceRisks = assessPerformanceRisks(scan.files, graph);
    const maintainability = assessMaintainability({
      files: scan.files,
      parsedFiles,
      packageJson: scan.packageJson,
      repoMeta: scan.repoMeta,
    });
    const externalTools = runOptionalLocalTools(scan.rootDir, { runTools: options.runTools });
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
    });

    const repoId = scan.repoName || path.basename(scan.rootDir);
    manager.registerRepository(repoId, { scan, parsedFiles, graph, qualityReport });

    if (!primaryDashboardHtml) {
      const mermaidArch = renderArchitectureMermaid(graph, { clustered: options.clustered });
      const mermaidDataFlow = renderDataFlowMermaid(graph);
      const vm = buildDashboardViewModel({
        graph,
        qualityReport,
        traceability: qualityReport.traceability,
        mermaidArch,
        mermaidDataFlow,
        qualityMarkdown: renderQualityMarkdownReport(qualityReport),
        packageJson: scan.packageJson,
        repoMeta: scan.repoMeta,
        files: scan.files,
      });
      primaryDashboardHtml = renderDashboardHtml(vm);
    }
  }

  return { manager, primaryDashboardHtml };
}

/**
 * Compare two repositories (local paths, pre-analyzed $WORK_DIR bundles, or Git URLs)
 * and return the structured comparison model, comparative reasoning, Markdown, and HTML dashboard.
 */
export async function compareRepositories(repoA, repoB, options = {}) {
  const [bundleA, bundleB] = await Promise.all([
    loadOrAnalyzeRepository(repoA, {
      label: options.labelA,
      depthMode: options.depthMode,
      includeTests: options.includeTests,
      cacheDir: options.cacheDir,
      allowClone: options.allowClone,
      clustered: options.clustered,
      preferPrecomputed: options.preferPrecomputed,
      runAnalysisFn: (rp, opts) => runValidatedAnalysis(rp, opts),
    }),
    loadOrAnalyzeRepository(repoB, {
      label: options.labelB,
      depthMode: options.depthMode,
      includeTests: options.includeTests,
      cacheDir: options.cacheDir,
      allowClone: options.allowClone,
      clustered: options.clustered,
      preferPrecomputed: options.preferPrecomputed,
      runAnalysisFn: (rp, opts) => runValidatedAnalysis(rp, opts),
    }),
  ]);

  const model = buildComparisonModel(bundleA, bundleB, { dimensions: options.dimensions });
  const reasoning = await generateComparativeReasoning(model, { provider: options.provider });
  const markdown = renderComparisonMarkdown(model, reasoning);
  const dashboardHtml = renderComparisonDashboardHtml(model, reasoning, markdown);

  return {
    model,
    reasoning,
    markdown,
    dashboardHtml,
  };
}

/**
 * Persist comparison outputs (`COMPARISON_REPORT.md`, `comparison-report.json`, `COMPARISON_DASHBOARD.html`) to disk.
 */
export async function writeComparisonArtifacts(repoA, repoB, outDir, options = {}) {
  const { model, reasoning, markdown, dashboardHtml } = await compareRepositories(repoA, repoB, options);
  const absOut = path.resolve(outDir);
  fs.mkdirSync(absOut, { recursive: true });

  const jsonPath = path.join(absOut, 'comparison-report.json');
  const markdownPath = path.join(absOut, 'COMPARISON_REPORT.md');
  const dashboardPath = path.join(absOut, 'COMPARISON_DASHBOARD.html');

  fs.writeFileSync(jsonPath, JSON.stringify({ model, reasoning }, null, 2), 'utf8');
  fs.writeFileSync(markdownPath, markdown + '\n', 'utf8');
  fs.writeFileSync(dashboardPath, dashboardHtml, 'utf8');

  return {
    outDir: absOut,
    fairness: model.fairness,
    repoA: { name: model.repoA.repoName, sourceType: model.repoA.sourceType, cacheHit: model.repoA.cacheHit },
    repoB: { name: model.repoB.repoName, sourceType: model.repoB.sourceType, cacheHit: model.repoB.cacheHit },
    files: {
      jsonPath,
      markdownPath,
      dashboardPath,
    },
  };
}

/**
 * Write architecture graph JSON, Mermaid diagrams, SVG, optional PNG, and interactive HTML to disk.
 * @param {string} repoPath
 * @param {string} outDir
 * @param {object} [options]
 */
export function writeVisualizationArtifacts(repoPath, outDir, options = {}) {
  const bundle = analyzeRepositoryArchitecture(repoPath, options);
  return persistRenderedBundle(bundle, outDir, options);
}

/**
 * Persist an already-rendered visualization bundle to disk.
 * @param {object} bundle
 * @param {string} outDir
 * @param {object} [options]
 */
export function persistRenderedBundle(bundle, outDir, options = {}) {
  const absOut = path.resolve(outDir);
  const diagramsDir = path.join(absOut, 'diagrams');
  fs.mkdirSync(diagramsDir, { recursive: true });

  const graphJsonPath = path.join(absOut, 'architecture-graph.json');
  const mermaidArchPath = path.join(diagramsDir, 'architecture.mmd');
  const mermaidDataFlowPath = path.join(diagramsDir, 'dataflow.mmd');
  const svgPath = path.join(diagramsDir, 'architecture.svg');
  const htmlPath = path.join(absOut, 'ARCHITECTURE_INTERACTIVE.html');
  const pngPath = path.join(diagramsDir, 'architecture.png');

  fs.writeFileSync(graphJsonPath, JSON.stringify(bundle.graph, null, 2), 'utf8');
  fs.writeFileSync(mermaidArchPath, bundle.mermaidArch + '\n', 'utf8');
  fs.writeFileSync(mermaidDataFlowPath, bundle.mermaidDataFlow + '\n', 'utf8');
  fs.writeFileSync(svgPath, bundle.svg + '\n', 'utf8');
  fs.writeFileSync(htmlPath, bundle.html, 'utf8');

  const pngResult = options.skipPng
    ? { exported: false, method: null, pngPath: null, message: 'PNG export skipped via --no-png.' }
    : exportPngWithFallback({ svgPath, pngPath });

  return {
    outDir: absOut,
    summary: bundle.graph.summary,
    files: {
      graphJsonPath,
      mermaidArchPath,
      mermaidDataFlowPath,
      svgPath,
      htmlPath,
      pngPath: pngResult.exported ? pngResult.pngPath : null,
    },
    pngResult,
  };
}

export {
  scanRepository,
  parseSourceFile,
  buildArchitectureGraph,
  analyzeGraphMetrics,
  extractDataFlows,
  renderArchitectureMermaid,
  renderDataFlowMermaid,
  renderArchitectureSvg,
  renderInteractiveHtml,
  exportPngWithFallback,
  createEvidenceRecord,
  enrichEvidenceList,
  classifyFindingEvidence,
  validateEvidenceItem,
  validateFinding,
  crossValidateRepository,
  renderCrossValidationMarkdown,
  buildDashboardViewModel,
  renderDashboardHtml,
  DEPTH_PROFILES,
  resolveDepthProfile,
  computeAnalysisCoverage,
  REQUIRED_AGENT_FIELDS,
  validateAgentOutput,
  checkCrossAgentConsistency,
  createAnalysisPlan,
  defaultModuleWorker,
  runOrchestratedAnalysis,
  renderCoverageAndValidationMarkdown,
  evaluateBenchmarkCase,
  runBenchmarkSuite,
  INTENTS,
  extractKeywords,
  parseQueryIntent,
  DEFAULT_PRIVACY_POLICY,
  sanitizeUntrustedCode,
  enforcePrivacyPolicy,
  createRepositoryContextIndex,
  retrieveRepositoryContext,
  buildRepositoryContextPrompt,
  generateAssistantResponse,
  validateAssistantAnswer,
  ConversationManager,
  startChatServer,
  DEFAULT_LOCAL_DIMS,
  tokenizeCodeText,
  computeLocalEmbedding,
  cosineSimilarity,
  createEmbeddingProvider,
  detectLanguage,
  isSecretOrExcludedFile,
  extractFileStructures,
  ingestRepositoryCode,
  hashChunkText,
  chunkRepositoryFiles,
  INDEX_SCHEMA_VERSION,
  RagIndexManager,
  createRagEngine,
  hybridSearch,
  expandRetrievedContext,
  evaluateRetrievalQuality,
  loadOrAnalyzeRepository,
  COMPARISON_DIMENSIONS,
  buildComparisonModel,
  generateComparativeReasoning,
  renderComparisonMarkdown,
  renderComparisonDashboardHtml,
  ANALYZER_VERSION,
  DEFAULT_PROMPT_VERSION,
  computeRepoKey,
  IncrementalCacheStore,
  MANIFEST_FILES,
  CONFIG_FILES,
  computeConfigAndManifestFingerprint,
  detectGitChanges,
  detectRepositoryChanges,
  buildModuleContextHash,
  analyzeChangeImpact,
  selectTargetedModules,
  ANALYSIS_STRATEGIES,
  renderIncrementalAnalysisMarkdown,
  runIncrementalAnalysis,
  CONFIDENCE_CATEGORIES,
  RELIABILITY_VERIFICATION_STATUSES,
  CONFIDENCE_METHODOLOGY,
  evaluateFindingConfidence,
  detectHallucinations,
  buildRepositoryReliabilityOverview,
  FEEDBACK_VERDICTS,
  DeveloperFeedbackStore,
  evaluateConfidenceBenchmark,
};
