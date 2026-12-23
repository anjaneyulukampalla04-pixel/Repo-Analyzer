import crypto from 'node:crypto';

export const DEFAULT_LOCAL_DIMS = 256;

// Lightweight semantic equivalence clusters so conceptual queries ("login", "auth", "database", "payment")
// share embedding subspace dimensions with code identifiers ("verifyJwt", "postgres", "stripe", etc.)
const SEMANTIC_CONCEPT_GROUPS = [
  ['auth', 'authentication', 'login', 'jwt', 'token', 'session', 'password', 'oauth', 'middleware', 'verify', 'credential'],
  ['database', 'db', 'sql', 'postgres', 'postgresql', 'mysql', 'mongo', 'sqlite', 'prisma', 'query', 'repository', 'persist', 'insert', 'select'],
  ['api', 'http', 'route', 'router', 'endpoint', 'controller', 'handler', 'request', 'response', 'rest', 'express', 'get', 'post'],
  ['payment', 'billing', 'charge', 'stripe', 'invoice', 'checkout', 'order', 'transaction'],
  ['error', 'exception', 'catch', 'retry', 'timeout', 'fallback', 'recovery', 'validate', 'validation'],
  ['security', 'sanitize', 'injection', 'secret', 'redact', 'cors', 'tls', 'xss', 'encrypt', 'hash'],
  ['performance', 'cache', 'loop', 'batch', 'async', 'blocking', 'sync', 'query', 'latency'],
  ['architecture', 'module', 'dependency', 'graph', 'layer', 'service', 'model', 'component', 'cycle'],
];

const CONCEPT_LOOKUP = new Map();
SEMANTIC_CONCEPT_GROUPS.forEach((terms, groupIdx) => {
  for (const t of terms) {
    if (!CONCEPT_LOOKUP.has(t)) CONCEPT_LOOKUP.set(t, []);
    CONCEPT_LOOKUP.get(t).push(`__concept_${groupIdx}`);
  }
});

/**
 * Tokenize code or natural-language text into identifier subtokens and semantic concept tokens.
 * Splits camelCase, PascalCase, snake_case, and dot/slash paths.
 */
export function tokenizeCodeText(text) {
  const expanded = String(text || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-./\\:(){}[\]<>,;'"`=+*&|!?@#$%^~]/g, ' ')
    .toLowerCase();

  const rawTokens = expanded.match(/[a-z0-9]{2,}/g) || [];
  const tokens = [];

  for (const tok of rawTokens) {
    tokens.push(tok);
    const concepts = CONCEPT_LOOKUP.get(tok);
    if (concepts) {
      for (const c of concepts) tokens.push(c);
    }
  }
  return tokens;
}

function hashTokenToBucket(token, dims) {
  const h = crypto.createHash('sha1').update(token).digest();
  const idx = h.readUInt32BE(0) % dims;
  const sign = (h[4] & 1) === 0 ? 1 : -1;
  return { idx, sign };
}

function normalizeVector(vec) {
  let norm = 0;
  for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm);
  if (norm === 0) return vec;
  const out = new Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = Number((vec[i] / norm).toFixed(6));
  return out;
}

/**
 * Compute deterministic local dense feature-hashed embedding vector.
 * Zero external APIs required; preserves conceptual & identifier subtoken similarity.
 */
export function computeLocalEmbedding(text, dims = DEFAULT_LOCAL_DIMS) {
  const vec = new Array(dims).fill(0);
  const tokens = tokenizeCodeText(text);
  if (tokens.length === 0) return vec;

  const counts = new Map();
  for (const t of tokens) {
    counts.set(t, (counts.get(t) || 0) + 1);
  }

  for (const [tok, count] of counts.entries()) {
    const weight = (1 + Math.log(count)) * (tok.startsWith('__concept_') ? 1.4 : 1.0);
    const { idx, sign } = hashTokenToBucket(tok, dims);
    vec[idx] += sign * weight;

    // Add 3-char subword n-grams for partial identifier matching
    if (!tok.startsWith('__concept_') && tok.length >= 4) {
      for (let i = 0; i <= tok.length - 3; i++) {
        const tri = `~${tok.slice(i, i + 3)}`;
        const b = hashTokenToBucket(tri, dims);
        vec[b.idx] += b.sign * 0.35;
      }
    }
  }

  return normalizeVector(vec);
}

/**
 * Cosine similarity between two equal-length dense vectors.
 */
export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Create a provider-independent embedding client.
 * Supports `local` (default offline), `openai` (via OPENAI_API_KEY + fetch), or custom `embedFn`.
 */
export function createEmbeddingProvider(config = {}) {
  const provider = config.provider || 'local';
  const dims = config.dims || DEFAULT_LOCAL_DIMS;

  if (typeof config.embedFn === 'function') {
    return {
      name: config.name || 'custom',
      dims,
      async embed(texts) {
        return config.embedFn(texts);
      },
    };
  }

  if (provider === 'openai') {
    const apiKey = config.apiKey || process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error('OpenAI embedding provider selected without OPENAI_API_KEY.');
    }
    const model = config.model || 'text-embedding-3-small';
    return {
      name: `openai:${model}`,
      dims: config.dims || 1536,
      async embed(texts) {
        const resp = await fetch(config.baseUrl || 'https://api.openai.com/v1/embeddings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ model, input: texts }),
        });
        if (!resp.ok) throw new Error(`Embedding API error: ${resp.status}`);
        const json = await resp.json();
        return (json.data || []).map((d) => d.embedding);
      },
    };
  }

  return {
    name: 'local-semantic-hash',
    dims,
    async embed(texts) {
      return texts.map((t) => computeLocalEmbedding(t, dims));
    },
  };
}
