/**
 * Extract evidence-backed request and data-flow paths across the architecture graph.
 * Never invents flows when no path or code evidence exists.
 * @param {object} graph
 * @param {object} [options]
 * @param {number} [options.maxFlows=12]
 * @param {number} [options.maxDepth=6]
 */
export function extractDataFlows(graph, options = {}) {
  const maxFlows = options.maxFlows ?? 12;
  const maxDepth = options.maxDepth ?? 6;

  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const adj = new Map();
  for (const n of graph.nodes) adj.set(n.id, []);
  for (const e of graph.edges) {
    if (adj.has(e.source)) adj.get(e.source).push(e);
  }

  // Prioritize entrypoints, then controllers, then components
  const startNodes = graph.nodes.filter((n) => n.kind === 'entrypoint' || n.kind === 'controller' || n.kind === 'component');
  const roots = startNodes.length > 0 ? startNodes : graph.nodes.filter((n) => n.metrics.fanIn === 0 && n.metrics.fanOut > 0);

  const flows = [];
  const seenSignatures = new Set();

  for (const root of roots) {
    if (flows.length >= maxFlows) break;

    function dfs(currentId, pathNodes, pathEdges, visited) {
      if (flows.length >= maxFlows) return;
      const outEdges = adj.get(currentId) || [];

      const isSink =
        outEdges.length === 0 ||
        pathNodes.length >= maxDepth ||
        ['database', 'external'].includes(nodeById.get(currentId)?.kind);

      if (pathNodes.length >= 2 && isSink) {
        const sig = pathNodes.join('->');
        if (!seenSignatures.has(sig)) {
          seenSignatures.add(sig);

          const hasRoutes = pathNodes.some((id) => (nodeById.get(id)?.routes?.length || 0) > 0);
          const steps = pathNodes.map((id, idx) => {
            const node = nodeById.get(id);
            const incomingEdge = idx > 0 ? pathEdges[idx - 1] : null;
            return {
              nodeId: id,
              label: node.label,
              kind: node.kind,
              layer: node.layer,
              action: describeFlowStep(node, idx === 0),
              confidence: incomingEdge ? incomingEdge.confidence : 'confirmed',
              evidence: incomingEdge?.evidence?.[0] || node.evidence?.[0] || null,
            };
          });

          // Add explicit response return path when an entry/controller initiates a request flow
          const responsePath =
            hasRoutes || root.kind === 'entrypoint' || root.kind === 'controller'
              ? [...pathNodes].reverse().slice(1).map((id) => ({
                  nodeId: id,
                  label: nodeById.get(id).label,
                  kind: nodeById.get(id).kind,
                }))
              : [];

          flows.push({
            id: `flow-${flows.length + 1}`,
            title: `${nodeById.get(pathNodes[0]).label} -> ${nodeById.get(pathNodes[pathNodes.length - 1]).label}`,
            confidence: pathEdges.every((e) => e.confidence === 'confirmed') ? 'confirmed' : 'inferred',
            steps,
            responsePath,
          });
        }
        if (outEdges.length === 0 || pathNodes.length >= maxDepth) return;
      }

      for (const edge of outEdges) {
        if (visited.has(edge.target)) continue;
        visited.add(edge.target);
        dfs(edge.target, [...pathNodes, edge.target], [...pathEdges, edge], visited);
        visited.delete(edge.target);
      }
    }

    dfs(root.id, [root.id], [], new Set([root.id]));
  }

  graph.dataFlows = flows;
  return flows;
}

function describeFlowStep(node, isStart) {
  if (isStart && node.routes?.length > 0) {
    const r = node.routes[0];
    return `Receives ${r.method} ${r.path}`;
  }
  if (node.kind === 'entrypoint') return 'Initializes execution & dispatches request';
  if (node.kind === 'controller') return 'Validates & routes request to service layer';
  if (node.kind === 'component') return 'Captures UI interaction & invokes state/API';
  if (node.kind === 'service') return 'Executes business logic & coordinates dependencies';
  if (node.kind === 'model') return 'Shapes domain entity / schema';
  if (node.kind === 'database') return 'Performs persistence read/write operation';
  if (node.kind === 'external') return 'Executes outbound external API/SDK call';
  return 'Processes module data';
}
