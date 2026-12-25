import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ANALYZER_VERSION } from './cacheStore.js';

export const MANIFEST_FILES = [
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'pyproject.toml',
  'requirements.txt',
  'poetry.lock',
  'Pipfile.lock',
  'go.mod',
  'go.sum',
  'Cargo.toml',
  'Cargo.lock',
];

export const CONFIG_FILES = [
  'tsconfig.json',
  'jsconfig.json',
  '.eslintrc.json',
  '.eslintrc.js',
  '.eslintrc.cjs',
  'eslint.config.js',
  'eslint.config.mjs',
  'ruff.toml',
  '.ruff.toml',
  '.repo-analyzer.json',
];

function hashFileIfExists(absPath) {
  try {
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) return null;
    const raw = fs.readFileSync(absPath);
    return crypto.createHash('sha256').update(raw).digest('hex');
  } catch {
    return null;
  }
}

/**
 * Compute deterministic SHA-256 fingerprints for dependency manifests and tool/analyzer configuration.
 * Ensures config edits, linter rule edits, and dependency manifest changes invalidate stale caches.
 */
export function computeConfigAndManifestFingerprint(absRoot, options = {}) {
  const manifestHashes = {};
  for (const name of MANIFEST_FILES) {
    const h = hashFileIfExists(path.join(absRoot, name));
    if (h) manifestHashes[name] = h;
  }

  const configHashes = {};
  for (const name of CONFIG_FILES) {
    const h = hashFileIfExists(path.join(absRoot, name));
    if (h) configHashes[name] = h;
  }

  const manifestFingerprint = crypto
    .createHash('sha256')
    .update(JSON.stringify(manifestHashes))
    .digest('hex')
    .slice(0, 24);

  const configFingerprint = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        analyzerVersion: ANALYZER_VERSION,
        manifestFingerprint,
        configHashes,
        includeTests: Boolean(options.includeTests),
        runTools: Boolean(options.runTools),
        clusterThreshold: options.clusterThreshold ?? null,
      })
    )
    .digest('hex')
    .slice(0, 24);

  return {
    manifestHashes,
    configHashes,
    manifestFingerprint,
    configFingerprint,
  };
}

/**
 * Inspect Git repository state (`HEAD`, committed diff with rename detection `-M`, and uncommitted porcelain status).
 * Gracefully degrades when `.git` is absent or history was rewritten.
 */
export function detectGitChanges(absRoot, baselineRevision = null) {
  const gitDir = path.join(absRoot, '.git');
  if (!fs.existsSync(gitDir)) {
    return {
      gitAvailable: false,
      currentRevision: null,
      isDirty: false,
      gitHistoryUnusable: false,
      added: [],
      modified: [],
      deleted: [],
      renamed: [],
    };
  }

  const runGit = (args) =>
    execFileSync('git', args, {
      cwd: absRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    });

  let currentRevision = null;
  try {
    currentRevision = runGit(['rev-parse', 'HEAD']).trim() || null;
  } catch {
    currentRevision = null;
  }

  const added = new Set();
  const modified = new Set();
  const deleted = new Set();
  const renamed = [];
  let gitHistoryUnusable = false;

  // 1. Committed diff between baselineRevision and HEAD (if baseline commit still exists in history)
  if (baselineRevision && currentRevision && baselineRevision !== currentRevision) {
    try {
      runGit(['cat-file', '-e', `${baselineRevision}^{commit}`]);
      const diffOut = runGit(['diff', '--name-status', '-M', baselineRevision, currentRevision]);
      for (const line of diffOut.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const parts = line.split('\t');
        const status = parts[0];
        if (status.startsWith('R') && parts[1] && parts[2]) {
          renamed.push({ from: parts[1].replace(/\\/g, '/'), to: parts[2].replace(/\\/g, '/'), via: 'git-diff' });
        } else if (status === 'A' && parts[1]) {
          added.add(parts[1].replace(/\\/g, '/'));
        } else if (status === 'D' && parts[1]) {
          deleted.add(parts[1].replace(/\\/g, '/'));
        } else if (parts[1]) {
          modified.add(parts[1].replace(/\\/g, '/'));
        }
      }
    } catch {
      gitHistoryUnusable = true;
    }
  }

  // 2. Working tree + staged + untracked files (`git status --porcelain`)
  let isDirty = false;
  try {
    const statusOut = runGit(['status', '--porcelain', '-uall']);
    for (const rawLine of statusOut.split(/\r?\n/)) {
      if (!rawLine || rawLine.length < 4) continue;
      isDirty = true;
      const xy = rawLine.slice(0, 2);
      const rest = rawLine.slice(3).trim();
      if (xy.includes('R') && rest.includes(' -> ')) {
        const [fromP, toP] = rest.split(' -> ').map((p) => p.replace(/^"|"$/g, '').replace(/\\/g, '/'));
        renamed.push({ from: fromP, to: toP, via: 'git-status' });
      } else {
        const cleanPath = rest.replace(/^"|"$/g, '').replace(/\\/g, '/');
        if (xy === '??' || xy.includes('A')) added.add(cleanPath);
        else if (xy.includes('D')) deleted.add(cleanPath);
        else modified.add(cleanPath);
      }
    }
  } catch {
    // Keep conservative defaults
  }

  return {
    gitAvailable: true,
    currentRevision,
    isDirty,
    gitHistoryUnusable,
    added: Array.from(added),
    modified: Array.from(modified),
    deleted: Array.from(deleted),
    renamed,
  };
}

/**
 * Detect added, modified, deleted, renamed files, manifest/config edits, and safe full-fallback triggers
 * by combining Git diff signals with deterministic SHA-256 content-hash verification.
 */
export function detectRepositoryChanges({
  absRoot,
  baselineSnapshot,
  scan,
  manifestState,
  depthMode,
  includeTests,
  modelId,
  promptVersion,
  forceFull = false,
}) {
  const gitState = detectGitChanges(absRoot, baselineSnapshot?.gitRevision || null);
  const currentFilesMap = new Map((scan?.files || []).map((f) => [f.relPath, f]));

  let fullFallbackReason = null;
  if (forceFull) {
    fullFallbackReason = 'forced-full-analysis';
  } else if (!baselineSnapshot || !baselineSnapshot.files || typeof baselineSnapshot.files !== 'object') {
    fullFallbackReason = 'no-baseline-snapshot';
  } else if (baselineSnapshot.analyzerVersion !== ANALYZER_VERSION) {
    fullFallbackReason = 'analyzer-version-changed';
  } else if (baselineSnapshot.depthMode !== depthMode) {
    fullFallbackReason = `depth-mode-changed (${baselineSnapshot.depthMode} -> ${depthMode})`;
  } else if (Boolean(baselineSnapshot.includeTests) !== Boolean(includeTests)) {
    fullFallbackReason = 'include-tests-setting-changed';
  }

  const prevFiles = baselineSnapshot?.files || {};
  const added = [];
  const modified = [];
  const deleted = [];
  const unchanged = [];

  for (const [relPath, fileObj] of currentFilesMap.entries()) {
    const prev = prevFiles[relPath];
    if (!prev) {
      added.push(relPath);
    } else if (prev.fileHash !== fileObj.fileHash) {
      modified.push(relPath);
    } else {
      unchanged.push(relPath);
    }
  }

  for (const prevPath of Object.keys(prevFiles)) {
    if (!currentFilesMap.has(prevPath)) {
      deleted.push(prevPath);
    }
  }

  // Reconcile renames reliably for both Git and non-Git repositories
  const renamed = [];
  const matchedDeleted = new Set();
  const matchedAdded = new Set();
  const addedSet = new Set(added);
  const deletedSet = new Set(deleted);

  // 1) Trust Git -M renames whose destination exists in scanned sources and origin disappeared
  for (const gr of gitState.renamed || []) {
    if (deletedSet.has(gr.from) && addedSet.has(gr.to) && !matchedDeleted.has(gr.from) && !matchedAdded.has(gr.to)) {
      renamed.push({
        from: gr.from,
        to: gr.to,
        fileHash: currentFilesMap.get(gr.to)?.fileHash || null,
        via: gr.via,
      });
      matchedDeleted.add(gr.from);
      matchedAdded.add(gr.to);
    }
  }

  // 2) Content-hash rename pairing (essential for non-Git directories and dirty moves)
  const deletedByHash = new Map();
  for (const d of deleted) {
    if (matchedDeleted.has(d)) continue;
    const h = prevFiles[d]?.fileHash;
    if (h) {
      if (!deletedByHash.has(h)) deletedByHash.set(h, []);
      deletedByHash.get(h).push(d);
    }
  }
  for (const a of added) {
    if (matchedAdded.has(a)) continue;
    const h = currentFilesMap.get(a)?.fileHash;
    const candidates = h ? deletedByHash.get(h) : null;
    if (candidates && candidates.length > 0) {
      const from = candidates.shift();
      renamed.push({ from, to: a, fileHash: h, via: 'content-hash' });
      matchedDeleted.add(from);
      matchedAdded.add(a);
    }
  }

  const pureAdded = added.filter((p) => !matchedAdded.has(p));
  const pureDeleted = deleted.filter((p) => !matchedDeleted.has(p));

  const changedManifestFiles = [];
  const prevManifestHashes = baselineSnapshot?.manifestHashes || {};
  const currManifestHashes = manifestState.manifestHashes || {};
  for (const k of new Set([...Object.keys(prevManifestHashes), ...Object.keys(currManifestHashes)])) {
    if (prevManifestHashes[k] !== currManifestHashes[k]) changedManifestFiles.push(k);
  }

  const changedConfigFiles = [];
  const prevConfigHashes = baselineSnapshot?.configHashes || {};
  const currConfigHashes = manifestState.configHashes || {};
  for (const k of new Set([...Object.keys(prevConfigHashes), ...Object.keys(currConfigHashes)])) {
    if (prevConfigHashes[k] !== currConfigHashes[k]) changedConfigFiles.push(k);
  }

  const manifestChanged = Boolean(
    baselineSnapshot && baselineSnapshot.manifestFingerprint !== manifestState.manifestFingerprint
  );
  const configChanged = Boolean(
    baselineSnapshot && baselineSnapshot.configFingerprint !== manifestState.configFingerprint
  );
  const modelChanged = Boolean(baselineSnapshot && modelId && baselineSnapshot.modelId !== modelId);
  const promptChanged = Boolean(
    baselineSnapshot && promptVersion && baselineSnapshot.promptVersion !== promptVersion
  );

  const sourceFilesChangedCount = pureAdded.length + modified.length + pureDeleted.length + renamed.length;
  const hasAnyChange =
    Boolean(fullFallbackReason) ||
    sourceFilesChangedCount > 0 ||
    manifestChanged ||
    configChanged ||
    modelChanged ||
    promptChanged;

  return {
    fullFallbackReason,
    gitState,
    added: pureAdded,
    modified,
    deleted: pureDeleted,
    renamed,
    unchanged,
    changedManifestFiles,
    changedConfigFiles,
    manifestChanged,
    configChanged,
    modelChanged,
    promptChanged,
    hasAnyChange,
    summary: {
      totalCurrentFiles: currentFilesMap.size,
      addedCount: pureAdded.length,
      modifiedCount: modified.length,
      deletedCount: pureDeleted.length,
      renamedCount: renamed.length,
      unchangedCount: unchanged.length,
      manifestChanged,
      configChanged,
      modelChanged,
      promptChanged,
    },
  };
}
