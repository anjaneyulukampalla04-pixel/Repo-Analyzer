import { DASHBOARD_CSS } from '../dashboard/styles.js';

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escJson(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

/**
 * Render a self-contained interactive Comparison Dashboard HTML (`COMPARISON_DASHBOARD.html`)
 * reusing the Repo-Analyzer dark-theme design system and supporting category filtering,
 * side-by-side architecture diagrams, fairness warnings, and HTML/Markdown/JSON/PDF export.
 */
export function renderComparisonDashboardHtml(model, reasoning, markdownReport) {
  const { repoA, repoB, fairness, architectureComparison: arch, techComparison: tech, moduleComparison: mods, qualityComparison: qual, securityPerformanceComparison: secPerf, claims } = model;

  const payload = {
    model,
    reasoning,
    markdownReport,
  };

  const healthA = qual.comparable && qual.healthIndexA !== null ? `${qual.healthIndexA}/100` : 'Not Fairly Comparable';
  const healthB = qual.comparable && qual.healthIndexB !== null ? `${qual.healthIndexB}/100` : 'Not Fairly Comparable';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Compare: ${esc(repoA.repoName)} vs ${esc(repoB.repoName)} — Repo-Analyzer</title>
  <style>
    ${DASHBOARD_CSS}
    .side-by-side { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 16px; }
    .svg-frame { background: #ffffff; border-radius: 8px; padding: 8px; overflow: auto; max-height: 420px; }
    .svg-frame svg { max-width: 100%; height: auto; display: block; }
    .fairness-banner { border-left: 4px solid var(--medium); background: rgba(234, 179, 8, 0.08); }
  </style>
</head>
<body>
  <div class="layout">
    <aside class="sidebar" aria-label="Comparison Navigation">
      <div>
        <div class="brand-title">${esc(repoA.repoName)} vs ${esc(repoB.repoName)}</div>
        <div class="brand-sub">Repository Comparison Engine</div>
      </div>

      <div class="card" style="padding:10px;">
        <div class="export-group-title" style="margin-bottom:6px;">Filter Dimensions</div>
        <select id="cmpCategoryFilter" aria-label="Filter Comparison Categories" style="width:100%;">
          <option value="all">All Categories</option>
          <option value="architecture">Architecture</option>
          <option value="techStack">Technology Stack</option>
          <option value="modules">Modules</option>
          <option value="dependencies">Dependencies</option>
          <option value="codeQuality">Code Quality</option>
          <option value="security">Security &amp; Performance</option>
          <option value="insights">Comparative Insights</option>
        </select>
      </div>

      <nav class="nav-links">
        <a href="#cmp-overview">Overview &amp; Fairness</a>
        <a href="#cmp-arch">Side-by-Side Architecture</a>
        <a href="#cmp-tech">Tech Stack &amp; Dependencies</a>
        <a href="#cmp-modules">Module Comparison</a>
        <a href="#cmp-quality">Code Quality &amp; Security</a>
        <a href="#cmp-insights">Comparative Reasoning</a>
      </nav>

      <div class="export-group">
        <div class="export-group-title">Export Comparison</div>
        <button id="cmpExportHtmlBtn" class="primary">Download Standalone HTML</button>
        <button id="cmpExportMdBtn">Download Markdown (.md)</button>
        <button id="cmpExportJsonBtn">Download JSON Data</button>
        <button id="cmpExportPdfBtn">Export PDF (Print)</button>
      </div>
    </aside>

    <main class="content">
      <section id="cmp-overview" data-cmp-cat="all">
        <div class="section-header">
          <h2>Repository Comparison Overview</h2>
          <span class="section-sub">Generated ${esc(model.generatedAt)}</span>
        </div>
        ${
          fairness.warnings.length > 0
            ? `<div class="card fairness-banner" style="margin-bottom:14px;">
                <h3>Fairness &amp; Coverage Notice</h3>
                <ul style="margin:0 0 0 18px;font-size:12.5px;">${fairness.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>
              </div>`
            : ''
        }
        <div class="side-by-side">
          <div class="card">
            <h3>Repository A: ${esc(repoA.repoName)}</h3>
            <p class="section-sub">Style: <strong>${esc(arch.styleA)}</strong></p>
            <div class="grid-4" style="margin-top:10px;">
              <div class="stat"><div class="kpi-label">Modules</div><strong>${repoA.internalModulesCount}</strong></div>
              <div class="stat"><div class="kpi-label">LOC</div><strong>${repoA.totalLoc}</strong></div>
              <div class="stat"><div class="kpi-label">Cycles</div><strong>${repoA.cyclesCount}</strong></div>
              <div class="stat"><div class="kpi-label">Coverage</div><strong>${repoA.coverage?.supportedCoveragePercentage ?? 'N/A'}%</strong></div>
            </div>
            <p class="section-sub" style="margin-top:10px;">Health Index: <strong>${esc(healthA)}</strong> • Source: <code>${esc(repoA.sourceType)}</code></p>
          </div>
          <div class="card">
            <h3>Repository B: ${esc(repoB.repoName)}</h3>
            <p class="section-sub">Style: <strong>${esc(arch.styleB)}</strong></p>
            <div class="grid-4" style="margin-top:10px;">
              <div class="stat"><div class="kpi-label">Modules</div><strong>${repoB.internalModulesCount}</strong></div>
              <div class="stat"><div class="kpi-label">LOC</div><strong>${repoB.totalLoc}</strong></div>
              <div class="stat"><div class="kpi-label">Cycles</div><strong>${repoB.cyclesCount}</strong></div>
              <div class="stat"><div class="kpi-label">Coverage</div><strong>${repoB.coverage?.supportedCoveragePercentage ?? 'N/A'}%</strong></div>
            </div>
            <p class="section-sub" style="margin-top:10px;">Health Index: <strong>${esc(healthB)}</strong> • Source: <code>${esc(repoB.sourceType)}</code></p>
          </div>
        </div>
      </section>

      <section id="cmp-arch" data-cmp-cat="architecture">
        <div class="section-header">
          <h2>Side-by-Side Architecture</h2>
          <span class="section-sub">Shared Patterns: ${esc(arch.sharedPatterns.join(', ') || 'None')}</span>
        </div>
        <div class="side-by-side">
          <div class="card">
            <h3>${esc(repoA.repoName)} Architecture</h3>
            <div class="svg-frame">${model.diagramsA?.svg || ''}</div>
            <pre class="mermaid-src" style="margin-top:10px;">${esc(model.diagramsA?.mermaidArch || '')}</pre>
          </div>
          <div class="card">
            <h3>${esc(repoB.repoName)} Architecture</h3>
            <div class="svg-frame">${model.diagramsB?.svg || ''}</div>
            <pre class="mermaid-src" style="margin-top:10px;">${esc(model.diagramsB?.mermaidArch || '')}</pre>
          </div>
        </div>
      </section>

      <section id="cmp-tech" data-cmp-cat="techStack dependencies">
        <div class="section-header">
          <h2>Technology Stack &amp; Dependency Comparison</h2>
        </div>
        <div class="card" style="margin-bottom:14px;">
          <p class="section-sub"><strong>Shared Languages:</strong> ${esc(tech.languages.shared.join(', ') || 'None')} •
             <strong>Only A:</strong> ${esc(tech.languages.onlyInA.join(', ') || 'None')} •
             <strong>Only B:</strong> ${esc(tech.languages.onlyInB.join(', ') || 'None')}</p>
          <p class="section-sub"><strong>Shared Frameworks/Integrations:</strong> ${esc(tech.frameworksAndIntegrations.shared.join(', ') || 'None')}</p>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Package</th><th>${esc(repoA.repoName)}</th><th>${esc(repoB.repoName)}</th><th>Status</th></tr></thead>
            <tbody>
              ${
                tech.packageDependencies.length
                  ? tech.packageDependencies
                      .map(
                        (p) =>
                          `<tr><td><code>${esc(p.name)}</code></td><td>${esc(p.versionA || '—')}</td><td>${esc(
                            p.versionB || '—'
                          )}</td><td><span class="badge">${esc(p.status)}</span></td></tr>`
                      )
                      .join('')
                  : '<tr><td colspan="4" class="section-sub">No package dependencies declared in package.json.</td></tr>'
              }
            </tbody>
          </table>
        </div>
      </section>

      <section id="cmp-modules" data-cmp-cat="modules">
        <div class="section-header">
          <h2>Module Comparison &amp; Missing Equivalents</h2>
        </div>
        <div class="grid-2">
          <div class="card">
            <h3>Equivalent Role Pairs (${mods.sharedEquivalentModules.length})</h3>
            <ul style="margin:0 0 0 18px;font-size:12.5px;">
              ${
                mods.sharedEquivalentModules.length
                  ? mods.sharedEquivalentModules
                      .map((m) => `<li><code>${esc(m.moduleA.id)}</code> ↔ <code>${esc(m.moduleB.id)}</code> (${esc(m.role)})</li>`)
                      .join('')
                  : '<li class="section-sub">No direct role-equivalent pairs matched.</li>'
              }
            </ul>
          </div>
          <div class="card">
            <h3>Unique / Missing Modules</h3>
            <p class="section-sub"><strong>Only in ${esc(repoA.repoName)} (${mods.onlyInA.length}):</strong> ${mods.onlyInA
              .map((m) => `<code>${esc(m.id)}</code>`)
              .join(', ') || 'None'}</p>
            <p class="section-sub"><strong>Only in ${esc(repoB.repoName)} (${mods.onlyInB.length}):</strong> ${mods.onlyInB
              .map((m) => `<code>${esc(m.id)}</code>`)
              .join(', ') || 'None'}</p>
          </div>
        </div>
      </section>

      <section id="cmp-quality" data-cmp-cat="codeQuality security">
        <div class="section-header">
          <h2>Code Quality, Security &amp; Performance Comparison</h2>
          <span class="section-sub">${qual.comparable ? 'Comparable Baseline' : 'Asymmetric / Partial Data Flagged'}</span>
        </div>
        <div class="side-by-side">
          <div class="card">
            <h3>${esc(repoA.repoName)} Findings (${repoA.findings.length})</h3>
            <p class="section-sub">Security: ${secPerf.securityFindingsA.length} • Performance: ${secPerf.performanceFindingsA.length}</p>
            <ul style="margin:6px 0 0 18px;font-size:12px;">
              ${repoA.findings.slice(0, 8).map((f) => `<li><span class="badge sev-${esc(f.severity)}">${esc(f.severity)}</span> [${esc(f.id)}] ${esc(f.title)}</li>`).join('') || '<li>None</li>'}
            </ul>
          </div>
          <div class="card">
            <h3>${esc(repoB.repoName)} Findings (${repoB.findings.length})</h3>
            <p class="section-sub">Security: ${secPerf.securityFindingsB.length} • Performance: ${secPerf.performanceFindingsB.length}</p>
            <ul style="margin:6px 0 0 18px;font-size:12px;">
              ${repoB.findings.slice(0, 8).map((f) => `<li><span class="badge sev-${esc(f.severity)}">${esc(f.severity)}</span> [${esc(f.id)}] ${esc(f.title)}</li>`).join('') || '<li>None</li>'}
            </ul>
          </div>
        </div>
      </section>

      <section id="cmp-insights" data-cmp-cat="insights">
        <div class="section-header">
          <h2>Evidence-Backed Comparative Insights &amp; Summary</h2>
        </div>
        <div class="card" style="margin-bottom:14px;">
          <p class="section-sub" style="margin:0 0 8px;"><strong>Neutrality Policy:</strong> ${esc(reasoning.neutralityStatement)}</p>
          <h3>Observed Implementation Differences</h3>
          <ul style="margin:0 0 10px 18px;font-size:13px;">${reasoning.observedDifferences.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>
          <h3>Theoretical Trade-offs</h3>
          <ul style="margin:0 0 10px 18px;font-size:13px;">${reasoning.theoreticalTradeoffs.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
          <h3>Verified Claims (${claims.length})</h3>
          ${claims.map((c) => {
            const cScore = c.confidenceScore !== null && c.confidenceScore !== undefined ? ` (${c.confidenceScore})` : ' (Suppressed)';
            return `<details class="card-expand"><summary><span>${esc(c.title)}</span><span><span class="badge">${esc(c.confidenceCategory || 'Strongly Supported')}${esc(cScore)}</span> <span class="badge">${esc(c.verificationStatus)}</span></span></summary><div class="expand-body"><p>${esc(c.summary)}</p><p><strong>Methodology:</strong> ${esc(c.methodology)}</p></div></details>`;
          }).join('')}
        </div>
      </section>
    </main>
  </div>

  <script id="repo-comparison-data" type="application/json">${escJson(payload)}</script>
  <script>
    (function() {
      const payload = JSON.parse(document.getElementById('repo-comparison-data').textContent);

      document.getElementById('cmpCategoryFilter').addEventListener('change', (e) => {
        const val = e.target.value;
        document.querySelectorAll('[data-cmp-cat]').forEach(sec => {
          const cats = sec.getAttribute('data-cmp-cat').split(' ');
          sec.style.display = (val === 'all' || cats.includes('all') || cats.includes(val)) ? 'block' : 'none';
        });
      });

      function dl(name, content, mime) {
        const blob = new Blob([content], { type: mime });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.click();
        URL.revokeObjectURL(a.href);
      }
      document.getElementById('cmpExportHtmlBtn').addEventListener('click', () => {
        dl('comparison-dashboard.html', '<!DOCTYPE html>\\n' + document.documentElement.outerHTML, 'text/html');
      });
      document.getElementById('cmpExportMdBtn').addEventListener('click', () => {
        dl('COMPARISON_REPORT.md', payload.markdownReport || '', 'text/markdown');
      });
      document.getElementById('cmpExportJsonBtn').addEventListener('click', () => {
        dl('comparison-report.json', JSON.stringify(payload.model, null, 2), 'application/json');
      });
      document.getElementById('cmpExportPdfBtn').addEventListener('click', () => window.print());
    })();
  </script>
</body>
</html>`;
}
