import { createFinding } from './classifier.js';

const LAYER_RANK = {
  entrypoint: 1,
  component: 2,
  controller: 2,
  service: 3,
  model: 4,
  database: 5,
  external: 5,
  module: 3,
};

/**
 * Detect architectural risks from the canonical architecture graph and parsed source files.
 * @param {object} graph
 * @param {Array<object>} files
 * @returns {{ findings: Array<object>, stats: object }}
 */
export function assessArchitectureRisks(graph, files) {
  const findings = [];
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const hasServiceLayer = graph.nodes.some((n) => n.kind === 'service');

  // 1. Circular dependencies (Tarjan SCC)
  for (const cycle of graph.cycles || []) {
    const cycleEvidence = (cycle.edgeIds || [])
      .map((eid) => graph.edges.find((e) => e.id === eid))
      .filter(Boolean)
      .slice(0, 4)
      .map((edge) => ({
        file: edge.evidence?.[0]?.file || edge.source,
        line: edge.evidence?.[0]?.line || 1,
        snippet: `${edge.source} -> ${edge.target}`,
        rule: 'circular-dependency',
      }));

    findings.push(
      createFinding({
        category: 'Architecture Risk',
        classification: 'Confirmed Issue',
        severity: 'High',
        confidence: 'High',
        title: `Circular dependency cycle among ${cycle.nodes.length} modules`,
        description: `Strongly connected dependency cycle detected: ${cycle.nodes.join(' <-> ')}.`,
        evidence: cycleEvidence,
        affectedFiles: cycle.nodes,
        whyItMatters: 'Circular dependencies create fragile initialization order, hinder tree-shaking, and prevent independent testing or extraction.',
        potentialImpact: 'Runtime undefined imports, tight coupling, and cascading rebuilds/regressions.',
        recommendedSolution: 'Break the cycle by extracting shared interfaces/types into a lower-level module or applying dependency inversion.',
        verificationSteps: [
          `Inspect imports among ${cycle.nodes.join(', ')}.`,
          'Re-run repo-analyzer-viz / npm test and confirm circularDependencyCount drops to 0.',
        ],
      })
    );
  }

  // 2. Highly coupled modules & Single points of failure (SPOF)
  const internalNodes = graph.nodes.filter((n) => !n.external);
  for (const node of internalNodes) {
    if (node.metrics?.isHighlyCoupled) {
      findings.push(
        createFinding({
          category: 'Architecture Risk',
          classification: 'Architectural Recommendation',
          severity: node.metrics.couplingScore >= 8 ? 'High' : 'Medium',
          confidence: 'High',
          title: `High module coupling on ${node.label} (fan-in ${node.metrics.fanIn}, fan-out ${node.metrics.fanOut})`,
          description: `Module "${node.id}" has a total coupling score of ${node.metrics.couplingScore} (threshold ${graph.summary?.highCouplingCutoff}), making it a change magnet.`,
          evidence: [
            {
              file: node.id,
              line: 1,
              snippet: `fanIn=${node.metrics.fanIn}, fanOut=${node.metrics.fanOut}, couplingScore=${node.metrics.couplingScore}`,
              rule: 'high-coupling',
            },
          ],
          whyItMatters: 'Highly coupled modules amplify the blast radius of every interface or implementation change.',
          potentialImpact: 'Fragile deployments, difficult parallel development, and brittle test setups.',
          recommendedSolution: 'Split responsibilities behind smaller, focused interfaces or facades.',
          verificationSteps: [`Review incoming and outgoing edges of ${node.id} in ARCHITECTURE_INTERACTIVE.html.`],
        })
      );
    }

    if (
      internalNodes.length >= 5 &&
      node.metrics?.fanIn >= 4 &&
      node.metrics.fanIn / internalNodes.length >= 0.4 &&
      node.kind !== 'model'
    ) {
      findings.push(
        createFinding({
          category: 'Architecture Risk',
          classification: 'Potential Risk',
          severity: 'Medium',
          confidence: 'Medium',
          title: `Central dependency bottleneck / potential single point of failure: ${node.label}`,
          description: `${node.metrics.fanIn} of ${internalNodes.length} internal modules depend directly on "${node.id}".`,
          evidence: [
            {
              file: node.id,
              line: 1,
              snippet: `fanIn=${node.metrics.fanIn}/${internalNodes.length} internal modules`,
              rule: 'single-point-of-failure',
            },
          ],
          whyItMatters: 'A single module serving a large share of the codebase creates a runtime and organizational bottleneck.',
          potentialImpact: 'Failures or latency spikes in this component cascade across most application paths.',
          recommendedSolution: 'Introduce clear boundary abstractions, fallback behavior, or split independent sub-capabilities.',
          verificationSteps: [`Verify resilience and error isolation around callers of ${node.id}.`],
        })
      );
    }
  }

  // 3. Improper layering & architectural boundary violations
  for (const edge of graph.edges) {
    const src = nodeById.get(edge.source);
    const tgt = nodeById.get(edge.target);
    if (!src || !tgt || src.external) continue;

    const srcRank = LAYER_RANK[src.kind];
    const tgtRank = LAYER_RANK[tgt.kind];

    // Backward dependency (e.g. model/database importing controller/component/entrypoint)
    if (
      (src.kind === 'model' || src.kind === 'database') &&
      (tgt.kind === 'controller' || tgt.kind === 'component' || tgt.kind === 'entrypoint')
    ) {
      findings.push(
        createFinding({
          category: 'Architecture Risk',
          classification: 'Confirmed Issue',
          severity: 'High',
          confidence: edge.confidence === 'confirmed' ? 'High' : 'Medium',
          title: `Improper layer inversion: ${src.kind} imports ${tgt.kind}`,
          description: `Lower-layer ${src.kind} "${src.id}" depends directly on upper-layer ${tgt.kind} "${tgt.id}".`,
          evidence: (edge.evidence || []).slice(0, 2).map((ev) => ({
            file: ev.file || src.id,
            line: ev.line || 1,
            snippet: ev.snippet || `${src.id} -> ${tgt.id}`,
            rule: 'layer-inversion',
          })),
          affectedFiles: [src.id, tgt.id],
          whyItMatters: 'Upper-layer imports inside domain/persistence layers violate clean dependency direction and cause cycles.',
          potentialImpact: 'Domain models cannot be reused without pulling in presentation or HTTP routing dependencies.',
          recommendedSolution: 'Invert the dependency via callbacks, events, or domain interfaces owned by the lower layer.',
          verificationSteps: [`Remove the import of ${tgt.id} from ${src.id} and verify dependency direction.`],
        })
      );
    } else if (
      hasServiceLayer &&
      (src.kind === 'controller' || src.kind === 'component') &&
      tgt.kind === 'database'
    ) {
      findings.push(
        createFinding({
          category: 'Architecture Risk',
          classification: 'Architectural Recommendation',
          severity: 'Medium',
          confidence: 'High',
          title: `Layer boundary bypass: ${src.kind} depends directly on database layer`,
          description: `"${src.id}" (${src.kind}) imports "${tgt.id}" (${tgt.kind}) directly, bypassing the service layer.`,
          evidence: (edge.evidence || []).slice(0, 2).map((ev) => ({
            file: ev.file || src.id,
            line: ev.line || 1,
            snippet: ev.snippet || `${src.id} -> ${tgt.id}`,
            rule: 'layer-bypass',
          })),
          affectedFiles: [src.id, tgt.id],
          whyItMatters: 'Bypassing the service layer scatters business rules and transaction boundaries across controllers/UI.',
          potentialImpact: 'Duplicated business validation and harder schema migrations.',
          recommendedSolution: 'Route persistence access through an application service or repository facade.',
          verificationSteps: [`Introduce a service call in ${src.id} instead of importing ${tgt.id} directly.`],
        })
      );
    } else if (srcRank && tgtRank && src.kind === 'service' && tgt.kind === 'controller') {
      findings.push(
        createFinding({
          category: 'Architecture Risk',
          classification: 'Confirmed Issue',
          severity: 'Medium',
          confidence: 'High',
          title: `Service depends on controller layer (${src.id} -> ${tgt.id})`,
          description: `Service module "${src.id}" imports controller "${tgt.id}", blurring transport and business boundaries.`,
          evidence: (edge.evidence || []).slice(0, 2).map((ev) => ({
            file: ev.file || src.id,
            line: ev.line || 1,
            snippet: ev.snippet || `${src.id} -> ${tgt.id}`,
            rule: 'service-to-controller',
          })),
          affectedFiles: [src.id, tgt.id],
          whyItMatters: 'Services should remain transport-agnostic so they can be invoked from HTTP, CLI, or background jobs.',
          potentialImpact: 'Tight coupling to HTTP framework request/response objects.',
          recommendedSolution: 'Extract shared helpers out of the controller and pass plain DTOs into the service.',
          verificationSteps: [`Decouple ${src.id} from ${tgt.id}.`],
        })
      );
    }
  }

  // 4. Cross-cluster coupling indicator
  const totalEdges = graph.edges.length;
  const crossClusterEdges = (graph.clusterEdges || []).reduce((acc, ce) => acc + ce.count, 0);
  if ((graph.clusters?.length || 0) >= 3 && totalEdges >= 8 && crossClusterEdges / totalEdges > 0.75) {
    const sampleCrossEvidence = [];
    for (const edge of graph.edges) {
      const sNode = nodeById.get(edge.source);
      const tNode = nodeById.get(edge.target);
      if (sNode && tNode && !tNode.external && sNode.cluster !== tNode.cluster) {
        const ev = edge.evidence?.[0];
        sampleCrossEvidence.push({
          file: ev?.file || sNode.id,
          line: ev?.line || 1,
          snippet: ev?.snippet || `${sNode.cluster} -> ${tNode.cluster} (${edge.source} -> ${edge.target})`,
          rule: 'cross-cluster-coupling',
        });
        if (sampleCrossEvidence.length >= 3) break;
      }
    }
    if (sampleCrossEvidence.length === 0 && files[0]) {
      sampleCrossEvidence.push({
        file: files[0].relPath,
        line: 1,
        snippet: `crossClusterEdges=${crossClusterEdges}/${totalEdges}`,
        rule: 'cross-cluster-coupling',
      });
    }
    findings.push(
      createFinding({
        category: 'Architecture Risk',
        classification: 'Architectural Recommendation',
        severity: 'Medium',
        confidence: 'Medium',
        title: 'High cross-module coupling across directory boundaries',
        description: `${crossClusterEdges} of ${totalEdges} direct dependencies (${Math.round(
          (crossClusterEdges / totalEdges) * 100
        )}%) cross cluster boundaries, suggesting blurred module boundaries.`,
        evidence: sampleCrossEvidence,
        whyItMatters: 'High inter-domain coupling indicates weak encapsulation and makes modular extraction difficult.',
        potentialImpact: 'Changes ripple across unrelated domains, increasing coordination overhead.',
        recommendedSolution: 'Define explicit public barrel/facade APIs per domain module and reduce cross-domain internal imports.',
        verificationSteps: ['Review cluster edges in ARCHITECTURE_INTERACTIVE.html (Clustered Overview mode).'],
      })
    );
  }

  // 5. Scalability limitations: unbounded module-level mutable state in request-handling modules
  for (const file of files) {
    const node = nodeById.get(file.relPath);
    if (!node || !['controller', 'service', 'entrypoint'].includes(node.kind)) continue;
    const lines = file.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (/^(?:export\s+)?(?:const|let)\s+\w*(?:cache|store|sessions|queue|buffer|registry)\w*\s*=\s*(?:new\s+(?:Map|Set)\s*\(\)|\{\}|\[\])/i.test(l.trim())) {
        // Check whether it's mutated in the file
        if (/\.(?:set|push|add)\s*\(/.test(file.content)) {
          findings.push(
            createFinding({
              category: 'Architecture Risk',
              classification: 'Potential Risk',
              severity: 'Medium',
              confidence: 'Medium',
              title: `In-process mutable state may limit horizontal scaling (${file.relPath})`,
              description: `Module-level mutable store detected in ${node.kind} "${file.relPath}", which does not share state across multiple worker processes or replicas.`,
              evidence: [{ file: file.relPath, line: i + 1, snippet: l.trim(), rule: 'in-memory-state-scalability' }],
              whyItMatters: 'Process-local mutable caches/sessions diverge when scaling horizontally behind a load balancer.',
              potentialImpact: 'Stale reads, lost session state on restarts, or unbounded heap growth.',
              recommendedSolution: 'Externalize shared state (e.g., Redis/database) or enforce explicit bounded LRU/TTL eviction if intentional.',
              verificationSteps: [`Audit lifecycle and bounds of the store at ${file.relPath}:${i + 1}.`],
            })
          );
          break;
        }
      }
    }
  }

  return {
    findings,
    stats: {
      cycleCount: (graph.cycles || []).length,
      highlyCoupledCount: graph.summary?.highlyCoupledCount || 0,
      crossClusterEdgeRatio: totalEdges > 0 ? Number((crossClusterEdges / totalEdges).toFixed(2)) : 0,
    },
  };
}
