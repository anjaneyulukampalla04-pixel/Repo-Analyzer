import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildDashboardReport,
  buildDashboardViewModel,
  renderDashboardHtml,
  writeDashboardArtifacts,
  writeQualityAssessmentArtifacts,
  writeVisualizationArtifacts,
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const FIXTURES_DIR = path.join(__dirname, 'fixtures');

describe('Professional Interactive HTML Report Dashboard', () => {
  it('renders all 8 dashboard sections, SVG charts, Mermaid diagrams, and zero-CDN exports for multi-module-app', () => {
    const { viewModel, html } = buildDashboardReport(path.join(FIXTURES_DIR, 'multi-module-app'), {
      analysisDepth: 'Standard',
    });

    assert.equal(viewModel.overview.repoName, 'multi-module-app');
    assert.equal(viewModel.overview.analysisDepth, 'Standard');
    assert.ok(viewModel.overview.totalModules >= 7);

    // Zero external scripts / CDN links
    assert.ok(!/<script[^>]+src=/i.test(html));

    // All 8 required sections + accessibility + responsive + print CSS
    for (const id of ['overview', 'health', 'architecture', 'modules', 'risks', 'evidence', 'recommendations', 'summary']) {
      assert.ok(html.includes(`id="${id}"`), `Expected section #${id}`);
    }
    assert.match(html, /@media \(max-width: 960px\)/);
    assert.match(html, /@media print/);
    assert.match(html, /aria-label="Dashboard Navigation"/);

    // Embedded SVG charts & Mermaid diagrams
    assert.match(html, /aria-label="Category Health Indicator Chart"/);
    assert.match(html, /flowchart TB/);

    // Export controls: HTML, Markdown, JSON, PDF
    for (const btnId of ['exportHtmlBtn', 'exportMdBtn', 'exportJsonBtn', 'exportPdfBtn']) {
      assert.ok(html.includes(`id="${btnId}"`), `Expected export button #${btnId}`);
    }
  });

  it('handles zero-finding clean repositories gracefully', () => {
    const { viewModel, html } = buildDashboardReport(path.join(FIXTURES_DIR, 'clean-app'));
    assert.equal(viewModel.findings.length, 0);
    assert.equal(viewModel.health.deterministicOverallIndex, 100);
    assert.match(html, /Zero findings recorded across all severity tiers/);
  });

  it('handles missing or malformed optional data without crashing', () => {
    const emptyVm = buildDashboardViewModel({});
    const emptyHtml = renderDashboardHtml(emptyVm);
    assert.equal(emptyVm.overview.repoName, 'Repository');
    assert.equal(emptyVm.overview.analysisStatus, 'Partial / Empty Repository');
    assert.match(emptyHtml, /<!DOCTYPE html>/);

    const malformedVm = buildDashboardViewModel({
      graph: { nodes: null, edges: 'invalid', cycles: undefined },
      qualityReport: { findings: null },
      traceability: null,
    });
    const malformedHtml = renderDashboardHtml(malformedVm);
    assert.match(malformedHtml, /A\. Repository Overview/);
  });

  it('renders large repository reports (60+ modules) efficiently', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-dash-large-'));
    try {
      fs.writeFileSync(path.join(tempDir, 'package.json'), JSON.stringify({ name: 'large-dash', main: 'src/app.js' }));
      fs.mkdirSync(path.join(tempDir, 'src', 'domainA'), { recursive: true });
      fs.mkdirSync(path.join(tempDir, 'src', 'domainB'), { recursive: true });
      const imports = [];
      for (let i = 0; i < 62; i++) {
        const sub = i % 2 === 0 ? 'domainA' : 'domainB';
        fs.writeFileSync(path.join(tempDir, 'src', sub, `mod${i}.js`), `export function f${i}() { return ${i}; }\n`);
        imports.push(`import { f${i} } from './${sub}/mod${i}.js';`);
      }
      fs.writeFileSync(path.join(tempDir, 'src', 'app.js'), `${imports.join('\n')}\nexport function main() { return 1; }\n`);

      const { viewModel, html } = buildDashboardReport(tempDir);
      assert.equal(viewModel.overview.totalModules, 63);
      assert.equal(viewModel.architecture.isLargeGraph, true);
      assert.match(html, /Clustered view for large repository readability/);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('assembles DASHBOARD_REPORT.html from existing $WORK_DIR artifacts via CLI --from-dir', () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-dash-cli-'));
    try {
      const target = path.join(FIXTURES_DIR, 'risky-app');
      writeVisualizationArtifacts(target, workDir, { skipPng: true });
      writeQualityAssessmentArtifacts(target, workDir);
      fs.writeFileSync(path.join(workDir, 'ANALYSIS_REPORT.md'), '# Risky App Analysis\n\nCustom markdown report.', 'utf8');

      const stdout = execFileSync(
        process.execPath,
        [path.join(ROOT_DIR, 'bin', 'repo-analyzer-dashboard.js'), workDir, '--from-dir', '--out', workDir],
        { encoding: 'utf8' }
      );
      const parsed = JSON.parse(stdout);
      assert.ok(fs.existsSync(parsed.files.dashboardPath));
      assert.ok(fs.existsSync(parsed.files.dashboardJsonPath));

      const dashHtml = fs.readFileSync(parsed.files.dashboardPath, 'utf8');
      assert.match(dashHtml, /Custom markdown report/);

      // Direct API write check
      const directOut = path.join(workDir, 'direct');
      const directRes = writeDashboardArtifacts(target, directOut);
      assert.ok(fs.existsSync(directRes.files.dashboardPath));
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  });
});
