/**
 * Compute systematic file and module coverage accounting.
 * Guarantees we never claim complete repository coverage when any files were skipped,
 * unsupported, ignored, or failed to analyze.
 *
 * @param {{
 *   scan: object,
 *   graph: object,
 *   agentOutputs?: Array<object>,
 *   failedTasks?: Array<{ moduleId: string, error: string }>,
 *   depthProfile?: object
 * }} input
 */
export function computeAnalysisCoverage(input) {
  const { scan, graph, agentOutputs = [], failedTasks = [], depthProfile = null } = input;
  const raw = scan?.coverageRaw || {};

  const discoveredFiles = raw.totalDiscoveredFiles ?? scan?.files?.length ?? 0;
  const supportedFiles = raw.supportedFilesCount ?? scan?.files?.length ?? 0;
  const unsupportedFilesList = raw.unsupportedFiles || [];
  const ignoredEntriesList = raw.ignoredEntries || [];
  const scanFailedList = raw.failedFiles || [];
  const skippedList = raw.skippedFiles || scan?.skipped || [];

  const failedModuleIds = new Set(failedTasks.map((t) => t.moduleId));
  const internalNodes = (graph?.nodes || []).filter((n) => !n.external);
  const identifiedModules = internalNodes.length;

  const analyzedFileSet = new Set();
  for (const f of scan?.files || []) {
    if (!failedModuleIds.has(f.relPath)) {
      analyzedFileSet.add(f.relPath);
    }
  }

  // Track analyzed modules (either via agent output success or deterministic fallback if not failed)
  const agentSuccessIds = new Set(
    agentOutputs.filter((a) => a.status === 'completed' || a.status === 'recovered').map((a) => a.moduleId)
  );
  const analyzedModulesCount =
    agentOutputs.length > 0
      ? internalNodes.filter((n) => agentSuccessIds.has(n.id) || !failedModuleIds.has(n.id)).length
      : internalNodes.filter((n) => !failedModuleIds.has(n.id)).length;

  const combinedFailedFiles = [
    ...scanFailedList,
    ...failedTasks.map((t) => ({ relPath: t.moduleId, reason: `agent-task-failure: ${t.error}` })),
  ];

  const unsupportedCount = unsupportedFilesList.length;
  const ignoredCount = ignoredEntriesList.length;
  const skippedCount = skippedList.length;
  const analyzedFilesCount = analyzedFileSet.size;
  const failedFilesCount = combinedFailedFiles.length;
  const unresolvedDependenciesCount = (graph?.unresolvedReferences || []).length;

  const supportedCoveragePct = supportedFiles > 0 ? Math.round((analyzedFilesCount / supportedFiles) * 1000) / 10 : 0;
  const totalDiscoveredCoveragePct =
    discoveredFiles > 0 ? Math.round((analyzedFilesCount / discoveredFiles) * 1000) / 10 : 0;

  const exclusions = [];
  if (skippedCount > 0) {
    const byReason = {};
    for (const s of skippedList) byReason[s.reason] = (byReason[s.reason] || 0) + 1;
    exclusions.push({ category: 'skipped', count: skippedCount, breakdown: byReason, samples: skippedList.slice(0, 10) });
  }
  if (unsupportedCount > 0) {
    const byExt = {};
    for (const u of unsupportedFilesList) byExt[u.ext] = (byExt[u.ext] || 0) + 1;
    exclusions.push({
      category: 'unsupported',
      count: unsupportedCount,
      breakdown: byExt,
      samples: unsupportedFilesList.slice(0, 10),
    });
  }
  if (ignoredCount > 0) {
    exclusions.push({
      category: 'ignored-directories',
      count: ignoredCount,
      samples: ignoredEntriesList.slice(0, 10),
    });
  }
  if (failedFilesCount > 0) {
    exclusions.push({
      category: 'failed',
      count: failedFilesCount,
      samples: combinedFailedFiles.slice(0, 10),
    });
  }

  // Strictly false unless every discovered file was supported, read, and analyzed without skips/failures
  const isCompleteRepositoryCoverage =
    discoveredFiles > 0 &&
    analyzedFilesCount === discoveredFiles &&
    unsupportedCount === 0 &&
    ignoredCount === 0 &&
    skippedCount === 0 &&
    failedFilesCount === 0;

  const coverageClaimStatement = isCompleteRepositoryCoverage
    ? `Complete repository coverage achieved (${analyzedFilesCount}/${discoveredFiles} discovered files analyzed).`
    : `Partial repository coverage (${analyzedFilesCount}/${supportedFiles} supported files; ${analyzedFilesCount}/${discoveredFiles} total discovered files). Exclusions: ${skippedCount} skipped, ${unsupportedCount} unsupported, ${ignoredCount} ignored directory entry(ies), ${failedFilesCount} failed.`;

  return {
    totalDiscoveredFiles: discoveredFiles,
    supportedFiles,
    unsupportedFiles: unsupportedCount,
    ignoredFiles: ignoredCount,
    analyzedFiles: analyzedFilesCount,
    failedFiles: failedFilesCount,
    skippedFiles: skippedCount,
    identifiedModules,
    analyzedModules: analyzedModulesCount,
    unresolvedDependencies: unresolvedDependenciesCount,
    supportedCoveragePercentage: supportedCoveragePct,
    totalDiscoveredCoveragePercentage: totalDiscoveredCoveragePct,
    depthMode: depthProfile?.id || 'standard',
    targetCoreCoverage: depthProfile?.coreCoverageTarget ?? 60,
    meetsTargetSupportedCoverage: supportedCoveragePct >= (depthProfile?.coreCoverageTarget ?? 60),
    isCompleteRepositoryCoverage,
    coverageClaimStatement,
    exclusions,
    unresolvedDependencyDetails: graph?.unresolvedReferences || [],
  };
}
