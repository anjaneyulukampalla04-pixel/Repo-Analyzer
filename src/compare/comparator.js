export const COMPARISON_DIMENSIONS = [
  'architecture',
  'techStack',
  'modules',
  'dependencies',
  'codeQuality',
  'security',
  'performance',
  'maintainability',
];

function inferArchitecturalStyle(graph, viewModel) {
  const nodes = graph?.nodes || [];
  const kinds = new Set(nodes.map((n) => n.kind));
  const clusters = graph?.clusters || [];
  const hasFrontend = kinds.has('component') || nodes.some((n) => /frontend|client|ui|views/i.test(n.id));
  const hasBackend = kinds.has('controller') || kinds.has('database');
  const serviceClusters = clusters.filter((c) => /^services\//i.test(c.id));

  if (serviceClusters.length >= 2) return 'Multi-Service / Microservice-Oriented';
  if (hasFrontend && hasBackend) return 'Full-Stack Application (Frontend + Backend)';
  if (kinds.has('controller') && kinds.has('service') && (kinds.has('model') || kinds.has('database'))) {
    return 'Layered Monolith (Controller -> Service -> Model/DB)';
  }
  if (kinds.has('entrypoint') && kinds.has('service')) return 'Modular Service / CLI Pipeline';
  if ((viewModel?.overview?.languages?.length || 0) >= 2) return 'Multi-Language Polyglot Architecture';
  return 'Modular Library / Application';
}

function summarizeRepoSnapshot(bundle) {
  const graph = bundle.graph || {};
  const nodes = graph.nodes || [];
  const edges = graph.edges || [];
  const internalNodes = nodes.filter((n) => !n.external);
  const externalNodes = nodes.filter((n) => n.external);
  const layers = Array.from(new Set(nodes.map((n) => n.layer).filter(Boolean)));
  const patterns = Array.from(new Set(nodes.flatMap((n) => n.patterns || [])));
  const vm = bundle.viewModel || {};
  const ho = bundle.qualityReport?.healthOverview || null;
  const cov = bundle.coverage || {};

  return {
    repoName: bundle.repoName,
    target: bundle.target,
    sourceType: bundle.sourceType,
    cacheHit: Boolean(bundle.cacheHit),
    revision: bundle.revision,
    architecturalStyle: inferArchitecturalStyle(graph, vm),
    languages: vm.overview?.languages || [],
    frameworks: vm.overview?.frameworks || [],
    layers,
    patterns,
    totalNodes: nodes.length,
    internalModulesCount: internalNodes.length,
    externalIntegrations: externalNodes.map((n) => ({ id: n.id, label: n.label, kind: n.kind })),
    directEdgesCount: edges.length,
    indirectEdgesCount: (graph.indirectEdges || []).length,
    cyclesCount: (graph.cycles || []).length,
    highlyCoupledCount: graph.summary?.highlyCoupledCount || 0,
    dataFlowsCount: (graph.dataFlows || []).length,
    totalLoc: internalNodes.reduce((sum, n) => sum + (n.loc || 0), 0),
    coverage: cov,
    healthAvailable: Boolean(ho),
    healthIndex: ho?.deterministicOverallIndex ?? null,
    findingsByCategory: ho?.categoryHealth || null,
    findingsBySeverity: ho?.bySeverity || null,
    indicators: ho?.indicators || null,
    findings: bundle.qualityReport?.findings || [],
    reliabilityOverview: bundle.qualityReport?.traceability?.reliabilityOverview || bundle.qualityReport?.healthOverview?.reliabilityOverview || null,
  };
}

function normalizeModuleName(id) {
  const base = id.split('/').pop().replace(/\.[^.]+$/, '').toLowerCase();
  return base.replace(/(controller|service|model|client|handler|repo|repository|route|router)$/i, '') || base;
}

function compareModules(bundleA, bundleB) {
  const nodesA = (bundleA.graph?.nodes || []).filter((n) => !n.external);
  const nodesB = (bundleB.graph?.nodes || []).filter((n) => !n.external);

  const mapB = new Map();
  for (const nb of nodesB) {
    const key = `${nb.kind}:${normalizeModuleName(nb.id)}`;
    if (!mapB.has(key)) mapB.set(key, []);
    mapB.get(key).push(nb);
  }

  const sharedMatches = [];
  const onlyInA = [];
  const matchedBIds = new Set();

  for (const na of nodesA) {
    const key = `${na.kind}:${normalizeModuleName(na.id)}`;
    const candidates = (mapB.get(key) || []).filter((nb) => !matchedBIds.has(nb.id));
    if (candidates.length > 0) {
      const nb = candidates[0];
      matchedBIds.add(nb.id);
      sharedMatches.push({
        role: na.kind,
        moduleA: { id: na.id, label: na.label, loc: na.loc, evidence: na.evidence?.[0] || null },
        moduleB: { id: nb.id, label: nb.label, loc: nb.loc, evidence: nb.evidence?.[0] || null },
      });
    } else {
      onlyInA.push({ id: na.id, label: na.label, kind: na.kind, layer: na.layer, evidence: na.evidence?.[0] || null });
    }
  }

  const onlyInB = nodesB
    .filter((nb) => !matchedBIds.has(nb.id))
    .map((nb) => ({ id: nb.id, label: nb.label, kind: nb.kind, layer: nb.layer, evidence: nb.evidence?.[0] || null }));

  return {
    sharedEquivalentModules: sharedMatches,
    onlyInA,
    onlyInB,
    missingInBCount: onlyInA.length,
    missingInACount: onlyInB.length,
  };
}

function compareDependenciesAndTech(bundleA, bundleB, snapA, snapB) {
  const depsA = { ...(bundleA.packageJson?.dependencies || {}), ...(bundleA.packageJson?.devDependencies || {}) };
  const depsB = { ...(bundleB.packageJson?.dependencies || {}), ...(bundleB.packageJson?.devDependencies || {}) };
  const allPkgNames = Array.from(new Set([...Object.keys(depsA), ...Object.keys(depsB)])).sort();

  const packageComparison = allPkgNames.map((name) => {
    const vA = depsA[name] || null;
    const vB = depsB[name] || null;
    return {
      name,
      versionA: vA,
      versionB: vB,
      status: vA && vB ? (vA === vB ? 'identical' : 'version-diff') : vA ? 'only-in-A' : 'only-in-B',
    };
  });

  const langsA = new Set(snapA.languages.map((l) => l.name));
  const langsB = new Set(snapB.languages.map((l) => l.name));
  const fwA = new Set(snapA.frameworks);
  const fwB = new Set(snapB.frameworks);
  const extA = new Set(snapA.externalIntegrations.map((e) => e.label));
  const extB = new Set(snapB.externalIntegrations.map((e) => e.label));

  return {
    languages: {
      shared: [...langsA].filter((x) => langsB.has(x)),
      onlyInA: [...langsA].filter((x) => !langsB.has(x)),
      onlyInB: [...langsB].filter((x) => !langsA.has(x)),
    },
    frameworksAndIntegrations: {
      shared: [...new Set([...fwA, ...extA])].filter((x) => fwB.has(x) || extB.has(x)),
      onlyInA: [...new Set([...fwA, ...extA])].filter((x) => !fwB.has(x) && !extB.has(x)),
      onlyInB: [...new Set([...fwB, ...extB])].filter((x) => !fwA.has(x) && !extA.has(x)),
    },
    packageDependencies: packageComparison,
  };
}

function evaluateFairness(snapA, snapB) {
  const warnings = [];
  const nonComparableMetrics = [];

  if (!snapA.healthAvailable || !snapB.healthAvailable) {
    warnings.push('Quality & risk assessment data is missing for one or both repositories; quality/security metrics are not fairly comparable.');
    nonComparableMetrics.push('deterministicOverallIndex', 'codeQuality', 'security', 'performance');
  }
  if (snapA.coverage?.isEstimatedFromGraphOnly || snapB.coverage?.isEstimatedFromGraphOnly) {
    warnings.push('Coverage ledger for one or both repositories was estimated from pre-existing graph artifacts rather than a full live file scan.');
  }

  const covA = snapA.coverage?.supportedCoveragePercentage ?? 0;
  const covB = snapB.coverage?.supportedCoveragePercentage ?? 0;
  const coverageGap = Math.abs(covA - covB);
  const unequalCoverage = coverageGap > 15;
  if (unequalCoverage) {
    warnings.push(
      `Unequal file coverage detected (${snapA.repoName}: ${covA}% vs ${snapB.repoName}: ${covB}%, gap ${coverageGap.toFixed(
        1
      )}%). Raw finding counts should not be interpreted as equal-scope comparisons.`
    );
  }

  const langsA = new Set(snapA.languages.map((l) => l.name));
  const langsB = new Set(snapB.languages.map((l) => l.name));
  const differentLanguages = [...langsA].every((l) => !langsB.has(l)) && langsA.size > 0 && langsB.size > 0;
  if (differentLanguages) {
    warnings.push('Repositories use disjoint primary programming languages; language-specific static rules may have asymmetric coverage.');
  }

  return {
    comparable: !unequalCoverage && snapA.healthAvailable && snapB.healthAvailable,
    unequalCoverage,
    coverageGapPercent: Number(coverageGap.toFixed(1)),
    differentLanguages,
    nonComparableMetrics,
    warnings,
  };
}

function buildComparisonClaims({ snapA, snapB, archDiff, techDiff, moduleDiff, fairness }) {
  const claims = [];

  claims.push({
    dimension: 'architecture',
    title: 'Architectural Style & Layering',
    summary: `${snapA.repoName} uses "${snapA.architecturalStyle}" across ${snapA.layers.length} layer(s), whereas ${snapB.repoName} uses "${snapB.architecturalStyle}" across ${snapB.layers.length} layer(s).`,
    evidenceA: (snapA.layers || []).length ? [{ repo: snapA.repoName, note: `Layers: ${snapA.layers.join(', ')}` }] : [],
    evidenceB: (snapB.layers || []).length ? [{ repo: snapB.repoName, note: `Layers: ${snapB.layers.join(', ')}` }] : [],
    methodology: 'Derived from classified graph node kinds, cluster layout, and layer assignments.',
    verificationStatus: 'Validated',
    confidenceCategory: snapA.layers.length && snapB.layers.length ? 'Inferred Architectural Observation' : 'Insufficient Evidence',
    confidenceScore: snapA.layers.length && snapB.layers.length ? 0.68 : null,
  });

  if (snapA.cyclesCount !== snapB.cyclesCount || snapA.cyclesCount > 0) {
    claims.push({
      dimension: 'architecture',
      title: 'Circular Dependency Hygiene',
      summary: `${snapA.repoName} has ${snapA.cyclesCount} circular dependency cycle(s) vs. ${snapB.cyclesCount} in ${snapB.repoName}.`,
      evidenceA: [{ repo: snapA.repoName, note: `Tarjan SCC cycle count: ${snapA.cyclesCount}` }],
      evidenceB: [{ repo: snapB.repoName, note: `Tarjan SCC cycle count: ${snapB.cyclesCount}` }],
      methodology: 'Exact Tarjan Strongly Connected Components over parsed static imports.',
      verificationStatus: 'Validated',
      confidenceCategory: 'Strongly Supported',
      confidenceScore: 0.92,
    });
  }

  claims.push({
    dimension: 'techStack',
    title: 'Language & Framework Alignment',
    summary:
      techDiff.languages.shared.length > 0
        ? `Shared language(s): ${techDiff.languages.shared.join(', ')}. Unique integrations: ${
            techDiff.frameworksAndIntegrations.onlyInA.join(', ') || 'none'
          } (A) vs. ${techDiff.frameworksAndIntegrations.onlyInB.join(', ') || 'none'} (B).`
        : `Disjoint primary languages: ${snapA.languages.map((l) => l.name).join(', ') || 'N/A'} (A) vs. ${
            snapB.languages.map((l) => l.name).join(', ') || 'N/A'
          } (B).`,
    evidenceA: snapA.languages.map((l) => ({ repo: snapA.repoName, note: `${l.name}: ${l.fileCount} files` })),
    evidenceB: snapB.languages.map((l) => ({ repo: snapB.repoName, note: `${l.name}: ${l.fileCount} files` })),
    methodology: 'Detected from file extensions, package manifests, and external SDK imports.',
    verificationStatus: 'Validated',
    confidenceCategory: snapA.languages.length && snapB.languages.length ? 'Strongly Supported' : 'Partially Supported',
    confidenceScore: snapA.languages.length && snapB.languages.length ? 0.9 : 0.65,
  });

  claims.push({
    dimension: 'modules',
    title: 'Module Structure & Missing Equivalents',
    summary: `Found ${moduleDiff.sharedEquivalentModules.length} structurally equivalent module pair(s), ${moduleDiff.onlyInA.length} module(s) unique to ${snapA.repoName}, and ${moduleDiff.onlyInB.length} unique to ${snapB.repoName}.`,
    evidenceA: moduleDiff.onlyInA.slice(0, 4).map((m) => ({ repo: snapA.repoName, file: m.id, line: m.evidence?.startLine || 1 })),
    evidenceB: moduleDiff.onlyInB.slice(0, 4).map((m) => ({ repo: snapB.repoName, file: m.id, line: m.evidence?.startLine || 1 })),
    methodology: 'Normalized module role & name matching across non-external graph nodes.',
    verificationStatus: 'Validated',
    confidenceCategory: 'Strongly Supported',
    confidenceScore: 0.85,
  });

  if (snapA.healthAvailable && snapB.healthAvailable) {
    const secA = snapA.findings.filter((f) => f.category === 'Security');
    const secB = snapB.findings.filter((f) => f.category === 'Security');
    const perfA = snapA.findings.filter((f) => f.category === 'Performance');
    const perfB = snapB.findings.filter((f) => f.category === 'Performance');

    claims.push({
      dimension: 'security',
      title: 'Observed Security & Performance Findings',
      summary: `${snapA.repoName}: ${secA.length} security / ${perfA.length} performance finding(s). ${snapB.repoName}: ${secB.length} security / ${perfB.length} performance finding(s). ${
        fairness.unequalCoverage ? 'Note: Unequal coverage prevents direct parity claims.' : 'No universal security superiority implied without runtime/pentest verification.'
      }`,
      evidenceA: [...secA, ...perfA].slice(0, 3).map((f) => ({ repo: snapA.repoName, file: f.affectedFiles?.[0] || 'repo', note: `[${f.id}] ${f.title}` })),
      evidenceB: [...secB, ...perfB].slice(0, 3).map((f) => ({ repo: snapB.repoName, file: f.affectedFiles?.[0] || 'repo', note: `[${f.id}] ${f.title}` })),
      methodology: 'Static deterministic rules with mandatory secret redaction; runtime exploitability not tested.',
      verificationStatus: fairness.unequalCoverage ? 'Partially Validated' : 'Validated',
      confidenceCategory: fairness.unequalCoverage ? 'Partially Supported' : 'Strongly Supported',
      confidenceScore: fairness.unequalCoverage ? 0.58 : 0.86,
    });
  } else {
    claims.push({
      dimension: 'codeQuality',
      title: 'Quality & Risk Metrics Unavailable for Fair Comparison',
      summary: 'One or both repositories lacked quality-assessment data, so quality, security, and performance scores are marked Not Comparable.',
      evidenceA: [],
      evidenceB: [],
      methodology: 'Fairness guardrail prevents comparing incomplete assessment bundles.',
      verificationStatus: 'Insufficient Evidence',
      confidenceCategory: 'Insufficient Evidence',
      confidenceScore: null,
    });
  }

  return claims;
}

/**
 * Compare two analyzed repository bundles across architecture, tech stack,
 * modules, dependencies, code quality, security, performance, and maintainability.
 */
export function buildComparisonModel(bundleA, bundleB, options = {}) {
  const dimensions = Array.isArray(options.dimensions) && options.dimensions.length > 0
    ? options.dimensions
    : COMPARISON_DIMENSIONS;

  const snapA = summarizeRepoSnapshot(bundleA);
  const snapB = summarizeRepoSnapshot(bundleB);
  const fairness = evaluateFairness(snapA, snapB);
  const moduleDiff = compareModules(bundleA, bundleB);
  const techDiff = compareDependenciesAndTech(bundleA, bundleB, snapA, snapB);

  const patternsA = new Set(snapA.patterns);
  const patternsB = new Set(snapB.patterns);
  const architectureComparison = {
    sameStyle: snapA.architecturalStyle === snapB.architecturalStyle,
    styleA: snapA.architecturalStyle,
    styleB: snapB.architecturalStyle,
    sharedPatterns: [...patternsA].filter((p) => patternsB.has(p)),
    patternsOnlyInA: [...patternsA].filter((p) => !patternsB.has(p)),
    patternsOnlyInB: [...patternsB].filter((p) => !patternsA.has(p)),
    layersOnlyInA: snapA.layers.filter((l) => !snapB.layers.includes(l)),
    layersOnlyInB: snapB.layers.filter((l) => !snapA.layers.includes(l)),
    metrics: {
      internalModules: [snapA.internalModulesCount, snapB.internalModulesCount],
      directEdges: [snapA.directEdgesCount, snapB.directEdgesCount],
      indirectEdges: [snapA.indirectEdgesCount, snapB.indirectEdgesCount],
      cycles: [snapA.cyclesCount, snapB.cyclesCount],
      highlyCoupled: [snapA.highlyCoupledCount, snapB.highlyCoupledCount],
      dataFlows: [snapA.dataFlowsCount, snapB.dataFlowsCount],
    },
  };

  const qualityComparison = {
    comparable: fairness.comparable,
    healthIndexA: snapA.healthIndex,
    healthIndexB: snapB.healthIndex,
    indicatorsA: snapA.indicators,
    indicatorsB: snapB.indicators,
    categoryHealthA: snapA.findingsByCategory,
    categoryHealthB: snapB.findingsByCategory,
    nonComparableMetrics: fairness.nonComparableMetrics,
  };

  const securityPerformanceComparison = {
    comparable: snapA.healthAvailable && snapB.healthAvailable,
    securityFindingsA: snapA.findings.filter((f) => f.category === 'Security'),
    securityFindingsB: snapB.findings.filter((f) => f.category === 'Security'),
    performanceFindingsA: snapA.findings.filter((f) => f.category === 'Performance'),
    performanceFindingsB: snapB.findings.filter((f) => f.category === 'Performance'),
  };

  const claims = buildComparisonClaims({
    snapA,
    snapB,
    archDiff: architectureComparison,
    techDiff,
    moduleDiff,
    fairness,
  });

  return {
    schemaVersion: '1.0.0',
    generatedAt: new Date().toISOString(),
    dimensions,
    fairness,
    repoA: snapA,
    repoB: snapB,
    diagramsA: bundleA.diagrams,
    diagramsB: bundleB.diagrams,
    architectureComparison,
    techComparison: techDiff,
    moduleComparison: moduleDiff,
    qualityComparison,
    securityPerformanceComparison,
    claims,
  };
}
