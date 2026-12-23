import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { analyzeRepositoryArchitecture, writeVisualizationArtifacts, exportPngWithFallback } from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const MULTI_FIXTURE = path.join(__dirname, 'fixtures', 'multi-module-app');

describe('Diagram renderers, interactive HTML, CLI & repository integrity', () => {
  it('generates valid Mermaid, SVG, and zero-CDN interactive HTML artifacts', () => {
    const bundle = analyzeRepositoryArchitecture(MULTI_FIXTURE);

    // Mermaid output checks
    assert.match(bundle.mermaidArch, /^flowchart TB/m);
    assert.match(bundle.mermaidArch, /subgraph /);
    assert.match(bundle.mermaidDataFlow, /^flowchart LR/m);

    // SVG output checks
    assert.match(bundle.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.match(bundle.svg, /<\/svg>$/);
    assert.match(bundle.svg, /multi-module-app/);

    // Interactive HTML checks (self-contained, no external CDN script tags)
    assert.ok(!/<script[^>]+src=/i.test(bundle.html), 'Interactive HTML must have zero external script dependencies');
    assert.match(bundle.html, /id="repo-analyzer-data"/);
    assert.match(bundle.html, /id="exportMmdBtn"/);
    assert.match(bundle.html, /id="exportSvgBtn"/);
    assert.match(bundle.html, /id="exportPngBtn"/);
    assert.match(bundle.html, /id="searchInput"/);
    assert.match(bundle.html, /id="detailPanel"/);
  });

  it('writes artifacts to disk via API and CLI, with graceful PNG fallback if needed', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-out-'));
    try {
      const apiResult = writeVisualizationArtifacts(MULTI_FIXTURE, outDir, { skipPng: true });
      assert.ok(fs.existsSync(apiResult.files.graphJsonPath));
      assert.ok(fs.existsSync(apiResult.files.mermaidArchPath));
      assert.ok(fs.existsSync(apiResult.files.mermaidDataFlowPath));
      assert.ok(fs.existsSync(apiResult.files.svgPath));
      assert.ok(fs.existsSync(apiResult.files.htmlPath));

      // Verify CLI `analyze` and `render` commands work end-to-end
      const cliOutDir = path.join(outDir, 'cli');
      const stdout = execFileSync(
        process.execPath,
        [path.join(ROOT_DIR, 'bin', 'repo-analyzer-viz.js'), 'analyze', MULTI_FIXTURE, '--out', cliOutDir, '--no-png'],
        { encoding: 'utf8' }
      );
      const cliSummary = JSON.parse(stdout);
      assert.ok(fs.existsSync(cliSummary.files.htmlPath));

      const reRenderDir = path.join(outDir, 'rerender');
      execFileSync(
        process.execPath,
        [
          path.join(ROOT_DIR, 'bin', 'repo-analyzer-viz.js'),
          'render',
          cliSummary.files.graphJsonPath,
          '--out',
          reRenderDir,
          '--no-png',
        ],
        { encoding: 'utf8' }
      );
      assert.ok(fs.existsSync(path.join(reRenderDir, 'ARCHITECTURE_INTERACTIVE.html')));
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  it('can self-analyze the Repo-Analyzer repository and pass manifest integrity checks', () => {
    const selfBundle = analyzeRepositoryArchitecture(ROOT_DIR);
    assert.ok(selfBundle.graph.nodes.some((n) => n.id === 'bin/repo-analyzer-viz.js'));
    assert.ok(selfBundle.graph.nodes.some((n) => n.id === 'src/index.js'));
    assert.ok(selfBundle.graph.edges.length >= 5);

    for (const rel of ['package.json', '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json']) {
      const parsed = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
      assert.equal(parsed.name, 'repo-analyzer');
    }

    const skillMd = fs.readFileSync(path.join(ROOT_DIR, 'skills/repo-analyzer/SKILL.md'), 'utf8');
    assert.ok(skillMd.startsWith('---') && skillMd.includes('name: repo-analyzer'));
  });

  it('supports Python modules and returns safe fallback status when CLI PNG source is missing', () => {
    const pyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-py-'));
    try {
      fs.mkdirSync(path.join(pyDir, 'app', 'services'), { recursive: true });
      fs.writeFileSync(
        path.join(pyDir, 'app', 'main.py'),
        "from app.services.auth import verify\n\n@app.get('/health')\ndef health():\n    return verify()\n"
      );
      fs.writeFileSync(
        path.join(pyDir, 'app', 'services', 'auth.py'),
        "import sqlalchemy\n\ndef verify():\n    return {'ok': True}\n"
      );

      const { graph } = analyzeRepositoryArchitecture(pyDir);
      assert.ok(graph.nodes.some((n) => n.id === 'app/main.py' && n.kind === 'entrypoint'));
      assert.ok(graph.nodes.some((n) => n.id === 'app/services/auth.py' && n.kind === 'service'));
      assert.ok(graph.nodes.some((n) => n.kind === 'database'));
      assert.ok(graph.edges.some((e) => e.source === 'app/main.py' && e.target === 'app/services/auth.py'));

      const missingPng = exportPngWithFallback({
        svgPath: path.join(pyDir, 'missing.svg'),
        pngPath: path.join(pyDir, 'out.png'),
      });
      assert.equal(missingPng.exported, false);
      assert.match(missingPng.message, /skipped/i);
    } finally {
      fs.rmSync(pyDir, { recursive: true, force: true });
    }
  });
});
