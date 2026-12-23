import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_IGNORE_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  'coverage',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.venv',
  'venv',
  'env',
  'target',
  'vendor',
  '.idea',
  '.vscode',
]);

export const SUPPORTED_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.tsx',
  '.py',
  '.go',
  '.java',
  '.rb',
  '.rs',
  '.vue',
  '.svelte',
]);

const TEST_FILE_PATTERN = /(^|\/)(__tests__|tests?|spec|fixtures)\/|(\.test\.|\.spec\.|_test\.(go|py)$)/i;

/**
 * Normalize a path to POSIX forward slashes.
 * @param {string} p
 * @returns {string}
 */
export function toPosixPath(p) {
  return p.split(path.sep).join('/');
}

/**
 * Read JSON safely, returning null on missing or invalid JSON.
 * @param {string} filePath
 * @returns {object|null}
 */
export function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Detect whether a relative POSIX path represents a test or fixture file.
 * @param {string} relPath
 * @returns {boolean}
 */
export function isTestFile(relPath) {
  return TEST_FILE_PATTERN.test(relPath);
}

/**
 * Normalize a git remote or package.json repository URL into a browsable HTTPS base URL.
 * Returns null if unavailable or unsupported.
 * @param {string} rootDir
 * @param {object|null} packageJson
 * @returns {{ repoWebUrl: string|null, branch: string }}
 */
export function detectRepoSourceUrl(rootDir, packageJson) {
  let rawUrl = null;
  let branch = 'main';
  let revision = null;

  try {
    rawUrl = execFileSync('git', ['config', '--get', 'remote.origin.url'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).trim();
  } catch {
    rawUrl = null;
  }

  try {
    const b = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).trim();
    if (b && b !== 'HEAD') branch = b;
  } catch {
    // Keep default branch fallback
  }

  try {
    const rev = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).trim();
    if (rev) revision = rev;
  } catch {
    revision = null;
  }

  if (!rawUrl && packageJson?.repository) {
    rawUrl = typeof packageJson.repository === 'string' ? packageJson.repository : packageJson.repository.url;
  }
  if (!rawUrl) return { repoWebUrl: null, branch, revision };

  let normalized = rawUrl.trim();
  normalized = normalized.replace(/^git\+/, '').replace(/\.git$/i, '');
  const sshMatch = normalized.match(/^git@([^:]+):(.+)$/);
  if (sshMatch) {
    normalized = `https://${sshMatch[1]}/${sshMatch[2]}`;
  }
  if (!/^https?:\/\//i.test(normalized)) {
    return { repoWebUrl: null, branch, revision };
  }
  return { repoWebUrl: normalized.replace(/\/+$/, ''), branch, revision };
}

/**
 * Scan a repository directory and return source files and manifest metadata.
 * @param {string} rootDir
 * @param {object} [options]
 * @param {boolean} [options.includeTests=false]
 * @param {number} [options.maxFileSizeBytes=512000]
 * @returns {{
 *   rootDir: string,
 *   repoName: string,
 *   packageJson: object|null,
 *   files: Array<{ relPath: string, absPath: string, ext: string, loc: number, content: string, cluster: string }>,
 *   skipped: Array<{ relPath: string, reason: string }>
 * }}
 */
export function scanRepository(rootDir, options = {}) {
  const absRoot = path.resolve(rootDir);
  if (!fs.existsSync(absRoot) || !fs.statSync(absRoot).isDirectory()) {
    throw new Error(`Repository path does not exist or is not a directory: ${absRoot}`);
  }

  const includeTests = Boolean(options.includeTests);
  const maxFileSizeBytes = options.maxFileSizeBytes ?? 512 * 1024;
  const packageJson = readJsonSafe(path.join(absRoot, 'package.json'));
  const repoName = packageJson?.name || path.basename(absRoot);

  const files = [];
  const skipped = [];
  const unsupported = [];
  const failed = [];
  const ignoredEntries = [];
  let totalDiscoveredFiles = 0;
  let supportedFilesCount = 0;
  let testFileCount = 0;

  function walk(currentDir) {
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch (err) {
      const rel = toPosixPath(path.relative(absRoot, currentDir)) || '.';
      failed.push({ relPath: rel, reason: `directory-read-error: ${err.message}` });
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const relPath = toPosixPath(path.relative(absRoot, fullPath));

      if (entry.isDirectory()) {
        if (DEFAULT_IGNORE_DIRS.has(entry.name)) {
          ignoredEntries.push({ relPath, reason: 'ignored-directory' });
          skipped.push({ relPath, reason: 'ignored-directory' });
          continue;
        }
        walk(fullPath);
        continue;
      }

      if (!entry.isFile()) continue;
      totalDiscoveredFiles += 1;

      const ext = path.extname(entry.name).toLowerCase();
      if (!SUPPORTED_EXTENSIONS.has(ext)) {
        unsupported.push({ relPath, ext: ext || '(no-ext)', reason: 'unsupported-extension' });
        continue;
      }

      supportedFilesCount += 1;

      const testMatched = isTestFile(relPath);
      if (testMatched) {
        testFileCount += 1;
      }
      if (!includeTests && testMatched) {
        skipped.push({ relPath, reason: 'test-file' });
        continue;
      }

      let content;
      try {
        const stat = fs.statSync(fullPath);
        if (stat.size > maxFileSizeBytes) {
          skipped.push({ relPath, reason: 'exceeds-max-file-size' });
          continue;
        }
        content = fs.readFileSync(fullPath, 'utf8');
      } catch (err) {
        failed.push({ relPath, reason: `file-read-error: ${err.message}` });
        continue;
      }

      const allLines = content.split(/\r?\n/);
      const loc = allLines.filter((line) => line.trim().length > 0).length;
      const lineCount = allLines.length;
      const fileHash = crypto.createHash('sha256').update(content).digest('hex');
      const parts = relPath.split('/');
      const cluster = parts.length > 1 ? parts.slice(0, Math.min(2, parts.length - 1)).join('/') : 'root';

      files.push({
        relPath,
        absPath: fullPath,
        ext,
        loc,
        lineCount,
        fileHash,
        content,
        cluster,
      });
    }
  }

  walk(absRoot);

  const rootEntries = fs.readdirSync(absRoot);
  const rootLower = new Set(rootEntries.map((n) => n.toLowerCase()));
  const lockfiles = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'poetry.lock', 'pipfile.lock', 'go.sum'];
  const testScript = packageJson?.scripts?.test || '';
  const hasTestScript = Boolean(testScript && !/no test specified/i.test(testScript));

  const { repoWebUrl, branch, revision } = detectRepoSourceUrl(absRoot, packageJson);

  return {
    rootDir: absRoot,
    repoName,
    packageJson,
    files,
    skipped,
    coverageRaw: {
      totalDiscoveredFiles,
      supportedFilesCount,
      unsupportedFiles: unsupported,
      ignoredEntries,
      failedFiles: failed,
      skippedFiles: skipped.filter((s) => s.reason !== 'ignored-directory'),
    },
    repoMeta: {
      hasReadme: rootLower.has('readme.md') || rootLower.has('readme'),
      hasContributing: rootLower.has('contributing.md'),
      hasLicense: rootLower.has('license') || rootLower.has('license.md'),
      hasLockfile: lockfiles.some((lf) => rootLower.has(lf)),
      hasTestScript,
      testFileCount,
      repoWebUrl,
      branch,
      revision,
    },
  };
}
