import path from 'node:path';

const DB_PACKAGES = new Map([
  ['pg', 'PostgreSQL'],
  ['postgres', 'PostgreSQL'],
  ['mysql', 'MySQL'],
  ['mysql2', 'MySQL'],
  ['sqlite3', 'SQLite'],
  ['better-sqlite3', 'SQLite'],
  ['mongodb', 'MongoDB'],
  ['mongoose', 'MongoDB (Mongoose)'],
  ['prisma', 'Prisma ORM'],
  ['@prisma/client', 'Prisma ORM'],
  ['typeorm', 'TypeORM'],
  ['sequelize', 'Sequelize ORM'],
  ['knex', 'Knex Query Builder'],
  ['drizzle-orm', 'Drizzle ORM'],
  ['redis', 'Redis'],
  ['ioredis', 'Redis'],
  ['sqlalchemy', 'SQLAlchemy'],
  ['psycopg2', 'PostgreSQL'],
  ['pymongo', 'MongoDB'],
  ['sqlite3', 'SQLite'],
  ['gorm.io/gorm', 'GORM'],
  ['database/sql', 'SQL Database'],
]);

const EXTERNAL_PACKAGES = new Map([
  ['axios', 'HTTP Client (Axios)'],
  ['node-fetch', 'HTTP Client (fetch)'],
  ['undici', 'HTTP Client (Undici)'],
  ['got', 'HTTP Client (Got)'],
  ['requests', 'HTTP Client (requests)'],
  ['httpx', 'HTTP Client (httpx)'],
  ['openai', 'OpenAI API'],
  ['@anthropic-ai/sdk', 'Anthropic API'],
  ['@octokit/rest', 'GitHub API (Octokit)'],
  ['stripe', 'Stripe API'],
  ['aws-sdk', 'AWS SDK'],
  ['@aws-sdk', 'AWS SDK'],
  ['nodemailer', 'SMTP / Email Service'],
  ['twilio', 'Twilio API'],
  ['net/http', 'HTTP Client/Server'],
]);

const ROLE_PRIORITY = {
  entrypoint: 1,
  controller: 2,
  component: 3,
  service: 4,
  model: 5,
  database: 6,
  external: 7,
  module: 8,
};

/**
 * Resolve a relative import specifier against the known repository files.
 * @param {string} fromRelPath
 * @param {string} specifier
 * @param {Set<string>} knownFiles
 * @returns {{ resolved: string|null, ambiguous: boolean }}
 */
export function resolveLocalImport(fromRelPath, specifier, knownFiles) {
  if (!specifier.startsWith('.')) {
    return { resolved: null, ambiguous: false };
  }

  const fromDir = path.posix.dirname(fromRelPath);
  const base = path.posix.normalize(path.posix.join(fromDir, specifier));

  const candidates = [
    base,
    `${base}.js`,
    `${base}.mjs`,
    `${base}.cjs`,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.jsx`,
    `${base}.py`,
    `${base}.vue`,
    `${base}.svelte`,
    `${base}/index.js`,
    `${base}/index.mjs`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
    `${base}/index.jsx`,
    `${base}/__init__.py`,
  ];

  // Handle TypeScript ESM imports referencing .js when source is .ts/.tsx
  if (base.endsWith('.js')) {
    const stem = base.slice(0, -3);
    candidates.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.jsx`);
  }

  for (const candidate of candidates) {
    if (knownFiles.has(candidate)) {
      return { resolved: candidate, ambiguous: false };
    }
  }

  return { resolved: null, ambiguous: false };
}

/**
 * Resolve Python dotted imports (e.g., `from app.services.auth import login` or `from . import repo`).
 * @param {string} fromRelPath
 * @param {string} modulePath
 * @param {Set<string>} knownFiles
 * @returns {string|null}
 */
export function resolvePythonImport(fromRelPath, modulePath, knownFiles) {
  if (!modulePath) return null;

  if (modulePath.startsWith('.')) {
    const dotsMatch = modulePath.match(/^(\.+)(.*)$/);
    if (!dotsMatch) return null;
    const upLevels = dotsMatch[1].length - 1;
    const rest = dotsMatch[2].replace(/\./g, '/');
    let baseDir = path.posix.dirname(fromRelPath);
    for (let i = 0; i < upLevels; i++) {
      baseDir = path.posix.dirname(baseDir);
    }
    const targetBase = rest ? path.posix.join(baseDir, rest) : baseDir;
    for (const candidate of [`${targetBase}.py`, `${targetBase}/__init__.py`]) {
      const normalized = path.posix.normalize(candidate);
      if (knownFiles.has(normalized)) return normalized;
    }
    return null;
  }

  const slashPath = modulePath.replace(/\./g, '/');
  for (const prefix of ['', 'src/', 'app/']) {
    for (const candidate of [`${prefix}${slashPath}.py`, `${prefix}${slashPath}/__init__.py`]) {
      if (knownFiles.has(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * Extract imports, routes, DB/external calls, exports, patterns, and classification for a file.
 * @param {{ relPath: string, ext: string, content: string, loc: number, cluster: string }} file
 * @param {{ knownFiles: Set<string>, packageJson: object|null }} context
 */
export function parseSourceFile(file, context) {
  const lines = file.content.split(/\r?\n/);
  const imports = [];
  const exports = [];
  const routes = [];
  const dbOps = [];
  const externalCalls = [];
  const patterns = new Set();
  const entrySignals = [];

  const isJsLike = ['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.vue', '.svelte'].includes(file.ext);
  const isPython = file.ext === '.py';
  const isGo = file.ext === '.go';

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#') && !trimmed.startsWith('#!')) {
      continue;
    }

    // 1. Imports extraction
    if (isJsLike) {
      // Static ES import / export from
      const esmMatches = [
        ...trimmed.matchAll(/(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g),
      ];
      for (const m of esmMatches) {
        const spec = m[1];
        const { resolved } = resolveLocalImport(file.relPath, spec, context.knownFiles);
        imports.push({
          specifier: spec,
          resolvedPath: resolved,
          line: lineNum,
          snippet: trimmed,
          confidence: resolved ? 'confirmed' : spec.startsWith('.') ? 'unresolved' : 'external',
          mechanism: 'esm-import',
        });
      }

      // CommonJS require('literal')
      for (const m of trimmed.matchAll(/require\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        const spec = m[1];
        const { resolved } = resolveLocalImport(file.relPath, spec, context.knownFiles);
        imports.push({
          specifier: spec,
          resolvedPath: resolved,
          line: lineNum,
          snippet: trimmed,
          confidence: resolved ? 'confirmed' : spec.startsWith('.') ? 'unresolved' : 'external',
          mechanism: 'cjs-require',
        });
      }

      // Dynamic import(...) or require(var)
      if (/import\s*\([^'"]/.test(trimmed) || /require\s*\([^'")]/.test(trimmed)) {
        imports.push({
          specifier: '<dynamic>',
          resolvedPath: null,
          line: lineNum,
          snippet: trimmed,
          confidence: 'inferred',
          mechanism: 'dynamic-import',
        });
      }

      // Exports
      for (const m of trimmed.matchAll(/export\s+(?:async\s+)?(?:function|class|const|let|type|interface)\s+([A-Za-z0-9_$]+)/g)) {
        exports.push({ name: m[1], line: lineNum });
      }
      if (/module\.exports\s*=/.test(trimmed) || /export\s+default\s+/.test(trimmed)) {
        exports.push({ name: 'default', line: lineNum });
      }
    } else if (isPython) {
      const fromMatch = trimmed.match(/^from\s+(\.+[A-Za-z0-9_.]*|[A-Za-z0-9_.]+)\s+import\s+(.+)$/);
      if (fromMatch) {
        const mod = fromMatch[1];
        const resolved = resolvePythonImport(file.relPath, mod, context.knownFiles);
        const topPkg = mod.replace(/^\.+/, '').split('.')[0];
        imports.push({
          specifier: mod,
          resolvedPath: resolved,
          line: lineNum,
          snippet: trimmed,
          confidence: resolved ? 'confirmed' : mod.startsWith('.') ? 'unresolved' : 'external',
          mechanism: 'python-from-import',
          topPackage: topPkg,
        });
      } else {
        const impMatch = trimmed.match(/^import\s+([A-Za-z0-9_.]+(?:\s*,\s*[A-Za-z0-9_.]+)*)/);
        if (impMatch) {
          for (const rawMod of impMatch[1].split(',')) {
            const mod = rawMod.trim().split(/\s+as\s+/)[0].trim();
            const resolved = resolvePythonImport(file.relPath, mod, context.knownFiles);
            imports.push({
              specifier: mod,
              resolvedPath: resolved,
              line: lineNum,
              snippet: trimmed,
              confidence: resolved ? 'confirmed' : 'external',
              mechanism: 'python-import',
              topPackage: mod.split('.')[0],
            });
          }
        }
      }

      const defMatch = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z0-9_]+)|^class\s+([A-Za-z0-9_]+)/);
      if (defMatch) {
        exports.push({ name: defMatch[1] || defMatch[2], line: lineNum });
      }
    } else if (isGo) {
      const goImp = trimmed.match(/^(?:import\s+)?(?:[A-Za-z0-9_.]+\s+)?"([^"]+)"$/);
      if (goImp) {
        imports.push({
          specifier: goImp[1],
          resolvedPath: null,
          line: lineNum,
          snippet: trimmed,
          confidence: 'external',
          mechanism: 'go-import',
        });
      }
      const goFunc = trimmed.match(/^func\s+([A-Z][A-Za-z0-9_]*)/);
      if (goFunc) exports.push({ name: goFunc[1], line: lineNum });
    }

    // 2. Entrypoint signals
    if (
      /\.listen\s*\(/.test(trimmed) ||
      /createServer\s*\(/.test(trimmed) ||
      /if\s+__name__\s*==\s*['"]__main__['"]/.test(trimmed) ||
      /^func\s+main\s*\(/.test(trimmed) ||
      /^#!\/usr\/bin\/env\s+/.test(trimmed)
    ) {
      entrySignals.push({ line: lineNum, snippet: trimmed });
    }

    // 3. Route / controller endpoints
    const expressRoute = trimmed.match(/\b(?:app|router|server|fastify)\.(get|post|put|patch|delete|use|all)\s*\(\s*['"]([^'"]+)['"]/i);
    if (expressRoute) {
      routes.push({
        method: expressRoute[1].toUpperCase(),
        path: expressRoute[2],
        line: lineNum,
        snippet: trimmed,
      });
      patterns.add('HTTP Router / Middleware');
    }

    const pyRoute = trimmed.match(/^@(?:app|router|bp)\.(get|post|put|patch|delete|route)\s*\(\s*['"]([^'"]+)['"]/i);
    if (pyRoute) {
      routes.push({
        method: pyRoute[1].toUpperCase(),
        path: pyRoute[2],
        line: lineNum,
        snippet: trimmed,
      });
      patterns.add('Decorator Routing');
    }

    // 4. Database operations
    if (
      /\b(?:prisma|knex|sequelize|mongoose|db|pool|conn|cursor|session|repo)\b.*\.(?:query|execute|find|findOne|findMany|findUnique|create|insert|update|delete|save|select|from)\s*\(/i.test(
        trimmed
      ) ||
      /\b(SELECT|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i.test(trimmed)
    ) {
      dbOps.push({ line: lineNum, snippet: trimmed });
      patterns.add('Data Persistence / Repository Access');
    }

    // 5. External HTTP / API calls
    if (
      /\b(?:fetch|axios(?:\.\w+)?|got|undici\.request|requests\.(?:get|post|put|delete)|httpx\.\w+)\s*\(/i.test(trimmed)
    ) {
      const urlMatch = trimmed.match(/['"](https?:\/\/[^'"]+)['"]/);
      externalCalls.push({
        line: lineNum,
        snippet: trimmed,
        targetUrl: urlMatch ? urlMatch[1] : null,
      });
    }

    // 6. Common architectural patterns
    if (/\.use\s*\(/.test(trimmed) && /\bnext\b/.test(file.content)) {
      patterns.add('Middleware Pipeline');
    }
    if (/\bEventEmitter\b|\.(?:on|emit|subscribe|publish)\s*\(/.test(trimmed)) {
      patterns.add('Event-Driven / Observer');
    }
    if (/\bconstructor\s*\([^)]*(?:Service|Repo|Client|Store|Db|Logger)/.test(trimmed)) {
      patterns.add('Dependency Injection');
    }
  }

  const kind = classifyFileKind(file.relPath, file.content, {
    packageJson: context.packageJson,
    entrySignals,
    routes,
    dbOps,
    imports,
  });

  if (kind === 'controller') patterns.add('Controller / Request Handler');
  if (kind === 'service') patterns.add('Service Layer');
  if (kind === 'model') patterns.add('Domain Model / Schema');
  if (kind === 'component') patterns.add('UI Component');

  const symbolSpans = extractSymbolSpans(lines, file.ext);

  return {
    relPath: file.relPath,
    name: deriveModuleLabel(file.relPath),
    kind,
    layer: kindToLayer(kind),
    cluster: file.cluster,
    loc: file.loc,
    lineCount: file.lineCount ?? lines.length,
    fileHash: file.fileHash || null,
    symbolSpans,
    imports,
    exports,
    routes,
    dbOps,
    externalCalls,
    entrySignals,
    patterns: [...patterns],
  };
}

function extractSymbolSpans(lines, ext) {
  const spans = [];
  if (ext === '.py') {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(\s*)(?:async\s+)?(?:def|class)\s+([A-Za-z0-9_]+)/);
      if (!m) continue;
      const baseIndent = m[1].length;
      let end = i;
      for (let j = i + 1; j < lines.length; j++) {
        const trimmed = lines[j].trim();
        if (!trimmed) continue;
        const indent = lines[j].match(/^(\s*)/)[1].length;
        if (indent <= baseIndent && !trimmed.startsWith('#')) break;
        end = j;
      }
      spans.push({ name: m[2], startLine: i + 1, endLine: end + 1 });
    }
    return spans;
  }

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const m =
      trimmed.match(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/) ||
      trimmed.match(/^(?:export\s+)?class\s+([A-Za-z0-9_$]+)/) ||
      trimmed.match(/^(?:export\s+)?(?:const|let)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{/) ||
      trimmed.match(/^func\s+(?:\([^)]*\)\s*)?([A-Za-z0-9_]+)\s*\(/);
    if (!m) continue;

    let depth = 0;
    let opened = false;
    let end = i;
    for (let j = i; j < lines.length; j++) {
      for (const ch of lines[j]) {
        if (ch === '{') { depth += 1; opened = true; }
        else if (ch === '}') depth -= 1;
      }
      end = j;
      if (opened && depth <= 0) break;
    }
    spans.push({ name: m[1], startLine: i + 1, endLine: end + 1 });
  }
  return spans;
}

/**
 * Derive a clean human-readable module label from a file path.
 * @param {string} relPath
 * @returns {string}
 */
export function deriveModuleLabel(relPath) {
  const base = path.posix.basename(relPath);
  const stem = base.replace(/\.[^.]+$/, '');
  if (stem === 'index' || stem === '__init__') {
    const parent = path.posix.basename(path.posix.dirname(relPath));
    return parent && parent !== '.' ? `${parent}/${base}` : base;
  }
  return relPath;
}

/**
 * Classify a file into an architectural role based on path, manifest, and code signals.
 */
export function classifyFileKind(relPath, content, signals) {
  const lower = relPath.toLowerCase();
  const pkgMain = signals.packageJson?.main?.replace(/^\.\//, '');
  const pkgBins =
    typeof signals.packageJson?.bin === 'string'
      ? [signals.packageJson.bin.replace(/^\.\//, '')]
      : Object.values(signals.packageJson?.bin || {}).map((v) => String(v).replace(/^\.\//, ''));

  if (
    pkgMain === relPath ||
    pkgBins.includes(relPath) ||
    /(^|\/)(bin|cmd)\//.test(lower) ||
    /(^|\/)(main|server|app|cli)\.[^/]+$/.test(lower) ||
    signals.entrySignals.length > 0
  ) {
    return 'entrypoint';
  }

  if (/(^|\/)(controllers?|routes?|routers?|handlers?|endpoints?|api)\//.test(lower) || signals.routes.length > 0) {
    return 'controller';
  }

  if (/(^|\/)(components?|views?|pages?|widgets?|ui)\//.test(lower) || /\.(jsx|tsx|vue|svelte)$/.test(lower)) {
    return 'component';
  }

  if (/(^|\/)(db|database|repositories?|repos?|dao|prisma|migrations?)\//.test(lower)) {
    return 'database';
  }

  if (/(^|\/)(models?|schemas?|entities?|domain|types?|dto)\//.test(lower)) {
    return 'model';
  }

  if (/(^|\/)(services?|usecases?|managers?|workers?|engines?|analyzers?|extractors?|renderers?|graph)\//.test(lower)) {
    return 'service';
  }

  if (/(^|\/)(clients?|integrations?|adapters?|providers?|webhooks?)\//.test(lower)) {
    return 'external';
  }

  if (signals.dbOps.length > 0 && /class\s+\w+|schema/i.test(content)) {
    return 'model';
  }

  return 'module';
}

export function kindToLayer(kind) {
  switch (kind) {
    case 'entrypoint':
      return 'Entry & Interface';
    case 'component':
      return 'Presentation / UI';
    case 'controller':
      return 'API & Routing';
    case 'service':
      return 'Business & Application Logic';
    case 'model':
      return 'Domain & Data Models';
    case 'database':
      return 'Persistence & Storage';
    case 'external':
      return 'External Integrations';
    default:
      return 'Core & Utilities';
  }
}

export function identifyExternalTargets(parsedFile) {
  const dbTargets = [];
  const extTargets = [];

  for (const imp of parsedFile.imports) {
    if (imp.resolvedPath) continue;
    const spec = imp.specifier;
    if (!spec || spec.startsWith('.') || spec === '<dynamic>' || spec.startsWith('node:')) continue;

    const pkgRoot = spec.startsWith('@')
      ? spec.split('/').slice(0, 2).join('/')
      : spec.split('/')[0];

    if (DB_PACKAGES.has(spec) || DB_PACKAGES.has(pkgRoot)) {
      dbTargets.push({
        id: `db:${DB_PACKAGES.get(spec) || DB_PACKAGES.get(pkgRoot)}`,
        label: DB_PACKAGES.get(spec) || DB_PACKAGES.get(pkgRoot),
        packageName: spec,
        line: imp.line,
        snippet: imp.snippet,
      });
    } else if (EXTERNAL_PACKAGES.has(spec) || EXTERNAL_PACKAGES.has(pkgRoot)) {
      extTargets.push({
        id: `ext:${EXTERNAL_PACKAGES.get(spec) || EXTERNAL_PACKAGES.get(pkgRoot)}`,
        label: EXTERNAL_PACKAGES.get(spec) || EXTERNAL_PACKAGES.get(pkgRoot),
        packageName: spec,
        line: imp.line,
        snippet: imp.snippet,
      });
    }
  }

  for (const call of parsedFile.externalCalls) {
    let hostLabel = 'External HTTP API';
    if (call.targetUrl) {
      try {
        hostLabel = `External API (${new URL(call.targetUrl).host})`;
      } catch {
        hostLabel = `External API (${call.targetUrl})`;
      }
    }
    extTargets.push({
      id: `ext:${hostLabel}`,
      label: hostLabel,
      packageName: call.targetUrl || 'fetch/http',
      line: call.line,
      snippet: call.snippet,
    });
  }

  return { dbTargets, extTargets };
}

export { ROLE_PRIORITY };
