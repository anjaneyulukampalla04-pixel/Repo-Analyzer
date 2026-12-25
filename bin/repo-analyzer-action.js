#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ACTION_SCRIPT = fileURLToPath(import.meta.url);

const DEPTHS = new Set(['quick', 'standard', 'deep']);
const STRATEGIES = new Set(['full', 'incremental', 'targeted', 'validation-only']);
const FAILURE_MODES = new Set(['advisory', 'blocking']);

function readConfig(configPath) {
  if (!configPath) return {};
  const absolute = path.resolve(configPath);
  if (!fs.existsSync(absolute)) throw new Error(`Config file does not exist: ${absolute}`);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(absolute, 'utf8'));
  } catch (error) {
    throw new Error(`Config file must contain valid JSON: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Config file must contain a JSON object.');
  }
  return parsed;
}

function choose(env, config, inputName, envName, configName, fallback) {
  const inputValue = env[inputName];
  if (inputValue !== undefined && inputValue !== '') return inputValue;
  const envValue = env[envName];
  if (envValue !== undefined && envValue !== '') return envValue;
  const configValue = config[configName];
  return configValue === undefined || configValue === '' ? fallback : configValue;
}

function parseBoolean(value, name, fallback = false) {
  if (value === undefined || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  if (String(value).toLowerCase() === 'true') return true;
  if (String(value).toLowerCase() === 'false') return false;
  throw new Error(`${name} must be true or false.`);
}

function parseInteger(value, name, { min, max, fallback }) {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return parsed;
}

export function parseSettings(env = process.env) {
  const repoPath = path.resolve(env.GITHUB_WORKSPACE || process.cwd());
  const requestedConfigPath = env.REPO_ANALYZER_CONFIG_PATH || env.REPO_ANALYZER_CONFIG || '';
  const defaultConfigPath = path.join(repoPath, '.repo-analyzer.json');
  const configPath = requestedConfigPath || (fs.existsSync(defaultConfigPath) ? '.repo-analyzer.json' : '');
  if (configPath && path.isAbsolute(configPath)) throw new Error('Config path must be relative to the repository root.');
  const resolvedConfigPath = configPath ? path.resolve(repoPath, configPath) : '';
  const relativeConfigPath = resolvedConfigPath ? path.relative(repoPath, resolvedConfigPath) : '';
  if (relativeConfigPath === '..' || relativeConfigPath.startsWith(`..${path.sep}`) || path.isAbsolute(relativeConfigPath)) {
    throw new Error('Config path must stay inside the repository root.');
  }
  const config = readConfig(resolvedConfigPath);
  const settings = {
    repoPath,
    outputDir: path.resolve(
      env.REPO_ANALYZER_OUTPUT_DIR || path.join(env.RUNNER_TEMP || process.cwd(), 'repo-analyzer-output')
    ),
    cacheDir: path.resolve(
      env.REPO_ANALYZER_CACHE_DIR || path.join(env.RUNNER_TEMP || process.cwd(), 'repo-analyzer-cache')
    ),
    depth: String(choose(env, config, 'REPO_ANALYZER_INPUT_DEPTH', 'REPO_ANALYZER_DEPTH', 'depth', 'standard')).toLowerCase(),
    strategy: String(choose(env, config, 'REPO_ANALYZER_INPUT_STRATEGY', 'REPO_ANALYZER_STRATEGY', 'strategy', 'incremental')).toLowerCase(),
    targets: String(choose(env, config, 'REPO_ANALYZER_INPUT_TARGETS', 'REPO_ANALYZER_TARGETS', 'targets', '')).trim(),
    concurrency: parseInteger(
      choose(env, config, 'REPO_ANALYZER_INPUT_CONCURRENCY', 'REPO_ANALYZER_CONCURRENCY', 'concurrency', 4),
      'concurrency',
      { min: 1, max: 16, fallback: 4 }
    ),
    maxRetries: parseInteger(
      choose(env, config, 'REPO_ANALYZER_INPUT_MAX_RETRIES', 'REPO_ANALYZER_MAX_RETRIES', 'maxRetries', 2),
      'max-retries',
      { min: 0, max: 5, fallback: 2 }
    ),
    timeoutMs: parseInteger(
      choose(env, config, 'REPO_ANALYZER_INPUT_TIMEOUT_MS', 'REPO_ANALYZER_TIMEOUT_MS', 'timeoutMs', 5000),
      'timeout-ms',
      { min: 100, max: 120000, fallback: 5000 }
    ),
    failureMode: String(choose(env, config, 'REPO_ANALYZER_INPUT_FAILURE_MODE', 'REPO_ANALYZER_FAILURE_MODE', 'failureMode', 'advisory')).toLowerCase(),
    includeTests: parseBoolean(choose(env, config, 'REPO_ANALYZER_INPUT_INCLUDE_TESTS', 'REPO_ANALYZER_INCLUDE_TESTS', 'includeTests', false), 'include-tests'),
  };
  if (!DEPTHS.has(settings.depth)) throw new Error(`Unsupported depth '${settings.depth}'. Choose quick, standard, or deep.`);
  if (!STRATEGIES.has(settings.strategy)) {
    throw new Error(`Unsupported strategy '${settings.strategy}'. Choose full, incremental, targeted, or validation-only.`);
  }
  if (!FAILURE_MODES.has(settings.failureMode)) {
    throw new Error(`Unsupported failure-mode '${settings.failureMode}'. Choose advisory or blocking.`);
  }
  if (settings.strategy === 'targeted' && !settings.targets) {
    throw new Error('The targeted strategy requires one or more comma-separated targets.');
  }
  if (!fs.existsSync(settings.repoPath) || !fs.statSync(settings.repoPath).isDirectory()) {
    throw new Error(`Repository directory does not exist: ${settings.repoPath}`);
  }
  return settings;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function safeText(value) {
  return String(value ?? 'Unavailable').replace(/[\r\n|]/g, ' ').replace(/`/g, "'").slice(0, 160);
}

function markdownSummary({ settings, run, status, error, durationMs }) {
  const runData = readJson(path.join(settings.outputDir, 'RUN_SUMMARY.json'));
  const quality = readJson(path.join(settings.outputDir, 'quality-assessment.json'));
  const coverage = runData?.coverage || {};
  const severity = quality?.healthOverview?.bySeverity || {};
  const artifactsUrl = process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : '';
  const lines = [
    '## Repo Analyzer',
    '',
    `- **Repository:** ${safeText(process.env.GITHUB_REPOSITORY || path.basename(settings.repoPath))}`,
    `- **Analysis:** ${settings.depth} / ${settings.strategy}`,
    `- **Status:** ${status}${error ? ` — ${safeText(error)}` : ''}`,
    `- **Files analyzed:** ${Number.isFinite(coverage.analyzedFiles) ? coverage.analyzedFiles : 'Unavailable'}`,
    `- **Modules analyzed:** ${Number.isFinite(coverage.analyzedModules) ? coverage.analyzedModules : 'Unavailable'}`,
    `- **Findings:** ${Number.isFinite(quality?.healthOverview?.totalFindings) ? quality.healthOverview.totalFindings : 'Unavailable'}`,
    `- **Critical risks:** ${Number.isFinite(severity.Critical) ? severity.Critical : 'Unavailable'}`,
    `- **Duration:** ${Number.isFinite(durationMs) ? `${(durationMs / 1000).toFixed(1)}s` : 'Unavailable'}`,
  ];
  if (artifactsUrl) lines.push(`- **Reports and diagrams:** [Open workflow artifacts](${artifactsUrl})`);
  lines.push('', '_Counts are read from generated analysis JSON. Missing fields are reported as unavailable._', '');
  return lines.join('\n');
}

function writeGithubFile(filePath, content) {
  if (!filePath) return;
  fs.appendFileSync(filePath, content.endsWith('\n') ? content : `${content}\n`, 'utf8');
}

export function buildCliArgs(settings, cliPath) {
  const args = [cliPath, settings.repoPath, '--out', settings.outputDir, '--cache-dir', settings.cacheDir, '--depth', settings.depth,
    '--strategy', settings.strategy, '--concurrency', String(settings.concurrency), '--max-retries', String(settings.maxRetries),
    '--timeout-ms', String(settings.timeoutMs), '--no-png'];
  if (settings.targets) args.push('--targets', settings.targets);
  if (settings.includeTests) args.push('--include-tests');
  return args;
}

export function runAction(env = process.env) {
  const startedAt = Date.now();
  let settings;
  let error = null;
  let exitCode = 1;
  try {
    settings = parseSettings(env);
    fs.mkdirSync(settings.outputDir, { recursive: true });
    const cliPath = path.join(path.dirname(ACTION_SCRIPT), 'repo-analyzer-run.js');
    const result = spawnSync(process.execPath, buildCliArgs(settings, cliPath), {
      cwd: settings.repoPath,
      stdio: 'inherit',
      windowsHide: true,
      timeout: 6 * 60 * 60 * 1000,
    });
    if (result.error) throw new Error(`Analysis process could not complete: ${result.error.message}`);
    if (result.signal) throw new Error(`Analysis process was stopped by ${result.signal}.`);
    if (result.status !== 0) throw new Error(`Analysis CLI exited with status ${result.status ?? 'unknown'}.`);
    const run = readJson(path.join(settings.outputDir, 'RUN_SUMMARY.json'));
    if (!run) throw new Error('Analysis completed without a readable RUN_SUMMARY.json.');
    exitCode = 0;
  } catch (caught) {
    error = caught?.message || String(caught);
  }

  const durationMs = Date.now() - startedAt;
  const requestedFailureMode = env.REPO_ANALYZER_INPUT_FAILURE_MODE || env.REPO_ANALYZER_FAILURE_MODE;
  const failureMode = settings?.failureMode || (FAILURE_MODES.has(String(requestedFailureMode).toLowerCase())
    ? String(requestedFailureMode).toLowerCase()
    : 'blocking');
  const status = error ? 'Failed' : 'Passed';
  const summarySettings = settings || {
    repoPath: env.GITHUB_WORKSPACE || process.cwd(),
    outputDir: env.REPO_ANALYZER_OUTPUT_DIR || '',
    depth: 'Unavailable',
    strategy: 'Unavailable',
  };
  const summary = markdownSummary({ settings: summarySettings, status, error, durationMs });
  try {
    writeGithubFile(env.GITHUB_STEP_SUMMARY, summary);
    writeGithubFile(env.GITHUB_OUTPUT, `status=${error ? 'failed' : 'passed'}\n`);
  } catch (writeError) {
    error = error || `Could not write GitHub Actions outputs: ${writeError.message}`;
    exitCode = 1;
  }
  if (error && failureMode !== 'advisory') {
    process.exitCode = 1;
    return { exitCode: 1, error, settings, durationMs };
  }
  const effectiveExitCode = error && failureMode === 'advisory' ? 0 : exitCode;
  process.exitCode = effectiveExitCode;
  return { exitCode: effectiveExitCode, error, settings, durationMs };
}

if (process.argv[1] && path.resolve(process.argv[1]) === ACTION_SCRIPT) {
  runAction();
}
