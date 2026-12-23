import { INDEX_SCHEMA_VERSION, RagIndexManager } from './store.js';
import { hybridSearch } from './search.js';
import { expandRetrievedContext } from './expander.js';
import { evaluateRetrievalQuality } from './evaluator.js';

/**
 * Create a high-level reusable RAG Engine facade for indexing, updating, searching,
 * expanding context, and evaluating retrieval quality across Repo-Analyzer modules.
 */
export async function createRagEngine(options = {}) {
  const indexManager = new RagIndexManager({
    storageDir: options.storageDir || ':memory:',
    embeddingConfig: options.embeddingConfig,
  });

  return {
    indexManager,

    async indexRepository(repoPath, indexOptions = {}) {
      return indexManager.createIndex(repoPath, indexOptions);
    },

    async updateRepositoryIndex(repoId, repoPath = null, indexOptions = {}) {
      return indexManager.updateIndex(repoId, repoPath, indexOptions);
    },

    async search(repoId, query, searchOptions = {}) {
      const searchRes = await hybridSearch(indexManager, repoId, query, searchOptions);
      if (searchOptions.expandContext) {
        const expanded = await expandRetrievedContext({
          indexManager,
          repoId,
          searchResults: searchRes.results,
          graph: searchOptions.graph || null,
          tokenBudget: searchOptions.tokenBudget || 2400,
        });
        return { ...searchRes, expanded };
      }
      return searchRes;
    },

    async detectStale(repoId, repoPath = null) {
      return indexManager.detectStaleIndex(repoId, repoPath);
    },

    async status(repoId) {
      return indexManager.getIndexStats(repoId);
    },

    async deleteRepositoryIndex(repoId) {
      return indexManager.deleteIndex(repoId);
    },

    async evaluate({ repoId, rootDir, cases, topK = 5 }) {
      return evaluateRetrievalQuality({ indexManager, repoId, rootDir, cases, topK });
    },

    close() {
      indexManager.closeAll();
    },
  };
}

export { INDEX_SCHEMA_VERSION, RagIndexManager, hybridSearch, expandRetrievedContext, evaluateRetrievalQuality };
