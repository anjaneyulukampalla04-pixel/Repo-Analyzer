import { cosineSimilarity, tokenizeCodeText } from './embeddings.js';

export const HYBRID_RANKING_STRATEGY = {
  method: 'Weighted Score Fusion + Reciprocal Rank Fusion (RRF, k=60)',
  weights: { semantic: 0.35, keyword: 0.35, structural: 0.30 },
  rrfConstant: 60,
  exactSymbolBonus: 0.25,
};

function computeBm25Scores(queryTokens, docsTokensList) {
  const N = docsTokensList.length;
  if (N === 0 || queryTokens.length === 0) return new Array(N).fill(0);

  const k1 = 1.5;
  const b = 0.75;
  const avgLen = docsTokensList.reduce((acc, t) => acc + t.length, 0) / Math.max(1, N);

  const df = new Map();
  const uniqueQuery = Array.from(new Set(queryTokens));
  for (const qt of uniqueQuery) {
    let count = 0;
    for (const dt of docsTokensList) {
      if (dt.includes(qt)) count += 1;
    }
    df.set(qt, count);
  }

  return docsTokensList.map((docTokens) => {
    const tfMap = new Map();
    for (const dt of docTokens) tfMap.set(dt, (tfMap.get(dt) || 0) + 1);
    let score = 0;
    for (const qt of uniqueQuery) {
      const tf = tfMap.get(qt) || 0;
      if (tf === 0) continue;
      const nq = df.get(qt) || 0;
      const idf = Math.log(1 + (N - nq + 0.5) / (nq + 0.5));
      const denom = tf + k1 * (1 - b + (b * docTokens.length) / Math.max(1, avgLen));
      score += idf * ((tf * (k1 + 1)) / denom);
    }
    return score;
  });
}

function computeStructuralScore(chunk, queryLower, rawTokens) {
  let score = 0;
  const symLower = (chunk.symbolName || '').toLowerCase();
  const fileLower = (chunk.filePath || '').toLowerCase();
  const modLower = (chunk.module || '').toLowerCase();
  const routesStr = (chunk.routes || []).join(' ').toLowerCase();
  const relStr = (chunk.relatedSymbols || []).join(' ').toLowerCase();

  // Exact symbol match boost
  for (const tok of rawTokens) {
    if (symLower === tok || symLower.endsWith(`.${tok}`)) {
      score += 1.0;
    } else if (symLower.includes(tok)) {
      score += 0.55;
    }
    if (fileLower.includes(tok)) score += 0.35;
    if (modLower.includes(tok)) score += 0.25;
    if (routesStr.includes(tok)) score += 0.45;
    if (relStr.includes(tok)) score += 0.3;
  }

  if (queryLower.includes(symLower) && symLower.length >= 3) {
    score += 0.8;
  }

  // Prefer specific function/method/class/endpoint chunks over generic module headers when symbols match
  if (score > 0 && ['function', 'method', 'class', 'interface', 'endpoint'].includes(chunk.symbolType)) {
    score += 0.2;
  }

  return score;
}

function normalizeArray(arr) {
  const max = Math.max(0, ...arr);
  if (max <= 0) return arr.map(() => 0);
  return arr.map((v) => v / max);
}

/**
 * Execute Hybrid Retrieval (Semantic + BM25 Keyword + Structural + Metadata Filters)
 * with Reciprocal Rank Fusion, deduplication, optional reranking, and diagnostics.
 */
export async function hybridSearch(indexManager, repoId, query, options = {}) {
  const startedAt = Date.now();
  const topK = options.topK ?? 8;
  const filters = options.filters || {};
  const minScore = options.minScore ?? 0.01;

  const chunks = await indexManager.getAllChunks(repoId, filters);
  if (chunks.length === 0) {
    return {
      repoId,
      query,
      results: [],
      diagnostics: {
        candidateChunks: 0,
        returnedCount: 0,
        deduplicatedCount: 0,
        durationMs: Date.now() - startedAt,
        rankingStrategy: HYBRID_RANKING_STRATEGY,
      },
    };
  }

  const queryLower = String(query || '').toLowerCase();
  const rawTokens = Array.from(new Set((queryLower.match(/[a-z0-9_./-]{2,}/g) || [])));
  const semanticTokens = tokenizeCodeText(query);
  const [queryVector] = await indexManager.embeddingProvider.embed([query]);

  // 1. Channel A: Semantic cosine similarity
  const semanticRaw = chunks.map((c) => Math.max(0, cosineSimilarity(queryVector, c.embedding)));

  // 2. Channel B: BM25 Keyword score on identifier-expanded tokens
  const docsTokens = chunks.map((c) =>
    tokenizeCodeText(`${c.filePath} ${c.symbolName} ${(c.relatedSymbols || []).join(' ')} ${c.text}`)
  );
  const keywordRaw = computeBm25Scores(semanticTokens, docsTokens);

  // 3. Channel C: Structural symbol, route & relationship score
  const structuralRaw = chunks.map((c) => computeStructuralScore(c, queryLower, rawTokens));

  const semanticNorm = normalizeArray(semanticRaw);
  const keywordNorm = normalizeArray(keywordRaw);
  const structuralNorm = normalizeArray(structuralRaw);

  // Rank arrays for Reciprocal Rank Fusion
  const makeRankMap = (scores) => {
    const order = scores.map((s, idx) => ({ s, idx })).sort((a, b) => b.s - a.s);
    const map = new Map();
    order.forEach((item, rank) => map.set(item.idx, item.s > 0 ? rank + 1 : chunks.length + 1));
    return map;
  };
  const semRank = makeRankMap(semanticRaw);
  const kwRank = makeRankMap(keywordRaw);
  const strRank = makeRankMap(structuralRaw);

  const { weights, rrfConstant, exactSymbolBonus } = HYBRID_RANKING_STRATEGY;

  const scored = chunks.map((chunk, idx) => {
    const rrfScore =
      (semanticRaw[idx] > 0 ? 1 / (rrfConstant + semRank.get(idx)) : 0) +
      (keywordRaw[idx] > 0 ? 1 / (rrfConstant + kwRank.get(idx)) : 0) +
      (structuralRaw[idx] > 0 ? 1 / (rrfConstant + strRank.get(idx)) : 0);

    const weightedScore =
      weights.semantic * semanticNorm[idx] +
      weights.keyword * keywordNorm[idx] +
      weights.structural * structuralNorm[idx];

    const exactHit = rawTokens.some(
      (t) => chunk.symbolName.toLowerCase() === t || chunk.symbolName.toLowerCase().endsWith(`.${t}`)
    );

    const finalScore = Number((weightedScore * 0.7 + rrfScore * 20 * 0.3 + (exactHit ? exactSymbolBonus : 0)).toFixed(6));

    return {
      chunk,
      score: finalScore,
      signals: {
        semantic: Number(semanticRaw[idx].toFixed(4)),
        keyword: Number(keywordRaw[idx].toFixed(4)),
        structural: Number(structuralRaw[idx].toFixed(4)),
        exactSymbolMatch: exactHit,
      },
    };
  });

  // Sort & deduplicate by contentHash
  scored.sort((a, b) => b.score - a.score || a.chunk.filePath.localeCompare(b.chunk.filePath));
  const seenHashes = new Set();
  const deduped = [];
  let deduplicatedCount = 0;

  for (const item of scored) {
    if (item.score < minScore) continue;
    if (seenHashes.has(item.chunk.contentHash)) {
      deduplicatedCount += 1;
      continue;
    }
    seenHashes.add(item.chunk.contentHash);
    deduped.push(item);
  }

  let topResults = deduped.slice(0, topK);

  // Optional custom reranker
  if (typeof options.rerank === 'function' && topResults.length > 1) {
    topResults = await options.rerank(query, topResults);
  }

  return {
    repoId,
    query,
    results: topResults.map((r) => ({
      chunkId: r.chunk.chunkId,
      repoId: r.chunk.repoId,
      filePath: r.chunk.filePath,
      language: r.chunk.language,
      module: r.chunk.module,
      symbolName: r.chunk.symbolName,
      symbolType: r.chunk.symbolType,
      parentSymbol: r.chunk.parentSymbol,
      startLine: r.chunk.startLine,
      endLine: r.chunk.endLine,
      contentHash: r.chunk.contentHash,
      fileHash: r.chunk.fileHash,
      relatedSymbols: r.chunk.relatedSymbols,
      text: r.chunk.text,
      score: r.score,
      signals: r.signals,
    })),
    diagnostics: {
      candidateChunks: chunks.length,
      matchedBeforeTopK: deduped.length,
      returnedCount: topResults.length,
      deduplicatedCount,
      durationMs: Date.now() - startedAt,
      rankingStrategy: HYBRID_RANKING_STRATEGY,
      filtersApplied: filters,
    },
  };
}
