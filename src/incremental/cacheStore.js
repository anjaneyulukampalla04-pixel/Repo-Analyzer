import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const ANALYZER_VERSION = '1.0.0';
export const DEFAULT_PROMPT_VERSION = '1.0.0';

let sqliteModulePromise = null;
async function loadSqlite() {
  if (!sqliteModulePromise) {
    sqliteModulePromise = import('node:sqlite').catch(() => null);
  }
  return sqliteModulePromise;
}

/**
 * Compute deterministic repository cache key from canonical root directory.
 * @param {string} absRoot
 * @returns {string}
 */
export function computeRepoKey(absRoot) {
  return crypto.createHash('sha256').update(path.resolve(absRoot)).digest('hex').slice(0, 16);
}

/**
 * Persistent cache store for incremental analysis snapshots, file parses/findings,
 * module worker outputs, canonical artifacts, and execution history.
 * Backed by Node built-in SQLite (`node:sqlite`) with JSON/memory fallback.
 */
export class IncrementalCacheStore {
  /**
   * @param {{ cacheDir?: string }} [options]
   */
  constructor(options = {}) {
    this.cacheDir = options.cacheDir || ':memory:';
    this.handles = new Map();
  }

  async _open(repoKey) {
    if (this.handles.has(repoKey)) return this.handles.get(repoKey);

    const isMemory = this.cacheDir === ':memory:';
    const dbPath = isMemory ? ':memory:' : path.join(path.resolve(this.cacheDir), `${repoKey}.sqlite`);
    const jsonFallbackPath = isMemory ? null : path.join(path.resolve(this.cacheDir), `${repoKey}.json`);

    if (!isMemory) {
      fs.mkdirSync(path.resolve(this.cacheDir), { recursive: true });
    }

    const sqlite = await loadSqlite();
    if (sqlite?.DatabaseSync) {
      let db;
      try {
        db = new sqlite.DatabaseSync(dbPath);
        db.exec(`
          CREATE TABLE IF NOT EXISTS repo_snapshots (
            repo_key TEXT PRIMARY KEY,
            root_dir TEXT NOT NULL,
            git_revision TEXT,
            git_dirty INTEGER NOT NULL DEFAULT 0,
            analyzer_version TEXT NOT NULL,
            depth_mode TEXT NOT NULL,
            include_tests INTEGER NOT NULL DEFAULT 0,
            config_fingerprint TEXT NOT NULL,
            manifest_fingerprint TEXT NOT NULL,
            prompt_version TEXT NOT NULL,
            model_id TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS file_cache (
            cache_key TEXT PRIMARY KEY,
            repo_key TEXT NOT NULL,
            rel_path TEXT NOT NULL,
            file_hash TEXT NOT NULL,
            config_fingerprint TEXT NOT NULL,
            analyzer_version TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS module_cache (
            cache_key TEXT PRIMARY KEY,
            repo_key TEXT NOT NULL,
            module_id TEXT NOT NULL,
            effective_context_hash TEXT NOT NULL,
            depth_mode TEXT NOT NULL,
            model_id TEXT NOT NULL,
            prompt_version TEXT NOT NULL,
            analyzer_version TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS artifacts_cache (
            repo_key TEXT PRIMARY KEY,
            analyzer_version TEXT NOT NULL,
            depth_mode TEXT NOT NULL,
            config_fingerprint TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS analysis_history (
            run_id TEXT PRIMARY KEY,
            repo_key TEXT NOT NULL,
            seq INTEGER NOT NULL,
            timestamp TEXT NOT NULL,
            payload_json TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_file_cache_path ON file_cache(repo_key, rel_path);
          CREATE INDEX IF NOT EXISTS idx_module_cache_id ON module_cache(repo_key, module_id);
          CREATE INDEX IF NOT EXISTS idx_history_seq ON analysis_history(repo_key, seq DESC);
        `);
        const handle = { backend: 'sqlite', db, dbPath, jsonFallbackPath, mem: null };
        this.handles.set(repoKey, handle);
        return handle;
      } catch {
        // Fall through to JSON/memory store if SQLite file is unreadable/corrupted
        if (db) {
          try { db.close(); } catch { /* ignore */ }
        }
      }
    }

    let mem = {
      snapshot: null,
      files: {},
      modules: {},
      artifacts: null,
      history: [],
    };
    if (jsonFallbackPath && fs.existsSync(jsonFallbackPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(jsonFallbackPath, 'utf8'));
        if (parsed && typeof parsed === 'object') mem = { ...mem, ...parsed };
      } catch {
        // Corrupted fallback JSON resets safely
      }
    }
    const handle = { backend: 'memory', db: null, dbPath: null, jsonFallbackPath, mem };
    this.handles.set(repoKey, handle);
    return handle;
  }

  _persistFallback(handle) {
    if (handle.backend === 'memory' && handle.jsonFallbackPath) {
      fs.mkdirSync(path.dirname(handle.jsonFallbackPath), { recursive: true });
      fs.writeFileSync(handle.jsonFallbackPath, JSON.stringify(handle.mem), 'utf8');
    }
  }

  /**
   * Retrieve the latest snapshot for a repository, returning null cleanly if absent or corrupted.
   */
  async getSnapshot(repoKey) {
    const h = await this._open(repoKey);
    try {
      if (h.backend === 'sqlite') {
        const row = h.db.prepare('SELECT * FROM repo_snapshots WHERE repo_key = ?').get(repoKey);
        if (!row) return null;
        return {
          repoKey: row.repo_key,
          rootDir: row.root_dir,
          gitRevision: row.git_revision || null,
          gitDirty: Boolean(row.git_dirty),
          analyzerVersion: row.analyzer_version,
          depthMode: row.depth_mode,
          includeTests: Boolean(row.include_tests),
          configFingerprint: row.config_fingerprint,
          manifestFingerprint: row.manifest_fingerprint,
          promptVersion: row.prompt_version,
          modelId: row.model_id,
          updatedAt: row.updated_at,
          ...JSON.parse(row.payload_json),
        };
      }
      return h.mem.snapshot ? JSON.parse(JSON.stringify(h.mem.snapshot)) : null;
    } catch {
      return null;
    }
  }

  async saveSnapshot(repoKey, snapshot) {
    const h = await this._open(repoKey);
    const now = new Date().toISOString();
    const payload = {
      files: snapshot.files || {},
      skipped: snapshot.skipped || [],
      coverageRaw: snapshot.coverageRaw || null,
      packageJson: snapshot.packageJson || null,
      repoMeta: snapshot.repoMeta || {},
      repoName: snapshot.repoName || 'Repository',
      configHashes: snapshot.configHashes || {},
      manifestHashes: snapshot.manifestHashes || {},
    };
    if (h.backend === 'sqlite') {
      h.db
        .prepare(
          `INSERT OR REPLACE INTO repo_snapshots (
            repo_key, root_dir, git_revision, git_dirty, analyzer_version,
            depth_mode, include_tests, config_fingerprint, manifest_fingerprint,
            prompt_version, model_id, payload_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          repoKey,
          snapshot.rootDir || '',
          snapshot.gitRevision || '',
          snapshot.gitDirty ? 1 : 0,
          snapshot.analyzerVersion || ANALYZER_VERSION,
          snapshot.depthMode || 'standard',
          snapshot.includeTests ? 1 : 0,
          snapshot.configFingerprint || '',
          snapshot.manifestFingerprint || '',
          snapshot.promptVersion || DEFAULT_PROMPT_VERSION,
          snapshot.modelId || 'deterministic-local-engine',
          JSON.stringify(payload),
          now
        );
    } else {
      h.mem.snapshot = {
        repoKey,
        rootDir: snapshot.rootDir || '',
        gitRevision: snapshot.gitRevision || null,
        gitDirty: Boolean(snapshot.gitDirty),
        analyzerVersion: snapshot.analyzerVersion || ANALYZER_VERSION,
        depthMode: snapshot.depthMode || 'standard',
        includeTests: Boolean(snapshot.includeTests),
        configFingerprint: snapshot.configFingerprint || '',
        manifestFingerprint: snapshot.manifestFingerprint || '',
        promptVersion: snapshot.promptVersion || DEFAULT_PROMPT_VERSION,
        modelId: snapshot.modelId || 'deterministic-local-engine',
        updatedAt: now,
        ...payload,
      };
      this._persistFallback(h);
    }
  }

  _fileCacheKey(repoKey, relPath, fileHash, configFingerprint, analyzerVersion = ANALYZER_VERSION) {
    return crypto
      .createHash('sha256')
      .update(`${repoKey}|${relPath}|${fileHash}|${configFingerprint}|${analyzerVersion}`)
      .digest('hex')
      .slice(0, 32);
  }

  async getFileEntry(repoKey, relPath, fileHash, configFingerprint, analyzerVersion = ANALYZER_VERSION) {
    const h = await this._open(repoKey);
    const key = this._fileCacheKey(repoKey, relPath, fileHash, configFingerprint, analyzerVersion);
    try {
      if (h.backend === 'sqlite') {
        const row = h.db.prepare('SELECT payload_json FROM file_cache WHERE cache_key = ?').get(key);
        return row ? JSON.parse(row.payload_json) : null;
      }
      const entry = h.mem.files[key];
      return entry ? JSON.parse(JSON.stringify(entry)) : null;
    } catch {
      return null;
    }
  }

  async saveFileEntries(repoKey, entries) {
    if (!entries || entries.length === 0) return;
    const h = await this._open(repoKey);
    const now = new Date().toISOString();
    if (h.backend === 'sqlite') {
      const delOld = h.db.prepare('DELETE FROM file_cache WHERE repo_key = ? AND rel_path = ?');
      const ins = h.db.prepare(
        `INSERT OR REPLACE INTO file_cache (
          cache_key, repo_key, rel_path, file_hash, config_fingerprint, analyzer_version, payload_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const e of entries) {
        const ver = e.analyzerVersion || ANALYZER_VERSION;
        const key = this._fileCacheKey(repoKey, e.relPath, e.fileHash, e.configFingerprint, ver);
        delOld.run(repoKey, e.relPath);
        ins.run(key, repoKey, e.relPath, e.fileHash, e.configFingerprint, ver, JSON.stringify(e.payload), now);
      }
    } else {
      for (const e of entries) {
        const ver = e.analyzerVersion || ANALYZER_VERSION;
        const key = this._fileCacheKey(repoKey, e.relPath, e.fileHash, e.configFingerprint, ver);
        for (const [existingKey, val] of Object.entries(h.mem.files)) {
          if (val?.relPath === e.relPath) delete h.mem.files[existingKey];
        }
        h.mem.files[key] = { ...e.payload, relPath: e.relPath };
      }
      this._persistFallback(h);
    }
  }

  async deleteFileEntries(repoKey, relPaths) {
    if (!relPaths || relPaths.length === 0) return;
    const h = await this._open(repoKey);
    if (h.backend === 'sqlite') {
      const stmt = h.db.prepare('DELETE FROM file_cache WHERE repo_key = ? AND rel_path = ?');
      for (const p of relPaths) stmt.run(repoKey, p);
    } else {
      const delSet = new Set(relPaths);
      for (const [k, v] of Object.entries(h.mem.files)) {
        if (delSet.has(v?.relPath)) delete h.mem.files[k];
      }
      this._persistFallback(h);
    }
  }

  _moduleCacheKey(repoKey, moduleId, effectiveContextHash, depthMode, modelId, promptVersion, analyzerVersion = ANALYZER_VERSION) {
    return crypto
      .createHash('sha256')
      .update(`${repoKey}|${moduleId}|${effectiveContextHash}|${depthMode}|${modelId}|${promptVersion}|${analyzerVersion}`)
      .digest('hex')
      .slice(0, 32);
  }

  async getModuleEntry(repoKey, moduleId, effectiveContextHash, { depthMode, modelId, promptVersion, analyzerVersion = ANALYZER_VERSION }) {
    const h = await this._open(repoKey);
    const key = this._moduleCacheKey(repoKey, moduleId, effectiveContextHash, depthMode, modelId, promptVersion, analyzerVersion);
    try {
      if (h.backend === 'sqlite') {
        const row = h.db.prepare('SELECT payload_json FROM module_cache WHERE cache_key = ?').get(key);
        return row ? JSON.parse(row.payload_json) : null;
      }
      const entry = h.mem.modules[key];
      return entry ? JSON.parse(JSON.stringify(entry)) : null;
    } catch {
      return null;
    }
  }

  async saveModuleEntries(repoKey, entries) {
    if (!entries || entries.length === 0) return;
    const h = await this._open(repoKey);
    const now = new Date().toISOString();
    if (h.backend === 'sqlite') {
      const delOld = h.db.prepare('DELETE FROM module_cache WHERE repo_key = ? AND module_id = ?');
      const ins = h.db.prepare(
        `INSERT OR REPLACE INTO module_cache (
          cache_key, repo_key, module_id, effective_context_hash, depth_mode, model_id, prompt_version, analyzer_version, payload_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const e of entries) {
        const ver = e.analyzerVersion || ANALYZER_VERSION;
        const key = this._moduleCacheKey(repoKey, e.moduleId, e.effectiveContextHash, e.depthMode, e.modelId, e.promptVersion, ver);
        delOld.run(repoKey, e.moduleId);
        ins.run(key, repoKey, e.moduleId, e.effectiveContextHash, e.depthMode, e.modelId, e.promptVersion, ver, JSON.stringify(e.payload), now);
      }
    } else {
      for (const e of entries) {
        const ver = e.analyzerVersion || ANALYZER_VERSION;
        const key = this._moduleCacheKey(repoKey, e.moduleId, e.effectiveContextHash, e.depthMode, e.modelId, e.promptVersion, ver);
        for (const [k, v] of Object.entries(h.mem.modules)) {
          if (v?.moduleId === e.moduleId) delete h.mem.modules[k];
        }
        h.mem.modules[key] = { ...e.payload, moduleId: e.moduleId };
      }
      this._persistFallback(h);
    }
  }

  async deleteModuleEntries(repoKey, moduleIds) {
    if (!moduleIds || moduleIds.length === 0) return;
    const h = await this._open(repoKey);
    if (h.backend === 'sqlite') {
      const stmt = h.db.prepare('DELETE FROM module_cache WHERE repo_key = ? AND module_id = ?');
      for (const id of moduleIds) stmt.run(repoKey, id);
    } else {
      const delSet = new Set(moduleIds);
      for (const [k, v] of Object.entries(h.mem.modules)) {
        if (delSet.has(v?.moduleId)) delete h.mem.modules[k];
      }
      this._persistFallback(h);
    }
  }

  async getArtifacts(repoKey) {
    const h = await this._open(repoKey);
    try {
      if (h.backend === 'sqlite') {
        const row = h.db.prepare('SELECT * FROM artifacts_cache WHERE repo_key = ?').get(repoKey);
        if (!row) return null;
        return {
          analyzerVersion: row.analyzer_version,
          depthMode: row.depth_mode,
          configFingerprint: row.config_fingerprint,
          updatedAt: row.updated_at,
          ...JSON.parse(row.payload_json),
        };
      }
      return h.mem.artifacts ? JSON.parse(JSON.stringify(h.mem.artifacts)) : null;
    } catch {
      return null;
    }
  }

  async saveArtifacts(repoKey, data) {
    const h = await this._open(repoKey);
    const now = new Date().toISOString();
    const payload = {
      graph: data.graph,
      parsedFiles: data.parsedFiles || [],
      qualityReport: data.qualityReport,
      orchestration: data.orchestration,
      externalTools: data.externalTools || null,
    };
    if (h.backend === 'sqlite') {
      h.db
        .prepare(
          `INSERT OR REPLACE INTO artifacts_cache (
            repo_key, analyzer_version, depth_mode, config_fingerprint, payload_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          repoKey,
          data.analyzerVersion || ANALYZER_VERSION,
          data.depthMode || 'standard',
          data.configFingerprint || '',
          JSON.stringify(payload),
          now
        );
    } else {
      h.mem.artifacts = {
        analyzerVersion: data.analyzerVersion || ANALYZER_VERSION,
        depthMode: data.depthMode || 'standard',
        configFingerprint: data.configFingerprint || '',
        updatedAt: now,
        ...payload,
      };
      this._persistFallback(h);
    }
  }

  async appendHistory(repoKey, entry) {
    const h = await this._open(repoKey);
    const runId = entry.runId || `run-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const timestamp = entry.timestamp || new Date().toISOString();
    const fullEntry = { runId, timestamp, ...entry };

    if (h.backend === 'sqlite') {
      const maxRow = h.db.prepare('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM analysis_history WHERE repo_key = ?').get(repoKey);
      const nextSeq = (maxRow?.maxSeq || 0) + 1;
      h.db
        .prepare('INSERT OR REPLACE INTO analysis_history (run_id, repo_key, seq, timestamp, payload_json) VALUES (?, ?, ?, ?, ?)')
        .run(runId, repoKey, nextSeq, timestamp, JSON.stringify(fullEntry));
    } else {
      h.mem.history.unshift(fullEntry);
      h.mem.history = h.mem.history.slice(0, 100);
      this._persistFallback(h);
    }
    return fullEntry;
  }

  async getHistory(repoKey, limit = 50) {
    const h = await this._open(repoKey);
    try {
      if (h.backend === 'sqlite') {
        const rows = h.db
          .prepare('SELECT payload_json FROM analysis_history WHERE repo_key = ? ORDER BY seq DESC LIMIT ?')
          .all(repoKey, limit);
        return rows.map((r) => JSON.parse(r.payload_json));
      }
      return h.mem.history.slice(0, limit);
    } catch {
      return [];
    }
  }

  async invalidateAll(repoKey, { clearHistory = false } = {}) {
    const h = await this._open(repoKey);
    if (h.backend === 'sqlite') {
      h.db.prepare('DELETE FROM repo_snapshots WHERE repo_key = ?').run(repoKey);
      h.db.prepare('DELETE FROM file_cache WHERE repo_key = ?').run(repoKey);
      h.db.prepare('DELETE FROM module_cache WHERE repo_key = ?').run(repoKey);
      h.db.prepare('DELETE FROM artifacts_cache WHERE repo_key = ?').run(repoKey);
      if (clearHistory) {
        h.db.prepare('DELETE FROM analysis_history WHERE repo_key = ?').run(repoKey);
      }
    } else {
      h.mem.snapshot = null;
      h.mem.files = {};
      h.mem.modules = {};
      h.mem.artifacts = null;
      if (clearHistory) h.mem.history = [];
      this._persistFallback(h);
    }
  }

  close() {
    for (const h of this.handles.values()) {
      if (h.backend === 'sqlite' && h.db) {
        try { h.db.close(); } catch { /* ignore */ }
      }
    }
    this.handles.clear();
  }
}
