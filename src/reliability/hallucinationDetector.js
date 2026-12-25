import fs from 'node:fs';
import path from 'node:path';

const KNOWN_TECH_KEYWORDS = [
  { name: 'Redis', pattern: /\bredis\b/i, packages: ['redis', 'ioredis'], codeTokens: ['redis', 'createClient', 'ioredis'] },
  { name: 'GraphQL', pattern: /\bgraphql\b/i, packages: ['graphql', 'apollo-server', '@apollo/server', 'type-graphql'], codeTokens: ['graphql', 'GraphQLSchema', 'gql`'] },
  { name: 'Kafka', pattern: /\bkafka\b/i, packages: ['kafkajs', 'node-rdkafka'], codeTokens: ['kafka', 'Kafka'] },
  { name: 'MongoDB', pattern: /\bmongo(?:db)?\b|\bmongoose\b/i, packages: ['mongodb', 'mongoose'], codeTokens: ['mongoose', 'MongoClient', 'mongodb'] },
  { name: 'PostgreSQL', pattern: /\bpostgres(?:ql)?\b/i, packages: ['pg', 'postgres', '@prisma/client'], codeTokens: ['pg', 'Pool', 'postgresql'] },
  { name: 'Express', pattern: /\bexpress(?:\.js)?\b/i, packages: ['express'], codeTokens: ['express'] },
  { name: 'Fastify', pattern: /\bfastify\b/i, packages: ['fastify'], codeTokens: ['fastify'] },
  { name: 'React', pattern: /\breact(?:\.js)?\b/i, packages: ['react', 'react-dom', 'next'], codeTokens: ['react', 'useState', 'useEffect'] },
  { name: 'TypeScript', pattern: /\btypescript\b/i, packages: ['typescript'], extensions: ['.ts', '.tsx'] },
  { name: 'Docker', pattern: /\bdocker(?:file)?\b/i, files: ['Dockerfile', 'docker-compose.yml', 'docker-compose.yaml'] },
];

const IGNORE_CAPS = new Set(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'HTTP', 'JSON', 'SQL', 'API', 'HTML', 'SVG', 'URL', 'JWT', 'TLS', 'CORS', 'DOM', 'XSS', 'RAG', 'LLM', 'AST', 'SCC', 'LOC', 'EOF']);

/**
 * Extract backticked symbol candidates (e.g. ``verifyToken()`` or ``AuthController``) from text.
 */
function extractMentionedSymbols(text) {
  const syms = new Set();
  const backtickRegex = /`([A-Za-z_][A-Za-z0-9_$.]{2,})(?:\(\))?`/g;
  for (const m of String(text || '').matchAll(backtickRegex)) {
    const token = m[1];
    if (token.includes('/') || token.includes('.json') || token.includes('.js') || token.includes('.py') || token.includes('.ts')) continue;
    const bare = token.split('.').pop();
    if (bare.length >= 3 && !IGNORE_CAPS.has(bare.toUpperCase())) {
      syms.add(bare);
    }
  }
  const explicitFnRegex = /\b(?:function|method|class|symbol)\s+["'`]?([A-Za-z_][A-Za-z0-9_]{2,})["'`]?/gi;
  for (const m of String(text || '').matchAll(explicitFnRegex)) {
    if (!IGNORE_CAPS.has(m[1].toUpperCase())) syms.add(m[1]);
  }
  return Array.from(syms);
}

/**
 * Extract explicit file path claims from text or proposed evidence.
 */
function extractMentionedPaths(text) {
  const paths = new Set();
  const regex = /\b([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\.(?:js|mjs|cjs|jsx|ts|tsx|py|go|java|rb|rs|vue|svelte|json|md))\b/g;
  for (const m of String(text || '').matchAll(regex)) {
    paths.add(m[1]);
  }
  return Array.from(paths);
}

/**
 * Detect deterministic AI hallucinations in findings, architectural claims, or assistant answers
 * against live files, parsed symbols/imports, architecture graph edges, and manifests.
 * Optionally supports an advisory `llmVerifierFn` that cannot override deterministic failures.
 *
 * @param {{
 *   finding?: object,
 *   text?: string,
 *   evidenceResults?: Array<object>,
 *   rootDir?: string|null,
 *   graph?: object|null,
 *   packageJson?: object|null,
 *   files?: Array<{ relPath: string, content: string }>|null,
 *   proposedDependencies?: Array<{ source?: string, target: string }>,
 *   claimedTechnologies?: Array<string>,
 *   llmVerifierFn?: (payload: object) => Promise<{ warnings?: Array<string> }>|null
 * }} input
 */
export function detectHallucinations(input = {}) {
  const signals = [];
  const finding = input.finding || null;
  const rootDir = input.rootDir ? path.resolve(input.rootDir) : null;
  const graph = input.graph || null;
  const packageJson = input.packageJson || null;
  const filesList = Array.isArray(input.files) ? input.files : null;
  const combinedText = [
    input.text || '',
    finding?.title || '',
    finding?.description || '',
  ]
    .filter(Boolean)
    .join(' ');

  const evidenceResults = input.evidenceResults || [];
  const nodeIds = new Set((graph?.nodes || []).map((n) => n.id));
  const internalNodeIds = new Set((graph?.nodes || []).filter((n) => !n.external).map((n) => n.id));
  const edgeKeys = new Set((graph?.edges || []).map((e) => `${e.source}->${e.target}`));

  // Helper to read file content from filesList or disk
  const contentCache = new Map();
  if (filesList) {
    for (const f of filesList) contentCache.set(f.relPath, f.content || '');
  }
  const getFileContent = (relPath) => {
    if (contentCache.has(relPath)) return contentCache.get(relPath);
    if (!rootDir) return null;
    const abs = path.resolve(rootDir, relPath);
    if (!abs.startsWith(rootDir + path.sep) && abs !== rootDir) return null;
    try {
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        const text = fs.readFileSync(abs, 'utf8');
        contentCache.set(relPath, text);
        return text;
      }
    } catch {
      return null;
    }
    return null;
  };

  // 1. Nonexistent file references & out-of-range lines / mismatched snippets from evidence validation
  for (const r of evidenceResults) {
    const file = r.evidence?.file;
    if (!r.fileExists && file && file !== 'unknown' && file !== 'package.json') {
      signals.push({
        type: 'nonexistent-file-reference',
        severity: 'High',
        target: file,
        detail: r.reason || `Referenced file "${file}" does not exist in repository.`,
      });
    } else if (r.fileExists && !r.lineValid) {
      signals.push({
        type: 'invalid-line-reference',
        severity: 'Medium',
        target: file,
        detail: r.reason || `Referenced line span in "${file}" is out of bounds.`,
      });
    } else if (r.fileExists && r.lineValid && r.contentMatch === false) {
      signals.push({
        type: 'incorrect-symbol-or-snippet',
        severity: 'High',
        target: r.evidence?.symbol || file,
        detail: r.reason || `Cited code/symbol does not exist at referenced location in "${file}".`,
      });
    }
  }

  // Also check any paths directly mentioned in claim/answer text when rootDir or internalNodeIds exist
  for (const mp of extractMentionedPaths(combinedText)) {
    const knownInFiles = contentCache.has(mp) || internalNodeIds.has(mp);
    const existsOnDisk = rootDir ? getFileContent(mp) !== null : knownInFiles;
    if ((rootDir || internalNodeIds.size > 0) && !existsOnDisk && !knownInFiles) {
      if (!signals.some((s) => s.type === 'nonexistent-file-reference' && s.target === mp)) {
        signals.push({
          type: 'nonexistent-file-reference',
          severity: 'High',
          target: mp,
          detail: `Text mentions file "${mp}" which does not exist in repository.`,
        });
      }
    }
  }

  // 2. Incorrect function / class / symbol names mentioned in claim/answer text
  const candidateFiles = Array.from(
    new Set([
      ...(finding?.affectedFiles || []),
      ...evidenceResults.filter((r) => r.fileExists).map((r) => r.evidence?.file),
      ...extractMentionedPaths(combinedText),
    ].filter((f) => f && f !== 'unknown' && getFileContent(f) !== null))
  );

  // Build corpus from cited files (or whole codebase if no specific file cited)
  const mentionedSymbols = extractMentionedSymbols(combinedText);
  if (mentionedSymbols.length > 0 && (candidateFiles.length > 0 || (filesList && filesList.length > 0) || internalNodeIds.size > 0)) {
    let corpus = candidateFiles.map((f) => getFileContent(f) || '').join('\n');
    if (!corpus && filesList) {
      corpus = filesList.map((f) => f.content || '').join('\n');
    } else if (!corpus && rootDir && internalNodeIds.size > 0) {
      corpus = Array.from(internalNodeIds).map((id) => getFileContent(id) || '').join('\n');
    }

    if (corpus) {
      for (const sym of mentionedSymbols) {
        const escaped = sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (!new RegExp(`\\b${escaped}\\b`).test(corpus)) {
          signals.push({
            type: 'incorrect-function-or-symbol',
            severity: 'High',
            target: sym,
            detail: `Referenced symbol "${sym}" was not found in the cited source file(s).`,
          });
        }
      }
    }
  }

  // 3. Fabricated dependencies & wrong module relationships
  if (graph) {
    // Explicit dependency claims (`depends on X`, `imports X`)
    const depClaimRegex = /\b(?:([A-Za-z0-9_./-]+\.(?:js|ts|py|go|java|mjs)))\s+(?:depends on|imports|calls)\s+([A-Za-z0-9_./-]+\.(?:js|ts|py|go|java|mjs))\b/gi;
    for (const m of combinedText.matchAll(depClaimRegex)) {
      const src = m[1];
      const tgt = m[2];
      if (!nodeIds.has(tgt) && !getFileContent(tgt)) {
        signals.push({
          type: 'fabricated-dependency',
          severity: 'High',
          target: `${src} -> ${tgt}`,
          detail: `Claimed dependency target "${tgt}" does not exist in repository graph.`,
        });
      } else if (nodeIds.has(src) && nodeIds.has(tgt) && !edgeKeys.has(`${src}->${tgt}`)) {
        const reversed = edgeKeys.has(`${tgt}->${src}`);
        signals.push({
          type: 'incorrect-module-relationship',
          severity: 'High',
          target: `${src} -> ${tgt}`,
          detail: reversed
            ? `Inverted dependency direction claimed (${src} -> ${tgt}); verified static direction is ${tgt} -> ${src}.`
            : `Claimed module edge ${src} -> ${tgt} is not supported by repository dependency graph.`,
        });
      }
    }

    for (const dep of input.proposedDependencies || []) {
      const tgt = dep?.target;
      const src = dep?.source;
      if (!tgt) continue;
      if (!nodeIds.has(tgt) && !getFileContent(tgt)) {
        signals.push({
          type: 'fabricated-dependency',
          severity: 'High',
          target: tgt,
          detail: `Reported dependency module "${tgt}" does not exist in graph or files.`,
        });
      } else if (src && nodeIds.has(src) && !edgeKeys.has(`${src}->${tgt}`)) {
        signals.push({
          type: 'incorrect-module-relationship',
          severity: 'Medium',
          target: `${src} -> ${tgt}`,
          detail: `Reported edge "${src} -> ${tgt}" is missing from verified architecture graph.`,
        });
      }
    }
  }

  // 4. Unsupported technology identification (deterministic check against package.json + source corpus + extensions)
  const declaredPackages = new Set(
    Object.keys({ ...(packageJson?.dependencies || {}), ...(packageJson?.devDependencies || {}) }).map((p) => p.toLowerCase())
  );
  const allKnownFiles = filesList
    ? filesList.map((f) => f.relPath)
    : Array.from(internalNodeIds);
  const hasTechCorpus = packageJson !== null || allKnownFiles.length > 0;

  if (hasTechCorpus) {
    const fullTextCorpus = filesList
      ? filesList.map((f) => f.content || '').join('\n').toLowerCase()
      : Array.from(internalNodeIds).map((id) => (getFileContent(id) || '').toLowerCase()).join('\n');

    const techTextToCheck = [combinedText, ...(input.claimedTechnologies || [])].join(' ');
    for (const spec of KNOWN_TECH_KEYWORDS) {
      if (!spec.pattern.test(techTextToCheck)) continue;
      // Avoid flagging technology keyword if text says "no Redis" / "without GraphQL" / "instead of Express"
      const negatedRe = new RegExp(`\\b(?:no|not|without|rather than|instead of|lacks|absent)\\s+${spec.name}\\b`, 'i');
      if (negatedRe.test(techTextToCheck)) continue;

      const hasPkg = (spec.packages || []).some((p) => declaredPackages.has(p));
      const hasExt = (spec.extensions || []).some((ext) => allKnownFiles.some((f) => f.toLowerCase().endsWith(ext)));
      const hasNamedFile = (spec.files || []).some((fn) => rootDir && fs.existsSync(path.join(rootDir, fn)));
      const hasExternalNode = (graph?.nodes || []).some(
        (n) => n.external && new RegExp(spec.name, 'i').test(`${n.id} ${n.label || ''}`)
      );
      const hasCodeToken = (spec.codeTokens || []).some((tok) => fullTextCorpus.includes(tok.toLowerCase()));

      if (!hasPkg && !hasExt && !hasNamedFile && !hasExternalNode && !hasCodeToken) {
        signals.push({
          type: 'unsupported-technology-claim',
          severity: 'Medium',
          target: spec.name,
          detail: `Claim mentions technology "${spec.name}", which has no supporting dependency, file extension, external node, or import in the repository.`,
        });
      }
    }
  }

  return {
    hallucinated: signals.length > 0,
    signalCount: signals.length,
    signals,
  };
}
