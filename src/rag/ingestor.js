import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_IGNORE_DIRS, isTestFile, readJsonSafe, toPosixPath } from '../extractor/scanner.js';
import { parseSourceFile } from '../extractor/parsers.js';
import { sanitizeUntrustedCode } from '../assistant/security.js';

const LANGUAGE_BY_EXT = new Map([
  ['.js', 'javascript'],
  ['.mjs', 'javascript'],
  ['.cjs', 'javascript'],
  ['.jsx', 'jsx'],
  ['.ts', 'typescript'],
  ['.tsx', 'tsx'],
  ['.py', 'python'],
  ['.go', 'go'],
  ['.java', 'java'],
  ['.rb', 'ruby'],
  ['.rs', 'rust'],
  ['.vue', 'vue'],
  ['.svelte', 'svelte'],
  ['.md', 'markdown'],
  ['.json', 'json'],
  ['.yaml', 'yaml'],
  ['.yml', 'yaml'],
  ['.toml', 'toml'],
]);

const SECRET_FILE_PATTERNS = [
  /^\.env(?:\.|$)/i,
  /\.(?:pem|key|p12|pfx|crt|keystore)$/i,
  /(?:^|\/)(?:id_rsa|id_ed25519|secrets?\.(?:json|ya?ml|js|ts))$/i,
];

export function detectLanguage(relPath) {
  const ext = path.posix.extname(relPath).toLowerCase();
  return LANGUAGE_BY_EXT.get(ext) || 'unknown';
}

export function isSecretOrExcludedFile(relPath) {
  const base = path.posix.basename(relPath);
  if (SECRET_FILE_PATTERNS.some((re) => re.test(relPath) || re.test(base))) {
    return true;
  }
  return false;
}

/**
 * Extract detailed structural units (classes, interfaces, methods, functions, docs sections, configs)
 * from a single file for code-aware chunking.
 */
export function extractFileStructures(file, parsed = null) {
  const lines = file.content.split(/\r?\n/);
  const lang = detectLanguage(file.relPath);
  const structures = [];

  if (lang === 'markdown') {
    let curHeading = path.posix.basename(file.relPath);
    let curStart = 1;
    for (let i = 0; i < lines.length; i++) {
      const hm = lines[i].match(/^(#{1,4})\s+(.+)$/);
      if (hm && i > curStart - 1) {
        structures.push({
          symbolName: curHeading,
          symbolType: 'documentation',
          startLine: curStart,
          endLine: i,
        });
        curHeading = hm[2].trim();
        curStart = i + 1;
      } else if (hm) {
        curHeading = hm[2].trim();
      }
    }
    structures.push({
      symbolName: curHeading,
      symbolType: 'documentation',
      startLine: curStart,
      endLine: Math.max(curStart, lines.length),
    });
    return structures;
  }

  if (['json', 'yaml', 'toml'].includes(lang)) {
    structures.push({
      symbolName: path.posix.basename(file.relPath),
      symbolType: 'configuration',
      startLine: 1,
      endLine: Math.max(1, lines.length),
    });
    return structures;
  }

  if (lang === 'python') {
    let activeClass = null;
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(\s*)(?:async\s+)?(def|class)\s+([A-Za-z0-9_]+)/);
      if (!m) continue;
      const indent = m[1].length;
      const kind = m[2] === 'class' ? 'class' : indent > 0 && activeClass ? 'method' : 'function';
      const name = m[3];
      let end = i;
      for (let j = i + 1; j < lines.length; j++) {
        const trimmed = lines[j].trim();
        if (!trimmed) continue;
        const nextIndent = lines[j].match(/^(\s*)/)[1].length;
        if (nextIndent <= indent && !trimmed.startsWith('#')) break;
        end = j;
      }
      if (kind === 'class') {
        activeClass = { name, endLine: end + 1 };
      } else if (i + 1 > (activeClass?.endLine || 0)) {
        activeClass = null;
      }
      structures.push({
        symbolName: kind === 'method' && activeClass ? `${activeClass.name}.${name}` : name,
        symbolType: kind,
        parentSymbol: kind === 'method' && activeClass ? activeClass.name : null,
        startLine: i + 1,
        endLine: end + 1,
      });
    }
    return structures;
  }

  // JS / TS / Go / Java / Rust brace-structured declarations
  let currentClass = null;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('//')) continue;

    let symbolName = null;
    let symbolType = null;

    const ifaceM = trimmed.match(/^(?:export\s+)?interface\s+([A-Za-z0-9_$]+)/);
    const classM = trimmed.match(/^(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z0-9_$]+)/);
    const fnM =
      trimmed.match(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/) ||
      trimmed.match(/^(?:export\s+)?(?:const|let)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{/) ||
      trimmed.match(/^func\s+(?:\([^)]*\)\s*)?([A-Za-z0-9_]+)\s*\(/);
    const methodM =
      currentClass &&
      i + 1 <= currentClass.endLine &&
      trimmed.match(/^(?:public|private|protected|static|async|\s)*([A-Za-z0-9_$]+)\s*\([^)]*\)\s*\{/);

    if (ifaceM) {
      symbolName = ifaceM[1];
      symbolType = 'interface';
    } else if (classM) {
      symbolName = classM[1];
      symbolType = 'class';
    } else if (fnM) {
      symbolName = fnM[1];
      symbolType = 'function';
    } else if (methodM && !['if', 'for', 'while', 'switch', 'catch'].includes(methodM[1])) {
      symbolName = `${currentClass.name}.${methodM[1]}`;
      symbolType = 'method';
    }

    if (!symbolName) continue;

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

    if (symbolType === 'class') {
      currentClass = { name: symbolName, endLine: end + 1 };
    } else if (currentClass && i + 1 > currentClass.endLine) {
      currentClass = null;
    }

    structures.push({
      symbolName,
      symbolType,
      parentSymbol: symbolType === 'method' && currentClass ? currentClass.name : null,
      startLine: i + 1,
      endLine: end + 1,
    });
  }

  // Fallback for API routes if file has routes without named wrapper functions
  if (structures.length === 0 && (parsed?.routes?.length || 0) > 0) {
    for (const rt of parsed.routes) {
      structures.push({
        symbolName: `${rt.method} ${rt.path}`,
        symbolType: 'endpoint',
        startLine: rt.line,
        endLine: Math.min(lines.length, rt.line + 6),
      });
    }
  }

  return structures;
}

/**
 * Run Stage 1-5 of the RAG Code Ingestion Pipeline on a repository directory:
 * Scan -> Filter Secrets/Ignored -> Detect Language -> Parse -> Extract Structures.
 */
export function ingestRepositoryCode(rootDir, options = {}) {
  const absRoot = path.resolve(rootDir);
  if (!fs.existsSync(absRoot) || !fs.statSync(absRoot).isDirectory()) {
    throw new Error(`Repository path does not exist: ${absRoot}`);
  }

  const includeTests = Boolean(options.includeTests);
  const maxFileSizeBytes = options.maxFileSizeBytes ?? 512 * 1024;
  const packageJson = readJsonSafe(path.join(absRoot, 'package.json'));
  const repoId = options.repoId || packageJson?.name || path.basename(absRoot);

  const rawFiles = [];
  const excluded = [];

  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relPath = toPosixPath(path.relative(absRoot, fullPath));

      if (entry.isDirectory()) {
        if (DEFAULT_IGNORE_DIRS.has(entry.name)) {
          excluded.push({ relPath, reason: 'ignored-directory' });
          continue;
        }
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;

      if (isSecretOrExcludedFile(relPath)) {
        excluded.push({ relPath, reason: 'secret-or-sensitive-file' });
        continue;
      }

      const language = detectLanguage(relPath);
      if (language === 'unknown') {
        excluded.push({ relPath, reason: 'unsupported-language' });
        continue;
      }

      if (!includeTests && isTestFile(relPath)) {
        excluded.push({ relPath, reason: 'test-file' });
        continue;
      }

      const stat = fs.statSync(fullPath);
      if (stat.size > maxFileSizeBytes) {
        excluded.push({ relPath, reason: 'exceeds-max-file-size' });
        continue;
      }

      const rawContent = fs.readFileSync(fullPath, 'utf8');
      const sanitized = sanitizeUntrustedCode(rawContent, { redactSecrets: true });
      const content = sanitized.sanitizedText;
      const lines = content.split(/\r?\n/);
      const fileHash = crypto.createHash('sha256').update(rawContent).digest('hex');
      const parts = relPath.split('/');
      const cluster = parts.length > 1 ? parts.slice(0, Math.min(2, parts.length - 1)).join('/') : 'root';

      rawFiles.push({
        relPath,
        absPath: fullPath,
        ext: path.posix.extname(relPath).toLowerCase(),
        language,
        loc: lines.filter((l) => l.trim()).length,
        lineCount: lines.length,
        fileHash,
        content,
        cluster,
        injectionNeutralized: sanitized.injectionDetected,
      });
    }
  }

  walk(absRoot);

  const knownFiles = new Set(rawFiles.map((f) => f.relPath));
  const ingestedFiles = rawFiles.map((file) => {
    const isCode = !['markdown', 'json', 'yaml', 'toml'].includes(file.language);
    const parsed = isCode ? parseSourceFile(file, { knownFiles, packageJson }) : null;
    const structures = extractFileStructures(file, parsed);
    return {
      ...file,
      parsed,
      structures,
    };
  });

  return {
    repoId,
    rootDir: absRoot,
    packageJson,
    files: ingestedFiles,
    excluded,
  };
}
