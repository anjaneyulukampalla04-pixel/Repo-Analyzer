import { redactSecrets } from '../quality/classifier.js';

/**
 * Resolve the enclosing symbol span (function/class) covering a given 1-based line number.
 * @param {Array<{ name: string, startLine: number, endLine: number }>} symbolSpans
 * @param {number} lineNum
 */
export function resolveEnclosingSymbol(symbolSpans, lineNum) {
  if (!Array.isArray(symbolSpans) || symbolSpans.length === 0) return null;
  let best = null;
  for (const span of symbolSpans) {
    if (lineNum >= span.startLine && lineNum <= span.endLine) {
      if (!best || span.endLine - span.startLine < best.endLine - best.startLine) {
        best = span;
      }
    }
  }
  return best;
}

/**
 * Build a repository source link (external Git URL if available, else local path#Lstart-Lend).
 * @param {string} file
 * @param {number} startLine
 * @param {number} endLine
 * @param {{ repoWebUrl?: string|null, branch?: string }|null} repoMeta
 */
export function buildSourceLink(file, startLine, endLine, repoMeta) {
  if (!file || file === 'unknown') return null;
  const lineAnchor = endLine && endLine !== startLine ? `L${startLine}-L${endLine}` : `L${startLine}`;
  if (repoMeta?.repoWebUrl) {
    const branch = repoMeta.branch || 'main';
    return `${repoMeta.repoWebUrl}/blob/${branch}/${file}#${lineAnchor}`;
  }
  return `${file}#${lineAnchor}`;
}

/**
 * Construct a standardized, traceable evidence record.
 * Preserves `line` alongside `startLine`/`endLine` for backward compatibility.
 */
export function createEvidenceRecord(input) {
  const startLine = Number.isInteger(input.startLine) ? input.startLine : Number.isInteger(input.line) ? input.line : 1;
  const endLine = Number.isInteger(input.endLine) && input.endLine >= startLine ? input.endLine : startLine;

  return {
    file: input.file || 'unknown',
    line: startLine,
    startLine,
    endLine,
    symbol: input.symbol || null,
    evidenceType: input.evidenceType || 'Direct',
    explanation: input.explanation || input.reason || '',
    snippet: redactSecrets(input.snippet || ''),
    rule: input.rule || 'static-check',
    fileHash: input.fileHash || null,
    sourceLink: input.sourceLink || buildSourceLink(input.file, startLine, endLine, input.repoMeta),
  };
}

/**
 * Enrich an array of raw evidence items using parsed repository metadata.
 * @param {Array<object>} evidenceList
 * @param {{ parsedByPath?: Map<string, object>, filesByPath?: Map<string, object>, repoMeta?: object }} context
 */
export function enrichEvidenceList(evidenceList, context = {}) {
  const parsedByPath = context.parsedByPath || new Map();
  const filesByPath = context.filesByPath || new Map();
  const repoMeta = context.repoMeta || null;

  return (evidenceList || []).map((ev) => {
    const file = ev.file || 'unknown';
    const pf = parsedByPath.get(file);
    const scanned = filesByPath.get(file);
    const lineNum = Number.isInteger(ev.startLine) ? ev.startLine : Number.isInteger(ev.line) ? ev.line : 1;
    const span = pf ? resolveEnclosingSymbol(pf.symbolSpans, lineNum) : null;

    const startLine = Number.isInteger(ev.startLine) ? ev.startLine : lineNum;
    const endLine = Number.isInteger(ev.endLine) ? ev.endLine : span ? Math.max(startLine, span.endLine) : startLine;

    return createEvidenceRecord({
      ...ev,
      file,
      startLine,
      endLine,
      symbol: ev.symbol || span?.name || null,
      fileHash: ev.fileHash || scanned?.fileHash || pf?.fileHash || null,
      repoMeta,
      explanation: ev.explanation || ev.reason || `Observed via ${ev.rule || 'static analysis'} at ${file}:${startLine}`,
    });
  });
}
