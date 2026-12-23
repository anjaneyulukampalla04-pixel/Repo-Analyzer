export const SEVERITIES = ['Critical', 'High', 'Medium', 'Low', 'Informational'];
export const CLASSIFICATIONS = ['Confirmed Issue', 'Potential Risk', 'Architectural Recommendation'];
export const CONFIDENCE_LEVELS = ['High', 'Medium', 'Low'];
export const CATEGORIES = [
  'Code Quality',
  'Architecture Risk',
  'Security',
  'Performance',
  'Maintainability',
];

const SEVERITY_RANK = Object.fromEntries(SEVERITIES.map((s, i) => [s, i]));
const CLASSIFICATION_RANK = Object.fromEntries(CLASSIFICATIONS.map((c, i) => [c, i]));
const CONFIDENCE_RANK = Object.fromEntries(CONFIDENCE_LEVELS.map((c, i) => [c, i]));

/**
 * Redact credential/secret-looking values so raw secret material never leaks into reports.
 * @param {string} text
 * @returns {string}
 */
export function redactSecrets(text) {
  if (!text) return '';
  let out = String(text);

  // Known token prefixes (AWS, GitHub, Stripe, OpenAI/Anthropic, JWT, Slack, Google)
  out = out.replace(
    /\b(AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9_]{16,}|sk_(?:live|test)_[A-Za-z0-9]{12,}|sk-[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,})\b/g,
    (m) => `[REDACTED:len=${m.length}]`
  );

  // Bearer / Basic auth headers or key=value / key: value string literals
  out = out.replace(
    /((?:api[_-]?key|secret|password|passwd|pwd|token|auth[_-]?token|private[_-]?key|access[_-]?key)\s*[:=]\s*['"`])([^'"`\r\n]{4,})(['"`])/gi,
    (_, prefix, val, quote) => `${prefix}[REDACTED:len=${val.length}]${quote}`
  );

  // Private key PEM header/body
  out = out.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]');

  return out;
}

/**
 * Construct a normalized finding object conforming to the unified Risk Classification schema.
 * @param {object} input
 */
export function createFinding(input) {
  const severity = SEVERITIES.includes(input.severity) ? input.severity : 'Medium';
  const classification = CLASSIFICATIONS.includes(input.classification) ? input.classification : 'Potential Risk';
  const confidence = CONFIDENCE_LEVELS.includes(input.confidence) ? input.confidence : 'Medium';
  const category = CATEGORIES.includes(input.category) ? input.category : 'Code Quality';

  const evidence = (input.evidence || []).map((ev) => {
    const startLine = Number.isInteger(ev.startLine) ? ev.startLine : Number.isInteger(ev.line) ? ev.line : 1;
    const endLine = Number.isInteger(ev.endLine) && ev.endLine >= startLine ? ev.endLine : startLine;
    return {
      file: ev.file || 'unknown',
      line: startLine,
      startLine,
      endLine,
      symbol: ev.symbol || null,
      evidenceType: ev.evidenceType || 'Direct',
      explanation: ev.explanation || ev.reason || '',
      snippet: redactSecrets(ev.snippet || ''),
      rule: ev.rule || input.rule || 'static-check',
      fileHash: ev.fileHash || null,
      sourceLink: ev.sourceLink || null,
    };
  });

  const affectedFiles = Array.from(
    new Set([
      ...(input.affectedFiles || []),
      ...evidence.map((e) => e.file).filter((f) => f && f !== 'unknown'),
    ])
  );

  return {
    id: input.explicitId || input.id || 'FIND-000',
    explicitId: input.explicitId || null,
    category,
    classification,
    title: redactSecrets(input.title || 'Untitled finding'),
    description: redactSecrets(input.description || ''),
    severity,
    confidence,
    evidence,
    affectedFiles,
    whyItMatters: input.whyItMatters || input.potentialImpact || 'Impacts long-term software reliability and engineering velocity.',
    potentialImpact: input.potentialImpact || 'Increases maintenance burden or operational risk.',
    recommendedSolution: input.recommendedSolution || 'Refactor the affected component following modular engineering practices.',
    verificationSteps:
      Array.isArray(input.verificationSteps) && input.verificationSteps.length > 0
        ? input.verificationSteps
        : ['Review the cited file and lines, apply the fix, and run the automated test suite.'],
    source: input.source || 'deterministic',
  };
}

/**
 * Assign sequential stable IDs per category prefix and sort findings by severity & impact.
 * @param {Array<object>} findings
 */
export function classifyAndSortFindings(findings) {
  const prefixByCat = {
    'Code Quality': 'QUAL',
    'Architecture Risk': 'ARCH',
    Security: 'SEC',
    Performance: 'PERF',
    Maintainability: 'MAINT',
  };

  const sorted = [...findings].sort((a, b) => {
    const sDiff = (SEVERITY_RANK[a.severity] ?? 99) - (SEVERITY_RANK[b.severity] ?? 99);
    if (sDiff !== 0) return sDiff;
    const cDiff = (CLASSIFICATION_RANK[a.classification] ?? 99) - (CLASSIFICATION_RANK[b.classification] ?? 99);
    if (cDiff !== 0) return cDiff;
    const confDiff = (CONFIDENCE_RANK[a.confidence] ?? 99) - (CONFIDENCE_RANK[b.confidence] ?? 99);
    if (confDiff !== 0) return confDiff;
    return a.title.localeCompare(b.title);
  });

  const counters = {};
  return sorted.map((f) => {
    const prefix = prefixByCat[f.category] || 'FIND';
    counters[prefix] = (counters[prefix] || 0) + 1;
    const seqId = `${prefix}-${String(counters[prefix]).padStart(3, '0')}`;
    return { ...f, id: f.explicitId || seqId };
  });
}
