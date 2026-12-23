import crypto from 'node:crypto';
import path from 'node:path';

/**
 * Compute SHA-256 content hash for deduplication & embedding cache reuse.
 */
export function hashChunkText(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

/**
 * Perform intelligent, code-aware chunking over ingested repository files.
 * Preserves module context, relationship metadata, exact line bounds, and content hashes.
 *
 * @param {object} ingestionResult Output from `ingestRepositoryCode`
 * @param {{ graph?: object|null, maxChunkLines?: number }} [options]
 */
export function chunkRepositoryFiles(ingestionResult, options = {}) {
  const { repoId, files } = ingestionResult;
  const graph = options.graph || null;
  const maxChunkLines = options.maxChunkLines ?? 120;

  const edgesBySource = new Map();
  const edgesByTarget = new Map();
  for (const e of graph?.edges || []) {
    if (!edgesBySource.has(e.source)) edgesBySource.set(e.source, []);
    edgesBySource.get(e.source).push(e.target);
    if (!edgesByTarget.has(e.target)) edgesByTarget.set(e.target, []);
    edgesByTarget.get(e.target).push(e.source);
  }

  const chunks = [];
  const seenContentHashes = new Set();

  for (const file of files) {
    const lines = file.content.split(/\r?\n/);
    const parsed = file.parsed;
    const imports = (parsed?.imports || []).map((i) => i.resolvedPath || i.specifier);
    const exports = (parsed?.exports || []).map((e) => e.name);
    const routes = (parsed?.routes || []).map((r) => `${r.method} ${r.path}`);
    const outDeps = edgesBySource.get(file.relPath) || [];
    const inDeps = edgesByTarget.get(file.relPath) || [];
    const relatedSymbols = Array.from(new Set([...imports, ...exports, ...routes, ...outDeps, ...inDeps])).slice(0, 16);

    const moduleName = parsed?.name || path.posix.basename(file.relPath);
    const moduleKind = parsed?.kind || (file.language === 'markdown' ? 'documentation' : 'configuration');

    // 1. Always emit a concise module-level context chunk for source files
    if (!['markdown', 'json', 'yaml', 'toml'].includes(file.language)) {
      const headerSlice = lines.slice(0, Math.min(lines.length, 35)).join('\n');
      const moduleSummaryText = [
        `Module: ${file.relPath} (${file.language}, ${moduleKind})`,
        imports.length ? `Imports: ${imports.join(', ')}` : '',
        exports.length ? `Exports: ${exports.join(', ')}` : '',
        routes.length ? `Routes: ${routes.join(', ')}` : '',
        outDeps.length ? `Dependencies: ${outDeps.join(', ')}` : '',
        inDeps.length ? `Dependents: ${inDeps.join(', ')}` : '',
        headerSlice,
      ]
        .filter(Boolean)
        .join('\n');

      const contentHash = hashChunkText(moduleSummaryText);
      if (!seenContentHashes.has(contentHash)) {
        seenContentHashes.add(contentHash);
        chunks.push({
          chunkId: `${repoId}::${file.relPath}::module::1`,
          repoId,
          filePath: file.relPath,
          language: file.language,
          module: moduleName,
          symbolName: moduleName,
          symbolType: 'module',
          parentSymbol: null,
          startLine: 1,
          endLine: Math.min(lines.length, 35) || 1,
          contentHash,
          fileHash: file.fileHash,
          relatedSymbols,
          routes,
          patterns: parsed?.patterns || [],
          text: moduleSummaryText,
        });
      }
    }

    // 2. Emit structural chunks (functions, classes, methods, interfaces, endpoints, docs, config)
    const structures = file.structures || [];
    if (structures.length === 0 && ['markdown', 'json', 'yaml', 'toml'].includes(file.language)) {
      const fullText = lines.slice(0, maxChunkLines).join('\n');
      const contentHash = hashChunkText(fullText);
      if (fullText.trim() && !seenContentHashes.has(contentHash)) {
        seenContentHashes.add(contentHash);
        chunks.push({
          chunkId: `${repoId}::${file.relPath}::file::1`,
          repoId,
          filePath: file.relPath,
          language: file.language,
          module: moduleName,
          symbolName: path.posix.basename(file.relPath),
          symbolType: file.language === 'markdown' ? 'documentation' : 'configuration',
          parentSymbol: null,
          startLine: 1,
          endLine: Math.min(lines.length, maxChunkLines) || 1,
          contentHash,
          fileHash: file.fileHash,
          relatedSymbols,
          routes,
          patterns: [],
          text: fullText,
        });
      }
      continue;
    }

    for (const st of structures) {
      const startLine = Math.max(1, st.startLine);
      const endLine = Math.min(lines.length, Math.max(startLine, Math.min(st.endLine, startLine + maxChunkLines - 1)));
      const bodySlice = lines.slice(startLine - 1, endLine).join('\n');
      if (!bodySlice.trim()) continue;

      const contextPrefix = `// File: ${file.relPath} | Module: ${moduleName} | ${st.symbolType}: ${st.symbolName}${
        st.parentSymbol ? ` (in ${st.parentSymbol})` : ''
      }`;
      const chunkText = `${contextPrefix}\n${bodySlice}`;
      const contentHash = hashChunkText(chunkText);

      // Deduplicate identical chunks by contentHash while allowing distinct symbols
      if (seenContentHashes.has(contentHash)) continue;
      seenContentHashes.add(contentHash);

      chunks.push({
        chunkId: `${repoId}::${file.relPath}::${st.symbolType}::${st.symbolName}::${startLine}`,
        repoId,
        filePath: file.relPath,
        language: file.language,
        module: moduleName,
        symbolName: st.symbolName,
        symbolType: st.symbolType,
        parentSymbol: st.parentSymbol || null,
        startLine,
        endLine,
        contentHash,
        fileHash: file.fileHash,
        relatedSymbols,
        routes,
        patterns: parsed?.patterns || [],
        text: chunkText,
      });
    }
  }

  return chunks;
}
