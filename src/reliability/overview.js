import { CONFIDENCE_METHODOLOGY } from './confidenceScorer.js';

/**
 * Build a transparent Repository-Level Reliability Overview from evaluated findings & traceability checks.
 * Explicitly separates verification counts and states formulas & limitations rather than inventing an unexplained trust index.
 */
export function buildRepositoryReliabilityOverview({
  findings = [],
  traceabilitySummary = null,
  repoCoverageRatio = 1,
} = {}) {
  const totalFindings = findings.length;

  let directlyVerifiedFindings = 0;
  let corroboratedFindings = 0;
  let partiallyVerifiedFindings = 0;
  let inferredFindings = 0;
  let unverifiedFindings = 0;
  let contradictedFindings = 0;
  let hallucinationFlagsCount = 0;

  for (const f of findings) {
    const ca = f.confidenceAssessment;
    const status = ca?.verificationStatus || 'Unverified';
    if (status === 'Directly Verified') directlyVerifiedFindings += 1;
    else if (status === 'Independently Corroborated') corroboratedFindings += 1;
    else if (status === 'Partially Verified') partiallyVerifiedFindings += 1;
    else if (status === 'Inferred') inferredFindings += 1;
    else if (status === 'Contradicted') contradictedFindings += 1;
    else unverifiedFindings += 1;

    hallucinationFlagsCount += ca?.hallucinationSignals?.length || 0;
  }

  const verifiedFindings = directlyVerifiedFindings + corroboratedFindings;
  const validationFailures = traceabilitySummary?.validationFailuresCount ?? 0;

  const verifiedSupportRatio =
    totalFindings > 0 ? Math.round((verifiedFindings / totalFindings) * 1000) / 1000 : null;

  const categoryDistribution = {
    'Strongly Supported': 0,
    'Partially Supported': 0,
    'Inferred Architectural Observation': 0,
    'Unverified Hypothesis': 0,
    'Conflicting Evidence': 0,
    'Insufficient Evidence': 0,
  };
  for (const f of findings) {
    const cat = f.confidenceAssessment?.confidenceCategory;
    if (cat && cat in categoryDistribution) {
      categoryDistribution[cat] += 1;
    }
  }

  return {
    schemaVersion: '1.0.0',
    totalFindings,
    verifiedFindings,
    directlyVerifiedFindings,
    independentlyCorroboratedFindings: corroboratedFindings,
    partiallyVerifiedFindings,
    inferredFindings,
    unverifiedFindings,
    contradictedFindings,
    hallucinationFlagsCount,
    validationFailures,
    evidenceCoverage: Math.round(repoCoverageRatio * 1000) / 1000,
    verifiedSupportRatio,
    confidenceCategories: categoryDistribution,
    methodology: {
      verifiedSupportRatioFormula:
        totalFindings > 0
          ? 'verifiedSupportRatio = (Directly Verified + Independently Corroborated) / totalFindings'
          : 'Null (0 findings reported; ratio not applicable)',
      scoringMethodology: CONFIDENCE_METHODOLOGY,
      limitations: [
        'Verified Support Ratio measures static source-line support only; it is NOT an overall codebase security/correctness guarantee or unexplained AI trust score.',
        'Static verification cannot confirm runtime-only execution paths, dynamic code loading, or unexecuted inputs.',
        'Inferred architectural observations remain capped below direct verification regardless of LLM phrasing.',
      ],
    },
  };
}
