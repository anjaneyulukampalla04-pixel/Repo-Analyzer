export const CONFIDENCE_CATEGORIES = [
  'Strongly Supported',
  'Partially Supported',
  'Inferred Architectural Observation',
  'Unverified Hypothesis',
  'Conflicting Evidence',
  'Insufficient Evidence',
];

export const RELIABILITY_VERIFICATION_STATUSES = [
  'Directly Verified',
  'Independently Corroborated',
  'Partially Verified',
  'Inferred',
  'Unverified',
  'Contradicted',
];

export const CONFIDENCE_METHODOLOGY = {
  version: '1.0.0',
  weightsWithoutRag: {
    evidenceQuality: 0.44,
    evidenceCoverage: 0.28,
    evidenceConsistency: 0.28,
  },
  weightsWithRag: {
    evidenceQuality: 0.40,
    evidenceCoverage: 0.25,
    evidenceConsistency: 0.25,
    retrievalQuality: 0.10,
  },
  penalties: {
    invalidReference: 0.15,
    staleReference: 0.10,
    hallucinationSignal: 0.20,
    contradictionHardCap: 0.25,
    inferredMaxScore: 0.74,
  },
  insufficientEvidenceRule:
    'If zero source references verify on disk (or hallucination checks refute all references), confidenceScore is explicitly null (suppressed) instead of inventing a percentage.',
  llmTrustRule:
    'LLM self-reported confidence is never used as evidence or ground truth; confidence reflects repository source support only.',
  severityOrthogonalityRule:
    'Confidence (evidence support) and Severity (potential risk/impact) are strictly independent dimensions.',
};

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function clamp01(n) {
  return Math.max(0, Math.min(1, n));
}

function countIndependentValidRefs(validResults) {
  const buckets = [];
  for (const r of validResults) {
    const ev = r.evidence || {};
    const dup = buckets.some((b) => b.file === ev.file && Math.abs((b.startLine || 1) - (ev.startLine || 1)) < 5);
    if (!dup) buckets.push(ev);
  }
  return buckets.length;
}

function scoreSingleEvidenceItem(r) {
  if (!r || !r.fileExists) return 0;
  let s = 0.30; // file exists on disk within repository root
  if (r.lineValid) s += 0.20;
  if (r.contentMatch !== false) s += 0.30;
  const ev = r.evidence || {};
  const specificSpan = (ev.endLine && ev.endLine > (ev.startLine || 1)) || Boolean(ev.symbol) || Boolean(ev.snippet && ev.snippet.trim().length >= 8);
  if (specificSpan) s += 0.10;
  if (!r.stale) s += 0.10;
  return clamp01(s);
}

/**
 * Evaluate evidence-based confidence for a single finding, claim, or AI answer.
 * Completely independent from severity; suppresses numeric score (`null`) when evidence is insufficient.
 */
export function evaluateFindingConfidence({
  finding = {},
  validationResults = [],
  hallucinationReport = null,
  hasContradiction = false,
  contradictions = [],
  repoCoverageRatio = 1,
  ragDiagnostics = null,
  consistencyIssues = [],
} = {}) {
  const results = Array.isArray(validationResults) ? validationResults : [];
  const hallucinations = hallucinationReport?.signals || [];
  const validResults = results.filter((r) => r.valid);
  const partialResults = results.filter((r) => r.fileExists && r.lineValid && !r.valid && !r.stale);
  const staleResults = results.filter((r) => r.stale);
  const invalidResults = results.filter((r) => !r.valid);

  const supportingObservations = [];
  const contradictoryObservations = [];
  const missingInformation = [];

  for (const r of validResults) {
    const span =
      r.evidence?.endLine && r.evidence.endLine !== r.evidence.startLine
        ? `${r.evidence.startLine}-${r.evidence.endLine}`
        : `${r.evidence?.startLine || r.evidence?.line || 1}`;
    supportingObservations.push(
      `Verified ${r.evidence?.file}:${span}${r.evidence?.symbol ? ` [${r.evidence.symbol}]` : ''}`
    );
  }
  if (staleResults.length > 0) {
    missingInformation.push(`${staleResults.length} source reference(s) are stale after file modification.`);
  }
  if (partialResults.length > 0 || invalidResults.length > staleResults.length) {
    missingInformation.push(`${invalidResults.length} reference(s) failed full file/line/snippet validation.`);
  }
  if (validResults.length === 0) {
    missingInformation.push('No verified on-disk source reference confirms this claim.');
  }
  if (repoCoverageRatio < 1) {
    missingInformation.push(`Based on partial repository scan coverage (${Math.round(repoCoverageRatio * 100)}%).`);
  }

  for (const c of contradictions) {
    contradictoryObservations.push(c.description || String(c));
  }
  for (const h of hallucinations) {
    contradictoryObservations.push(`[Hallucination Check: ${h.type}] ${h.detail}`);
  }
  for (const ci of consistencyIssues) {
    contradictoryObservations.push(`[Consistency: ${ci.type}] ${ci.description}`);
  }

  const isInferredClaim =
    finding.classification === 'Potential Risk' ||
    finding.classification === 'Architectural Recommendation' ||
    finding.source === 'ai-contextual' ||
    (results.length > 0 && results.every((r) => r.evidence?.evidenceType === 'Inferred'));

  // Dimension A: Evidence Quality (Q)
  const itemScores = results.map(scoreSingleEvidenceItem);
  const evidenceQuality = itemScores.length > 0 ? round3(itemScores.reduce((a, b) => a + b, 0) / itemScores.length) : 0;

  // Dimension B: Evidence Coverage (C)
  const affectedFiles = Array.isArray(finding.affectedFiles) && finding.affectedFiles.length > 0
    ? finding.affectedFiles
    : Array.from(new Set(results.map((r) => r.evidence?.file).filter((f) => f && f !== 'unknown')));
  const verifiedFiles = new Set(validResults.map((r) => r.evidence?.file).filter(Boolean));
  const fileCoverageRatio = affectedFiles.length > 0
    ? clamp01(affectedFiles.filter((af) => verifiedFiles.has(af)).length / affectedFiles.length)
    : validResults.length > 0 ? 1 : 0;
  const independentCount = countIndependentValidRefs(validResults);
  const breadthFactor = independentCount >= 2 ? 1.0 : independentCount === 1 ? 0.65 : 0;
  const scanFactor = clamp01(0.5 + 0.5 * repoCoverageRatio);
  const evidenceCoverage = round3(clamp01((0.6 * fileCoverageRatio + 0.4 * breadthFactor) * scanFactor));

  // Distinguish additional hallucinations (fabricated symbols, deps, inverted edges, unsupported tech)
  // from basic invalid evidence items already counted in missingPenalty/Q/C so one missing file is not double-penalized.
  const duplicateEvidenceHallTypes = new Set(['nonexistent-file-reference', 'invalid-line-reference', 'incorrect-symbol-or-snippet']);
  const extraHallucinations = hallucinations.filter((h) => !duplicateEvidenceHallTypes.has(h.type));

  // Dimension C: Evidence Consistency (K)
  let consistencyRaw = 1.0;
  if (invalidResults.length > 0) consistencyRaw -= Math.min(0.4, 0.2 * invalidResults.length);
  if (extraHallucinations.length > 0) consistencyRaw -= Math.min(0.5, 0.25 * extraHallucinations.length);
  if (consistencyIssues.length > 0) consistencyRaw -= Math.min(0.4, 0.2 * consistencyIssues.length);
  if (hasContradiction || contradictions.length > 0) consistencyRaw = Math.min(consistencyRaw, 0.15);
  const evidenceConsistency = round3(clamp01(consistencyRaw));

  // Dimension D: Retrieval Quality (R) — only evaluated when RAG diagnostics were supplied
  const hasRag = Boolean(ragDiagnostics && typeof ragDiagnostics === 'object');
  let retrievalQuality = null;
  if (hasRag) {
    const retrievedCount = Number(ragDiagnostics.retrievedCount ?? ragDiagnostics.chunksRetrieved ?? 0);
    const matchingCited = Number(ragDiagnostics.verifiedOverlapCount ?? validResults.length);
    const contextExpanded = Boolean(ragDiagnostics.contextExpanded);
    const baseR = retrievedCount > 0 ? clamp01(0.4 * Math.min(1, matchingCited / Math.max(1, retrievedCount)) + 0.4 + (contextExpanded ? 0.2 : 0)) : 0;
    retrievalQuality = round3(baseR);
  }

  // Verification Status (E)
  let verificationStatus;
  if (hasContradiction || contradictions.length > 0) {
    verificationStatus = 'Contradicted';
  } else if (validResults.length === 0) {
    verificationStatus = 'Unverified';
  } else if (invalidResults.length > 0 || hallucinations.length > 0 || consistencyIssues.length > 0) {
    verificationStatus = 'Partially Verified';
  } else if (isInferredClaim) {
    verificationStatus = 'Inferred';
  } else if (independentCount >= 2) {
    verificationStatus = 'Independently Corroborated';
  } else {
    verificationStatus = 'Directly Verified';
  }

  // Suppression Check: Insufficient Evidence must NOT manufacture a confidence score
  let confidenceScore = null;
  let confidenceCategory;
  let confidenceLabel;

  if (validResults.length === 0 && verificationStatus !== 'Contradicted') {
    confidenceScore = null;
    confidenceCategory = results.length === 0 ? 'Insufficient Evidence' : 'Unverified Hypothesis';
    confidenceLabel = 'Insufficient Evidence';
  } else {
    const w = hasRag ? CONFIDENCE_METHODOLOGY.weightsWithRag : CONFIDENCE_METHODOLOGY.weightsWithoutRag;
    let score =
      w.evidenceQuality * evidenceQuality +
      w.evidenceCoverage * evidenceCoverage +
      w.evidenceConsistency * evidenceConsistency +
      (hasRag ? w.retrievalQuality * retrievalQuality : 0);

    const invalidOnlyCount = invalidResults.filter((r) => !r.stale).length;
    const missingPenalty = Math.min(0.35, 0.15 * invalidOnlyCount + 0.10 * staleResults.length);
    const hallucinationPenalty = Math.min(0.40, 0.20 * extraHallucinations.length);
    score = clamp01(score - missingPenalty - hallucinationPenalty);

    if (verificationStatus === 'Contradicted') {
      score = Math.min(score, CONFIDENCE_METHODOLOGY.penalties.contradictionHardCap);
      confidenceCategory = 'Conflicting Evidence';
      confidenceLabel = 'Low';
    } else if (verificationStatus === 'Inferred') {
      score = Math.min(score, CONFIDENCE_METHODOLOGY.penalties.inferredMaxScore);
      confidenceCategory = 'Inferred Architectural Observation';
      confidenceLabel = score >= 0.60 ? 'Medium' : 'Low';
    } else if (verificationStatus === 'Partially Verified' || hallucinations.length > 0 || staleResults.length > 0) {
      confidenceCategory = score >= 0.45 ? 'Partially Supported' : 'Unverified Hypothesis';
      confidenceLabel = score >= 0.60 ? 'Medium' : 'Low';
    } else if (score >= 0.80) {
      confidenceCategory = 'Strongly Supported';
      confidenceLabel = 'High';
    } else if (score >= 0.50) {
      confidenceCategory = 'Partially Supported';
      confidenceLabel = 'Medium';
    } else {
      confidenceCategory = 'Unverified Hypothesis';
      confidenceLabel = 'Low';
    }

    confidenceScore = round3(score);
  }

  const evidenceQualityLabel =
    validResults.length === 0 ? 'None' : evidenceQuality >= 0.85 ? 'Strong' : evidenceQuality >= 0.6 ? 'Moderate' : 'Weak';

  const recommendedVerificationSteps = Array.isArray(finding.verificationSteps) && finding.verificationSteps.length > 0
    ? [...finding.verificationSteps]
    : [];
  if (validResults.length === 0) {
    recommendedVerificationSteps.unshift('Locate exact file and line range in source before acting on this claim.');
  }
  if (hallucinations.length > 0) {
    recommendedVerificationSteps.unshift(`Resolve flagged hallucination check(s): ${hallucinations.map((h) => h.target).join(', ')}.`);
  }
  if (verificationStatus === 'Contradicted') {
    recommendedVerificationSteps.unshift('Reconcile conflicting claims directly against source code and dependency graph.');
  }

  return {
    findingId: finding.id || finding.explicitId || 'FIND-000',
    description: finding.description || finding.title || '',
    severity: finding.severity || 'Medium',
    confidenceScore,
    confidenceLabel,
    confidenceCategory,
    verificationStatus,
    evidenceQuality: evidenceQualityLabel,
    dimensions: {
      evidenceQuality,
      evidenceCoverage,
      evidenceConsistency,
      retrievalQuality,
    },
    evidenceReferences: (finding.evidence || []).map((ev) => ({
      file: ev.file,
      startLine: ev.startLine || ev.line || 1,
      endLine: ev.endLine || ev.line || 1,
      symbol: ev.symbol || null,
      sourceLink: ev.sourceLink || null,
    })),
    supportingObservations,
    contradictoryObservations,
    missingInformation,
    hallucinationSignals: hallucinations,
    recommendedVerificationSteps,
    methodologyVersion: CONFIDENCE_METHODOLOGY.version,
  };
}
