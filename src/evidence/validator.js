import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { classifyFindingEvidence } from './classifier.js';
import { buildSourceLink } from './collector.js';

const SYNTHETIC_RULE_MARKERS = new Set([
  'high-coupling',
  'single-point-of-failure',
  'cross-cluster-coupling',
  'missing-tests',
  'missing-readme',
  'missing-lockfile',
  'low-doc-coverage',
  'unsafe-dependency-spec',
  'cyclomatic-complexity',
  'function-size-nesting',
  'circular-dependency',
  'mixed-module-syntax',
]);

/**
 * Extract meaningful identifier/code tokens from an evidence snippet for content verification.
 */
function extractCheckTokens(snippet) {
  if (!snippet) return [];
  const cleaned = snippet
    .replace(/\[REDACTED[^\]]*\]/g, ' ')
    .replace(/\(lines \d+-\d+[^)]*\)/g, ' ');
  const tokens = cleaned.match(/[A-Za-z_][A-Za-z0-9_]{2,}/g) || [];
  const stopWords = new Set(['const', 'let', 'var', 'function', 'return', 'import', 'from', 'async', 'await', 'true', 'false']);
  return Array.from(new Set(tokens.filter((t) => !stopWords.has(t)))).slice(0, 6);
}

/**
 * Validate a single evidence item against the actual file on disk.
 * @param {object} ev
 * @param {string} rootDir
 * @param {{ fileCache?: Map<string, { content: string, lines: string[], hash: string }>, refresh?: boolean, repoMeta?: object }} [options]
 */
export function validateEvidenceItem(ev, rootDir, options = {}) {
  const fileCache = options.fileCache || new Map();
  const absRoot = path.resolve(rootDir);
  const relPath = (ev.file || '').replace(/\\/g, '/');

  if (!relPath || relPath === 'unknown') {
    return {
      evidence: ev,
      fileExists: false,
      lineValid: false,
      contentMatch: false,
      stale: false,
      valid: false,
      reason: 'Missing repository-relative file path',
    };
  }

  const absPath = path.resolve(absRoot, relPath);
  if (!absPath.startsWith(absRoot + path.sep) && absPath !== absRoot) {
    return {
      evidence: ev,
      fileExists: false,
      lineValid: false,
      contentMatch: false,
      stale: false,
      valid: false,
      reason: 'Path escapes repository root',
    };
  }

  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    return {
      evidence: ev,
      fileExists: false,
      lineValid: false,
      contentMatch: false,
      stale: false,
      valid: false,
      reason: `Referenced file does not exist: ${relPath}`,
    };
  }

  let cached = fileCache.get(relPath);
  if (!cached) {
    const content = fs.readFileSync(absPath, 'utf8');
    cached = {
      content,
      lines: content.split(/\r?\n/),
      hash: crypto.createHash('sha256').update(content).digest('hex'),
    };
    fileCache.set(relPath, cached);
  }

  const startLine = Number.isInteger(ev.startLine) ? ev.startLine : Number.isInteger(ev.line) ? ev.line : 1;
  const endLine = Number.isInteger(ev.endLine) ? ev.endLine : startLine;
  const lineValid = startLine >= 1 && endLine >= startLine && endLine <= cached.lines.length;

  const stale = Boolean(ev.fileHash && ev.fileHash !== cached.hash);

  // If file was modified and refresh=true, try relocating symbol or snippet tokens
  let workingStart = startLine;
  let workingEnd = endLine;
  let workingEv = ev;

  if (stale && options.refresh) {
    const tokens = extractCheckTokens(ev.symbol || ev.snippet);
    if (tokens.length > 0) {
      const relocatedIdx = cached.lines.findIndex((l) => tokens.some((tok) => l.includes(tok)));
      if (relocatedIdx !== -1) {
        workingStart = relocatedIdx + 1;
        workingEnd = Math.min(cached.lines.length, workingStart + Math.max(0, endLine - startLine));
        workingEv = {
          ...ev,
          line: workingStart,
          startLine: workingStart,
          endLine: workingEnd,
          fileHash: cached.hash,
          sourceLink: buildSourceLink(relPath, workingStart, workingEnd, options.repoMeta),
          refreshed: true,
        };
      }
    } else if (lineValid) {
      workingEv = { ...ev, fileHash: cached.hash, refreshed: true };
    }
  }

  const finalLineValid = workingStart >= 1 && workingEnd >= workingStart && workingEnd <= cached.lines.length;
  if (!finalLineValid) {
    return {
      evidence: workingEv,
      fileExists: true,
      lineValid: false,
      contentMatch: false,
      stale: stale && !workingEv.refreshed,
      valid: false,
      reason: `Line range ${workingStart}-${workingEnd} out of bounds (file has ${cached.lines.length} lines)`,
    };
  }

  const sliceStart = Math.max(0, workingStart - 2);
  const sliceEnd = Math.min(cached.lines.length, workingEnd + 1);
  const windowText = cached.lines.slice(sliceStart, sliceEnd).join('\n');

  let contentMatch = true;
  let mismatchReason = null;
  if (!SYNTHETIC_RULE_MARKERS.has(ev.rule) && ev.snippet && !ev.snippet.startsWith('[REDACTED')) {
    const tokens = extractCheckTokens(ev.snippet);
    if (tokens.length > 0) {
      const matched = tokens.filter((t) => windowText.includes(t));
      if (matched.length === 0) {
        contentMatch = false;
        mismatchReason = `Cited snippet/symbol does not match code at ${relPath}:${workingStart}-${workingEnd}`;
      }
    }
  }
  if (ev.symbol && contentMatch && !SYNTHETIC_RULE_MARKERS.has(ev.rule)) {
    if (!cached.content.includes(ev.symbol)) {
      contentMatch = false;
      mismatchReason = `Cited symbol "${ev.symbol}" not found in ${relPath}`;
    }
  }

  const finalStale = stale && !workingEv.refreshed;
  const valid = Boolean(finalLineValid && contentMatch && !finalStale);

  return {
    evidence: workingEv,
    fileExists: true,
    lineValid: finalLineValid,
    contentMatch,
    stale: finalStale,
    refreshed: Boolean(workingEv.refreshed),
    valid,
    reason: finalStale
      ? `Source file modified since evidence collection (${relPath})`
      : mismatchReason || 'Source reference validated',
  };
}

/**
 * Validate all evidence items for a finding/claim and attach classification & verification metadata.
 * Preserves uncertain or failed findings with explicit warnings rather than silently deleting them.
 */
export function validateFinding(finding, rootDir, options = {}) {
  const results = (finding.evidence || []).map((ev) => validateEvidenceItem(ev, rootDir, options));
  const warnings = results.filter((r) => !r.valid).map((r) => r.reason);
  const classificationMeta = classifyFindingEvidence(finding, {
    results,
    hasContradiction: Boolean(options.hasContradiction),
  });

  return {
    finding: {
      ...finding,
      evidence: results.map((r) => r.evidence),
      evidenceType: classificationMeta.evidenceType,
      evidenceStrength: classificationMeta.evidenceStrength,
      confidence: classificationMeta.confidence,
      verificationStatus: classificationMeta.verificationStatus,
      limitations: classificationMeta.limitations,
      validationWarnings: warnings,
    },
    results,
    warnings,
  };
}
