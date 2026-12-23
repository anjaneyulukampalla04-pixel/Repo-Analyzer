import { computeLayeredLayout } from './svg.js';

function escapeHtmlJson(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

function escapeHtml(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Render a self-contained single-file interactive HTML architecture explorer.
 * Zero external CDN dependencies so it works completely offline via file://.
 * @param {object} graph
 * @param {{ mermaidArch: string, mermaidDataFlow: string }} diagrams
 * @returns {string}
 */
export function renderInteractiveHtml(graph, diagrams) {
  const { positions, width, height } = computeLayeredLayout(graph.nodes);
  const initialPositions = {};
  for (const [id, pos] of positions.entries()) {
    initialPositions[id] = pos;
  }

  const payload = {
    graph,
    initialPositions,
    canvasSize: { width, height },
    mermaidArch: diagrams.mermaidArch,
    mermaidDataFlow: diagrams.mermaidDataFlow,
    qualityReport: diagrams.qualityReport || null,
  };

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(graph.repoName)} — Interactive Architecture Explorer</title>
  <style>
    :root {
      --bg: #0f172a;
      --panel: #1e293b;
      --panel-alt: #0b1220;
      --border: #334155;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --danger: #ef4444;
      --warn: #f59e0b;
      --ok: #22c55e;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      height: 100vh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 16px;
      background: var(--panel);
      border-bottom: 1px solid var(--border);
    }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand h1 { font-size: 16px; margin: 0; }
    .pill {
      font-size: 11px;
      padding: 2px 8px;
      border-radius: 999px;
      background: #0f172a;
      border: 1px solid var(--border);
      color: var(--muted);
    }
    .toolbar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    button, select, input[type="search"] {
      background: var(--panel-alt);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 6px 10px;
      font-size: 12px;
    }
    button { cursor: pointer; }
    button:hover { border-color: var(--accent); }
    button.active { background: #0284c7; border-color: #38bdf8; color: #fff; }
    input[type="search"] { min-width: 210px; }
    .subbar {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
      padding: 7px 16px;
      background: var(--panel-alt);
      border-bottom: 1px solid var(--border);
      font-size: 12px;
    }
    .subbar label { display: inline-flex; align-items: center; gap: 4px; color: var(--muted); cursor: pointer; }
    main {
      flex: 1;
      display: grid;
      grid-template-columns: 1fr 370px;
      min-height: 0;
    }
    .stage {
      position: relative;
      overflow: hidden;
      background: radial-gradient(circle at 1px 1px, #1e293b 1px, transparent 0);
      background-size: 24px 24px;
    }
    svg#archCanvas { width: 100%; height: 100%; cursor: grab; display: block; }
    svg#archCanvas.panning { cursor: grabbing; }
    .canvas-controls {
      position: absolute;
      left: 14px;
      bottom: 14px;
      display: flex;
      gap: 6px;
      background: rgba(15, 23, 42, 0.9);
      padding: 6px;
      border-radius: 8px;
      border: 1px solid var(--border);
    }
    .legend {
      position: absolute;
      right: 14px;
      bottom: 14px;
      background: rgba(15, 23, 42, 0.92);
      padding: 8px 12px;
      border-radius: 8px;
      border: 1px solid var(--border);
      font-size: 11px;
      color: var(--muted);
      display: flex;
      gap: 12px;
    }
    aside {
      background: var(--panel);
      border-left: 1px solid var(--border);
      overflow-y: auto;
      padding: 14px 16px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .card {
      background: var(--panel-alt);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px;
    }
    .card h2, .card h3 { margin: 0 0 8px 0; font-size: 13px; color: var(--accent); }
    .meta-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; font-size: 12px; }
    .stat { background: var(--panel); padding: 6px 8px; border-radius: 6px; border: 1px solid var(--border); }
    .stat strong { display: block; font-size: 14px; color: var(--text); }
    ul.clean { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
    .link-btn {
      background: none;
      border: none;
      color: var(--accent);
      padding: 0;
      text-align: left;
      font-size: 12px;
      cursor: pointer;
      text-decoration: underline;
    }
    .badge {
      display: inline-block;
      font-size: 10px;
      padding: 1px 6px;
      border-radius: 4px;
      margin-left: 4px;
      border: 1px solid var(--border);
    }
    .badge.confirmed { color: #86efac; border-color: #15803d; }
    .badge.inferred { color: #fde68a; border-color: #b45309; }
    .badge.cycle { color: #fca5a5; border-color: #dc2626; }
    .flow-panel {
      display: none;
      padding: 18px;
      overflow-y: auto;
      height: 100%;
      gap: 12px;
      flex-direction: column;
    }
    .flow-panel.visible { display: flex; }
    .flow-steps { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
    .flow-step {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 8px 10px;
      font-size: 12px;
      cursor: pointer;
    }
    .flow-step:hover { border-color: var(--accent); }
    pre.code-box {
      background: #020617;
      border: 1px solid var(--border);
      padding: 8px;
      border-radius: 6px;
      font-size: 11px;
      overflow-x: auto;
      color: #cbd5e1;
      margin: 6px 0 0 0;
    }
    @media (max-width: 960px) {
      main { grid-template-columns: 1fr; grid-template-rows: 58vh 1fr; }
      aside { border-left: none; border-top: 1px solid var(--border); }
    }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <h1>${escapeHtml(graph.repoName)} — Architecture Explorer</h1>
      <span class="pill">${graph.summary?.totalNodes ?? graph.nodes.length} nodes</span>
      <span class="pill">${graph.summary?.totalDirectEdges ?? graph.edges.length} direct edges</span>
      <span class="pill">${graph.summary?.circularDependencyCount ?? 0} cycles</span>
    </div>
    <div class="toolbar">
      <button id="viewArchBtn" class="active">Architecture Graph</button>
      <button id="viewDepsBtn">Dependencies &amp; Cycles</button>
      <button id="viewFlowBtn">Data Flows (${(graph.dataFlows || []).length})</button>
      <input id="searchInput" type="search" placeholder="Search modules, files, patterns..." />
      <select id="kindFilter">
        <option value="all">All Types</option>
        <option value="entrypoint">Entrypoints</option>
        <option value="controller">Controllers</option>
        <option value="component">Components</option>
        <option value="service">Services</option>
        <option value="model">Models</option>
        <option value="database">Databases</option>
        <option value="external">External APIs</option>
        <option value="module">Modules</option>
      </select>
      <button id="exportMmdBtn">Export Mermaid</button>
      <button id="exportSvgBtn">Export SVG</button>
      <button id="exportPngBtn">Export PNG</button>
      <button id="exportJsonBtn">Export JSON</button>
    </div>
  </header>

  <div class="subbar">
    <label><input type="checkbox" id="toggleCluster" ${graph.summary?.isLargeGraph ? 'checked' : ''} /> Clustered Overview (large graphs)</label>
    <label><input type="checkbox" id="toggleInferred" checked /> Show Inferred Edges</label>
    <label><input type="checkbox" id="toggleIndirect" /> Show Indirect Dependencies</label>
    <label><input type="checkbox" id="toggleCyclesOnly" /> Cycles Only</label>
    <label><input type="checkbox" id="toggleCoupledOnly" /> Highly Coupled Only</label>
    <span id="statusMsg" style="margin-left:auto;color:#94a3b8;">Click any node to inspect details &amp; highlight dependencies. Drag nodes to rearrange.</span>
  </div>

  <main>
    <div class="stage">
      <svg id="archCanvas"></svg>
      <div id="flowPanel" class="flow-panel"></div>
      <div class="canvas-controls">
        <button id="zoomInBtn" title="Zoom In">+</button>
        <button id="zoomOutBtn" title="Zoom Out">-</button>
        <button id="fitBtn" title="Fit to Screen">Fit</button>
        <button id="resetBtn" title="Reset Layout & Selection">Reset</button>
      </div>
      <div class="legend">
        <span><b style="color:#94a3b8;">Solid:</b> Confirmed</span>
        <span><b style="color:#fde68a;">Dashed:</b> Inferred</span>
        <span><b style="color:#fca5a5;">Red:</b> Circular</span>
        <span><b style="color:#c084fc;">Purple:</b> Indirect</span>
      </div>
    </div>

    <aside id="detailPanel">
      <div class="card">
        <h2>Repository Summary</h2>
        <div class="meta-grid">
          <div class="stat"><span>Confirmed Edges</span><strong>${graph.summary?.confirmedDirectEdges ?? 0}</strong></div>
          <div class="stat"><span>Inferred Edges</span><strong>${graph.summary?.inferredDirectEdges ?? 0}</strong></div>
          <div class="stat"><span>Indirect Deps</span><strong>${graph.summary?.totalIndirectEdges ?? 0}</strong></div>
          <div class="stat"><span>Highly Coupled</span><strong>${graph.summary?.highlyCoupledCount ?? 0}</strong></div>
        </div>
      </div>
      ${
        diagrams.qualityReport
          ? `<div class="card"><h2>Quality &amp; Risk Health</h2><div class="meta-grid"><div class="stat"><span>Health Index</span><strong>${diagrams.qualityReport.healthOverview.deterministicOverallIndex}/100</strong></div><div class="stat"><span>Total Findings</span><strong>${diagrams.qualityReport.healthOverview.totalFindings}</strong></div></div></div>`
          : ''
      }
      <div id="selectedContent" class="card">
        <h2>Module Inspector</h2>
        <p style="font-size:12px;color:#94a3b8;margin:0;">Select a node in the graph or search above to inspect purpose, responsibilities, files, dependencies, patterns, and source evidence.</p>
      </div>
      ${
        (graph.unresolvedReferences || []).length > 0
          ? `<div class="card"><h3>Unresolved / Dynamic References (${graph.unresolvedReferences.length})</h3><ul class="clean">${graph.unresolvedReferences
              .slice(0, 8)
              .map(
                (u) =>
                  `<li><code>${escapeHtml(u.source)}:${u.line}</code> → <code>${escapeHtml(u.specifier)}</code> <span class="badge inferred">${escapeHtml(
                    u.reason
                  )}</span></li>`
              )
              .join('')}</ul></div>`
          : ''
      }
    </aside>
  </main>

  <script id="repo-analyzer-data" type="application/json">${escapeHtmlJson(payload)}</script>
  <script>
    (function() {
      const data = JSON.parse(document.getElementById('repo-analyzer-data').textContent);
      const graph = data.graph;
      const svg = document.getElementById('archCanvas');
      const flowPanel = document.getElementById('flowPanel');
      const selectedContent = document.getElementById('selectedContent');
      const statusMsg = document.getElementById('statusMsg');

      const KIND_STYLE = {
        entrypoint: { fill: '#1e3a8a', stroke: '#60a5fa', text: '#eff6ff' },
        component:  { fill: '#0c4a6e', stroke: '#38bdf8', text: '#f0f9ff' },
        controller: { fill: '#4c1d95', stroke: '#a78bfa', text: '#f5f3ff' },
        service:    { fill: '#14532d', stroke: '#4ade80', text: '#f0fdf4' },
        model:      { fill: '#78350f', stroke: '#fbbf24', text: '#fffbeb' },
        database:   { fill: '#831843', stroke: '#f472b6', text: '#fdf2f8' },
        external:   { fill: '#334155', stroke: '#94a3b8', text: '#f8fafc' },
        module:     { fill: '#1e293b', stroke: '#64748b', text: '#f1f5f9' }
      };

      const state = {
        view: 'arch',
        selectedId: null,
        search: '',
        kind: 'all',
        clustered: Boolean(document.getElementById('toggleCluster').checked),
        showInferred: true,
        showIndirect: false,
        cyclesOnly: false,
        coupledOnly: false,
        positions: JSON.parse(JSON.stringify(data.initialPositions)),
        clusterPositions: {},
        transform: { x: 20, y: 20, k: 0.9 }
      };

      // Initialize cluster positions in grid
      (graph.clusters || []).forEach((c, idx) => {
        const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(graph.clusters.length))));
        state.clusterPositions[c.id] = {
          x: 60 + (idx % cols) * 260,
          y: 60 + Math.floor(idx / cols) * 120,
          w: 220,
          h: 64
        };
      });

      const nodeById = new Map(graph.nodes.map(n => [n.id, n]));

      function getActiveGraph() {
        if (state.clustered && (graph.clusters || []).length > 1 && state.view === 'arch') {
          const nodes = graph.clusters.map(c => ({
            id: c.id,
            label: c.label + ' (' + c.nodeIds.length + ')',
            kind: 'module',
            isCluster: true,
            clusterData: c,
            metrics: { inCycle: false, isHighlyCoupled: false }
          }));
          const edges = (graph.clusterEdges || []).map(ce => ({
            id: ce.id,
            source: ce.source,
            target: ce.target,
            kind: 'direct',
            confidence: ce.confirmedCount > 0 ? 'confirmed' : 'inferred',
            isCycleEdge: false,
            count: ce.count
          }));
          return { nodes, edges, posMap: state.clusterPositions };
        }

        const q = state.search.trim().toLowerCase();
        const nodes = graph.nodes.filter(n => {
          if (state.kind !== 'all' && n.kind !== state.kind) return false;
          if (state.cyclesOnly && !n.metrics.inCycle) return false;
          if (state.coupledOnly && !n.metrics.isHighlyCoupled) return false;
          if (q) {
            const hay = [n.label, n.id, n.purpose, ...(n.patterns || []), ...(n.responsibilities || [])].join(' ').toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
        const visibleIds = new Set(nodes.map(n => n.id));
        let edges = graph.edges.filter(e => visibleIds.has(e.source) && visibleIds.has(e.target));
        if (!state.showInferred) edges = edges.filter(e => e.confidence === 'confirmed');
        if (state.cyclesOnly) edges = edges.filter(e => e.isCycleEdge);
        if (state.showIndirect || state.view === 'deps') {
          const ind = (graph.indirectEdges || []).filter(e =>
            visibleIds.has(e.source) && visibleIds.has(e.target) && (state.showInferred || e.confidence === 'confirmed')
          );
          edges = edges.concat(ind);
        }
        return { nodes, edges, posMap: state.positions };
      }

      function renderSvgGraph() {
        const { nodes, edges, posMap } = getActiveGraph();
        const selected = state.selectedId;
        const connectedIds = new Set();
        if (selected) {
          connectedIds.add(selected);
          edges.forEach(e => {
            if (e.source === selected) connectedIds.add(e.target);
            if (e.target === selected) connectedIds.add(e.source);
          });
        }

        const ns = 'http://www.w3.org/2000/svg';
        svg.innerHTML = '';

        const defs = document.createElementNS(ns, 'defs');
        [['confirmed', '#64748b'], ['inferred', '#fbbf24'], ['cycle', '#ef4444'], ['indirect', '#a855f7'], ['highlight', '#38bdf8']].forEach(([name, color]) => {
          const marker = document.createElementNS(ns, 'marker');
          marker.setAttribute('id', 'm-' + name);
          marker.setAttribute('viewBox', '0 0 10 10');
          marker.setAttribute('refX', '9');
          marker.setAttribute('refY', '5');
          marker.setAttribute('markerWidth', '7');
          marker.setAttribute('markerHeight', '7');
          marker.setAttribute('orient', 'auto-start-reverse');
          const p = document.createElementNS(ns, 'path');
          p.setAttribute('d', 'M 0 1 L 10 5 L 0 9 z');
          p.setAttribute('fill', color);
          marker.appendChild(p);
          defs.appendChild(marker);
        });
        svg.appendChild(defs);

        const viewport = document.createElementNS(ns, 'g');
        viewport.setAttribute('transform', 'translate(' + state.transform.x + ',' + state.transform.y + ') scale(' + state.transform.k + ')');
        svg.appendChild(viewport);

        // Draw edges
        edges.forEach(edge => {
          const s = posMap[edge.source];
          const t = posMap[edge.target];
          if (!s || !t) return;

          const x1 = s.x + s.w / 2;
          const y1 = s.y + s.h;
          const x2 = t.x + t.w / 2;
          const y2 = t.y;
          const dy = Math.max(30, Math.abs(y2 - y1) * 0.45);
          const d = 'M ' + x1 + ' ' + y1 + ' C ' + x1 + ' ' + (y1 + dy) + ', ' + x2 + ' ' + (y2 - dy) + ', ' + x2 + ' ' + y2;

          const isConnected = !selected || edge.source === selected || edge.target === selected;
          const path = document.createElementNS(ns, 'path');
          path.setAttribute('d', d);
          path.setAttribute('fill', 'none');
          let color = '#64748b';
          let marker = 'confirmed';
          if (edge.isCycleEdge) { color = '#ef4444'; marker = 'cycle'; }
          else if (edge.kind === 'indirect') { color = '#a855f7'; marker = 'indirect'; }
          else if (edge.confidence === 'inferred') { color = '#fbbf24'; marker = 'inferred'; }
          if (selected && (edge.source === selected || edge.target === selected) && !edge.isCycleEdge) {
            color = '#38bdf8';
            marker = 'highlight';
          }
          path.setAttribute('stroke', color);
          path.setAttribute('stroke-width', isConnected ? (edge.isCycleEdge ? '2.4' : '1.8') : '1');
          path.setAttribute('opacity', isConnected ? '0.95' : '0.18');
          if (edge.confidence === 'inferred' || edge.kind === 'indirect' || edge.isCycleEdge) {
            path.setAttribute('stroke-dasharray', edge.kind === 'indirect' ? '3 4' : '6 4');
          }
          path.setAttribute('marker-end', 'url(#m-' + marker + ')');
          viewport.appendChild(path);
        });

        // Draw nodes
        nodes.forEach(node => {
          const pos = posMap[node.id];
          if (!pos) return;
          const palette = KIND_STYLE[node.kind] || KIND_STYLE.module;
          const dimmed = selected && !connectedIds.has(node.id);
          const isSelected = selected === node.id;

          const g = document.createElementNS(ns, 'g');
          g.setAttribute('transform', 'translate(' + pos.x + ',' + pos.y + ')');
          g.setAttribute('opacity', dimmed ? '0.28' : '1');
          g.style.cursor = 'pointer';

          const rect = document.createElementNS(ns, 'rect');
          rect.setAttribute('width', pos.w);
          rect.setAttribute('height', pos.h);
          rect.setAttribute('rx', '8');
          rect.setAttribute('fill', palette.fill);
          rect.setAttribute('stroke', isSelected ? '#38bdf8' : (node.metrics?.inCycle ? '#ef4444' : palette.stroke));
          rect.setAttribute('stroke-width', isSelected ? '3' : (node.metrics?.inCycle || node.metrics?.isHighlyCoupled ? '2.2' : '1.5'));
          g.appendChild(rect);

          const title = document.createElementNS(ns, 'text');
          title.setAttribute('x', '10');
          title.setAttribute('y', '23');
          title.setAttribute('fill', palette.text);
          title.setAttribute('font-size', '12');
          title.setAttribute('font-weight', '600');
          title.textContent = node.label.length > 26 ? node.label.slice(0, 25) + '...' : node.label;
          g.appendChild(title);

          const sub = document.createElementNS(ns, 'text');
          sub.setAttribute('x', '10');
          sub.setAttribute('y', '42');
          sub.setAttribute('fill', '#cbd5e1');
          sub.setAttribute('font-size', '10');
          const tags = [node.isCluster ? 'cluster' : node.kind];
          if (node.metrics?.inCycle) tags.push('cycle');
          if (node.metrics?.isHighlyCoupled) tags.push('coupled');
          sub.textContent = tags.join(' • ');
          g.appendChild(sub);

          // Drag & select behavior
          let dragStart = null;
          let moved = false;
          g.addEventListener('pointerdown', (ev) => {
            ev.stopPropagation();
            dragStart = { clientX: ev.clientX, clientY: ev.clientY, origX: pos.x, origY: pos.y };
            moved = false;
            g.setPointerCapture(ev.pointerId);
          });
          g.addEventListener('pointermove', (ev) => {
            if (!dragStart) return;
            const dx = (ev.clientX - dragStart.clientX) / state.transform.k;
            const dy = (ev.clientY - dragStart.clientY) / state.transform.k;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
            pos.x = Math.round(dragStart.origX + dx);
            pos.y = Math.round(dragStart.origY + dy);
            renderSvgGraph();
          });
          g.addEventListener('pointerup', (ev) => {
            if (!dragStart) return;
            dragStart = null;
            if (!moved) {
              if (node.isCluster) {
                state.clustered = false;
                document.getElementById('toggleCluster').checked = false;
                state.selectedId = node.clusterData.nodeIds[0] || null;
                statusMsg.textContent = 'Expanded cluster ' + node.clusterData.label;
              } else {
                state.selectedId = node.id;
              }
              renderAll();
            }
          });

          viewport.appendChild(g);
        });
      }

      function selectNode(id) {
        if (!nodeById.has(id)) return;
        state.selectedId = id;
        if (state.clustered) {
          state.clustered = false;
          document.getElementById('toggleCluster').checked = false;
        }
        if (state.view === 'flow') {
          switchView('arch');
        }
        renderAll();
      }

      function renderDetailPanel() {
        const node = state.selectedId ? nodeById.get(state.selectedId) : null;
        if (!node) {
          selectedContent.innerHTML = '<h2>Module Inspector</h2><p style="font-size:12px;color:#94a3b8;margin:0;">Select any node in the graph to view its purpose, responsibilities, files, dependencies, dependents, entry points, patterns, and source evidence.</p>';
          return;
        }

        const outgoing = graph.edges.filter(e => e.source === node.id);
        const incoming = graph.edges.filter(e => e.target === node.id);
        const indirectOut = (graph.indirectEdges || []).filter(e => e.source === node.id);
        const moduleRisks = (data.qualityReport?.findings || []).filter(f => (f.affectedFiles || []).includes(node.id));

        function edgeItems(edges, isIncoming) {
          if (edges.length === 0) return '<li style="color:#64748b;">None detected</li>';
          return edges.map(e => {
            const targetId = isIncoming ? e.source : e.target;
            const targetNode = nodeById.get(targetId);
            const lbl = targetNode ? targetNode.label : targetId;
            return '<li><button class="link-btn" data-jump="' + encodeURIComponent(targetId) + '">' + escapeJsHtml(lbl) + '</button>'
              + '<span class="badge ' + e.confidence + '">' + e.confidence + '</span>'
              + (e.isCycleEdge ? '<span class="badge cycle">cycle</span>' : '')
              + (e.hops ? '<span class="badge">hops:' + e.hops + '</span>' : '')
              + '</li>';
          }).join('');
        }

        selectedContent.innerHTML =
          '<h2>' + escapeJsHtml(node.label) + ' <span class="badge">' + escapeJsHtml(node.kind) + '</span>'
          + (node.metrics?.inCycle ? '<span class="badge cycle">circular</span>' : '')
          + (node.metrics?.isHighlyCoupled ? '<span class="badge inferred">highly coupled</span>' : '')
          + (moduleRisks.length ? '<span class="badge cycle">risks: ' + moduleRisks.length + '</span>' : '') + '</h2>'
          + '<p style="font-size:12px;margin:4px 0 8px 0;">' + escapeJsHtml(node.purpose) + '</p>'
          + '<div class="meta-grid" style="margin-bottom:10px;">'
          + '<div class="stat"><span>Fan-In / Out</span><strong>' + node.metrics.fanIn + ' / ' + node.metrics.fanOut + '</strong></div>'
          + '<div class="stat"><span>LOC</span><strong>' + (node.loc || 0) + '</strong></div>'
          + '</div>'
          + '<h3>Responsibilities</h3><ul class="clean">' + (node.responsibilities || []).map(r => '<li>• ' + escapeJsHtml(r) + '</li>').join('') + '</ul>'
          + '<h3 style="margin-top:10px;">Important Files</h3><ul class="clean">' + ((node.importantFiles || []).length ? node.importantFiles.map(f => '<li><code>' + escapeJsHtml(f) + '</code></li>').join('') : '<li style="color:#64748b;">External integration</li>') + '</ul>'
          + '<h3 style="margin-top:10px;">Direct Dependencies (' + outgoing.length + ')</h3><ul class="clean">' + edgeItems(outgoing, false) + '</ul>'
          + '<h3 style="margin-top:10px;">Indirect Dependencies (' + indirectOut.length + ')</h3><ul class="clean">' + edgeItems(indirectOut.slice(0, 12), false) + '</ul>'
          + '<h3 style="margin-top:10px;">Dependent Modules (' + incoming.length + ')</h3><ul class="clean">' + edgeItems(incoming, true) + '</ul>'
          + '<h3 style="margin-top:10px;">Entry Points</h3><ul class="clean">' + ((node.entryPoints || []).length ? node.entryPoints.map(ep => '<li><code>' + escapeJsHtml(ep) + '</code></li>').join('') : '<li style="color:#64748b;">None</li>') + '</ul>'
          + '<h3 style="margin-top:10px;">Architectural Patterns</h3><ul class="clean">' + ((node.patterns || []).length ? node.patterns.map(p => '<li>• ' + escapeJsHtml(p) + '</li>').join('') : '<li style="color:#64748b;">None detected</li>') + '</ul>'
          + '<h3 style="margin-top:10px;">Evidence References</h3><ul class="clean">' + (node.evidence || []).slice(0, 8).map(ev => {
            const sLine = ev.startLine || ev.line || 1;
            const eLine = ev.endLine || sLine;
            const locText = ev.file + ' (lines ' + sLine + (eLine !== sLine ? '-' + eLine : '') + ')';
            const symText = ev.symbol ? ' [' + escapeJsHtml(ev.symbol) + ']' : '';
            const typeBadge = ev.evidenceType ? '<span class="badge">' + escapeJsHtml(ev.evidenceType) + '</span>' : '';
            const locHtml = ev.sourceLink && /^https?:\/\//.test(ev.sourceLink)
              ? '<a href="' + escapeJsHtml(ev.sourceLink) + '" target="_blank" rel="noopener" style="color:#38bdf8;"><code>' + escapeJsHtml(locText) + '</code></a>'
              : '<code>' + escapeJsHtml(locText) + '</code>';
            return '<li>' + locHtml + escapeJsHtml(symText) + typeBadge + ' — ' + escapeJsHtml(ev.reason || ev.explanation || ev.snippet || '') + '</li>';
          }).join('') + '</ul>';

        selectedContent.querySelectorAll('[data-jump]').forEach(btn => {
          btn.addEventListener('click', () => selectNode(decodeURIComponent(btn.getAttribute('data-jump'))));
        });
      }

      function renderFlowView() {
        const flows = graph.dataFlows || [];
        if (flows.length === 0) {
          flowPanel.innerHTML = '<div class="card"><h2>Data Flow Visualization</h2><p style="font-size:12px;color:#94a3b8;">No end-to-end entry-to-sink data flows could be established from repository evidence.</p></div>';
          return;
        }
        flowPanel.innerHTML = flows.map(flow => {
          const stepsHtml = flow.steps.map((s, idx) =>
            (idx > 0 ? '<span style="color:#64748b;">→</span>' : '')
            + '<div class="flow-step" data-jump="' + encodeURIComponent(s.nodeId) + '">'
            + '<strong>' + escapeJsHtml(s.label) + '</strong> <span class="badge ' + s.confidence + '">' + escapeJsHtml(s.kind) + '</span>'
            + '<div style="color:#94a3b8;font-size:11px;margin-top:3px;">' + escapeJsHtml(s.action) + '</div>'
            + (s.evidence ? '<div style="color:#64748b;font-size:10px;margin-top:2px;">' + escapeJsHtml(s.evidence.file + ':' + s.evidence.line) + '</div>' : '')
            + '</div>'
          ).join('');
          const respHtml = (flow.responsePath || []).length
            ? '<div style="margin-top:8px;font-size:11px;color:#94a3b8;">Response path: ' + flow.responsePath.map(r => escapeJsHtml(r.label)).join(' → ') + '</div>'
            : '';
          return '<div class="card"><h2>' + escapeJsHtml(flow.title) + ' <span class="badge ' + flow.confidence + '">' + flow.confidence + '</span></h2><div class="flow-steps">' + stepsHtml + '</div>' + respHtml + '</div>';
        }).join('');

        flowPanel.querySelectorAll('[data-jump]').forEach(el => {
          el.addEventListener('click', () => selectNode(decodeURIComponent(el.getAttribute('data-jump'))));
        });
      }

      function escapeJsHtml(s) {
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      }

      function switchView(view) {
        state.view = view;
        document.getElementById('viewArchBtn').classList.toggle('active', view === 'arch');
        document.getElementById('viewDepsBtn').classList.toggle('active', view === 'deps');
        document.getElementById('viewFlowBtn').classList.toggle('active', view === 'flow');
        svg.style.display = view === 'flow' ? 'none' : 'block';
        flowPanel.classList.toggle('visible', view === 'flow');
        if (view === 'deps') {
          state.clustered = false;
          document.getElementById('toggleCluster').checked = false;
          state.showIndirect = true;
          document.getElementById('toggleIndirect').checked = true;
        }
        renderAll();
      }

      function renderAll() {
        if (state.view === 'flow') renderFlowView();
        else renderSvgGraph();
        renderDetailPanel();
      }

      // Panning & wheel zoom
      let panStart = null;
      svg.addEventListener('pointerdown', (ev) => {
        if (ev.target !== svg) return;
        panStart = { x: ev.clientX, y: ev.clientY, tx: state.transform.x, ty: state.transform.y };
        svg.classList.add('panning');
      });
      window.addEventListener('pointermove', (ev) => {
        if (!panStart) return;
        state.transform.x = panStart.tx + (ev.clientX - panStart.x);
        state.transform.y = panStart.ty + (ev.clientY - panStart.y);
        renderSvgGraph();
      });
      window.addEventListener('pointerup', () => { panStart = null; svg.classList.remove('panning'); });
      svg.addEventListener('wheel', (ev) => {
        ev.preventDefault();
        const factor = ev.deltaY < 0 ? 1.1 : 0.9;
        state.transform.k = Math.max(0.25, Math.min(3, state.transform.k * factor));
        renderSvgGraph();
      }, { passive: false });

      // Controls & filters
      document.getElementById('viewArchBtn').addEventListener('click', () => switchView('arch'));
      document.getElementById('viewDepsBtn').addEventListener('click', () => switchView('deps'));
      document.getElementById('viewFlowBtn').addEventListener('click', () => switchView('flow'));
      document.getElementById('searchInput').addEventListener('input', (e) => { state.search = e.target.value; renderSvgGraph(); });
      document.getElementById('kindFilter').addEventListener('change', (e) => { state.kind = e.target.value; renderSvgGraph(); });
      document.getElementById('toggleCluster').addEventListener('change', (e) => { state.clustered = e.target.checked; renderSvgGraph(); });
      document.getElementById('toggleInferred').addEventListener('change', (e) => { state.showInferred = e.target.checked; renderSvgGraph(); });
      document.getElementById('toggleIndirect').addEventListener('change', (e) => { state.showIndirect = e.target.checked; renderSvgGraph(); });
      document.getElementById('toggleCyclesOnly').addEventListener('change', (e) => { state.cyclesOnly = e.target.checked; renderSvgGraph(); });
      document.getElementById('toggleCoupledOnly').addEventListener('change', (e) => { state.coupledOnly = e.target.checked; renderSvgGraph(); });

      document.getElementById('zoomInBtn').addEventListener('click', () => { state.transform.k = Math.min(3, state.transform.k * 1.2); renderSvgGraph(); });
      document.getElementById('zoomOutBtn').addEventListener('click', () => { state.transform.k = Math.max(0.25, state.transform.k / 1.2); renderSvgGraph(); });
      document.getElementById('fitBtn').addEventListener('click', () => {
        const rect = svg.getBoundingClientRect();
        const k = Math.min(1, (rect.width - 40) / data.canvasSize.width, (rect.height - 40) / data.canvasSize.height);
        state.transform = { x: 20, y: 20, k: Math.max(0.3, k) };
        renderSvgGraph();
      });
      document.getElementById('resetBtn').addEventListener('click', () => {
        state.positions = JSON.parse(JSON.stringify(data.initialPositions));
        state.selectedId = null;
        state.transform = { x: 20, y: 20, k: 0.9 };
        renderAll();
      });

      // Downloads
      function downloadText(filename, content, mime) {
        const blob = new Blob([content], { type: mime });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        URL.revokeObjectURL(a.href);
      }

      document.getElementById('exportMmdBtn').addEventListener('click', () => {
        const text = state.view === 'flow' ? data.mermaidDataFlow : data.mermaidArch;
        downloadText((state.view === 'flow' ? 'dataflow' : 'architecture') + '.mmd', text, 'text/plain');
      });
      document.getElementById('exportSvgBtn').addEventListener('click', () => {
        const clone = svg.cloneNode(true);
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        downloadText('architecture.svg', clone.outerHTML, 'image/svg+xml');
      });
      document.getElementById('exportJsonBtn').addEventListener('click', () => {
        downloadText('architecture-graph.json', JSON.stringify(graph, null, 2), 'application/json');
      });
      document.getElementById('exportPngBtn').addEventListener('click', () => {
        const clone = svg.cloneNode(true);
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        const rect = svg.getBoundingClientRect();
        const w = Math.max(800, Math.round(rect.width));
        const h = Math.max(600, Math.round(rect.height));
        clone.setAttribute('width', w);
        clone.setAttribute('height', h);
        const svgBlob = new Blob([clone.outerHTML], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(svgBlob);
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = w * 2;
          canvas.height = h * 2;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.scale(2, 2);
          ctx.drawImage(img, 0, 0);
          URL.revokeObjectURL(url);
          canvas.toBlob(blob => {
            if (!blob) return;
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = 'architecture.png';
            a.click();
            URL.revokeObjectURL(a.href);
          }, 'image/png');
        };
        img.src = url;
      });

      renderAll();
    })();
  </script>
</body>
</html>`;
}
