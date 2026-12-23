/**
 * Sanitize an arbitrary string into a valid Mermaid node identifier.
 * @param {string} raw
 * @returns {string}
 */
export function toMermaidId(raw) {
  const cleaned = String(raw).replace(/[^A-Za-z0-9_]/g, '_');
  return /^[A-Za-z]/.test(cleaned) ? cleaned : `n_${cleaned}`;
}

/**
 * Escape double quotes and brackets for safe Mermaid node labels.
 * @param {string} text
 * @returns {string}
 */
function sanitizeMermaidLabel(text) {
  return String(text).replace(/"/g, "'").replace(/[<>]/g, '');
}

/**
 * Render the repository architecture as a Mermaid flowchart.
 * Automatically switches to clustered view when `graph.summary.isLargeGraph` is true
 * unless `options.clustered` is explicitly false.
 * @param {object} graph
 * @param {object} [options]
 * @param {boolean} [options.clustered]
 * @returns {string}
 */
export function renderArchitectureMermaid(graph, options = {}) {
  const useClustered = options.clustered ?? Boolean(graph.summary?.isLargeGraph && (graph.clusters?.length || 0) > 1);
  const lines = ['flowchart TB'];

  if (useClustered) {
    lines.push('  %% Clustered view for large repository readability');
    for (const cluster of graph.clusters) {
      const cid = toMermaidId(`cluster_${cluster.id}`);
      const label = sanitizeMermaidLabel(`${cluster.label} (${cluster.nodeIds.length} modules, ${cluster.totalLoc} LOC)`);
      lines.push(`  ${cid}["${label}"]`);
    }
    for (const ce of graph.clusterEdges || []) {
      const src = toMermaidId(`cluster_${ce.source}`);
      const tgt = toMermaidId(`cluster_${ce.target}`);
      const arrow = ce.confirmedCount > 0 ? '-->' : '-.->';
      const tag = ce.inferredCount > 0 && ce.confirmedCount === 0 ? 'inferred' : `${ce.count} deps`;
      lines.push(`  ${src} ${arrow}|"${sanitizeMermaidLabel(tag)}"| ${tgt}`);
    }
    return lines.join('\n');
  }

  // Group nodes by architectural layer
  const byLayer = new Map();
  for (const node of graph.nodes) {
    const layer = node.layer || 'Core & Utilities';
    if (!byLayer.has(layer)) byLayer.set(layer, []);
    byLayer.get(layer).push(node);
  }

  const idMap = new Map();
  for (const node of graph.nodes) {
    idMap.set(node.id, toMermaidId(node.id));
  }

  for (const [layer, nodes] of byLayer.entries()) {
    const sgId = toMermaidId(`layer_${layer}`);
    lines.push(`  subgraph ${sgId}["${sanitizeMermaidLabel(layer)}"]`);
    for (const node of nodes) {
      const mId = idMap.get(node.id);
      const tags = [node.kind];
      if (node.metrics?.inCycle) tags.push('cycle');
      if (node.metrics?.isHighlyCoupled) tags.push('high-coupling');
      const label = sanitizeMermaidLabel(`${node.label} (${tags.join(', ')})`);
      if (node.kind === 'database') {
        lines.push(`    ${mId}[("${label}")]`);
      } else if (node.kind === 'external') {
        lines.push(`    ${mId}{{"${label}"}}`);
      } else {
        lines.push(`    ${mId}["${label}"]`);
      }
    }
    lines.push('  end');
  }

  for (const edge of graph.edges) {
    const src = idMap.get(edge.source);
    const tgt = idMap.get(edge.target);
    if (!src || !tgt) continue;

    if (edge.isCycleEdge) {
      const label = edge.confidence === 'inferred' ? 'cycle, inferred' : 'cycle';
      lines.push(`  ${src} -.->|"${label}"| ${tgt}`);
    } else if (edge.confidence === 'inferred') {
      lines.push(`  ${src} -.->|"inferred"| ${tgt}`);
    } else {
      lines.push(`  ${src} --> ${tgt}`);
    }
  }

  // Class definitions for readable styling
  lines.push('  classDef entrypoint fill:#dbeafe,stroke:#1d4ed8,color:#1e3a8a');
  lines.push('  classDef controller fill:#ede9fe,stroke:#6d28d9,color:#4c1d95');
  lines.push('  classDef service fill:#dcfce7,stroke:#15803d,color:#14532d');
  lines.push('  classDef model fill:#fef3c7,stroke:#b45309,color:#78350f');
  lines.push('  classDef database fill:#fce7f3,stroke:#be185d,color:#831843');
  lines.push('  classDef external fill:#f1f5f9,stroke:#475569,color:#0f172a');
  lines.push('  classDef cycle stroke:#dc2626,stroke-width:2.5px');

  for (const node of graph.nodes) {
    const mId = idMap.get(node.id);
    if (['entrypoint', 'controller', 'service', 'model', 'database', 'external'].includes(node.kind)) {
      lines.push(`  class ${mId} ${node.kind}`);
    }
    if (node.metrics?.inCycle) {
      lines.push(`  class ${mId} cycle`);
    }
  }

  return lines.join('\n');
}

/**
 * Render evidence-backed data flows as a Mermaid diagram.
 * @param {object} graph
 * @returns {string}
 */
export function renderDataFlowMermaid(graph) {
  const flows = graph.dataFlows || [];
  if (flows.length === 0) {
    return [
      'flowchart LR',
      '  NoFlow["No end-to-end entry-to-sink data flow evidence detected"]',
    ].join('\n');
  }

  const lines = ['flowchart LR'];
  const declared = new Set();
  const edgeSet = new Set();

  for (const flow of flows.slice(0, 8)) {
    for (let i = 0; i < flow.steps.length; i++) {
      const step = flow.steps[i];
      const mId = toMermaidId(`df_${step.nodeId}`);
      if (!declared.has(mId)) {
        declared.add(mId);
        const label = sanitizeMermaidLabel(`${step.label} (${step.kind})`);
        lines.push(`  ${mId}["${label}"]`);
      }
      if (i > 0) {
        const prev = flow.steps[i - 1];
        const prevId = toMermaidId(`df_${prev.nodeId}`);
        const arrow = step.confidence === 'inferred' ? '-.->' : '-->';
        const edgeLine = `  ${prevId} ${arrow}|"${sanitizeMermaidLabel(step.action)}"| ${mId}`;
        if (!edgeSet.has(edgeLine)) {
          edgeSet.add(edgeLine);
          lines.push(edgeLine);
        }
      }
    }
  }

  return lines.join('\n');
}
