export const EVIDENCE_TYPES = ['Direct', 'Corroborated', 'Inferred', 'Insufficient'];
export const EVIDENCE_STRENGTHS = ['Strong', 'Moderate', 'Weak', 'None'];
export const VERIFICATION_STATUSES = [
  'Validated',
  'Partially Validated',
  'Stale / Source Modified',
  'Contradicted',
  'Insufficient Evidence',
];

/**
 * Count independent valid evidence items (distinct files or non-overlapping spans >= 5 lines apart).
 */
function countIndependentReferences(validItems) {
  const buckets = [];
  for (const item of validItems) {
    const matchesExisting = buckets.some(
      (b) => b.file === item.file && Math.abs((b.startLine || 1) - (item.startLine || 1)) < 5
    );
    if (!matchesExisting) buckets.push(item);
  }
  return buckets.length;
}

/**
 * Classify evidence type, strength, rule-based confidence (no arbitrary percentages),
 * verification status, and explicit limitations for a finding/claim.
 * @param {object} finding
 * @param {{ results: Array<object>, hasContradiction?: boolean }} validation
 */
export function classifyFindingEvidence(finding, validation) {
  const results = validation?.results || [];
  const validResults = results.filter((r) => r.valid);
  const partialResults = results.filter((r) => r.fileExists && r.lineValid && !r.valid && !r.stale);
  const staleResults = results.filter((r) => r.stale);
  const invalidResults = results.filter((r) => !r.fileExists || !r.lineValid || (!r.valid && !r.stale));
  const independentCount = countIndependentReferences(validResults.map((r) => r.evidence));

  let verificationStatus = 'Validated';
  if (validation?.hasContradiction) {
    verificationStatus = 'Contradicted';
  } else if (staleResults.length > 0 && validResults.length === 0) {
    verificationStatus = 'Stale / Source Modified';
  } else if (validResults.length === 0) {
    verificationStatus = 'Insufficient Evidence';
  } else if (invalidResults.length > 0 || staleResults.length > 0 || partialResults.length > 0) {
    verificationStatus = 'Partially Validated';
  }

  let evidenceType = 'Insufficient';
  let evidenceStrength = 'None';
  let confidence = 'Low';
  const limitations = [];

  const isHeuristicOrRec =
    finding.classification === 'Potential Risk' ||
    finding.classification === 'Architectural Recommendation' ||
    finding.source === 'ai-contextual' ||
    results.every((r) => r.evidence?.evidenceType === 'Inferred');

  if (verificationStatus === 'Contradicted') {
    evidenceType = 'Insufficient';
    evidenceStrength = 'Weak';
    confidence = 'Low';
    limitations.push('Contradicts another verified finding or repository fact; manual engineering review required.');
  } else if (validResults.length === 0) {
    evidenceType = 'Insufficient';
    evidenceStrength = 'None';
    confidence = 'Low';
    if (staleResults.length > 0) {
      limitations.push('Referenced source file was modified after evidence collection; re-validation required.');
    } else {
      limitations.push('No valid source reference verified on disk (missing file, out-of-range lines, or mismatched code).');
    }
  } else if (isHeuristicOrRec) {
    evidenceType = 'Inferred';
    evidenceStrength = independentCount >= 2 ? 'Moderate' : 'Weak';
    confidence = independentCount >= 2 ? 'Medium' : finding.confidence === 'High' ? 'Medium' : finding.confidence || 'Low';
    limitations.push('Derived from static heuristics or architectural inference; runtime behavior not executed.');
  } else if (independentCount >= 2) {
    evidenceType = 'Corroborated';
    evidenceStrength = 'Strong';
    confidence = 'High';
  } else {
    evidenceType = 'Direct';
    evidenceStrength = verificationStatus === 'Validated' ? 'Strong' : 'Moderate';
    confidence = verificationStatus === 'Validated' ? 'High' : 'Medium';
  }

  if (verificationStatus === 'Partially Validated') {
    limitations.push('One or more supporting references could not be fully corroborated.');
  }
  if (limitations.length === 0) {
    limitations.push('Verified against static source lines on disk; dynamic runtime paths not executed.');
  }

  return {
    evidenceType,
    evidenceStrength,
    confidence,
    verificationStatus,
    limitations,
  };
}
