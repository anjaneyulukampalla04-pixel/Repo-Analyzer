import { runOrchestratedAnalysis } from '../orchestrator/runner.js';

function computeSetMetrics(predictedSet, expectedSet) {
  if (expectedSet.size === 0 && predictedSet.size === 0) {
    return { precision: 1, recall: 1, f1: 1, truePositives: 0, falsePositives: 0, falseNegatives: 0 };
  }
  let tp = 0;
  for (const item of predictedSet) {
    if (expectedSet.has(item)) tp += 1;
  }
  const fp = predictedSet.size - tp;
  const fn = expectedSet.size - tp;
  const precision = predictedSet.size > 0 ? tp / predictedSet.size : 0;
  const recall = expectedSet.size > 0 ? tp / expectedSet.size : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    precision: Number(precision.toFixed(3)),
    recall: Number(recall.toFixed(3)),
    f1: Number(f1.toFixed(3)),
    truePositives: tp,
    falsePositives: fp,
    falseNegatives: fn,
  };
}

/**
 * Evaluate a single repository against a ground-truth specification.
 * Computes measured accuracy metrics rather than fabricated percentages.
 *
 * @param {object} spec
 * @param {(repoPath: string, options?: object) => { scan: object, graph: object, report: object }} analyzeFn
 */
export async function evaluateBenchmarkCase(spec, analyzeFn) {
  const { scan, graph, report } = analyzeFn(spec.repoPath, { depthMode: spec.depthMode || 'standard' });
  const run = await runOrchestratedAnalysis({
    scan,
    graph,
    findings: report.findings,
    depthMode: spec.depthMode || 'standard',
    worker: spec.worker || null,
    maxRetries: spec.maxRetries ?? 2,
    timeoutMs: spec.timeoutMs ?? 3000,
  });

  const predictedModules = new Set(graph.nodes.filter((n) => !n.external).map((n) => n.id));
  const expectedModules = new Set(spec.expectedModules || []);
  const moduleMetrics = computeSetMetrics(predictedModules, expectedModules);

  const predictedEdges = new Set(graph.edges.map((e) => `${e.source}->${e.target}`));
  const expectedEdges = new Set(spec.expectedEdges || []);
  const dependencyMetrics = computeSetMetrics(predictedEdges, expectedEdges);

  // Finding completeness & precision against expected rule IDs / title substrings
  const expectedFindingTokens = spec.expectedFindings || [];
  const findings = report.findings || [];
  let matchedFindings = 0;
  for (const token of expectedFindingTokens) {
    if (
      findings.some(
        (f) =>
          f.title.toLowerCase().includes(token.toLowerCase()) ||
          (f.evidence || []).some((e) => String(e.rule || '').toLowerCase() === token.toLowerCase())
      )
    ) {
      matchedFindings += 1;
    }
  }
  const findingCompleteness =
    expectedFindingTokens.length > 0 ? Number((matchedFindings / expectedFindingTokens.length).toFixed(3)) : 1;

  // Finding precision against forbidden false positives if provided
  const forbiddenTokens = spec.forbiddenFindings || [];
  let falsePositiveHits = 0;
  for (const token of forbiddenTokens) {
    if (findings.some((f) => f.title.toLowerCase().includes(token.toLowerCase()))) {
      falsePositiveHits += 1;
    }
  }
  const findingPrecision =
    findings.length > 0
      ? Number(((findings.length - falsePositiveHits) / findings.length).toFixed(3))
      : falsePositiveHits === 0
        ? 1
        : 0;

  const evSummary = report.traceability?.summary || { totalFindings: 0, validationFailuresCount: 0, unsupportedClaimsCount: 0 };
  const validFindings = evSummary.totalFindings - evSummary.unsupportedClaimsCount;
  const evidenceValidityRate =
    evSummary.totalFindings > 0 ? Number((validFindings / evSummary.totalFindings).toFixed(3)) : 1;

  const expectedCycles = spec.expectedCycles;
  const cycleMatch = expectedCycles === undefined ? true : (graph.cycles?.length || 0) === expectedCycles;

  return {
    name: spec.name,
    archetype: spec.archetype,
    moduleAccuracy: moduleMetrics,
    dependencyAccuracy: dependencyMetrics,
    cycleDetectionPass: cycleMatch,
    fileCoveragePercent: run.coverage.supportedCoveragePercentage,
    findingPrecision,
    findingCompleteness,
    evidenceValidityRate,
    analysisConsistent: run.consistency.consistent,
    failureRecovery: {
      failedTasks: run.observability.failedTasksCount,
      recoveredModules: run.observability.agentStatuses.filter((s) => s.status === 'failed_recovered').length,
      retriesUsed: run.observability.retryCount,
    },
    durationMs: run.metadata.durationMs,
  };
}

/**
 * Run a full array of benchmark specifications and aggregate measured results.
 */
export async function runBenchmarkSuite(specs, analyzeFn) {
  const results = [];
  for (const spec of specs) {
    results.push(await evaluateBenchmarkCase(spec, analyzeFn));
  }

  const avg = (arr) => (arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(3)) : 0);

  return {
    schemaVersion: '1.0.0',
    executedAt: new Date().toISOString(),
    benchmarkCount: results.length,
    methodology: 'Measured directly against manually verified ground-truth fixture repositories.',
    aggregate: {
      meanModuleF1: avg(results.map((r) => r.moduleAccuracy.f1)),
      meanDependencyF1: avg(results.map((r) => r.dependencyAccuracy.f1)),
      meanFileCoveragePercent: avg(results.map((r) => r.fileCoveragePercent)),
      meanFindingPrecision: avg(results.map((r) => r.findingPrecision)),
      meanFindingCompleteness: avg(results.map((r) => r.findingCompleteness)),
      meanEvidenceValidityRate: avg(results.map((r) => r.evidenceValidityRate)),
      cycleDetectionPassRate: avg(results.map((r) => (r.cycleDetectionPass ? 1 : 0))),
      consistencyRate: avg(results.map((r) => (r.analysisConsistent ? 1 : 0))),
    },
    cases: results,
  };
}
