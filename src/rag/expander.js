/**
 * Expand top retrieved RAG chunks with parent class/module context,
 * related functions, and graph callers/callees within a configured token budget.
 */
export async function expandRetrievedContext({
  indexManager,
  repoId,
  searchResults,
  graph = null,
  tokenBudget = 2400,
  maxExpandedChunks = 10,
}) {
  const charBudget = Math.max(400, tokenBudget * 4);
  const allChunks = await indexManager.getAllChunks(repoId);
  const chunkByKey = new Map();
  const chunksByFile = new Map();

  for (const c of allChunks) {
    chunkByKey.set(`${c.filePath}::${c.symbolName}`, c);
    if (!chunksByFile.has(c.filePath)) chunksByFile.set(c.filePath, []);
    chunksByFile.get(c.filePath).push(c);
  }

  const callersByFile = new Map();
  const calleesByFile = new Map();
  for (const e of graph?.edges || []) {
    if (!calleesByFile.has(e.source)) calleesByFile.set(e.source, []);
    calleesByFile.get(e.source).push(e.target);
    if (!callersByFile.has(e.target)) callersByFile.set(e.target, []);
    callersByFile.get(e.target).push(e.source);
  }

  const selected = [];
  const usedChunkIds = new Set();
  let usedChars = 0;

  const tryAdd = (chunk, relation) => {
    if (!chunk || usedChunkIds.has(chunk.chunkId)) return false;
    if (selected.length >= maxExpandedChunks) return false;
    const len = (chunk.text || '').length;
    if (usedChars + len > charBudget && selected.length > 0) return false;
    usedChunkIds.add(chunk.chunkId);
    usedChars += len;
    selected.push({ ...chunk, expansionRelation: relation });
    return true;
  };

  // 1. Always preserve primary hits first
  for (const hit of searchResults || []) {
    tryAdd(hit, 'primary-hit');
  }

  // 2. Expand parent class/module, callers, and callees for top hits
  for (const hit of (searchResults || []).slice(0, 4)) {
    // Parent class chunk if hit is a method
    if (hit.parentSymbol) {
      const parentChunk = chunkByKey.get(`${hit.filePath}::${hit.parentSymbol}`);
      tryAdd(parentChunk, `parent-class-of:${hit.symbolName}`);
    }

    // Module context chunk for same file
    const fileChunks = chunksByFile.get(hit.filePath) || [];
    const modChunk = fileChunks.find((c) => c.symbolType === 'module');
    tryAdd(modChunk, `module-context:${hit.filePath}`);

    // Direct dependencies (callees) & dependents (callers)
    for (const depFile of (calleesByFile.get(hit.filePath) || []).slice(0, 2)) {
      const depChunks = chunksByFile.get(depFile) || [];
      const primarySym = depChunks.find((c) => c.symbolType !== 'module') || depChunks[0];
      tryAdd(primarySym, `dependency-of:${hit.filePath}`);
    }
    for (const callerFile of (callersByFile.get(hit.filePath) || []).slice(0, 2)) {
      const callerChunks = chunksByFile.get(callerFile) || [];
      const callerSym = callerChunks.find((c) => c.symbolType !== 'module') || callerChunks[0];
      tryAdd(callerSym, `caller-of:${hit.filePath}`);
    }
  }

  return {
    chunks: selected,
    usedTokensEstimate: Math.ceil(usedChars / 4),
    tokenBudget,
    expandedCount: selected.filter((c) => c.expansionRelation !== 'primary-hit').length,
  };
}
