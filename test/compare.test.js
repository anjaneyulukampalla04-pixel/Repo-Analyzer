import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildComparisonModel,
  compareRepositories,
  writeComparisonArtifacts,
  writeVisualizationArtifacts,
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const SIMPLE_DIR = path.join(FIXTURES_DIR, 'simple-app');
const CLEAN_DIR = path.join(FIXTURES_DIR, 'clean-app');
const MONOLITH_DIR = path.join(FIXTURES_DIR, 'monolith-app');
const MICROSERVICES_DIR = path.join(FIXTURES_DIR, 'microservices-app');
const POLYGLOT_DIR = path.join(FIXTURES_DIR, 'polyglot-app');
const RISKY_DIR = path.join(FIXTURES_DIR, 'risky-app');

describe('Repository Comparison Engine (Phase 2 - Module 3)', () => {
  it('compares similar repositories and different architectural styles with neutral trade-offs', async () => {
    const similar = await compareRepositories(SIMPLE_DIR, CLEAN_DIR);
    assert.equal(similar.model.repoA.repoName, 'simple-app');
    assert.equal(similar.model.repoB.repoName, 'clean-app');
    assert.match(similar.reasoning.neutralityStatement, /Neither repository is declared a universal winner/i);
    assert.ok(similar.model.claims.length >= 4);

    // Different architectural styles: Layered Monolith vs Microservices
    const diffArch = await compareRepositories(MONOLITH_DIR, MICROSERVICES_DIR);
    assert.equal(diffArch.model.architectureComparison.sameStyle, false);
    assert.match(diffArch.model.architectureComparison.styleA, /Monolith/i);
    assert.match(diffArch.model.architectureComparison.styleB, /Microservice/i);
    assert.ok(diffArch.model.moduleComparison.onlyInA.length >= 1);
    assert.ok(diffArch.model.moduleComparison.onlyInB.length >= 1);
    assert.match(diffArch.markdown, /## 2\. Side-by-Side Architecture Diagrams/);
  });

  it('compares repositories with different programming languages and incomplete documentation', async () => {
    const poly = await compareRepositories(SIMPLE_DIR, POLYGLOT_DIR);
    assert.equal(poly.model.fairness.differentLanguages, false); // both share JS, polyglot adds Python
    assert.ok(poly.model.techComparison.languages.onlyInB.includes('Python'));

    const docCompare = await compareRepositories(RISKY_DIR, CLEAN_DIR);
    assert.ok(docCompare.model.securityPerformanceComparison.securityFindingsA.length > 0);
    assert.equal(docCompare.model.securityPerformanceComparison.securityFindingsB.length, 0);
    assert.ok(docCompare.reasoning.repoAProfile.disadvantages.length > 0);
  });

  it('detects missing analysis results and unequal coverage without falsely equating scopes', async () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-cmp-partial-'));
    try {
      // Create a partial $WORK_DIR containing only visualization graph (no quality-assessment.json)
      const partialA = path.join(workDir, 'partialA');
      writeVisualizationArtifacts(SIMPLE_DIR, partialA, { skipPng: true });

      const res = await compareRepositories(partialA, CLEAN_DIR);
      assert.equal(res.model.fairness.comparable, false);
      assert.ok(res.model.fairness.nonComparableMetrics.includes('deterministicOverallIndex'));
      assert.ok(res.model.fairness.warnings.some((w) => w.includes('missing')));
      assert.match(res.markdown, /Not Fairly Comparable/);
      assert.match(res.dashboardHtml, /Fairness &amp; Coverage Notice/);

      // Direct unequal-coverage model check
      const syntheticA = {
        repoName: 'A',
        sourceType: 'local',
        graph: { nodes: [{ id: 'a.js', kind: 'module', layer: 'Core', loc: 10 }], edges: [] },
        coverage: { supportedCoveragePercentage: 95 },
        qualityReport: { healthOverview: { deterministicOverallIndex: 90, bySeverity: {}, categoryHealth: {}, indicators: {} }, findings: [] },
      };
      const syntheticB = {
        repoName: 'B',
        sourceType: 'local',
        graph: { nodes: [{ id: 'b.js', kind: 'module', layer: 'Core', loc: 10 }], edges: [] },
        coverage: { supportedCoveragePercentage: 30 },
        qualityReport: { healthOverview: { deterministicOverallIndex: 85, bySeverity: {}, categoryHealth: {}, indicators: {} }, findings: [] },
      };
      const unequalModel = buildComparisonModel(syntheticA, syntheticB);
      assert.equal(unequalModel.fairness.unequalCoverage, true);
      assert.equal(unequalModel.fairness.comparable, false);
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  });

  it('reuses revision cache across repeated comparisons and handles large repositories (60+ modules)', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-cmp-large-'));
    const repoA = path.join(tempDir, 'largeA');
    const repoB = path.join(tempDir, 'largeB');
    const cacheDir = path.join(tempDir, 'cache');
    try {
      for (const [dir, name] of [
        [repoA, 'large-alpha'],
        [repoB, 'large-beta'],
      ]) {
        fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, main: 'src/app.js' }));
        const imps = [];
        for (let i = 0; i < 61; i++) {
          fs.writeFileSync(path.join(dir, 'src', `m${i}.js`), `export function fn${i}() { return ${i}; }\n`);
          imps.push(`import { fn${i} } from './m${i}.js';`);
        }
        fs.writeFileSync(path.join(dir, 'src', 'app.js'), `${imps.join('\n')}\nexport function main() {}\n`);
        // Initialize git repo with a commit so revision caching triggers
        execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
        execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
        execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
        execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
        execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
      }

      const first = await compareRepositories(repoA, repoB, { cacheDir });
      assert.equal(first.model.repoA.internalModulesCount, 62);
      assert.equal(first.model.repoA.cacheHit, false);

      // Second comparison on identical revision + config must hit revision cache
      const second = await compareRepositories(repoA, repoB, { cacheDir });
      assert.equal(second.model.repoA.cacheHit, true);
      assert.equal(second.model.repoB.cacheHit, true);
      assert.equal(second.model.repoA.sourceType, 'revision-cache');
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('exports HTML dashboard, Markdown, JSON, and PDF print controls via CLI and API', async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-cmp-cli-'));
    try {
      const apiOut = await writeComparisonArtifacts(MONOLITH_DIR, POLYGLOT_DIR, path.join(outDir, 'api'));
      assert.ok(fs.existsSync(apiOut.files.jsonPath));
      assert.ok(fs.existsSync(apiOut.files.markdownPath));
      assert.ok(fs.existsSync(apiOut.files.dashboardPath));

      const cliOutDir = path.join(outDir, 'cli');
      const stdout = execFileSync(
        process.execPath,
        [path.join(ROOT_DIR, 'bin', 'repo-analyzer-compare.js'), MONOLITH_DIR, MICROSERVICES_DIR, '--out', cliOutDir],
        { encoding: 'utf8' }
      );
      const parsed = JSON.parse(stdout);
      assert.ok(fs.existsSync(parsed.files.dashboardPath));
      const html = fs.readFileSync(parsed.files.dashboardPath, 'utf8');
      assert.match(html, /id="cmpCategoryFilter"/);
      assert.match(html, /id="cmpExportHtmlBtn"/);
      assert.match(html, /id="cmpExportMdBtn"/);
      assert.match(html, /id="cmpExportJsonBtn"/);
      assert.match(html, /id="cmpExportPdfBtn"/);
      assert.ok(!/<script[^>]+src=/i.test(html));
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
});
