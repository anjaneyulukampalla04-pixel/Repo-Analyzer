import { identifyExternalTargets, kindToLayer, ROLE_PRIORITY } from '../extractor/parsers.js';
import { enrichEvidenceList } from '../evidence/collector.js';

/**
 * Derive truthful purpose and responsibilities solely from observed static signals.
 * @param {object} parsed
 */
function summarizeParsedModule(parsed) {
  const responsibilities = [];
  if (parsed.entrySignals.length > 0) {
    responsibilities.push(`Application bootstrap / runtime entry (${parsed.entrySignals.length} entry signal(s))`);
  }
  if (parsed.routes.length > 0) {
    const sample = parsed.routes.slice(0, 3).map((r) => `${r.method} ${r.path}`).join(', ');
    responsibilities.push(`Handles HTTP route endpoints (${sample}${parsed.routes.length > 3 ? ', ...' : ''})`);
  }
  if (parsed.dbOps.length > 0) {
    responsibilities.push(`Executes database/persistence operations (${parsed.dbOps.length} call site(s))`);
  }
  if (parsed.externalCalls.length > 0) {
    responsibilities.push(`Calls external HTTP/API endpoints (${parsed.externalCalls.length} call site(s))`);
  }
  if (parsed.exports.length > 0) {
    const expNames = parsed.exports.slice(0, 4).map((e) => e.name).join(', ');
    responsibilities.push(`Exports symbols: ${expNames}${parsed.exports.length > 4 ? ', ...' : ''}`);
  }
  if (responsibilities.length === 0) {
    responsibilities.push(`Implements internal ${parsed.kind} logic (${parsed.loc} LOC)`);
  }

  const purpose = `${parsed.layer} ${parsed.kind} located at ${parsed.relPath}`;
  return { purpose, responsibilities };
}

/**
 * Build the canonical architecture graph from scanned & parsed repository files.
 * @param {{
 *   repoName: string,
 *   rootDir: string,
 *   parsedFiles: Array<object>,
 *   skipped?: Array<object>,
 *   enrichment?: object|null
 * }} input
 */
export function buildArchitectureGraph(input) {
  const nodesMap = new Map();
  const directEdgesMap = new Map();
  const unresolvedReferences = [];
  const enrichModules = input.enrichment?.modules || {};

  // 1. Create nodes for internal source files
  for (const pf of input.parsedFiles) {
    const override = enrichModules[pf.relPath] || enrichModules[pf.name] || {};
    const autoSummary = summarizeParsedModule(pf);

    const evidence = [];
    for (const sig of pf.entrySignals.slice(0, 3)) {
      evidence.push({ file: pf.relPath, line: sig.line, reason: `Entry signal: ${sig.snippet}` });
    }
    for (const rt of pf.routes.slice(0, 4)) {
      evidence.push({ file: pf.relPath, line: rt.line, reason: `Route ${rt.method} ${rt.path}` });
    }
    for (const db of pf.dbOps.slice(0, 3)) {
      evidence.push({ file: pf.relPath, line: db.line, reason: `DB operation: ${db.snippet}` });
    }
    if (evidence.length === 0) {
      evidence.push({ file: pf.relPath, line: 1, reason: `Source module (${pf.loc} LOC)` });
    }

    const node = {
      id: pf.relPath,
      label: override.label || pf.name,
      kind: override.kind || pf.kind,
      layer: override.layer || pf.layer,
      cluster: override.cluster || pf.cluster,
      purpose: override.purpose || autoSummary.purpose,
      responsibilities: override.responsibilities || autoSummary.responsibilities,
      importantFiles: override.importantFiles || [pf.relPath],
      entryPoints:
        pf.entrySignals.length > 0 || pf.routes.length > 0
          ? [
              ...pf.entrySignals.map((s) => `${pf.relPath}:${s.line}`),
              ...pf.routes.map((r) => `${r.method} ${r.path} (${pf.relPath}:${r.line})`),
            ]
          : [],
      patterns: Array.from(new Set([...(pf.patterns || []), ...(override.patterns || [])])),
      evidence,
      loc: pf.loc,
      exports: pf.exports.map((e) => e.name),
      routes: pf.routes,
      external: false,
      metrics: {
        fanIn: 0,
        fanOut: 0,
        couplingScore: 0,
        isHighlyCoupled: false,
        inCycle: false,
      },
    };

    nodesMap.set(node.id, node);
  }

  // 2. Create edges and detected external/database nodes
  for (const pf of input.parsedFiles) {
    for (const imp of pf.imports) {
      if (imp.resolvedPath && nodesMap.has(imp.resolvedPath)) {
        if (imp.resolvedPath === pf.relPath) continue;
        const edgeKey = `${pf.relPath}->${imp.resolvedPath}`;
        if (!directEdgesMap.has(edgeKey)) {
          directEdgesMap.set(edgeKey, {
            id: `e:${edgeKey}`,
            source: pf.relPath,
            target: imp.resolvedPath,
            kind: 'direct',
            confidence: imp.confidence === 'confirmed' ? 'confirmed' : 'inferred',
            isCycleEdge: false,
            evidence: [],
          });
        }
        directEdgesMap.get(edgeKey).evidence.push({
          file: pf.relPath,
          line: imp.line,
          mechanism: imp.mechanism,
          specifier: imp.specifier,
          snippet: imp.snippet,
        });
      } else if (imp.confidence === 'unresolved' || imp.confidence === 'inferred') {
        // Record unresolved or dynamic imports without inventing fake targets
        let inferredTarget = null;
        if (imp.specifier && imp.specifier !== '<dynamic>') {
          const cleanTail = imp.specifier.replace(/^\.+/, '').replace(/^\//, '');
          for (const candidateId of nodesMap.keys()) {
            if (cleanTail && candidateId.endsWith(cleanTail)) {
              inferredTarget = candidateId;
              break;
            }
          }
        }

        if (inferredTarget && inferredTarget !== pf.relPath) {
          const edgeKey = `${pf.relPath}->${inferredTarget}`;
          if (!directEdgesMap.has(edgeKey)) {
            directEdgesMap.set(edgeKey, {
              id: `e:${edgeKey}`,
              source: pf.relPath,
              target: inferredTarget,
              kind: 'direct',
              confidence: 'inferred',
              isCycleEdge: false,
              evidence: [],
            });
          }
          directEdgesMap.get(edgeKey).evidence.push({
            file: pf.relPath,
            line: imp.line,
            mechanism: `${imp.mechanism}-suffix-match`,
            specifier: imp.specifier,
            snippet: imp.snippet,
          });
        } else {
          unresolvedReferences.push({
            source: pf.relPath,
            specifier: imp.specifier,
            line: imp.line,
            mechanism: imp.mechanism,
            reason: imp.specifier === '<dynamic>' ? 'Dynamic import expression' : 'Target file not found in repository',
          });
        }
      }
    }

    // Database and External integration nodes
    const { dbTargets, extTargets } = identifyExternalTargets(pf);
    for (const dbTarget of dbTargets) {
      if (!nodesMap.has(dbTarget.id)) {
        nodesMap.set(dbTarget.id, {
          id: dbTarget.id,
          label: dbTarget.label,
          kind: 'database',
          layer: kindToLayer('database'),
          cluster: 'infrastructure/database',
          purpose: `Detected database integration (${dbTarget.packageName})`,
          responsibilities: [`Persistence layer accessed via ${dbTarget.packageName}`],
          importantFiles: [],
          entryPoints: [],
          patterns: ['External Persistence Store'],
          evidence: [{ file: pf.relPath, line: dbTarget.line, reason: dbTarget.snippet }],
          loc: 0,
          exports: [],
          routes: [],
          external: true,
          metrics: { fanIn: 0, fanOut: 0, couplingScore: 0, isHighlyCoupled: false, inCycle: false },
        });
      }
      const edgeKey = `${pf.relPath}->${dbTarget.id}`;
      if (!directEdgesMap.has(edgeKey)) {
        directEdgesMap.set(edgeKey, {
          id: `e:${edgeKey}`,
          source: pf.relPath,
          target: dbTarget.id,
          kind: 'direct',
          confidence: 'confirmed',
          isCycleEdge: false,
          evidence: [],
        });
      }
      directEdgesMap.get(edgeKey).evidence.push({
        file: pf.relPath,
        line: dbTarget.line,
        mechanism: 'db-client-import',
        specifier: dbTarget.packageName,
        snippet: dbTarget.snippet,
      });
    }

    for (const extTarget of extTargets) {
      const confidence = extTarget.packageName === 'fetch/http' ? 'inferred' : 'confirmed';
      if (!nodesMap.has(extTarget.id)) {
        nodesMap.set(extTarget.id, {
          id: extTarget.id,
          label: extTarget.label,
          kind: 'external',
          layer: kindToLayer('external'),
          cluster: 'infrastructure/external',
          purpose: `Detected external integration (${extTarget.packageName})`,
          responsibilities: [`External network/SDK integration via ${extTarget.packageName}`],
          importantFiles: [],
          entryPoints: [],
          patterns: ['External Integration'],
          evidence: [{ file: pf.relPath, line: extTarget.line, reason: extTarget.snippet }],
          loc: 0,
          exports: [],
          routes: [],
          external: true,
          metrics: { fanIn: 0, fanOut: 0, couplingScore: 0, isHighlyCoupled: false, inCycle: false },
        });
      }
      const edgeKey = `${pf.relPath}->${extTarget.id}`;
      if (!directEdgesMap.has(edgeKey)) {
        directEdgesMap.set(edgeKey, {
          id: `e:${edgeKey}`,
          source: pf.relPath,
          target: extTarget.id,
          kind: 'direct',
          confidence,
          isCycleEdge: false,
          evidence: [],
        });
      }
      directEdgesMap.get(edgeKey).evidence.push({
        file: pf.relPath,
        line: extTarget.line,
        mechanism: 'external-integration',
        specifier: extTarget.packageName,
        snippet: extTarget.snippet,
      });
    }
  }

  const parsedByPath = new Map(input.parsedFiles.map((pf) => [pf.relPath, pf]));
  const repoMeta = input.repoMeta || null;

  const nodes = [...nodesMap.values()].sort((a, b) => {
    const pDiff = (ROLE_PRIORITY[a.kind] || 99) - (ROLE_PRIORITY[b.kind] || 99);
    return pDiff !== 0 ? pDiff : a.id.localeCompare(b.id);
  });
  for (const node of nodes) {
    node.evidence = enrichEvidenceList(node.evidence, { parsedByPath, repoMeta });
  }

  const edges = [...directEdgesMap.values()].sort((a, b) => a.id.localeCompare(b.id));
  for (const edge of edges) {
    const enriched = enrichEvidenceList(edge.evidence, { parsedByPath, repoMeta });
    edge.evidence = enriched.map((ev) => ({
      ...ev,
      evidenceType: edge.confidence === 'inferred' ? 'Inferred' : 'Direct',
    }));
  }

  return {
    schemaVersion: '1.0.0',
    generatedAt: new Date().toISOString(),
    repoName: input.repoName,
    rootDir: input.rootDir,
    repoMeta,
    nodes,
    edges,
    indirectEdges: [],
    cycles: [],
    clusters: [],
    dataFlows: [],
    unresolvedReferences,
    skippedFilesCount: (input.skipped || []).length,
  };
}
