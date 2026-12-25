import { validateFinding } from '../evidence/validator.js';
import { detectContradictions } from '../evidence/crossValidator.js';
import { evaluateFindingConfidence } from './confidenceScorer.js';
import { detectHallucinations } from './hallucinationDetector.js';

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

/**
 * Evaluate confidence calibration, hallucination detection, precision, and unsupported-claim rates
 * against a manually reviewed benchmark dataset containing labeled findings/claims.
 *
 * Each dataset item must contain:
 * - `id`: unique case ID
 * - `labelCategory`: 'correct' | 'incorrect' | 'partially_supported' | 'contradictory' | 'missing_references' | 'valid_inference' | 'unsupported_ai_claim'
 * - `groundTruthSupported`: boolean (whether the claim actually holds in source)
 * - `expectedVerificationStatus`: string | string[]
 * - `finding`: finding object conforming to createFinding / raw finding shape
 * - `proposedDependencies` / `claimedTechnologies`: optional hallucination inputs
 * - `ragDiagnostics`: optional retrieval quality context
 *
 * @param {Array<object>} dataset
 * @param {{ rootDir: string, graph?: object|null, packageJson?: object|null, files?: Array<object>|null, repoCoverageRatio?: number }} repoContext
 */
export function evaluateConfidenceBenchmark(dataset = [], repoContext = {}) {
  const { rootDir, graph = null, packageJson = null, files = null, repoCoverageRatio = 1 } = repoContext;
  const rawFindings = dataset.map((d) => ({ ...d.finding, id: d.finding?.id || d.id }));
  const { contradictions, contradictedIndices } = detectContradictions(rawFindings, graph);

  const fileCache = new Map();
  const caseResults = [];

  for (let i = 0; i < dataset.length; i++) {
    const item = dataset[i];
    const f = rawFindings[i];
    const itemContradictions = contradictions.filter(
      (c) => c.findingId === f.id || (Array.isArray(c.findingIds) && c.findingIds.includes(f.id))
    );
    const val = validateFinding(f, rootDir, {
      fileCache,
      repoMeta: graph?.repoMeta || null,
      hasContradiction: contradictedIndices.has(i),
    });
    const hall = detectHallucinations({
      finding: val.finding,
      evidenceResults: val.results,
      rootDir,
      graph,
      packageJson,
      files,
      proposedDependencies: item.proposedDependencies,
      claimedTechnologies: item.claimedTechnologies,
    });
    const assessment = evaluateFindingConfidence({
      finding: val.finding,
      validationResults: val.results,
      hallucinationReport: hall,
      hasContradiction: contradictedIndices.has(i),
      contradictions: itemContradictions,
      repoCoverageRatio: item.repoCoverageRatio ?? repoCoverageRatio,
      ragDiagnostics: item.ragDiagnostics || null,
    });

    const expectedStatuses = Array.isArray(item.expectedVerificationStatus)
      ? item.expectedVerificationStatus
      : [item.expectedVerificationStatus];
    const verificationMatched = expectedStatuses.includes(assessment.verificationStatus);

    const predictedSupported =
      assessment.verificationStatus === 'Directly Verified' ||
      assessment.verificationStatus === 'Independently Corroborated' ||
      assessment.verificationStatus === 'Inferred';
    const evidenceValid = val.results.some((r) => r.valid) && hall.signalCount === 0;

    caseResults.push({
      id: item.id,
      labelCategory: item.labelCategory,
      groundTruthSupported: Boolean(item.groundTruthSupported),
      predictedSupported,
      evidenceValid,
      verificationStatus: assessment.verificationStatus,
      expectedVerificationStatus: expectedStatuses,
      verificationMatched,
      confidenceCategory: assessment.confidenceCategory,
      confidenceScore: assessment.confidenceScore,
      hallucinationSignals: hall.signals.map((s) => s.type),
    });
  }

  const total = caseResults.length;
  const truePositives = caseResults.filter((c) => c.predictedSupported && c.groundTruthSupported).length;
  const falsePositives = caseResults.filter((c) => c.predictedSupported && !c.groundTruthSupported).length;
  const negatives = caseResults.filter((c) => !c.groundTruthSupported).length;
  const unsupportedPredicted = caseResults.filter(
    (c) =>
      c.verificationStatus === 'Unverified' ||
      c.confidenceCategory === 'Insufficient Evidence' ||
      c.confidenceCategory === 'Unverified Hypothesis'
  ).length;

  const evidenceValidity =
    total > 0 ? round3(caseResults.filter((c) => c.evidenceValid === c.groundTruthSupported).length / total) : 0;
  const findingPrecision =
    truePositives + falsePositives > 0 ? round3(truePositives / (truePositives + falsePositives)) : 1;
  const verificationAccuracy =
    total > 0 ? round3(caseResults.filter((c) => c.verificationMatched).length / total) : 0;
  const falsePositiveRate = negatives > 0 ? round3(falsePositives / negatives) : 0;
  const unsupportedClaimRate = total > 0 ? round3(unsupportedPredicted / total) : 0;

  // Measure calibration strictly on cases where numerical confidence was emitted (non-null)
  const scoredCases = caseResults.filter((c) => typeof c.confidenceScore === 'number');
  const brierScore =
    scoredCases.length > 0
      ? round3(
          scoredCases.reduce((sum, c) => {
            const y = c.groundTruthSupported ? 1 : 0;
            return sum + (c.confidenceScore - y) ** 2;
          }, 0) / scoredCases.length
        )
      : null;

  // 4-bin Expected Calibration Error (ECE)
  const bins = [
    { label: '0.00-0.25', min: 0, max: 0.25, items: [] },
    { label: '0.25-0.50', min: 0.25, max: 0.5, items: [] },
    { label: '0.50-0.75', min: 0.5, max: 0.75, items: [] },
    { label: '0.75-1.00', min: 0.75, max: 1.01, items: [] },
  ];
  for (const c of scoredCases) {
    const b = bins.find((bin) => c.confidenceScore >= bin.min && c.confidenceScore < bin.max) || bins[bins.length - 1];
    b.items.push(c);
  }
  let ece = 0;
  const calibrationBins = bins.map((b) => {
    if (b.items.length === 0) {
      return { range: b.label, count: 0, meanConfidence: null, observedAccuracy: null };
    }
    const meanConf = b.items.reduce((s, x) => s + x.confidenceScore, 0) / b.items.length;
    const obsAcc = b.items.filter((x) => x.groundTruthSupported).length / b.items.length;
    ece += (b.items.length / scoredCases.length) * Math.abs(obsAcc - meanConf);
    return {
      range: b.label,
      count: b.items.length,
      meanConfidence: round3(meanConf),
      observedAccuracy: round3(obsAcc),
    };
  });

  const expectedCalibrationError = scoredCases.length > 0 ? round3(ece) : null;
  const calibrationMeasured = scoredCases.length >= 4 && expectedCalibrationError !== null;
  const isWellCalibrated = Boolean(calibrationMeasured && expectedCalibrationError <= 0.2);

  return {
    schemaVersion: '1.0.0',
    evaluatedAt: new Date().toISOString(),
    datasetSize: total,
    scoredCasesCount: scoredCases.length,
    suppressedCasesCount: total - scoredCases.length,
    metrics: {
      evidenceValidity,
      findingPrecision,
      verificationAccuracy,
      falsePositiveRate,
      unsupportedClaimRate,
    },
    calibration: {
      measured: calibrationMeasured,
      wellCalibrated: isWellCalibrated,
      brierScore,
      expectedCalibrationError,
      bins: calibrationBins,
      disclaimer: calibrationMeasured
        ? `Calibration measured across ${scoredCases.length} scored cases (ECE=${expectedCalibrationError}, Brier=${brierScore}).`
        : 'Insufficient scored examples to claim measured calibration.',
    },
    cases: caseResults,
  };
}
