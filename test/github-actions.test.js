import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildCliArgs, parseSettings } from '../bin/repo-analyzer-action.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ACTION_SCRIPT = path.join(ROOT, 'bin', 'repo-analyzer-action.js');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'clean-app');

describe('GitHub Actions integration', () => {
  it('applies workflow input, environment, config, then built-in defaults with strict validation', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-action-config-'));
    try {
      const configPath = path.join(tempDir, '.repo-analyzer.json');
      fs.writeFileSync(configPath, JSON.stringify({
        depth: 'quick', strategy: 'full', concurrency: 2, maxRetries: 1, timeoutMs: 900, failureMode: 'blocking', includeTests: true,
      }));
      const settings = parseSettings({
        GITHUB_WORKSPACE: tempDir,
        RUNNER_TEMP: tempDir,
        REPO_ANALYZER_CONFIG_PATH: '.repo-analyzer.json',
        REPO_ANALYZER_INPUT_DEPTH: 'deep',
        REPO_ANALYZER_DEPTH: 'standard',
      });
      assert.equal(settings.depth, 'deep');
      assert.equal(settings.strategy, 'full');
      assert.equal(settings.concurrency, 2);
      assert.equal(settings.maxRetries, 1);
      assert.equal(settings.timeoutMs, 900);
      assert.equal(settings.failureMode, 'blocking');
      assert.equal(settings.includeTests, true);
      const autoConfig = parseSettings({ GITHUB_WORKSPACE: tempDir, REPO_ANALYZER_INPUT_DEPTH: '' });
      assert.equal(autoConfig.depth, 'quick');
      assert.throws(() => parseSettings({ GITHUB_WORKSPACE: FIXTURE, REPO_ANALYZER_INPUT_DEPTH: 'extreme' }), /Unsupported depth/);
      assert.throws(() => parseSettings({ GITHUB_WORKSPACE: FIXTURE, REPO_ANALYZER_INPUT_STRATEGY: 'targeted' }), /requires one or more/);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('builds process arguments without shell interpolation and validates target configuration', () => {
    const settings = parseSettings({
      GITHUB_WORKSPACE: FIXTURE,
      RUNNER_TEMP: os.tmpdir(),
      REPO_ANALYZER_INPUT_DEPTH: 'quick',
      REPO_ANALYZER_INPUT_STRATEGY: 'targeted',
      REPO_ANALYZER_INPUT_TARGETS: 'src/app.js; echo unsafe',
      REPO_ANALYZER_INPUT_TIMEOUT_MS: '500',
      REPO_ANALYZER_INPUT_CONCURRENCY: '3',
      REPO_ANALYZER_INPUT_MAX_RETRIES: '0',
    });
    const args = buildCliArgs(settings, '/tmp/repo-analyzer-run.js');
    assert.equal(args.at(-2), '--targets');
    assert.equal(args.at(-1), 'src/app.js; echo unsafe');
    const retryIndex = args.indexOf('--max-retries');
    assert.equal(args[retryIndex + 1], '0');
    assert.ok(args.includes('--no-png'));
    assert.throws(() => parseSettings({ GITHUB_WORKSPACE: FIXTURE, REPO_ANALYZER_INPUT_TIMEOUT_MS: '1' }), /between 100 and 120000/);
    assert.throws(() => parseSettings({ GITHUB_WORKSPACE: FIXTURE, REPO_ANALYZER_CONFIG_PATH: '../outside.json' }), /stay inside/);
  });

  it('runs locally without API credentials, writes reports, and publishes verified summary counts', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-action-success-'));
    try {
      const summaryPath = path.join(tempDir, 'summary.md');
      const outputPath = path.join(tempDir, 'output.txt');
      const outputDir = path.join(tempDir, 'reports');
      const env = {
        ...process.env,
        GITHUB_WORKSPACE: FIXTURE,
        GITHUB_REPOSITORY: 'sample/clean-app',
        GITHUB_STEP_SUMMARY: summaryPath,
        GITHUB_OUTPUT: outputPath,
        RUNNER_TEMP: tempDir,
        REPO_ANALYZER_OUTPUT_DIR: outputDir,
        REPO_ANALYZER_INPUT_DEPTH: 'quick',
        REPO_ANALYZER_INPUT_STRATEGY: 'full',
        REPO_ANALYZER_INPUT_FAILURE_MODE: 'blocking',
      };
      delete env.OPENAI_API_KEY;
      delete env.ANTHROPIC_API_KEY;
      execFileSync(process.execPath, [ACTION_SCRIPT], { env, timeout: 120000, stdio: 'pipe' });
      assert.equal(fs.readFileSync(outputPath, 'utf8').trim(), 'status=passed');
      assert.match(fs.readFileSync(summaryPath, 'utf8'), /Repository:\*\* sample\/clean-app/);
      assert.match(fs.readFileSync(summaryPath, 'utf8'), /Files analyzed:\*\* \d+/);
      assert.match(fs.readFileSync(summaryPath, 'utf8'), /Modules analyzed:\*\* \d+/);
      assert.ok(fs.existsSync(path.join(outputDir, 'RUN_SUMMARY.json')));
      assert.ok(fs.existsSync(path.join(outputDir, 'DASHBOARD_REPORT.html')));
      assert.ok(fs.existsSync(path.join(outputDir, 'architecture-graph.json')));
      assert.ok(fs.existsSync(path.join(outputDir, 'QUALITY_AND_RISK_REPORT.md')));
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('processes a repository with 60 source modules through the action runner', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-action-large-'));
    try {
      const repoPath = path.join(tempDir, 'large-repo');
      const sourceDir = path.join(repoPath, 'src', 'services');
      const outputDir = path.join(tempDir, 'reports');
      fs.mkdirSync(sourceDir, { recursive: true });
      fs.writeFileSync(path.join(repoPath, 'package.json'), JSON.stringify({ name: 'large-action-fixture', version: '1.0.0' }));
      for (let index = 0; index < 60; index += 1) {
        fs.writeFileSync(path.join(sourceDir, `service-${index}.js`), `export function service${index}() { return ${index}; }\n`);
      }
      const summaryPath = path.join(tempDir, 'summary.md');
      execFileSync(process.execPath, [ACTION_SCRIPT], {
        env: {
          ...process.env,
          GITHUB_WORKSPACE: repoPath,
          GITHUB_STEP_SUMMARY: summaryPath,
          GITHUB_OUTPUT: path.join(tempDir, 'outputs.txt'),
          RUNNER_TEMP: tempDir,
          REPO_ANALYZER_OUTPUT_DIR: outputDir,
          REPO_ANALYZER_INPUT_DEPTH: 'quick',
          REPO_ANALYZER_INPUT_STRATEGY: 'full',
          REPO_ANALYZER_INPUT_FAILURE_MODE: 'blocking',
        },
        timeout: 120000,
        stdio: 'pipe',
      });
      const summary = JSON.parse(fs.readFileSync(path.join(outputDir, 'RUN_SUMMARY.json'), 'utf8'));
      assert.equal(summary.coverage.totalDiscoveredFiles >= 61, true);
      assert.equal(summary.coverage.analyzedModules >= 60, true);
      assert.match(fs.readFileSync(summaryPath, 'utf8'), /Modules analyzed:\*\* 60/);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('keeps advisory failures successful and blocking failures nonzero while writing a summary', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-action-failure-'));
    try {
      const blockedOutput = path.join(tempDir, 'not-a-directory');
      fs.writeFileSync(blockedOutput, 'occupied');
      const run = (failureMode) => {
        const summaryPath = path.join(tempDir, `${failureMode}.md`);
        const outputPath = path.join(tempDir, `${failureMode}.out`);
        const result = spawnSync(process.execPath, [ACTION_SCRIPT], {
          env: {
            ...process.env,
            GITHUB_WORKSPACE: FIXTURE,
            GITHUB_STEP_SUMMARY: summaryPath,
            GITHUB_OUTPUT: outputPath,
            REPO_ANALYZER_OUTPUT_DIR: blockedOutput,
            REPO_ANALYZER_INPUT_DEPTH: 'quick',
            REPO_ANALYZER_INPUT_STRATEGY: 'full',
            REPO_ANALYZER_INPUT_FAILURE_MODE: failureMode,
          },
          encoding: 'utf8',
        });
        assert.match(fs.readFileSync(summaryPath, 'utf8'), /Status:\*\* Failed/);
        return result.status;
      };
      assert.equal(run('advisory'), 0);
      assert.equal(run('blocking'), 1);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('keeps workflows read-only and covers push, PR, dispatch, and schedule events', () => {
    const caller = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'repo-analyzer-ci.yml'), 'utf8');
    const reusable = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'repo-analyzer-reusable.yml'), 'utf8');
    const action = fs.readFileSync(path.join(ROOT, '.github', 'actions', 'repo-analyzer', 'action.yml'), 'utf8');
    assert.match(caller, /push:/);
    assert.match(caller, /pull_request:/);
    assert.match(caller, /workflow_dispatch:/);
    assert.match(caller, /schedule:/);
    assert.match(caller, /cancel-in-progress: true/);
    assert.match(reusable, /contents: read/);
    assert.doesNotMatch(reusable, /pull_request_target|secrets:\s*inherit|id-token:\s*write/);
    assert.match(reusable, /persist-credentials: false/);
    assert.match(reusable, /actions\/cache@v5/);
    assert.match(reusable, /actions\/checkout@v7/);
    assert.match(reusable, /jobs\.analyze\.outputs\.status/);
    assert.match(action, /retention-days:/);
    assert.match(action, /actions\/upload-artifact@v7/);
    assert.match(action, /steps\.upload\.outputs\.artifact-url/);
  });
});
