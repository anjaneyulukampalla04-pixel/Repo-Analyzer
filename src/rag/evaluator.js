import { validateEvidenceItem } from '../evidence/validator.js';
import { hybridSearch } from './search.js';

/**
 * Evaluate RAG retrieval quality against manually labeled question-to-source cases.
 * Measures Precision@K, Recall@K, Mean Reciprocal Rank (MRR), and Source-Reference Accuracy.
 *
 * @param {{
 *   indexManager: object,
 *   repoId: string,
 *   rootDir: string,
 *   cases: Array<{ query: string, expectedFiles: string[], expectedSymbols?: string[] }>,
 *   topK?: number
 * }} input
 */
export async function evaluateRetrievalQuality({ indexManager, repoId, rootDir, cases, topK = 5 }) {
  const fileCache = new Map();
  const caseResults = [];

  for (const tc of cases) {
    const searchRes = await hybridSearch(indexManager, repoId, tc.query, { topK });
    const hits = searchRes.results;
    const expectedFiles = new Set(tc.expectedFiles || []);
    const expectedSymbols = new Set(tc.expectedSymbols || []);

    // Deduplicate retrieved files at top-K to evaluate file-level retrieval precision/recall fairly
    const retrievedFiles = [];
    const seenFiles = new Set();
    for (const h of hits) {
      if (!seenFiles.has(h.filePath)) {
        seenFiles.add(h.filePath);
        retrievedFiles.push(h.filePath);
      }
    }

    let relevantHits = 0;
    let firstRelevantRank = 0;

    hits.forEach((h, idx) => {
      const fileMatch = expectedFiles.has(h.filePath);
      const symMatch = expectedSymbols.size === 0 || expectedSymbols.has(h.symbolName);
      if (fileMatch && (symMatch || expectedSymbols.size === 0)) {
        relevantHits += 1;
        if (firstRelevantRank === 0) firstRelevantRank = idx + 1;
      }
    });

    const matchedExpectedFiles = [...expectedFiles].filter((f) => seenFiles.has(f)).length;
    const precisionAtK = hits.length > 0 ? Number((relevantHits / hits.length).toFixed(3)) : 0;
    const recallAtK = expectedFiles.size > 0 ? Number((matchedExpectedFiles / expectedFiles.size).toFixed(3)) : 1;
    const reciprocalRank = firstRelevantRank > 0 ? Number((1 / firstRelevantRank).toFixed(3)) : 0;

    // Validate retrieved line ranges against live repository files
    let validRefs = 0;
    for (const h of hits) {
      const check = validateEvidenceItem(
        {
          file: h.filePath,
          startLine: h.startLine,
          endLine: h.endLine,
          fileHash: h.fileHash,
          rule: 'rag-retrieval',
        },
        rootDir,
        { fileCache }
      );
      if (check.valid) validRefs += 1;
    }
    const sourceReferenceAccuracy = hits.length > 0 ? Number((validRefs / hits.length).toFixed(3)) : 1;

    caseResults.push({
      query: tc.query,
      topK,
      returnedCount: hits.length,
      precisionAtK,
      recallAtK,
      reciprocalRank,
      sourceReferenceAccuracy,
      retrievedFiles,
    });
  }

  const avg = (arr) => (arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(3)) : 0);

  return {
    repoId,
    caseCount: caseResults.length,
    topK,
    metrics: {
      meanPrecisionAtK: avg(caseResults.map((c) => c.precisionAtK)),
      meanRecallAtK: avg(caseResults.map((c) => c.recallAtK)),
      mrr: avg(caseResults.map((c) => c.reciprocalRank)),
      sourceReferenceAccuracy: avg(caseResults.map((c) => c.sourceReferenceAccuracy)),
    },
    cases: caseResults,
  };
}
