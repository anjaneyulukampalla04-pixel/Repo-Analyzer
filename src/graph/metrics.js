/**
 * Compute Tarjan Strongly Connected Components, indirect dependencies,
 * coupling metrics, and large-graph clustering on a canonical architecture graph.
 * @param {object} graph
 * @param {object} [options]
 * @param {number} [options.clusterThreshold=35]
 * @param {number} [options.maxIndirectHops=4]
 */
export function analyzeGraphMetrics(graph, options = {}) {
  const clusterThreshold = options.clusterThreshold ?? 35;
  const maxIndirectHops = options.maxIndirectHops ?? 4;

  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const adj = new Map();
  const revAdj = new Map();

  for (const n of graph.nodes) {
    adj.set(n.id, []);
    revAdj.set(n.id, []);
  }

  for (const e of graph.edges) {
    if (!nodeById.has(e.source) || !nodeById.has(e.target)) continue;
    adj.get(e.source).push(e);
    revAdj.get(e.target).push(e);
  }

  // 1. Fan-in, fan-out & coupling metrics
  for (const n of graph.nodes) {
    const fanOut = adj.get(n.id).length;
    const fanIn = revAdj.get(n.id).length;
    n.metrics.fanIn = fanIn;
    n.metrics.fanOut = fanOut;
    n.metrics.couplingScore = fanIn + fanOut;
  }

  const totalCoupling = graph.nodes.reduce((sum, n) => sum + n.metrics.couplingScore, 0);
  const avgCoupling = graph.nodes.length > 0 ? totalCoupling / graph.nodes.length : 0;
  const highCouplingCutoff = Math.max(4, Math.ceil(avgCoupling * 1.6));

  for (const n of graph.nodes) {
    n.metrics.isHighlyCoupled = n.metrics.couplingScore >= highCouplingCutoff;
  }

  // 2. Tarjan's SCC for Circular Dependency Detection
  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  const sccs = [];

  function strongConnect(v) {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const edge of adj.get(v) || []) {
      const w = edge.target;
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const component = [];
      while (true) {
        const w = stack.pop();
        onStack.delete(w);
        component.push(w);
        if (w === v) break;
      }
      if (component.length > 1) {
        sccs.push(component.sort());
      }
    }
  }

  for (const n of graph.nodes) {
    if (!indices.has(n.id)) {
      strongConnect(n.id);
    }
  }

  const cycleNodeSet = new Set();
  const cycles = sccs.map((members, idx) => {
    const memberSet = new Set(members);
    members.forEach((m) => cycleNodeSet.add(m));
    const cycleEdges = graph.edges.filter((e) => memberSet.has(e.source) && memberSet.has(e.target));
    for (const ce of cycleEdges) {
      ce.isCycleEdge = true;
    }
    return {
      id: `cycle-${idx + 1}`,
      nodes: members,
      edgeIds: cycleEdges.map((e) => e.id),
    };
  });

  for (const n of graph.nodes) {
    n.metrics.inCycle = cycleNodeSet.has(n.id);
  }

  // 3. Indirect (transitive) dependencies (depth 2..maxIndirectHops)
  const directSet = new Set(graph.edges.map((e) => `${e.source}->${e.target}`));
  const indirectMap = new Map();

  for (const startNode of graph.nodes) {
    const queue = [{ id: startNode.id, depth: 0, via: [], confidence: 'confirmed' }];
    const bestDepth = new Map([[startNode.id, 0]]);

    while (queue.length > 0) {
      const current = queue.shift();
      if (current.depth >= maxIndirectHops) continue;

      for (const edge of adj.get(current.id) || []) {
        const nextId = edge.target;
        const nextDepth = current.depth + 1;
        const nextConf = current.confidence === 'confirmed' && edge.confidence === 'confirmed' ? 'confirmed' : 'inferred';
        const nextVia = current.depth === 0 ? [nextId] : [...current.via, nextId];

        if (!bestDepth.has(nextId) || nextDepth < bestDepth.get(nextId)) {
          bestDepth.set(nextId, nextDepth);
          if (nextDepth >= 2 && nextId !== startNode.id && !directSet.has(`${startNode.id}->${nextId}`)) {
            const key = `${startNode.id}->${nextId}`;
            if (!indirectMap.has(key)) {
              indirectMap.set(key, {
                id: `ind:${key}`,
                source: startNode.id,
                target: nextId,
                kind: 'indirect',
                confidence: nextConf,
                hops: nextDepth,
                via: nextVia.slice(0, -1),
              });
            }
          }
          queue.push({ id: nextId, depth: nextDepth, via: nextVia, confidence: nextConf });
        }
      }
    }
  }

  // 4. Clustering for large graphs
  const clusterGroups = new Map();
  for (const n of graph.nodes) {
    const cId = n.cluster || 'root';
    if (!clusterGroups.has(cId)) {
      clusterGroups.set(cId, {
        id: cId,
        label: cId,
        nodeIds: [],
        totalLoc: 0,
        kinds: {},
      });
    }
    const grp = clusterGroups.get(cId);
    grp.nodeIds.push(n.id);
    grp.totalLoc += n.loc || 0;
    grp.kinds[n.kind] = (grp.kinds[n.kind] || 0) + 1;
  }

  const clusterEdgeMap = new Map();
  for (const e of graph.edges) {
    const srcCluster = nodeById.get(e.source)?.cluster || 'root';
    const tgtCluster = nodeById.get(e.target)?.cluster || 'root';
    if (srcCluster === tgtCluster) continue;
    const key = `${srcCluster}->${tgtCluster}`;
    if (!clusterEdgeMap.has(key)) {
      clusterEdgeMap.set(key, {
        id: `ce:${key}`,
        source: srcCluster,
        target: tgtCluster,
        count: 0,
        confirmedCount: 0,
        inferredCount: 0,
      });
    }
    const ce = clusterEdgeMap.get(key);
    ce.count += 1;
    if (e.confidence === 'confirmed') ce.confirmedCount += 1;
    else ce.inferredCount += 1;
  }

  graph.cycles = cycles;
  graph.indirectEdges = [...indirectMap.values()];
  graph.clusters = [...clusterGroups.values()].sort((a, b) => a.id.localeCompare(b.id));
  graph.clusterEdges = [...clusterEdgeMap.values()].sort((a, b) => a.id.localeCompare(b.id));
  graph.summary = {
    totalNodes: graph.nodes.length,
    totalDirectEdges: graph.edges.length,
    confirmedDirectEdges: graph.edges.filter((e) => e.confidence === 'confirmed').length,
    inferredDirectEdges: graph.edges.filter((e) => e.confidence === 'inferred').length,
    totalIndirectEdges: graph.indirectEdges.length,
    circularDependencyCount: cycles.length,
    highlyCoupledCount: graph.nodes.filter((n) => n.metrics.isHighlyCoupled).length,
    clusterCount: graph.clusters.length,
    isLargeGraph: graph.nodes.length > clusterThreshold,
    highCouplingCutoff,
    testFileCount: graph.repoMeta?.testFileCount ?? null,
  };

  return graph;
}
