const LAYER_ORDER = [
  'Entry & Interface',
  'Presentation / UI',
  'API & Routing',
  'Business & Application Logic',
  'Domain & Data Models',
  'Core & Utilities',
  'Persistence & Storage',
  'External Integrations',
];

const KIND_COLORS = {
  entrypoint: { fill: '#dbeafe', stroke: '#1d4ed8', text: '#1e3a8a' },
  component: { fill: '#e0f2fe', stroke: '#0284c7', text: '#0c4a6e' },
  controller: { fill: '#ede9fe', stroke: '#6d28d9', text: '#4c1d95' },
  service: { fill: '#dcfce7', stroke: '#15803d', text: '#14532d' },
  model: { fill: '#fef3c7', stroke: '#b45309', text: '#78350f' },
  database: { fill: '#fce7f3', stroke: '#be185d', text: '#831843' },
  external: { fill: '#f1f5f9', stroke: '#475569', text: '#0f172a' },
  module: { fill: '#f8fafc', stroke: '#64748b', text: '#1e293b' },
};

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncate(str, maxLen) {
  return str.length > maxLen ? `${str.slice(0, maxLen - 1)}...` : str;
}

/**
 * Compute deterministic layered node positions for SVG and interactive initial layout.
 * @param {Array<object>} nodes
 */
export function computeLayeredLayout(nodes) {
  const byLayer = new Map();
  for (const layer of LAYER_ORDER) byLayer.set(layer, []);

  for (const node of nodes) {
    const layer = byLayer.has(node.layer) ? node.layer : 'Core & Utilities';
    byLayer.get(layer).push(node);
  }

  const activeLayers = [...byLayer.entries()].filter(([, list]) => list.length > 0);
  const nodeW = 210;
  const nodeH = 58;
  const hGap = 36;
  const vGap = 78;
  const padX = 48;
  const padY = 64;

  const maxPerRow = Math.max(1, ...activeLayers.map(([, list]) => list.length));
  const canvasWidth = Math.max(820, padX * 2 + maxPerRow * nodeW + Math.max(0, maxPerRow - 1) * hGap);

  const positions = new Map();
  let currentY = padY;

  for (const [, list] of activeLayers) {
    const rowWidth = list.length * nodeW + Math.max(0, list.length - 1) * hGap;
    const startX = Math.max(padX, (canvasWidth - rowWidth) / 2);

    list.forEach((node, idx) => {
      positions.set(node.id, {
        x: Math.round(startX + idx * (nodeW + hGap)),
        y: Math.round(currentY),
        w: nodeW,
        h: nodeH,
      });
    });

    currentY += nodeH + vGap;
  }

  const canvasHeight = Math.max(420, currentY + 60);
  return { positions, width: canvasWidth, height: canvasHeight };
}

/**
 * Render a standalone deterministic SVG representation of the architecture graph.
 * @param {object} graph
 * @param {object} [options]
 * @param {'auto'|'full'|'clustered'} [options.mode='auto']
 * @returns {string}
 */
export function renderArchitectureSvg(graph, options = {}) {
  const mode = options.mode || 'auto';
  const useClustered =
    mode === 'clustered' || (mode === 'auto' && Boolean(graph.summary?.isLargeGraph && (graph.clusters?.length || 0) > 1));

  const renderNodes = useClustered
    ? graph.clusters.map((c) => ({
        id: c.id,
        label: `${c.label} (${c.nodeIds.length})`,
        kind: 'module',
        layer: 'Core & Utilities',
        metrics: { inCycle: false, isHighlyCoupled: false },
      }))
    : graph.nodes;

  const renderEdges = useClustered
    ? (graph.clusterEdges || []).map((ce) => ({
        source: ce.source,
        target: ce.target,
        confidence: ce.confirmedCount > 0 ? 'confirmed' : 'inferred',
        isCycleEdge: false,
      }))
    : graph.edges;

  const { positions, width, height } = useClustered
    ? computeClusterGridLayout(renderNodes)
    : computeLayeredLayout(renderNodes);

  const svgParts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif">`,
    `<defs>`,
    `  <marker id="arrow-confirmed" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">`,
    `    <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569"/>`,
    `  </marker>`,
    `  <marker id="arrow-inferred" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">`,
    `    <path d="M 0 1 L 10 5 L 0 9 z" fill="#94a3b8"/>`,
    `  </marker>`,
    `  <marker id="arrow-cycle" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">`,
    `    <path d="M 0 1 L 10 5 L 0 9 z" fill="#dc2626"/>`,
    `  </marker>`,
    `</defs>`,
    `<rect width="${width}" height="${height}" fill="#ffffff"/>`,
    `<text x="24" y="30" font-size="16" font-weight="700" fill="#0f172a">${escapeXml(
      `${graph.repoName} — Architecture Diagram${useClustered ? ' (Clustered View)' : ''}`
    )}</text>`,
  ];

  // Edges first (under nodes)
  for (const edge of renderEdges) {
    const src = positions.get(edge.source);
    const tgt = positions.get(edge.target);
    if (!src || !tgt) continue;

    const x1 = src.x + src.w / 2;
    const y1 = src.y + src.h;
    const x2 = tgt.x + tgt.w / 2;
    const y2 = tgt.y;
    const dy = Math.max(30, Math.abs(y2 - y1) * 0.45);
    const d = `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`;

    const isCycle = Boolean(edge.isCycleEdge);
    const isInferred = edge.confidence === 'inferred';
    const stroke = isCycle ? '#dc2626' : isInferred ? '#94a3b8' : '#475569';
    const dash = isInferred || isCycle ? ' stroke-dasharray="6 4"' : '';
    const marker = isCycle ? 'url(#arrow-cycle)' : isInferred ? 'url(#arrow-inferred)' : 'url(#arrow-confirmed)';

    svgParts.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${isCycle ? 2 : 1.5}"${dash} marker-end="${marker}"/>`);
  }

  // Nodes
  for (const node of renderNodes) {
    const pos = positions.get(node.id);
    if (!pos) continue;
    const palette = KIND_COLORS[node.kind] || KIND_COLORS.module;
    const border = node.metrics?.inCycle ? '#dc2626' : palette.stroke;
    const borderW = node.metrics?.inCycle || node.metrics?.isHighlyCoupled ? 2.5 : 1.5;

    svgParts.push(`<g data-node-id="${escapeXml(node.id)}">`);
    svgParts.push(
      `  <rect x="${pos.x}" y="${pos.y}" width="${pos.w}" height="${pos.h}" rx="8" ry="8" fill="${palette.fill}" stroke="${border}" stroke-width="${borderW}"/>`
    );
    svgParts.push(
      `  <text x="${pos.x + 12}" y="${pos.y + 24}" font-size="12" font-weight="600" fill="${palette.text}">${escapeXml(
        truncate(node.label, 25)
      )}</text>`
    );
    const meta = [node.kind];
    if (node.metrics?.inCycle) meta.push('cycle');
    if (node.metrics?.isHighlyCoupled) meta.push('coupled');
    svgParts.push(
      `  <text x="${pos.x + 12}" y="${pos.y + 43}" font-size="10" fill="#475569">${escapeXml(meta.join(' • '))}</text>`
    );
    svgParts.push(`</g>`);
  }

  // Footer legend
  const legendY = height - 22;
  svgParts.push(
    `<text x="24" y="${legendY}" font-size="11" fill="#475569">Solid: confirmed dependency | Dashed: inferred dependency | Red: circular dependency candidate</text>`
  );
  svgParts.push('</svg>');
  return svgParts.join('\n');
}

function computeClusterGridLayout(clusterNodes) {
  const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(clusterNodes.length))));
  const nodeW = 220;
  const nodeH = 60;
  const hGap = 40;
  const vGap = 60;
  const padX = 48;
  const padY = 64;
  const positions = new Map();

  clusterNodes.forEach((node, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    positions.set(node.id, {
      x: padX + col * (nodeW + hGap),
      y: padY + row * (nodeH + vGap),
      w: nodeW,
      h: nodeH,
    });
  });

  const rows = Math.max(1, Math.ceil(clusterNodes.length / cols));
  const width = Math.max(820, padX * 2 + cols * nodeW + Math.max(0, cols - 1) * hGap);
  const height = Math.max(420, padY + rows * (nodeH + vGap) + 50);
  return { positions, width, height };
}
