import crypto from 'node:crypto';
import { ANALYZER_VERSION } from './cacheStore.js';

function sortedExportNames(parsed) {
  return (parsed?.exports || []).map((e) => `${e.name}:${e.kind || ''}`).sort();
}

function sortedImportTargets(parsed) {
  return (parsed?.imports || []).map((i) => `${i.source}->${i.resolvedPath || 'unresolved'}`).sort();
}

function sortedRoutes(parsed) {
  return (parsed?.routes || []).map((r) => `${r.method} ${r.path}`).sort();
}

function hasBoundaryShift(prevParsed, currParsed) {
  if (!prevParsed || !currParsed) return true;
  if (prevParsed.kind !== currParsed.kind || prevParsed.layer !== currParsed.layer) return true;
  if (prevParsed.cluster !== currParsed.cluster) return true;
  if (JSON.stringify(sortedExportNames(prevParsed)) !== JSON.stringify(sortedExportNames(currParsed))) return true;
  if (JSON.stringify(sortedImportTargets(prevParsed)) !== JSON.stringify(sortedImportTargets(currParsed))) return true;
  if (JSON.stringify(sortedRoutes(prevParsed)) !== JSON.stringify(sortedRoutes(currParsed))) return true;
  if ((prevParsed.dbOps?.length || 0) !== (currParsed.dbOps?.length || 0)) return true;
  if ((prevParsed.externalCalls?.length || 0) !== (currParsed.externalCalls?.length || 0)) return true;
  return false;
}

/**
 * Compute an invalidation-safe context hash for a module worker.
 * Includes the module's own hash, its direct dependencies' hashes & exports,
 * depth mode, model ID, prompt version, analyzer version, and module findings.
 */
export function buildModuleContextHash({
  moduleId,
  fileByPath,
  parsedByPath,
  dependencies = [],
  depthMode,
  modelId,
  promptVersion,
  findingsForModule = [],
  manifestFingerprint = '',
  configFingerprint = '',
}) {
  const ownFile = fileByPath.get(moduleId);
  const depSignatures = [...dependencies]
    .sort()
    .map((depId) => {
      const df = fileByPath.get(depId);
      const dp = parsedByPath.get(depId);
      return {
        depId,
        fileHash: df?.fileHash || 'external',
        exports: dp ? sortedExportNames(dp) : [],
      };
    });

  const findingSignatures = findingsForModule
    .map((f) => `${f.category}|${f.severity}|${f.classification}|${f.title}`)
    .sort();

  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        analyzerVersion: ANALYZER_VERSION,
        moduleId,
        ownFileHash: ownFile?.fileHash || 'none',
        ownExports: parsedByPath.get(moduleId) ? sortedExportNames(parsedByPath.get(moduleId)) : [],
        depSignatures,
        depthMode,
        modelId,
        promptVersion,
        manifestFingerprint,
        configFingerprint,
        findingSignatures,
      })
    )
    .digest('hex')
    .slice(0, 32);
}

/**
 * Analyze dependency-aware blast radius of detected repository changes against the baseline architecture graph.
 */
export function analyzeChangeImpact({
  changes,
  baselineGraph,
  currentFilesMap,
  prevParsedByPath = new Map(),
  currentParsedByPath = new Map(),
  options = {},
}) {
  if (!baselineGraph || !Array.isArray(baselineGraph.nodes)) {
    return {
      confident: false,
      recommendFullRefresh: true,
      fallbackReason: 'missing-baseline-graph',
      directChangedModules: [],
      dependentModules: [],
      affectedModules: Array.from(currentFilesMap.keys()),
      boundaryChanged: true,
      boundaryChangedFiles: [],
      globalInvalidation: {
        manifests: Boolean(changes?.manifestChanged),
        configs: Boolean(changes?.configChanged),
        modelOrPrompt: Boolean(changes?.modelChanged || changes?.promptChanged),
      },
      impactEdges: [],
    };
  }

  const adjIn = new Map();
  const adjOut = new Map();
  for (const edge of baselineGraph.edges || []) {
    if (!adjOut.has(edge.source)) adjOut.set(edge.source, []);
    adjOut.get(edge.source).push(edge.target);
    if (!adjIn.has(edge.target)) adjIn.set(edge.target, []);
    adjIn.get(edge.target).push(edge.source);
  }

  const directChangedSet = new Set();
  for (const f of changes.added || []) directChangedSet.add(f);
  for (const f of changes.modified || []) directChangedSet.add(f);
  for (const f of changes.deleted || []) directChangedSet.add(f);
  for (const r of changes.renamed || []) {
    directChangedSet.add(r.from);
    directChangedSet.add(r.to);
  }

  const boundaryChangedFiles = [];
  for (const rel of changes.modified || []) {
    const prevP = prevParsedByPath.get(rel);
    const currP = currentParsedByPath.get(rel);
    if (hasBoundaryShift(prevP, currP)) {
      boundaryChangedFiles.push(rel);
    }
  }

  const hasStructuralChanges =
    (changes.added?.length || 0) > 0 ||
    (changes.deleted?.length || 0) > 0 ||
    (changes.renamed?.length || 0) > 0 ||
    boundaryChangedFiles.length > 0;

  const boundarySet = new Set([
    ...(changes.added || []),
    ...(changes.deleted || []),
    ...(changes.renamed || []).map((r) => r.from),
    ...(changes.renamed || []).map((r) => r.to),
    ...boundaryChangedFiles,
  ]);

  const maxHops = options.maxImpactHops ?? 2;
  const affectedSet = new Set();
  const dependentSet = new Set();
  const impactEdges = [];

  for (const seed of directChangedSet) {
    if (currentFilesMap.has(seed)) affectedSet.add(seed);

    const hopLimit = boundarySet.has(seed) ? maxHops : 1;
    const queue = [{ node: seed, hop: 0 }];
    const visited = new Set([seed]);

    while (queue.length > 0) {
      const { node, hop } = queue.shift();
      if (hop >= hopLimit) continue;

      for (const caller of adjIn.get(node) || []) {
        if (!currentFilesMap.has(caller)) continue;
        impactEdges.push({ from: node, to: caller, relation: 'reverse-dependent', hop: hop + 1 });
        affectedSet.add(caller);
        if (!directChangedSet.has(caller)) dependentSet.add(caller);
        if (!visited.has(caller)) {
          visited.add(caller);
          queue.push({ node: caller, hop: hop + 1 });
        }
      }

      // If seed is a deleted/renamed boundary or entry/controller with structural shift, also inspect direct outgoing neighbors
      if (hop === 0 && boundarySet.has(seed)) {
        for (const dep of adjOut.get(seed) || []) {
          if (!currentFilesMap.has(dep)) continue;
          impactEdges.push({ from: seed, to: dep, relation: 'direct-dependency', hop: 1 });
          affectedSet.add(dep);
          if (!directChangedSet.has(dep)) dependentSet.add(dep);
        }
      }
    }
  }

  // If dependency manifest changed (e.g., package.json), impact entrypoints and external-API-calling modules
  if (changes.manifestChanged) {
    for (const [relPath, parsed] of currentParsedByPath.entries()) {
      if (parsed.kind === 'entrypoint' || (parsed.externalCalls?.length || 0) > 0) {
        affectedSet.add(relPath);
        if (!directChangedSet.has(relPath)) dependentSet.add(relPath);
      }
    }
  }

  // If global config/model/prompt changed, invalidate module worker caches cleanly
  const invalidateAllModuleWorkers = Boolean(changes.modelChanged || changes.promptChanged || changes.configChanged);
  if (invalidateAllModuleWorkers) {
    for (const relPath of currentFilesMap.keys()) {
      affectedSet.add(relPath);
    }
  }

  // Safety check: if edited file has unresolved dynamic imports and boundary shifted across large surface,
  // or if >70% of a non-trivial codebase changed simultaneously, escalate conservatively
  let unresolvedDynamicHub = false;
  for (const bFile of boundaryChangedFiles) {
    const currP = currentParsedByPath.get(bFile);
    const hasDyn = (currP?.imports || []).some((imp) => imp.dynamic || !imp.resolvedPath);
    if (hasDyn && (adjIn.get(bFile)?.length || 0) >= 5) {
      unresolvedDynamicHub = true;
      break;
    }
  }

  const totalCurrent = Math.max(1, currentFilesMap.size);
  const changedRatio = (changes.modified.length + changes.added.length + changes.deleted.length) / totalCurrent;
  const recommendFullRefresh = Boolean(
    unresolvedDynamicHub || (totalCurrent >= 6 && changedRatio > 0.75)
  );

  return {
    confident: !unresolvedDynamicHub,
    recommendFullRefresh,
    fallbackReason: unresolvedDynamicHub
      ? 'unresolved-dynamic-hub-boundary-change'
      : recommendFullRefresh
        ? 'broad-repository-churn'
        : null,
    directChangedModules: Array.from(directChangedSet).filter((p) => currentFilesMap.has(p)).sort(),
    dependentModules: Array.from(dependentSet).sort(),
    affectedModules: Array.from(affectedSet).sort(),
    boundaryChanged: hasStructuralChanges,
    boundaryChangedFiles: boundaryChangedFiles.sort(),
    invalidateAllFileEntries: Boolean(changes.configChanged),
    invalidateAllModuleWorkers,
    globalInvalidation: {
      manifests: Boolean(changes.manifestChanged),
      configs: Boolean(changes.configChanged),
      modelOrPrompt: Boolean(changes.modelChanged || changes.promptChanged),
    },
    impactEdges,
  };
}

/**
 * Resolve target files and their 1-hop dependencies/dependents for `--strategy targeted`.
 */
export function selectTargetedModules({ targets = [], graph, files = [] }) {
  const fileSet = new Set(files.map((f) => f.relPath));
  const targetMatchers = (Array.isArray(targets) ? targets : [targets])
    .map((t) => String(t || '').trim().replace(/\\/g, '/'))
    .filter(Boolean);

  const selected = new Set();
  for (const matcher of targetMatchers) {
    for (const rel of fileSet) {
      if (rel === matcher || rel.startsWith(matcher.endsWith('/') ? matcher : `${matcher}/`) || rel.includes(matcher)) {
        selected.add(rel);
      }
    }
  }

  const contextNeighbors = new Set();
  if (graph && Array.isArray(graph.edges)) {
    for (const e of graph.edges) {
      if (selected.has(e.source) && fileSet.has(e.target)) contextNeighbors.add(e.target);
      if (selected.has(e.target) && fileSet.has(e.source)) contextNeighbors.add(e.source);
    }
  }

  return {
    directTargets: Array.from(selected).sort(),
    contextNeighbors: Array.from(contextNeighbors).filter((n) => !selected.has(n)).sort(),
    allTargeted: Array.from(new Set([...selected, ...contextNeighbors])).sort(),
  };
}
