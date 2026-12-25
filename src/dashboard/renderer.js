import { computeLayeredLayout } from '../renderers/svg.js';
import { DASHBOARD_CSS } from './styles.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeJson(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

function renderCategoryHealthChart(health) {
  if (!health || !health.categoryHealth) {
    return '<p class="section-sub">Quality assessment data not provided for this run.</p>';
  }
  const cats = Object.entries(health.categoryHealth);
  const barHeight = 26;
  const gap = 12;
  const height = cats.length * (barHeight + gap) + 16;

  const rows = cats
    .map(([name, data], idx) => {
      const y = idx * (barHeight + gap) + 10;
      const score = Number(data.deterministicScore ?? 0);
      const fill = score >= 85 ? '#22c55e' : score >= 65 ? '#38bdf8' : score >= 45 ? '#f59e0b' : '#ef4444';
      const barW = Math.max(4, Math.round((score / 100) * 260));
      return `
        <g>
          <text x="0" y="${y + 17}" fill="#cbd5e1" font-size="12">${escapeHtml(name)}</text>
          <rect x="145" y="${y + 2}" width="260" height="20" rx="5" fill="#0b1120" stroke="#263449"/>
          <rect x="145" y="${y + 2}" width="${barW}" height="20" rx="5" fill="${fill}">
            <title>${escapeHtml(name)}: ${score}/100 (${data.totalFindings} findings)</title>
          </rect>
          <text x="415" y="${y + 16}" fill="#f1f5f9" font-size="12" font-weight="600">${score}/100</text>
        </g>`;
    })
    .join('');

  return `<svg viewBox="0 0 475 ${height}" width="100%" role="img" aria-label="Category Health Indicator Chart">${rows}</svg>`;
}

function renderSeverityDistributionChart(health) {
  if (!health || !health.bySeverity) {
    return '<p class="section-sub">No severity distribution data available.</p>';
  }
  const items = [
    ['Critical', health.bySeverity.Critical || 0, '#ef4444'],
    ['High', health.bySeverity.High || 0, '#f97316'],
    ['Medium', health.bySeverity.Medium || 0, '#eab308'],
    ['Low', health.bySeverity.Low || 0, '#38bdf8'],
    ['Informational', health.bySeverity.Informational || 0, '#94a3b8'],
  ];
  const total = items.reduce((acc, [, v]) => acc + v, 0);
  if (total === 0) {
    return '<p class="section-sub">Zero findings recorded across all severity tiers.</p>';
  }

  let offset = 0;
  const r = 48;
  const c = 2 * Math.PI * r;
  const segments = items
    .filter(([, v]) => v > 0)
    .map(([label, v, color]) => {
      const len = (v / total) * c;
      const dash = `${len.toFixed(2)} ${(c - len).toFixed(2)}`;
      const seg = `<circle cx="70" cy="70" r="${r}" fill="none" stroke="${color}" stroke-width="18" stroke-dasharray="${dash}" stroke-dashoffset="${(-offset).toFixed(
        2
      )}" transform="rotate(-90 70 70)"><title>${label}: ${v}</title></circle>`;
      offset += len;
      return seg;
    })
    .join('');

  const legend = items
    .map(
      ([label, v, color], idx) => `
      <g transform="translate(155, ${20 + idx * 22})">
        <rect width="11" height="11" rx="3" fill="${color}"/>
        <text x="18" y="10" fill="#cbd5e1" font-size="12">${label}: <tspan fill="#f1f5f9" font-weight="600">${v}</tspan></text>
      </g>`
    )
    .join('');

  return `<svg viewBox="0 0 330 140" width="100%" role="img" aria-label="Severity Distribution Donut Chart">
    ${segments}
    <text x="70" y="67" text-anchor="middle" fill="#f1f5f9" font-size="20" font-weight="700">${total}</text>
    <text x="70" y="83" text-anchor="middle" fill="#94a3b8" font-size="10">Findings</text>
    ${legend}
  </svg>`;
}

/**
 * Render the complete self-contained Professional Interactive HTML Report Dashboard.
 * @param {object} vm Normalized Dashboard ViewModel from `buildDashboardViewModel`.
 * @returns {string}
 */
export function renderDashboardHtml(vm) {
  const {
    overview,
    health,
    scoringMethodology,
    reliabilityOverview,
    confidenceMethodology,
    architecture,
    modules,
    findings,
    traceability,
    recommendations,
    executiveSummary,
  } = vm;

  const { positions, width: canvasW, height: canvasH } = computeLayeredLayout(architecture.nodes || []);
  const posMap = {};
  for (const [id, p] of positions.entries()) posMap[id] = p;

  const clientPayload = {
    overview,
    health,
    reliabilityOverview: reliabilityOverview || traceability?.reliabilityOverview || null,
    confidenceMethodology: confidenceMethodology || traceability?.confidenceMethodology || null,
    architecture: {
      nodes: architecture.nodes,
      edges: architecture.edges,
      clusters: architecture.clusters,
      clusterEdges: architecture.clusterEdges,
      dataFlows: architecture.dataFlows,
      mermaidArch: architecture.mermaidArch,
      mermaidDataFlow: architecture.mermaidDataFlow,
      isLargeGraph: architecture.isLargeGraph,
    },
    initialPositions: posMap,
    canvasSize: { width: canvasW, height: canvasH },
    modules,
    findings,
    traceability,
    recommendations,
    executiveSummary,
    assistantSnippets: vm.assistantSnippets || [],
    markdownExport: vm.markdownExport,
  };

  const langText = overview.languages.length
    ? overview.languages.map((l) => `${l.name} (${l.fileCount})`).join(', ')
    : 'Not detected';
  const fwText = overview.frameworks.length ? overview.frameworks.join(', ') : 'Standard library / Zero external frameworks';
  const sev = health?.bySeverity || { Critical: 0, High: 0, Medium: 0, Low: 0, Informational: 0 };

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(overview.repoName)} — Repo-Analyzer Intelligence Dashboard</title>
  <style>${DASHBOARD_CSS}</style>
</head>
<body>
  <div class="topbar">
    <button id="menuToggleBtn" aria-label="Toggle Navigation">☰ Menu</button>
    <strong>${escapeHtml(overview.repoName)}</strong>
    <span class="badge">${escapeHtml(overview.analysisStatus)}</span>
  </div>

  <div class="layout">
    <aside class="sidebar" id="sidebarNav" aria-label="Dashboard Navigation">
      <div>
        <div class="brand-title">${escapeHtml(overview.repoName)}</div>
        <div class="brand-sub">Repo-Analyzer Dashboard</div>
      </div>

      <nav class="nav-links">
        <a href="#overview">Repository Overview <span>A</span></a>
        <a href="#health">Project Health <span>B</span></a>
        <a href="#architecture">Architecture Graph <span>C</span></a>
        <a href="#modules">Module Explorer <span>${modules.length}</span></a>
        <a href="#risks">Quality &amp; Risks <span>${findings.length}</span></a>
        <a href="#evidence">Evidence &amp; Reliability <span>${traceability?.summary?.totalFindings ?? findings.length}</span></a>
        <a href="#recommendations">Recommendations <span>G</span></a>
        <a href="#summary">Analysis Summary <span>H</span></a>
        <a href="#assistant">Repository Assistant <span>AI</span></a>
      </nav>

      <div class="export-group">
        <div class="export-group-title">Export Report</div>
        <button id="exportHtmlBtn" class="primary">Download Standalone HTML</button>
        <button id="exportMdBtn">Download Markdown (.md)</button>
        <button id="exportJsonBtn">Download JSON Data</button>
        <button id="exportPdfBtn">Export PDF (Print)</button>
      </div>
    </aside>

    <main class="content">
      <!-- A. Repository Overview -->
      <section id="overview">
        <div class="section-header">
          <h2>A. Repository Overview</h2>
          <span class="section-sub">Analyzed: ${escapeHtml(overview.analysisDate)} • Depth: ${escapeHtml(overview.analysisDepth)}</span>
        </div>
        <div class="grid-4">
          <div class="card">
            <div class="kpi-label">Repository</div>
            <div class="kpi-value" style="font-size:18px;">${escapeHtml(overview.repoName)}</div>
            <div class="kpi-foot">Status: ${escapeHtml(overview.analysisStatus)}</div>
          </div>
          <div class="card">
            <div class="kpi-label">Modules &amp; Files</div>
            <div class="kpi-value">${overview.totalModules}</div>
            <div class="kpi-foot">${overview.totalFilesAnalyzed} internal files • ${overview.externalIntegrations} external/DB • ${overview.totalLoc} LOC</div>
          </div>
          <div class="card">
            <div class="kpi-label">Primary Languages</div>
            <div class="kpi-value" style="font-size:15px;">${escapeHtml(langText)}</div>
            <div class="kpi-foot">${overview.structureClusters.length} directory cluster(s)</div>
          </div>
          <div class="card">
            <div class="kpi-label">Frameworks &amp; Tech</div>
            <div class="kpi-value" style="font-size:14px;">${escapeHtml(fwText)}</div>
            <div class="kpi-foot">${overview.repoMeta?.testFileCount ?? 0} test file(s) detected</div>
          </div>
        </div>
      </section>

      <!-- B. Project Health Overview -->
      <section id="health">
        <div class="section-header">
          <h2>B. Project Health Overview</h2>
          <span class="section-sub">${
            health ? `Deterministic Health Index: ${health.deterministicOverallIndex}/100` : 'No quality metrics attached'
          }</span>
        </div>
        <div class="grid-2">
          <div class="card">
            <h3>Category Health Indicators</h3>
            ${renderCategoryHealthChart(health)}
          </div>
          <div class="card">
            <h3>Findings Severity Distribution</h3>
            ${renderSeverityDistributionChart(health)}
          </div>
        </div>
        ${
          scoringMethodology
            ? `<div class="card" style="margin-top:12px;">
                <h3>Documented Scoring Methodology</h3>
                <p class="section-sub" style="margin:0;"><code>${escapeHtml(scoringMethodology.formula)}</code><br/>${escapeHtml(
                  scoringMethodology.disclaimer
                )}</p>
              </div>`
            : ''
        }
      </section>

      <!-- C. Architecture Visualization -->
      <section id="architecture">
        <div class="section-header">
          <h2>C. Architecture Visualization</h2>
          <span class="section-sub">${architecture.nodes.length} nodes • ${architecture.edges.length} edges • ${architecture.cycles.length} cycle(s) • ${architecture.dataFlows.length} data flow(s)</span>
        </div>
        <div class="tab-row">
          <button class="tab-btn active" data-arch-tab="graph">Interactive Graph</button>
          <button class="tab-btn" data-arch-tab="dataflow">Data-Flow Paths (${architecture.dataFlows.length})</button>
          <button class="tab-btn" data-arch-tab="mermaid">Mermaid Source</button>
        </div>

        <div id="archTabGraph" class="graph-box">
          <svg id="dashGraphSvg" aria-label="Interactive Architecture Graph"></svg>
          <div class="graph-controls">
            <button id="dashZoomIn">+</button>
            <button id="dashZoomOut">-</button>
            <button id="dashResetZoom">Reset View</button>
          </div>
        </div>

        <div id="archTabDataflow" class="card" style="display:none;"></div>
        <div id="archTabMermaid" class="card" style="display:none;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <strong>Architecture Mermaid Diagram</strong>
            <button id="copyMermaidBtn">Copy Mermaid</button>
          </div>
          <pre class="mermaid-src">${escapeHtml(architecture.mermaidArch || 'flowchart TB\n  Empty["No diagram generated"]')}</pre>
          <strong style="display:block;margin:12px 0 6px;">Data-Flow Mermaid Diagram</strong>
          <pre class="mermaid-src">${escapeHtml(architecture.mermaidDataFlow || 'flowchart LR\n  Empty["No dataflow generated"]')}</pre>
        </div>
      </section>

      <!-- D. Module Explorer -->
      <section id="modules">
        <div class="section-header">
          <h2>D. Module Explorer</h2>
          <span class="section-sub">Click column headers to sort or click a module row to inspect details</span>
        </div>
        <div class="filters-bar">
          <input id="modSearch" type="search" placeholder="Search module name, file, or pattern..." aria-label="Search modules" />
          <select id="modKindFilter" aria-label="Filter module type">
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
        </div>
        <div class="grid-2">
          <div class="table-wrap" style="max-height:430px;overflow-y:auto;">
            <table>
              <thead>
                <tr>
                  <th data-mod-sort="label">Module</th>
                  <th data-mod-sort="kind">Type</th>
                  <th data-mod-sort="loc">LOC</th>
                  <th data-mod-sort="findings">Risks</th>
                </tr>
              </thead>
              <tbody id="moduleTableBody"></tbody>
            </table>
          </div>
          <div id="moduleDetailCard" class="card">
            <h3>Module Details</h3>
            <p class="section-sub">Select a module from the table or architecture graph to inspect responsibilities, dependencies, patterns, findings, and source references.</p>
          </div>
        </div>
      </section>

      <!-- E. Code Quality & Risk Dashboard -->
      <section id="risks">
        <div class="section-header">
          <h2>E. Code Quality &amp; Risk Dashboard</h2>
          <span class="section-sub">Critical: ${sev.Critical} • High: ${sev.High} • Medium: ${sev.Medium} • Low: ${sev.Low}</span>
        </div>
        <div class="filters-bar">
          <input id="riskSearch" type="search" placeholder="Search findings..." aria-label="Search findings" />
          <select id="riskSeverityFilter" aria-label="Filter by severity">
            <option value="all">All Severities</option>
            <option value="Critical">Critical</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
            <option value="Informational">Informational</option>
          </select>
          <select id="riskCategoryFilter" aria-label="Filter by category">
            <option value="all">All Categories</option>
            <option value="Code Quality">Code Quality</option>
            <option value="Architecture Risk">Architecture Risk</option>
            <option value="Security">Security</option>
            <option value="Performance">Performance</option>
            <option value="Maintainability">Maintainability</option>
          </select>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th data-risk-sort="id">ID</th>
                <th data-risk-sort="severity">Severity</th>
                <th data-risk-sort="confidence">Evidence Confidence</th>
                <th data-risk-sort="category">Category</th>
                <th data-risk-sort="title">Finding</th>
                <th>Classification</th>
              </tr>
            </thead>
            <tbody id="riskTableBody"></tbody>
          </table>
        </div>
      </section>

      <!-- F. Evidence Explorer & Repository Reliability Overview -->
      <section id="evidence">
        <div class="section-header">
          <h2>F. Evidence Explorer &amp; AI Reliability Overview</h2>
          <span class="section-sub">Traceable findings mapped to exact repository files, confidence dimensions, verification statuses, and developer feedback</span>
        </div>
        ${
          reliabilityOverview || traceability?.reliabilityOverview
            ? (() => {
                const ro = reliabilityOverview || traceability.reliabilityOverview;
                const ratioTxt =
                  ro.verifiedSupportRatio !== null ? `${Math.round(ro.verifiedSupportRatio * 100)}%` : 'N/A (0 findings)';
                return `<div class="card" id="reliabilityOverviewCard" style="margin-bottom:14px;">
                  <h3>Repository-Level AI Reliability Overview</h3>
                  <div class="grid-4" style="margin-top:8px;">
                    <div class="stat"><div class="kpi-label">Verified (Direct + Corrob.)</div><strong>${ro.verifiedFindings} / ${ro.totalFindings}</strong></div>
                    <div class="stat"><div class="kpi-label">Partially Verified</div><strong>${ro.partiallyVerifiedFindings}</strong></div>
                    <div class="stat"><div class="kpi-label">Inferred Observations</div><strong>${ro.inferredFindings}</strong></div>
                    <div class="stat"><div class="kpi-label">Unverified / Contradicted</div><strong>${ro.unverifiedFindings} / ${ro.contradictedFindings}</strong></div>
                  </div>
                  <p class="section-sub" style="margin-top:10px;">
                    <strong>Verified Support Ratio:</strong> ${ratioTxt} •
                    <strong>Hallucination Flags:</strong> ${ro.hallucinationFlagsCount} •
                    <strong>Validation Failures:</strong> ${ro.validationFailures}
                  </p>
                  <p class="section-sub" style="margin-top:4px;font-size:11.5px;">
                    <strong>Methodology:</strong> <code>${escapeHtml(ro.methodology?.verifiedSupportRatioFormula || '')}</code> —
                    ${escapeHtml((ro.methodology?.limitations || [])[0] || '')}
                  </p>
                </div>`;
              })()
            : ''
        }
        <div id="evidenceList"></div>
      </section>

      <!-- G. Recommendations -->
      <section id="recommendations">
        <div class="section-header">
          <h2>G. Prioritized Recommendations</h2>
          <span class="section-sub">Grouped by urgency: Immediate, Short-Term, and Long-Term</span>
        </div>
        <div class="grid-2">
          <div class="card">
            <h3>Immediate Actions (Critical / High: ${recommendations.immediate.length})</h3>
            <div id="recImmediate"></div>
          </div>
          <div class="card">
            <h3>Short-Term Improvements (Medium: ${recommendations.shortTerm.length})</h3>
            <div id="recShort"></div>
          </div>
        </div>
        <div class="card" style="margin-top:14px;">
          <h3>Long-Term Architectural Improvements (Low / Info: ${recommendations.longTerm.length})</h3>
          <div id="recLong"></div>
        </div>
      </section>

      <!-- H. Analysis Summary -->
      <section id="summary">
        <div class="section-header">
          <h2>H. Executive Analysis Summary</h2>
        </div>
        <div class="grid-2">
          <div class="card">
            <h3>What This Repository Does</h3>
            <p class="section-sub" style="font-size:13px;color:var(--text);">${escapeHtml(executiveSummary.whatItDoes)}</p>
            <h3 style="margin-top:14px;">How Its Architecture Works</h3>
            <p class="section-sub" style="font-size:13px;color:var(--text);">${escapeHtml(executiveSummary.howItWorks)}</p>
          </div>
          <div class="card">
            <h3>What Is Working Well</h3>
            <ul style="margin:0 0 12px 18px;padding:0;font-size:13px;">
              ${executiveSummary.workingWell.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}
            </ul>
            <h3>Needs Improvement &amp; Top Risks</h3>
            <ul style="margin:0 0 0 18px;padding:0;font-size:13px;">
              ${executiveSummary.needsImprovement.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}
              ${executiveSummary.topRisks.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
            </ul>
          </div>
        </div>
      </section>

      <!-- I. Conversational Repository Assistant -->
      <section id="assistant">
        <div class="section-header">
          <h2>I. Conversational Repository Assistant</h2>
          <span class="section-sub">Source-grounded Q&amp;A with follow-up memory, clickable references &amp; injection safeguards</span>
        </div>
        <div class="card chat-shell">
          <div class="chat-toolbar">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <label for="chatRepoSelect" style="font-size:12px;color:var(--text-muted);">Repository:</label>
              <select id="chatRepoSelect" aria-label="Select Repository for Chat">
                <option value="${escapeHtml(overview.repoName)}">${escapeHtml(overview.repoName)}</option>
              </select>
              <span id="chatStatusBadge" class="badge">Ready (Local Grounded)</span>
            </div>
            <button id="chatClearBtn">New Session</button>
          </div>
          <div class="chat-suggestions" aria-label="Suggested Questions">
            <button type="button" data-chat-suggest="Explain the architecture of this repository.">Explain architecture</button>
            <button type="button" data-chat-suggest="How does the application process an API request?">Trace request flow</button>
            <button type="button" data-chat-suggest="Are there any architectural problems or risks?">Find architectural risks</button>
            <button type="button" data-chat-suggest="Which files should I modify to add a new feature?">Where to add a feature</button>
          </div>
          <div id="chatMessages" class="chat-messages" aria-live="polite">
            <div class="chat-msg assistant">
              <div class="chat-msg-head"><strong>Assistant</strong><span>Grounded Session Initialized</span></div>
              <div>Ask any question about modules, dependencies, data flows, or risks in <strong>${escapeHtml(overview.repoName)}</strong>.</div>
            </div>
          </div>
          <form id="chatForm" class="chat-form">
            <input id="chatInput" type="text" placeholder="Ask about architecture, files, dependencies, or follow-up questions..." aria-label="Ask Repository Assistant" />
            <button id="chatSendBtn" type="submit" class="primary">Ask</button>
          </form>
        </div>
      </section>
    </main>
  </div>

  <script id="repo-dashboard-data" type="application/json">${escapeJson(clientPayload)}</script>
  <script>
    (function() {
      const payload = JSON.parse(document.getElementById('repo-dashboard-data').textContent);
      const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

      // Mobile sidebar toggle
      const sidebar = document.getElementById('sidebarNav');
      document.getElementById('menuToggleBtn').addEventListener('click', () => sidebar.classList.toggle('open'));

      // Architecture Tabs
      const tabBtns = document.querySelectorAll('[data-arch-tab]');
      const tabViews = {
        graph: document.getElementById('archTabGraph'),
        dataflow: document.getElementById('archTabDataflow'),
        mermaid: document.getElementById('archTabMermaid')
      };
      tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
          const target = btn.getAttribute('data-arch-tab');
          tabBtns.forEach(b => b.classList.toggle('active', b === btn));
          Object.entries(tabViews).forEach(([k, el]) => { el.style.display = k === target ? 'block' : 'none'; });
        });
      });

      document.getElementById('copyMermaidBtn').addEventListener('click', () => {
        if (navigator.clipboard) navigator.clipboard.writeText(payload.architecture.mermaidArch || '');
      });

      // Render Data Flows tab
      const dfEl = document.getElementById('archTabDataflow');
      const flows = payload.architecture.dataFlows || [];
      dfEl.innerHTML = flows.length
        ? flows.map(f => '<div style="margin-bottom:12px;"><strong>' + esc(f.title) + '</strong> <span class="badge">' + esc(f.confidence) + '</span><div style="margin-top:6px;font-size:12px;color:#94a3b8;">'
            + f.steps.map(s => '<code>' + esc(s.label) + '</code> (' + esc(s.action) + ')').join(' → ')
            + '</div></div>').join('')
        : '<p class="section-sub">No end-to-end entry-to-sink data flows detected.</p>';

      // Interactive SVG Architecture Graph
      const svg = document.getElementById('dashGraphSvg');
      let transform = { x: 20, y: 20, k: 0.8 };
      function drawGraph() {
        const nodes = payload.architecture.nodes || [];
        const edges = payload.architecture.edges || [];
        const ns = 'http://www.w3.org/2000/svg';
        svg.innerHTML = '';
        const vp = document.createElementNS(ns, 'g');
        vp.setAttribute('transform', 'translate(' + transform.x + ',' + transform.y + ') scale(' + transform.k + ')');
        svg.appendChild(vp);

        edges.forEach(e => {
          const s = payload.initialPositions[e.source];
          const t = payload.initialPositions[e.target];
          if (!s || !t) return;
          const p = document.createElementNS(ns, 'path');
          const x1 = s.x + s.w / 2, y1 = s.y + s.h, x2 = t.x + t.w / 2, y2 = t.y;
          p.setAttribute('d', 'M ' + x1 + ' ' + y1 + ' C ' + x1 + ' ' + (y1 + 40) + ', ' + x2 + ' ' + (y2 - 40) + ', ' + x2 + ' ' + y2);
          p.setAttribute('fill', 'none');
          p.setAttribute('stroke', e.isCycleEdge ? '#ef4444' : e.confidence === 'inferred' ? '#eab308' : '#475569');
          p.setAttribute('stroke-width', e.isCycleEdge ? '2.2' : '1.5');
          if (e.confidence === 'inferred' || e.isCycleEdge) p.setAttribute('stroke-dasharray', '5 4');
          vp.appendChild(p);
        });

        nodes.slice(0, 120).forEach(n => {
          const pos = payload.initialPositions[n.id];
          if (!pos) return;
          const g = document.createElementNS(ns, 'g');
          g.setAttribute('transform', 'translate(' + pos.x + ',' + pos.y + ')');
          g.style.cursor = 'pointer';
          const r = document.createElementNS(ns, 'rect');
          r.setAttribute('width', pos.w); r.setAttribute('height', pos.h); r.setAttribute('rx', '8');
          r.setAttribute('fill', '#162033'); r.setAttribute('stroke', n.metrics?.inCycle ? '#ef4444' : '#38bdf8');
          r.setAttribute('stroke-width', '1.5');
          const t = document.createElementNS(ns, 'text');
          t.setAttribute('x', '10'); t.setAttribute('y', '24'); t.setAttribute('fill', '#f1f5f9'); t.setAttribute('font-size', '12');
          t.textContent = (n.label || n.id).slice(0, 25);
          const sub = document.createElementNS(ns, 'text');
          sub.setAttribute('x', '10'); sub.setAttribute('y', '42'); sub.setAttribute('fill', '#94a3b8'); sub.setAttribute('font-size', '10');
          sub.textContent = n.kind;
          g.appendChild(r); g.appendChild(t); g.appendChild(sub);
          g.addEventListener('click', () => {
            selectModule(n.id);
            document.getElementById('modules').scrollIntoView({ behavior: 'smooth' });
          });
          vp.appendChild(g);
        });
      }
      document.getElementById('dashZoomIn').addEventListener('click', () => { transform.k = Math.min(2.5, transform.k * 1.2); drawGraph(); });
      document.getElementById('dashZoomOut').addEventListener('click', () => { transform.k = Math.max(0.25, transform.k / 1.2); drawGraph(); });
      document.getElementById('dashResetZoom').addEventListener('click', () => { transform = { x: 20, y: 20, k: 0.8 }; drawGraph(); });
      let pan = null;
      svg.addEventListener('pointerdown', ev => { if (ev.target === svg) pan = { x: ev.clientX, y: ev.clientY, tx: transform.x, ty: transform.y }; });
      window.addEventListener('pointermove', ev => { if (!pan) return; transform.x = pan.tx + (ev.clientX - pan.x); transform.y = pan.ty + (ev.clientY - pan.y); drawGraph(); });
      window.addEventListener('pointerup', () => { pan = null; });
      drawGraph();

      // Module Explorer (search, sort, detail inspection)
      let modSort = { key: 'label', asc: true };
      const modTbody = document.getElementById('moduleTableBody');
      const modDetail = document.getElementById('moduleDetailCard');

      function selectModule(id) {
        const m = payload.modules.find(x => x.id === id);
        if (!m) return;
        modDetail.innerHTML =
          '<h3>' + esc(m.label) + ' <span class="badge">' + esc(m.kind) + '</span></h3>'
          + '<p class="section-sub">' + esc(m.purpose) + '</p>'
          + '<p><strong>Responsibilities:</strong></p><ul style="margin:4px 0 10px 18px;font-size:12.5px;">'
          + (m.responsibilities.length ? m.responsibilities.map(r => '<li>' + esc(r) + '</li>').join('') : '<li>None recorded</li>') + '</ul>'
          + '<p style="font-size:12.5px;"><strong>Important Files:</strong> ' + (m.importantFiles.length ? m.importantFiles.map(f => '<code>' + esc(f) + '</code>').join(', ') : 'External') + '</p>'
          + '<p style="font-size:12.5px;"><strong>Dependencies (' + m.dependencies.length + '):</strong> ' + (m.dependencies.length ? m.dependencies.map(d => '<code>' + esc(d.label) + '</code>').join(', ') : 'None') + '</p>'
          + '<p style="font-size:12.5px;"><strong>Dependent Modules (' + m.dependents.length + '):</strong> ' + (m.dependents.length ? m.dependents.map(d => '<code>' + esc(d.label) + '</code>').join(', ') : 'None') + '</p>'
          + '<p style="font-size:12.5px;"><strong>Patterns:</strong> ' + (m.patterns.length ? m.patterns.map(p => '<span class="badge">' + esc(p) + '</span>').join(' ') : 'None') + '</p>'
          + '<p style="font-size:12.5px;"><strong>Associated Findings (' + m.findings.length + '):</strong> ' + (m.findings.length ? m.findings.map(f => '<span class="badge sev-' + esc(f.severity) + '">[' + esc(f.id) + '] ' + esc(f.title) + '</span>').join(' ') : 'None') + '</p>'
          + '<p style="font-size:12.5px;"><strong>Source References:</strong></p><ul style="margin:4px 0 0 18px;font-size:12px;">'
          + m.evidence.slice(0, 6).map(ev => {
              const span = ev.startLine && ev.endLine && ev.endLine !== ev.startLine ? ev.startLine + '-' + ev.endLine : (ev.startLine || ev.line || 1);
              return '<li><code>' + esc(ev.file + ':' + span) + '</code>' + (ev.symbol ? ' [' + esc(ev.symbol) + ']' : '') + '</li>';
            }).join('') + '</ul>';
      }

      function renderModulesTable() {
        const q = document.getElementById('modSearch').value.trim().toLowerCase();
        const kind = document.getElementById('modKindFilter').value;
        const rows = payload.modules.filter(m => {
          if (kind !== 'all' && m.kind !== kind) return false;
          if (q && ![m.label, m.id, ...(m.patterns || [])].join(' ').toLowerCase().includes(q)) return false;
          return true;
        }).sort((a, b) => {
          const av = modSort.key === 'findings' ? a.findings.length : a[modSort.key];
          const bv = modSort.key === 'findings' ? b.findings.length : b[modSort.key];
          if (typeof av === 'number' && typeof bv === 'number') return modSort.asc ? av - bv : bv - av;
          return modSort.asc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
        });

        modTbody.innerHTML = rows.slice(0, 200).map(m =>
          '<tr data-mod-id="' + encodeURIComponent(m.id) + '" style="cursor:pointer;">'
          + '<td><strong>' + esc(m.label) + '</strong></td>'
          + '<td><span class="badge">' + esc(m.kind) + '</span></td>'
          + '<td>' + (m.loc || 0) + '</td>'
          + '<td>' + m.findings.length + '</td></tr>'
        ).join('') || '<tr><td colspan="4" class="section-sub">No matching modules.</td></tr>';

        modTbody.querySelectorAll('tr[data-mod-id]').forEach(tr => {
          tr.addEventListener('click', () => selectModule(decodeURIComponent(tr.getAttribute('data-mod-id'))));
        });
      }
      document.getElementById('modSearch').addEventListener('input', renderModulesTable);
      document.getElementById('modKindFilter').addEventListener('change', renderModulesTable);
      document.querySelectorAll('[data-mod-sort]').forEach(th => {
        th.addEventListener('click', () => {
          const k = th.getAttribute('data-mod-sort');
          modSort = { key: k, asc: modSort.key === k ? !modSort.asc : true };
          renderModulesTable();
        });
      });
      renderModulesTable();

      // Risk Dashboard & Evidence Explorer
      const riskTbody = document.getElementById('riskTableBody');
      const evList = document.getElementById('evidenceList');
      let riskSort = { key: 'severity', asc: true };
      const SEV_ORDER = { Critical: 0, High: 1, Medium: 2, Low: 3, Informational: 4 };

      function renderRisksAndEvidence() {
        const q = document.getElementById('riskSearch').value.trim().toLowerCase();
        const sevF = document.getElementById('riskSeverityFilter').value;
        const catF = document.getElementById('riskCategoryFilter').value;
        const filtered = (payload.findings || []).filter(f => {
          if (sevF !== 'all' && f.severity !== sevF) return false;
          if (catF !== 'all' && f.category !== catF) return false;
          if (q && ![f.id, f.title, f.description, ...(f.affectedFiles || [])].join(' ').toLowerCase().includes(q)) return false;
          return true;
        }).sort((a, b) => {
          if (riskSort.key === 'severity') {
            const diff = (SEV_ORDER[a.severity] ?? 9) - (SEV_ORDER[b.severity] ?? 9);
            return riskSort.asc ? diff : -diff;
          }
          return riskSort.asc ? String(a[riskSort.key]).localeCompare(String(b[riskSort.key])) : String(b[riskSort.key]).localeCompare(String(a[riskSort.key]));
        });

        riskTbody.innerHTML = filtered.length ? filtered.map(f => {
          const ca = f.confidenceAssessment;
          const confCat = ca?.confidenceCategory || f.confidence || 'Medium';
          const confNum = (ca && typeof ca.confidenceScore === 'number') ? ' (' + ca.confidenceScore + ')' : (ca && ca.confidenceScore === null ? ' (Suppressed)' : '');
          return '<tr><td><code>' + esc(f.id) + '</code></td>'
            + '<td><span class="badge sev-' + esc(f.severity) + '">' + esc(f.severity) + '</span></td>'
            + '<td><span class="badge" title="Evidence support is independent of issue severity">' + esc(confCat + confNum) + '</span></td>'
            + '<td>' + esc(f.category) + '</td>'
            + '<td>' + esc(f.title) + '</td>'
            + '<td><span class="badge">' + esc(f.classification) + '</span></td></tr>';
        }).join('') : '<tr><td colspan="6" class="section-sub">No findings match the current filter criteria.</td></tr>';

        evList.innerHTML = filtered.length ? filtered.map(f => {
          const ca = f.confidenceAssessment || null;
          const dims = ca?.dimensions || null;
          const scoreStr = ca && typeof ca.confidenceScore === 'number' ? String(ca.confidenceScore) : 'Suppressed (Insufficient Evidence)';
          const refs = (f.evidence || []).map(ev => {
            const span = ev.endLine && ev.endLine !== ev.startLine ? 'lines ' + ev.startLine + '-' + ev.endLine : 'line ' + (ev.startLine || ev.line || 1);
            const link = ev.sourceLink && /^https?:\\/\\//.test(ev.sourceLink)
              ? ' (<a href="' + esc(ev.sourceLink) + '" target="_blank" rel="noopener">source</a>)'
              : '';
            return '<li><code>' + esc(ev.file) + '</code> — ' + span + (ev.symbol ? ' [' + esc(ev.symbol) + ']' : '') + link + '</li>';
          }).join('');
          return '<details class="card-expand"><summary><span><code>' + esc(f.id) + '</code> ' + esc(f.title) + '</span>'
            + '<span><span class="badge sev-' + esc(f.severity) + '">' + esc(f.severity) + '</span> '
            + '<span class="badge ev-' + esc(f.evidenceType || 'Direct') + '">' + esc(ca?.confidenceCategory || f.evidenceType || 'Direct') + '</span> '
            + '<span class="badge">' + esc(ca?.verificationStatus || f.verificationStatus || 'Validated') + '</span></span></summary>'
            + '<div class="expand-body">'
            + '<p><strong>Description:</strong> ' + esc(f.description) + '</p>'
            + '<p><strong>Confidence Assessment:</strong> Score = <code>' + esc(scoreStr) + '</code> • Category = <strong>' + esc(ca?.confidenceCategory || 'N/A') + '</strong> • Evidence Quality = <strong>' + esc(ca?.evidenceQuality || f.evidenceStrength || 'N/A') + '</strong>'
            + (dims ? ' <span class="section-sub">(Q=' + dims.evidenceQuality + ', C=' + dims.evidenceCoverage + ', K=' + dims.evidenceConsistency + (dims.retrievalQuality !== null ? ', R=' + dims.retrievalQuality : '') + ')</span>' : '')
            + '</p>'
            + (ca?.supportingObservations?.length ? '<p><strong>Supporting Observations:</strong> ' + esc(ca.supportingObservations.join('; ')) + '</p>' : '')
            + (ca?.contradictoryObservations?.length ? '<p><strong>Contradictions / Hallucination Flags:</strong> ' + esc(ca.contradictoryObservations.join('; ')) + '</p>' : '')
            + (ca?.missingInformation?.length ? '<p><strong>Missing Information:</strong> ' + esc(ca.missingInformation.join('; ')) + '</p>' : '')
            + '<p><strong>Recommended Fix:</strong> ' + esc(f.recommendedSolution) + '</p>'
            + '<p><strong>Affected Files:</strong> ' + ((f.affectedFiles || []).map(p => '<code>' + esc(p) + '</code>').join(', ') || 'Repository-wide') + '</p>'
            + (refs ? '<p><strong>Source References:</strong></p><ul style="margin:4px 0 0 18px;">' + refs + '</ul>' : '')
            + '<div class="feedback-bar" style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;" data-fb-finding="' + esc(f.id) + '">'
            + '<span style="font-size:11.5px;color:var(--text-muted);">Developer Feedback (requires re-verification):</span>'
            + '<button type="button" data-fb-action="correct">Mark Correct</button>'
            + '<button type="button" data-fb-action="incorrect">Mark Incorrect</button>'
            + '<button type="button" data-fb-action="insufficient_evidence">Insufficient Evidence</button>'
            + '<button type="button" data-fb-action="reverify_requested">Request Re-Verify</button>'
            + '<span class="fb-status" style="font-size:11.5px;color:var(--accent);"></span>'
            + '</div>'
            + '</div></details>';
        }).join('') : '<div class="card"><p class="section-sub">No findings to trace.</p></div>';

        evList.querySelectorAll('.feedback-bar button').forEach(btn => {
          btn.addEventListener('click', () => {
            const bar = btn.closest('.feedback-bar');
            const fid = bar.getAttribute('data-fb-finding');
            const verdict = btn.getAttribute('data-fb-action');
            const note = bar.querySelector('.fb-status');
            if (note) note.textContent = 'Recorded unverified feedback ("' + verdict + '") — pending source re-verification.';
            window.__repoAnalyzerFeedback = window.__repoAnalyzerFeedback || [];
            window.__repoAnalyzerFeedback.push({ findingId: fid, verdict, treatedAsGroundTruth: false, submittedAt: new Date().toISOString() });
          });
        });
      }

      document.getElementById('riskSearch').addEventListener('input', renderRisksAndEvidence);
      document.getElementById('riskSeverityFilter').addEventListener('change', renderRisksAndEvidence);
      document.getElementById('riskCategoryFilter').addEventListener('change', renderRisksAndEvidence);
      document.querySelectorAll('[data-risk-sort]').forEach(th => {
        th.addEventListener('click', () => {
          const k = th.getAttribute('data-risk-sort');
          riskSort = { key: k, asc: riskSort.key === k ? !riskSort.asc : true };
          renderRisksAndEvidence();
        });
      });
      renderRisksAndEvidence();

      // Recommendations buckets
      function renderRecList(targetId, list) {
        const el = document.getElementById(targetId);
        el.innerHTML = list.length ? list.map(r =>
          '<details class="card-expand"><summary><span><code>' + esc(r.id) + '</code> ' + esc(r.title) + '</span><span class="badge sev-' + esc(r.severity) + '">' + esc(r.severity) + '</span></summary>'
          + '<div class="expand-body"><p><strong>Why it matters:</strong> ' + esc(r.whyItMatters) + '</p>'
          + '<p><strong>Fix:</strong> ' + esc(r.recommendedSolution) + '</p></div></details>'
        ).join('') : '<p class="section-sub">None in this priority tier.</p>';
      }
      renderRecList('recImmediate', payload.recommendations.immediate);
      renderRecList('recShort', payload.recommendations.shortTerm);
      renderRecList('recLong', payload.recommendations.longTerm);

      // Exports: Standalone HTML, Markdown, JSON, PDF
      function downloadFile(name, content, mime) {
        const blob = new Blob([content], { type: mime });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.click();
        URL.revokeObjectURL(a.href);
      }
      document.getElementById('exportHtmlBtn').addEventListener('click', () => {
        downloadFile((payload.overview.repoName || 'repo') + '-dashboard.html', '<!DOCTYPE html>\\n' + document.documentElement.outerHTML, 'text/html');
      });
      document.getElementById('exportMdBtn').addEventListener('click', () => {
        const md = payload.markdownExport || ('# ' + payload.overview.repoName + ' Analysis\\n\\n' + payload.executiveSummary.whatItDoes);
        downloadFile((payload.overview.repoName || 'repo') + '-report.md', md, 'text/markdown');
      });
      document.getElementById('exportJsonBtn').addEventListener('click', () => {
        downloadFile((payload.overview.repoName || 'repo') + '-dashboard.json', JSON.stringify(payload, null, 2), 'application/json');
      });
      document.getElementById('exportPdfBtn').addEventListener('click', () => window.print());

      // Conversational Repository Assistant (Live /api/chat streaming with offline file:// grounded fallback)
      const chatMessages = document.getElementById('chatMessages');
      const chatForm = document.getElementById('chatForm');
      const chatInput = document.getElementById('chatInput');
      const chatRepoSelect = document.getElementById('chatRepoSelect');
      const chatStatusBadge = document.getElementById('chatStatusBadge');
      const sessionsByRepo = {};
      function getSessionForRepo(repoId) {
        if (!sessionsByRepo[repoId]) {
          sessionsByRepo[repoId] = 'dash-' + Math.random().toString(36).slice(2, 10);
        }
        return sessionsByRepo[repoId];
      }
      let activeChatModules = [];

      function highlightSnippet(rawCode) {
        const escaped = esc(rawCode);
        return escaped
          .replace(/(\/\/[^\\n]*|#[^\\n]*)/g, '<span class="tok-cmt">$1</span>')
          .replace(/(&quot;[^&\\n]*&quot;|&#39;[^&\\n]*&#39;|\\x60[^\\x60\\n]*\\x60)/g, '<span class="tok-str">$1</span>')
          .replace(/\\b(import|from|export|async|await|function|const|let|var|return|class|if|else|for|while|try|catch|def)\\b/g, '<span class="tok-kw">$1</span>')
          .replace(/\\b(\\d+)\\b/g, '<span class="tok-num">$1</span>');
      }

      function formatSafeProse(rawText) {
        return esc(rawText)
          .replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>')
          .replace(/\\x60([^\\x60]+)\\x60/g, '<code>$1</code>');
      }

      // Discover live repositories when served via repo-analyzer-chat --serve
      if (window.location.protocol.startsWith('http')) {
        fetch('/api/repositories').then(r => r.ok ? r.json() : null).then(data => {
          if (data && Array.isArray(data.repositories) && data.repositories.length > 0) {
            chatRepoSelect.innerHTML = data.repositories.map(r =>
              '<option value="' + esc(r.repoId) + '">' + esc(r.repoName) + ' (' + r.moduleCount + ' modules)</option>'
            ).join('');
            chatStatusBadge.textContent = 'Connected (Live Server)';
          }
        }).catch(() => {});
      }

      chatRepoSelect.addEventListener('change', () => {
        activeChatModules = [];
        const selectedRepo = chatRepoSelect.value;
        appendChatBubble('assistant', 'Switched active session to repository **' + selectedRepo + '** (isolated session ' + getSessionForRepo(selectedRepo) + ').', {
          verificationStatus: 'Isolated Session',
          evidenceType: 'Direct'
        });
      });

      function offlineGroundedAnswer(query) {
        const lower = query.toLowerCase();
        const kws = lower.replace(/[^a-z0-9_./ -]/g, ' ').split(/\\s+/).filter(w => w.length > 2);
        const hasAnaphora = /\\b(it|its|this module|that module|that service)\\b/.test(lower);

        const scored = payload.modules.map(m => {
          let s = (hasAnaphora && activeChatModules.includes(m.id)) ? 20 : 0;
          const hay = [m.id, m.label, m.kind, m.layer, m.purpose, ...(m.responsibilities || []), ...(m.patterns || [])].join(' ').toLowerCase();
          kws.forEach(k => { if (hay.includes(k)) s += 5; });
          if (/architecture|overview|structure/.test(lower) && !m.external) s += 2;
          return { m, s };
        }).sort((a, b) => b.s - a.s);

        const top = scored.filter(x => x.s > 0).slice(0, 4).map(x => x.m);
        if (top.length > 0) activeChatModules = top.slice(0, 2).map(m => m.id);

        if (top.length === 0 && !/risk|issue|problem/.test(lower)) {
          return {
            answer: 'Insufficient evidence in the embedded snapshot for "' + query + '". Try referencing an existing module or file name.',
            sourceReferences: [],
            verificationStatus: 'Insufficient Evidence',
            evidenceType: 'Insufficient'
          };
        }

        const parts = [];
        if (/risk|issue|problem|vulnerab/.test(lower)) {
          const fs = payload.findings || [];
          parts.push(fs.length ? 'Detected ' + fs.length + ' finding(s): ' + fs.slice(0, 4).map(f => '[' + f.id + '] ' + f.title + ' (' + f.severity + ')').join('; ') : 'No static risk findings recorded.');
        } else if (/depend|remove|change|impact/.test(lower) && top[0]) {
          const m = top[0];
          parts.push(m.label + ' (' + m.id + ') has ' + m.dependents.length + ' dependent(s): ' + (m.dependents.map(d => d.label).join(', ') || 'none') + ', and depends on: ' + (m.dependencies.map(d => d.label).join(', ') || 'none') + '.');
        } else if (top[0]) {
          parts.push(top.map(m => m.label + ' (' + m.kind + '): ' + m.purpose).join(' | '));
        }

        const refs = [];
        top.forEach(m => {
          (m.evidence || []).slice(0, 2).forEach(ev => {
            const snipObj = (payload.assistantSnippets || []).find(sn => sn.file === ev.file);
            refs.push({
              file: ev.file,
              startLine: ev.startLine || ev.line || 1,
              endLine: ev.endLine || ev.line || 1,
              symbol: ev.symbol || null,
              snippet: snipObj ? snipObj.snippet : ''
            });
          });
        });

        return {
          answer: parts.join('\\n\\n'),
          sourceReferences: refs,
          verificationStatus: refs.length ? 'Validated' : 'Insufficient Evidence',
          evidenceType: refs.length > 1 ? 'Corroborated' : refs.length === 1 ? 'Direct' : 'Insufficient'
        };
      }

      function appendChatBubble(role, text, meta) {
        const div = document.createElement('div');
        div.className = 'chat-msg ' + role;
        const head = document.createElement('div');
        head.className = 'chat-msg-head';
        const ca = meta?.confidenceAssessment;
        const confBadge = ca
          ? ' • ' + esc(ca.confidenceCategory) + (typeof ca.confidenceScore === 'number' ? ' (' + ca.confidenceScore + ')' : '')
          : '';
        head.innerHTML = '<strong>' + (role === 'user' ? 'Developer' : 'Assistant') + '</strong>'
          + (meta?.verificationStatus ? '<span><span class="badge">' + esc(meta.evidenceType || '') + ' • ' + esc(meta.verificationStatus) + confBadge + '</span></span>' : '');
        div.appendChild(head);

        const body = document.createElement('div');
        body.style.whiteSpace = 'pre-wrap';
        if (role === 'assistant') body.innerHTML = formatSafeProse(text);
        else body.textContent = text;
        div.appendChild(body);

        if (role === 'assistant') {
          const deps = meta?.importantDependencies || [];
          if (deps.length > 0) {
            const depDiv = document.createElement('div');
            depDiv.className = 'chat-meta-note';
            depDiv.innerHTML = '<strong>Dependencies:</strong> ' + deps.slice(0, 6).map(d => '<code>' + esc(d.source) + ' → ' + esc(d.target) + '</code>').join(', ');
            div.appendChild(depDiv);
          }

          const refs = meta?.sourceReferences || [];
          if (refs.length > 0) {
            const refWrap = document.createElement('div');
            refWrap.style.marginTop = '8px';
            refWrap.innerHTML = '<strong style="font-size:11px;color:var(--text-muted);">Source References:</strong> '
              + refs.map(r => '<button type="button" class="badge" style="cursor:pointer;margin-right:4px;" data-chat-jump="' + encodeURIComponent(r.file) + '">' + esc(r.file) + ':' + r.startLine + '-' + r.endLine + (r.symbol ? ' [' + esc(r.symbol) + ']' : '') + '</button>').join('');
            refWrap.querySelectorAll('[data-chat-jump]').forEach(btn => {
              btn.addEventListener('click', () => {
                selectModule(decodeURIComponent(btn.getAttribute('data-chat-jump')));
                document.getElementById('modules').scrollIntoView({ behavior: 'smooth' });
              });
            });
            div.appendChild(refWrap);
            if (refs[0].snippet) {
              const pre = document.createElement('pre');
              pre.className = 'chat-code';
              pre.innerHTML = highlightSnippet(refs[0].snippet.slice(0, 500));
              div.appendChild(pre);
            }
          }

          if ((meta?.limitations || []).length > 0) {
            const limDiv = document.createElement('div');
            limDiv.className = 'chat-meta-note';
            limDiv.innerHTML = '<strong>Limitations:</strong> ' + esc(meta.limitations.join(' '));
            div.appendChild(limDiv);
          }

          if ((meta?.securityWarnings || []).length > 0) {
            const secDiv = document.createElement('div');
            secDiv.className = 'chat-meta-note';
            secDiv.style.color = '#fca5a5';
            secDiv.innerHTML = '<strong>Security Notice:</strong> ' + esc(meta.securityWarnings.join(' '));
            div.appendChild(secDiv);
          }

          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.textContent = 'Copy Response';
          copyBtn.style.marginTop = '8px';
          copyBtn.style.fontSize = '11px';
          copyBtn.addEventListener('click', () => {
            if (navigator.clipboard) navigator.clipboard.writeText(text);
            copyBtn.textContent = 'Copied';
            setTimeout(() => { copyBtn.textContent = 'Copy Response'; }, 1200);
          });
          div.appendChild(copyBtn);
        }

        chatMessages.appendChild(div);
        chatMessages.scrollTop = chatMessages.scrollHeight;
        return body;
      }

      async function submitChatQuery(q) {
        if (!q) return;
        appendChatBubble('user', q);
        chatInput.value = '';
        chatStatusBadge.textContent = 'Thinking...';

        try {
          if (window.location.protocol.startsWith('http')) {
            const selectedRepo = chatRepoSelect.value;
            const resp = await fetch('/api/chat', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ sessionId: getSessionForRepo(selectedRepo), repoId: selectedRepo, query: q, stream: true })
            });
            if (resp.ok && resp.body) {
              const reader = resp.body.getReader();
              const dec = new TextDecoder();
              let buf = '';
              let finalResult = null;
              const liveBody = appendChatBubble('assistant', '', { verificationStatus: 'Streaming...' });
              while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                buf += dec.decode(value, { stream: true });
                const lines = buf.split('\\n');
                buf = lines.pop() || '';
                for (const l of lines) {
                  if (!l.trim()) continue;
                  const ev = JSON.parse(l);
                  if (ev.type === 'token') liveBody.textContent += ev.token;
                  if (ev.type === 'final') finalResult = ev.result;
                }
              }
              if (finalResult) {
                liveBody.parentElement.remove();
                appendChatBubble('assistant', finalResult.answer, finalResult);
              }
              chatStatusBadge.textContent = 'Connected (Live Server)';
              return;
            }
          }
          const offlineRes = offlineGroundedAnswer(q);
          appendChatBubble('assistant', offlineRes.answer, offlineRes);
          chatStatusBadge.textContent = 'Ready (Local Grounded)';
        } catch (err) {
          appendChatBubble('assistant', 'Error answering query: ' + err.message, { verificationStatus: 'Error', evidenceType: 'Insufficient' });
          chatStatusBadge.textContent = 'Error';
        }
      }

      chatForm.addEventListener('submit', (e) => {
        e.preventDefault();
        submitChatQuery(chatInput.value.trim());
      });
      document.querySelectorAll('[data-chat-suggest]').forEach(btn => {
        btn.addEventListener('click', () => submitChatQuery(btn.getAttribute('data-chat-suggest')));
      });
      document.getElementById('chatClearBtn').addEventListener('click', () => {
        const selectedRepo = chatRepoSelect.value;
        const oldId = sessionsByRepo[selectedRepo];
        sessionsByRepo[selectedRepo] = 'dash-' + Math.random().toString(36).slice(2, 10);
        if (oldId && window.location.protocol.startsWith('http')) {
          fetch('/api/session/clear', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: oldId })
          }).catch(() => {});
        }
        activeChatModules = [];
        chatMessages.innerHTML = '';
        appendChatBubble('assistant', 'Started a fresh repository session for **' + selectedRepo + '**.', { verificationStatus: 'Ready', evidenceType: 'Direct' });
      });
    })();
  </script>
</body>
</html>`;
}
