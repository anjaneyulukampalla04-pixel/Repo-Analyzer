import fs from 'node:fs';
import path from 'node:path';
import { createEmbeddingProvider } from './embeddings.js';
import { ingestRepositoryCode } from './ingestor.js';
import { chunkRepositoryFiles } from './chunker.js';

export const INDEX_SCHEMA_VERSION = '1.0.0';

let sqliteModulePromise = null;
async function loadSqlite() {
  if (!sqliteModulePromise) {
    sqliteModulePromise = import('node:sqlite').catch(() => null);
  }
  return sqliteModulePromise;
}

/**
 * Repository-isolated local Vector & Metadata Index Manager backed by built-in SQLite (`node:sqlite`)
 * with automatic JSON fallback, content-hash embedding cache, versioning, and stale-index detection.
 */
export class RagIndexManager {
  /**
   * @param {object} [options]
   * @param {string} [options.storageDir] Directory for persistent per-repo SQLite index files (or ':memory:')
   * @param {object} [options.embeddingConfig] Provider config (`local`, `openai`, or `embedFn`)
   */
  constructor(options = {}) {
    this.storageDir = options.storageDir || ':memory:';
    this.embeddingProvider = createEmbeddingProvider(options.embeddingConfig);
    this.handles = new Map(); // repoId -> { backend: 'sqlite'|'memory', db, dbPath, memState }
  }

  async _openStore(repoId) {
    if (this.handles.has(repoId)) return this.handles.get(repoId);

    const safeRepo = String(repoId).replace(/[^A-Za-z0-9_.-]/g, '_');
    const isMemory = this.storageDir === ':memory:';
    const dbPath = isMemory ? ':memory:' : path.join(path.resolve(this.storageDir), `${safeRepo}.sqlite`);

    if (!isMemory) {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }

    const sqlite = await loadSqlite();
    if (sqlite?.DatabaseSync) {
      const db = new sqlite.DatabaseSync(dbPath);
      db.exec(`
        CREATE TABLE IF NOT EXISTS index_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS indexed_files (
          file_path TEXT PRIMARY KEY,
          file_hash TEXT NOT NULL,
          language TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS chunks (
          chunk_id TEXT PRIMARY KEY,
          repo_id TEXT NOT NULL,
          file_path TEXT NOT NULL,
          language TEXT NOT NULL,
          module TEXT NOT NULL,
          symbol_name TEXT NOT NULL,
          symbol_type TEXT NOT NULL,
          parent_symbol TEXT,
          start_line INTEGER NOT NULL,
          end_line INTEGER NOT NULL,
          content_hash TEXT NOT NULL,
          file_hash TEXT NOT NULL,
          related_symbols_json TEXT NOT NULL,
          routes_json TEXT NOT NULL,
          patterns_json TEXT NOT NULL,
          text TEXT NOT NULL,
          embedding_json TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS embedding_cache (
          content_hash TEXT PRIMARY KEY,
          provider TEXT NOT NULL,
          embedding_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_chunks_repo ON chunks(repo_id);
        CREATE INDEX IF NOT EXISTS idx_chunks_file ON chunks(file_path);
        CREATE INDEX IF NOT EXISTS idx_chunks_lang ON chunks(language);
        CREATE INDEX IF NOT EXISTS idx_chunks_symtype ON chunks(symbol_type);
      `);
      const handle = { backend: 'sqlite', db, dbPath, memState: null };
      this.handles.set(repoId, handle);
      return handle;
    }

    // Fallback in-memory/JSON store if node:sqlite is unavailable
    const memState = {
      meta: {},
      files: new Map(),
      chunks: new Map(),
      embeddingCache: new Map(),
    };
    const handle = { backend: 'memory', db: null, dbPath: null, memState };
    this.handles.set(repoId, handle);
    return handle;
  }

  _setMeta(handle, entries) {
    if (handle.backend === 'sqlite') {
      const stmt = handle.db.prepare('INSERT OR REPLACE INTO index_meta (key, value) VALUES (?, ?)');
      for (const [k, v] of Object.entries(entries)) {
        stmt.run(k, String(v ?? ''));
      }
    } else {
      Object.assign(handle.memState.meta, entries);
    }
  }

  _getMeta(handle) {
    if (handle.backend === 'sqlite') {
      const rows = handle.db.prepare('SELECT key, value FROM index_meta').all();
      return Object.fromEntries(rows.map((r) => [r.key, r.value]));
    }
    return { ...handle.memState.meta };
  }

  _getCachedEmbeddings(handle, hashes) {
    const cache = new Map();
    if (hashes.length === 0) return cache;
    if (handle.backend === 'sqlite') {
      const stmt = handle.db.prepare('SELECT embedding_json FROM embedding_cache WHERE content_hash = ? AND provider = ?');
      for (const h of hashes) {
        const row = stmt.get(h, this.embeddingProvider.name);
        if (row) cache.set(h, JSON.parse(row.embedding_json));
      }
    } else {
      for (const h of hashes) {
        const entry = handle.memState.embeddingCache.get(`${this.embeddingProvider.name}:${h}`);
        if (entry) cache.set(h, entry);
      }
    }
    return cache;
  }

  _saveCachedEmbeddings(handle, pairs) {
    if (pairs.length === 0) return;
    if (handle.backend === 'sqlite') {
      const stmt = handle.db.prepare(
        'INSERT OR REPLACE INTO embedding_cache (content_hash, provider, embedding_json) VALUES (?, ?, ?)'
      );
      for (const { contentHash, embedding } of pairs) {
        stmt.run(contentHash, this.embeddingProvider.name, JSON.stringify(embedding));
      }
    } else {
      for (const { contentHash, embedding } of pairs) {
        handle.memState.embeddingCache.set(`${this.embeddingProvider.name}:${contentHash}`, embedding);
      }
    }
  }

  async _embedChunksWithCache(handle, chunks) {
    const uniqueHashes = Array.from(new Set(chunks.map((c) => c.contentHash)));
    const cached = this._getCachedEmbeddings(handle, uniqueHashes);
    const missingChunks = chunks.filter((c) => !cached.has(c.contentHash));

    let cacheHits = chunks.length - missingChunks.length;
    let computedEmbeddings = 0;

    if (missingChunks.length > 0) {
      const vectors = await this.embeddingProvider.embed(missingChunks.map((c) => c.text));
      const newPairs = [];
      missingChunks.forEach((c, idx) => {
        const vec = vectors[idx];
        cached.set(c.contentHash, vec);
        newPairs.push({ contentHash: c.contentHash, embedding: vec });
      });
      this._saveCachedEmbeddings(handle, newPairs);
      computedEmbeddings = missingChunks.length;
    }

    return {
      embeddedChunks: chunks.map((c) => ({ ...c, embedding: cached.get(c.contentHash) })),
      cacheHits,
      computedEmbeddings,
    };
  }

  /**
   * Create (or rebuild) a repository-specific RAG index from a local repository path.
   */
  async createIndex(repoPath, options = {}) {
    const ingestion = ingestRepositoryCode(repoPath, options);
    const repoId = options.repoId || ingestion.repoId;
    ingestion.repoId = repoId;
    const handle = await this._openStore(repoId);

    // Clear existing chunks & file manifest for a clean build
    if (handle.backend === 'sqlite') {
      handle.db.exec('DELETE FROM chunks; DELETE FROM indexed_files;');
    } else {
      handle.memState.chunks.clear();
      handle.memState.files.clear();
    }

    const chunks = chunkRepositoryFiles(ingestion, { graph: options.graph, maxChunkLines: options.maxChunkLines });
    const { embeddedChunks, cacheHits, computedEmbeddings } = await this._embedChunksWithCache(handle, chunks);
    const now = new Date().toISOString();

    this._insertFilesAndChunks(handle, ingestion.files, embeddedChunks, now);
    this._setMeta(handle, {
      schemaVersion: INDEX_SCHEMA_VERSION,
      repoId,
      rootDir: ingestion.rootDir,
      embeddingProvider: this.embeddingProvider.name,
      embeddingDims: String(this.embeddingProvider.dims),
      createdAt: now,
      updatedAt: now,
      excludedCount: String(ingestion.excluded.length),
    });

    return {
      repoId,
      rootDir: ingestion.rootDir,
      backend: handle.backend,
      dbPath: handle.dbPath,
      schemaVersion: INDEX_SCHEMA_VERSION,
      indexedFilesCount: ingestion.files.length,
      excludedFilesCount: ingestion.excluded.length,
      chunkCount: embeddedChunks.length,
      cacheHits,
      computedEmbeddings,
    };
  }

  _insertFilesAndChunks(handle, files, embeddedChunks, timestamp) {
    if (handle.backend === 'sqlite') {
      const fStmt = handle.db.prepare(
        'INSERT OR REPLACE INTO indexed_files (file_path, file_hash, language, updated_at) VALUES (?, ?, ?, ?)'
      );
      for (const f of files) {
        fStmt.run(f.relPath, f.fileHash, f.language, timestamp);
      }

      const cStmt = handle.db.prepare(`
        INSERT OR REPLACE INTO chunks (
          chunk_id, repo_id, file_path, language, module, symbol_name, symbol_type,
          parent_symbol, start_line, end_line, content_hash, file_hash,
          related_symbols_json, routes_json, patterns_json, text, embedding_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const c of embeddedChunks) {
        cStmt.run(
          c.chunkId,
          c.repoId,
          c.filePath,
          c.language,
          c.module,
          c.symbolName,
          c.symbolType,
          c.parentSymbol || '',
          c.startLine,
          c.endLine,
          c.contentHash,
          c.fileHash,
          JSON.stringify(c.relatedSymbols || []),
          JSON.stringify(c.routes || []),
          JSON.stringify(c.patterns || []),
          c.text,
          JSON.stringify(c.embedding || [])
        );
      }
    } else {
      for (const f of files) {
        handle.memState.files.set(f.relPath, { filePath: f.relPath, fileHash: f.fileHash, language: f.language, updatedAt: timestamp });
      }
      for (const c of embeddedChunks) {
        handle.memState.chunks.set(c.chunkId, c);
      }
    }
  }

  /**
   * Detect whether the stored index for `repoId` is stale compared to disk files.
   */
  async detectStaleIndex(repoId, repoPath = null, options = {}) {
    const handle = await this._openStore(repoId);
    const meta = this._getMeta(handle);
    const targetPath = repoPath || meta.rootDir;
    if (!targetPath || !fs.existsSync(targetPath)) {
      return { exists: Boolean(meta.repoId), stale: true, reason: 'Repository path unavailable or unindexed' };
    }

    const storedFiles = this._getIndexedFilesMap(handle);
    const currentIngestion = ingestRepositoryCode(targetPath, { ...options, repoId });
    const currentMap = new Map(currentIngestion.files.map((f) => [f.relPath, f]));

    const added = [];
    const modified = [];
    const deleted = [];

    for (const [rel, f] of currentMap.entries()) {
      const prevHash = storedFiles.get(rel);
      if (!prevHash) added.push(rel);
      else if (prevHash !== f.fileHash) modified.push(rel);
    }
    for (const rel of storedFiles.keys()) {
      if (!currentMap.has(rel)) deleted.push(rel);
    }

    const stale = added.length > 0 || modified.length > 0 || deleted.length > 0 || meta.schemaVersion !== INDEX_SCHEMA_VERSION;
    return {
      exists: Boolean(meta.repoId),
      stale,
      schemaVersion: meta.schemaVersion || null,
      added,
      modified,
      deleted,
      currentIngestion,
    };
  }

  _getIndexedFilesMap(handle) {
    const map = new Map();
    if (handle.backend === 'sqlite') {
      const rows = handle.db.prepare('SELECT file_path, file_hash FROM indexed_files').all();
      for (const r of rows) map.set(r.file_path, r.file_hash);
    } else {
      for (const [k, v] of handle.memState.files.entries()) map.set(k, v.fileHash);
    }
    return map;
  }

  /**
   * Incrementally update an existing repository index, reusing cached embeddings for unchanged chunks.
   */
  async updateIndex(repoId, repoPath = null, options = {}) {
    const handle = await this._openStore(repoId);
    const staleInfo = await this.detectStaleIndex(repoId, repoPath, options);
    if (!staleInfo.exists) {
      return this.createIndex(repoPath || staleInfo.currentIngestion?.rootDir, { ...options, repoId });
    }
    if (!staleInfo.stale) {
      const stats = await this.getIndexStats(repoId);
      return { ...stats, updated: false, added: [], modified: [], deleted: [], cacheHits: stats.chunkCount, computedEmbeddings: 0 };
    }

    const toDeletePaths = [...staleInfo.deleted, ...staleInfo.modified];
    if (handle.backend === 'sqlite') {
      const delChunkStmt = handle.db.prepare('DELETE FROM chunks WHERE file_path = ?');
      const delFileStmt = handle.db.prepare('DELETE FROM indexed_files WHERE file_path = ?');
      for (const p of toDeletePaths) {
        delChunkStmt.run(p);
        delFileStmt.run(p);
      }
    } else {
      for (const p of toDeletePaths) {
        handle.memState.files.delete(p);
        for (const [cid, c] of handle.memState.chunks.entries()) {
          if (c.filePath === p) handle.memState.chunks.delete(cid);
        }
      }
    }

    const changedSet = new Set([...staleInfo.added, ...staleInfo.modified]);
    const changedFiles = staleInfo.currentIngestion.files.filter((f) => changedSet.has(f.relPath));
    const newChunks = chunkRepositoryFiles(
      { repoId, files: changedFiles },
      { graph: options.graph, maxChunkLines: options.maxChunkLines }
    );

    const { embeddedChunks, cacheHits, computedEmbeddings } = await this._embedChunksWithCache(handle, newChunks);
    const now = new Date().toISOString();
    this._insertFilesAndChunks(handle, changedFiles, embeddedChunks, now);
    this._setMeta(handle, { updatedAt: now, schemaVersion: INDEX_SCHEMA_VERSION });

    return {
      repoId,
      updated: true,
      added: staleInfo.added,
      modified: staleInfo.modified,
      deleted: staleInfo.deleted,
      cacheHits,
      computedEmbeddings,
      totalChunks: (await this.getAllChunks(repoId)).length,
    };
  }

  async getAllChunks(repoId, filters = {}) {
    const handle = await this._openStore(repoId);
    let chunks;

    if (handle.backend === 'sqlite') {
      const clauses = ['repo_id = ?'];
      const params = [repoId];
      if (filters.language) {
        clauses.push('language = ?');
        params.push(filters.language);
      }
      if (filters.symbolType) {
        clauses.push('symbol_type = ?');
        params.push(filters.symbolType);
      }
      if (filters.module) {
        clauses.push('module = ?');
        params.push(filters.module);
      }
      if (filters.pathPrefix) {
        clauses.push('file_path LIKE ?');
        params.push(`${filters.pathPrefix}%`);
      }

      const rows = handle.db.prepare(`SELECT * FROM chunks WHERE ${clauses.join(' AND ')}`).all(...params);
      chunks = rows.map((r) => ({
        chunkId: r.chunk_id,
        repoId: r.repo_id,
        filePath: r.file_path,
        language: r.language,
        module: r.module,
        symbolName: r.symbol_name,
        symbolType: r.symbol_type,
        parentSymbol: r.parent_symbol || null,
        startLine: r.start_line,
        endLine: r.end_line,
        contentHash: r.content_hash,
        fileHash: r.file_hash,
        relatedSymbols: JSON.parse(r.related_symbols_json || '[]'),
        routes: JSON.parse(r.routes_json || '[]'),
        patterns: JSON.parse(r.patterns_json || '[]'),
        text: r.text,
        embedding: JSON.parse(r.embedding_json || '[]'),
      }));
    } else {
      chunks = [...handle.memState.chunks.values()].filter((c) => {
        if (c.repoId !== repoId) return false;
        if (filters.language && c.language !== filters.language) return false;
        if (filters.symbolType && c.symbolType !== filters.symbolType) return false;
        if (filters.module && c.module !== filters.module) return false;
        if (filters.pathPrefix && !c.filePath.startsWith(filters.pathPrefix)) return false;
        return true;
      });
    }

    return chunks;
  }

  async getIndexStats(repoId) {
    const handle = await this._openStore(repoId);
    const meta = this._getMeta(handle);
    const chunks = await this.getAllChunks(repoId);
    const filesMap = this._getIndexedFilesMap(handle);
    return {
      repoId,
      exists: Boolean(meta.repoId),
      schemaVersion: meta.schemaVersion || null,
      backend: handle.backend,
      dbPath: handle.dbPath,
      embeddingProvider: meta.embeddingProvider || this.embeddingProvider.name,
      indexedFilesCount: filesMap.size,
      chunkCount: chunks.length,
      createdAt: meta.createdAt || null,
      updatedAt: meta.updatedAt || null,
    };
  }

  async deleteIndex(repoId) {
    const handle = this.handles.get(repoId);
    const dbPath =
      handle?.dbPath ||
      (this.storageDir !== ':memory:'
        ? path.join(path.resolve(this.storageDir), `${String(repoId).replace(/[^A-Za-z0-9_.-]/g, '_')}.sqlite`)
        : null);

    if (handle?.backend === 'sqlite' && handle.db) {
      try {
        handle.db.close();
      } catch {
        // Ignore close error
      }
    }
    this.handles.delete(repoId);

    let removedFile = false;
    if (dbPath && dbPath !== ':memory:' && fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
      removedFile = true;
    }
    return { repoId, deleted: true, removedFile };
  }

  closeAll() {
    for (const handle of this.handles.values()) {
      if (handle.backend === 'sqlite' && handle.db) {
        try {
          handle.db.close();
        } catch {
          // Ignore
        }
      }
    }
    this.handles.clear();
  }
}
