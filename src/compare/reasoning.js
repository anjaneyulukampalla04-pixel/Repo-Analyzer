/**
 * Generate evidence-grounded comparative reasoning explaining architectural differences,
 * why they matter, trade-offs, maintainability/scalability implications, and suitable use cases.
 * Explicitly separates observed facts from theoretical considerations and avoids declaring a universal winner.
 */
export async function generateComparativeReasoning(model, options = {}) {
  const { repoA, repoB, architectureComparison: arch, techComparison: tech, moduleComparison: mods, fairness } = model;

  const observedDifferences = [
    `${repoA.repoName} follows "${arch.styleA}" (${repoA.internalModulesCount} modules, ${repoA.layers.length} layers), while ${repoB.repoName} follows "${arch.styleB}" (${repoB.internalModulesCount} modules, ${repoB.layers.length} layers).`,
  ];

  if (tech.languages.onlyInA.length || tech.languages.onlyInB.length) {
    observedDifferences.push(
      `Language divergence: ${repoA.repoName} includes [${tech.languages.onlyInA.join(', ') || 'none unique'}], whereas ${repoB.repoName} includes [${
        tech.languages.onlyInB.join(', ') || 'none unique'
      }].`
    );
  }
  if (repoA.cyclesCount !== repoB.cyclesCount) {
    observedDifferences.push(
      `Dependency cycles: ${repoA.repoName} has ${repoA.cyclesCount} circular cycle(s) vs. ${repoB.cyclesCount} in ${repoB.repoName}.`
    );
  }
  if (mods.onlyInA.length > 0 || mods.onlyInB.length > 0) {
    observedDifferences.push(
      `Structural asymmetry: ${mods.onlyInA.length} module(s) appear only in ${repoA.repoName} and ${mods.onlyInB.length} only in ${repoB.repoName}.`
    );
  }

  const repoAStrengths = [];
  const repoATradeoffs = [];
  const repoBStrengths = [];
  const repoBTradeoffs = [];

  if (repoA.cyclesCount === 0) repoAStrengths.push('Acyclic static dependency graph simplifies refactoring and testing.');
  else repoATradeoffs.push(`${repoA.cyclesCount} circular dependency cycle(s) increase coupling and load-order fragility.`);

  if (repoB.cyclesCount === 0) repoBStrengths.push('Acyclic static dependency graph simplifies refactoring and testing.');
  else repoBTradeoffs.push(`${repoB.cyclesCount} circular dependency cycle(s) increase coupling and load-order fragility.`);

  if (repoA.layers.length >= 4) repoAStrengths.push(`Explicit multi-layer separation (${repoA.layers.join(', ')}) clarifies domain boundaries.`);
  else repoATradeoffs.push('Fewer architectural layers may consolidate multiple responsibilities per module as features grow.');

  if (repoB.layers.length >= 4) repoBStrengths.push(`Explicit multi-layer separation (${repoB.layers.join(', ')}) clarifies domain boundaries.`);
  else repoBTradeoffs.push('Fewer architectural layers may consolidate multiple responsibilities per module as features grow.');

  if ((repoA.coverage?.testFileCount || 0) > 0 || repoA.indicators?.maintainability?.hasTestScript) {
    repoAStrengths.push('Includes automated test indicators for regression verification.');
  } else {
    repoATradeoffs.push('No automated test suite detected in scanned files.');
  }

  if ((repoB.coverage?.testFileCount || 0) > 0 || repoB.indicators?.maintainability?.hasTestScript) {
    repoBStrengths.push('Includes automated test indicators for regression verification.');
  } else {
    repoBTradeoffs.push('No automated test suite detected in scanned files.');
  }

  const theoreticalTradeoffs = [
    arch.sameStyle
      ? `Both repositories share "${arch.styleA}", so selection depends primarily on concrete dependency hygiene, test coverage, and team language expertise.`
      : `Comparing "${arch.styleA}" vs. "${arch.styleB}": layered/monolithic layouts minimize cross-process network overhead and simplify local tracing, whereas multi-service/polyglot boundaries support independent scaling and technology specialization at the cost of deployment and contract-testing complexity.`,
    fairness.unequalCoverage
      ? `Because coverage differs by ${fairness.coverageGapPercent}%, quality and risk totals reflect scanned surface area as well as code hygiene.`
      : 'Observed static findings reflect deterministic code patterns; runtime throughput and operational resilience depend on load profiles and infrastructure.',
  ];

  const maintainabilityImplications = `${repoA.repoName} (${repoA.totalLoc} LOC, ${repoA.highlyCoupledCount} highly coupled module(s)) vs. ${repoB.repoName} (${repoB.totalLoc} LOC, ${repoB.highlyCoupledCount} highly coupled module(s)). Lower coupling and absence of circular imports reduce change blast radius.`;
  const scalabilityImplications = `${repoA.repoName} exposes ${repoA.externalIntegrations.length} external/DB integration(s) and ${repoA.dataFlowsCount} traced data flow(s); ${repoB.repoName} exposes ${repoB.externalIntegrations.length} external/DB integration(s) and ${repoB.dataFlowsCount} traced data flow(s). Horizontal scalability depends on externalizing mutable state and avoiding N+1 I/O in hot paths.`;

  const suitableUseCases = {
    repoA:
      repoA.internalModulesCount <= 5
        ? `Lightweight services, prototypes, or focused single-purpose workflows (${repoA.architecturalStyle}).`
        : `Projects aligned with ${repoA.architecturalStyle} using ${repoA.languages.map((l) => l.name).join(', ') || 'its primary stack'}.`,
    repoB:
      repoB.internalModulesCount <= 5
        ? `Lightweight services, prototypes, or focused single-purpose workflows (${repoB.architecturalStyle}).`
        : `Projects aligned with ${repoB.architecturalStyle} using ${repoB.languages.map((l) => l.name).join(', ') || 'its primary stack'}.`,
  };

  let llmSynthesis = null;
  if (typeof options.provider === 'function') {
    llmSynthesis = await options.provider({ model, observedDifferences, theoreticalTradeoffs });
  }

  return {
    neutralityStatement: 'Neither repository is declared a universal winner; suitability depends on system scale, team constraints, and operational requirements.',
    observedDifferences,
    theoreticalTradeoffs,
    repoAProfile: { advantages: repoAStrengths, disadvantages: repoATradeoffs, suitableUseCases: suitableUseCases.repoA },
    repoBProfile: { advantages: repoBStrengths, disadvantages: repoBTradeoffs, suitableUseCases: suitableUseCases.repoB },
    maintainabilityImplications,
    scalabilityImplications,
    improvementOpportunities: [
      ...(repoA.cyclesCount > 0 ? [`[${repoA.repoName}] Break ${repoA.cyclesCount} circular dependency cycle(s).`] : []),
      ...(repoB.cyclesCount > 0 ? [`[${repoB.repoName}] Break ${repoB.cyclesCount} circular dependency cycle(s).`] : []),
      ...(mods.missingInBCount > 0 ? [`Review ${mods.missingInBCount} module(s) present in ${repoA.repoName} without a direct counterpart in ${repoB.repoName}.`] : []),
      ...(mods.missingInACount > 0 ? [`Review ${mods.missingInACount} module(s) present in ${repoB.repoName} without a direct counterpart in ${repoA.repoName}.`] : []),
    ],
    llmSynthesis,
  };
}
