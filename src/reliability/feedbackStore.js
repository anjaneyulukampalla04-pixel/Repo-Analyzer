import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { validateFinding } from '../evidence/validator.js';
import { evaluateFindingConfidence } from './confidenceScorer.js';
import { detectHallucinations } from './hallucinationDetector.js';

export const FEEDBACK_VERDICTS = [
  'correct',
  'incorrect',
  'insufficient_evidence',
  'correction',
  'reverify_requested',
];

/**
 * Developer Feedback Manager for findings & evidence confidence.
 * Crucially: developer feedback is stored as an unverified annotation and MUST NOT be automatically
 * treated as ground truth until deterministic re-verification confirms it against live source files.
 */
export class DeveloperFeedbackStore {
  /**
   * @param {{ storagePath?: string|null }} [options]
   */
  constructor(options = {}) {
    this.storagePath = options.storagePath ? path.resolve(options.storagePath) : null;
    this.records = [];
    if (this.storagePath && fs.existsSync(this.storagePath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.storagePath, 'utf8'));
        if (Array.isArray(raw)) this.records = raw;
      } catch {
        this.records = [];
      }
    }
  }

  _persist() {
    if (!this.storagePath) return;
    fs.mkdirSync(path.dirname(this.storagePath), { recursive: true });
    fs.writeFileSync(this.storagePath, JSON.stringify(this.records, null, 2), 'utf8');
  }

  _addRecord(findingId, verdict, details = {}) {
    if (!findingId) throw new Error('findingId is required for feedback.');
    if (!FEEDBACK_VERDICTS.includes(verdict)) {
      throw new Error(`Unsupported feedback verdict "${verdict}".`);
    }
    const entry = {
      feedbackId: `fb-${crypto.randomBytes(4).toString('hex')}`,
      findingId: String(findingId),
      verdict,
      comment: details.comment ? String(details.comment) : '',
      correction: details.correction || null,
      reviewer: details.reviewer || 'developer',
      submittedAt: new Date().toISOString(),
      // Strictly untrusted until deterministic re-verification runs
      treatedAsGroundTruth: false,
      reverificationStatus: 'pending-reverification',
      reverificationResult: null,
    };
    this.records.push(entry);
    this._persist();
    return entry;
  }

  markCorrect(findingId, details = {}) {
    return this._addRecord(findingId, 'correct', details);
  }

  markIncorrect(findingId, details = {}) {
    return this._addRecord(findingId, 'incorrect', details);
  }

  reportInsufficientEvidence(findingId, details = {}) {
    return this._addRecord(findingId, 'insufficient_evidence', details);
  }

  submitCorrection(findingId, correction, details = {}) {
    return this._addRecord(findingId, 'correction', { ...details, correction });
  }

  requestReverification(findingId, details = {}) {
    return this._addRecord(findingId, 'reverify_requested', details);
  }

  listFeedback(findingId = null) {
    if (!findingId) return [...this.records];
    return this.records.filter((r) => r.findingId === findingId);
  }

  /**
   * Deterministically re-verify a finding after developer feedback (or correction evidence)
   * without blindly trusting user labels as ground truth.
   */
  reverifyFeedbackItem(feedbackId, { finding, rootDir, graph = null, packageJson = null } = {}) {
    const rec = this.records.find((r) => r.feedbackId === feedbackId);
    if (!rec) throw new Error(`Feedback record "${feedbackId}" not found.`);
    if (!finding) throw new Error('Finding object is required for re-verification.');

    const candidateFinding =
      rec.correction?.evidence && Array.isArray(rec.correction.evidence)
        ? { ...finding, evidence: rec.correction.evidence }
        : finding;

    const val = validateFinding(candidateFinding, rootDir, { repoMeta: graph?.repoMeta || null, refresh: true });
    const hall = detectHallucinations({
      finding: val.finding,
      evidenceResults: val.results,
      rootDir,
      graph,
      packageJson,
    });
    const confidenceAssessment = evaluateFindingConfidence({
      finding: val.finding,
      validationResults: val.results,
      hallucinationReport: hall,
      hasContradiction: val.finding.verificationStatus === 'Contradicted',
    });

    const sourceConfirmed =
      confidenceAssessment.verificationStatus === 'Directly Verified' ||
      confidenceAssessment.verificationStatus === 'Independently Corroborated';

    rec.reverificationStatus = sourceConfirmed ? 'verified-against-source' : 'unconfirmed-in-source';
    rec.treatedAsGroundTruth = sourceConfirmed;
    rec.reverificationResult = {
      checkedAt: new Date().toISOString(),
      verificationStatus: confidenceAssessment.verificationStatus,
      confidenceCategory: confidenceAssessment.confidenceCategory,
      confidenceScore: confidenceAssessment.confidenceScore,
      hallucinationCount: hall.signalCount,
      agreesWithFeedbackVerdict:
        rec.verdict === 'correct'
          ? sourceConfirmed
          : rec.verdict === 'incorrect' || rec.verdict === 'insufficient_evidence'
            ? !sourceConfirmed
            : null,
    };
    this._persist();

    return {
      feedback: rec,
      reverifiedFinding: {
        ...val.finding,
        confidenceAssessment,
      },
    };
  }

  summarizeFeedbackMetrics() {
    const total = this.records.length;
    const byVerdict = {};
    for (const v of FEEDBACK_VERDICTS) {
      byVerdict[v] = this.records.filter((r) => r.verdict === v).length;
    }
    const reverified = this.records.filter((r) => r.reverificationStatus !== 'pending-reverification');
    return {
      totalFeedback: total,
      byVerdict,
      reverifiedCount: reverified.length,
      pendingReverificationCount: total - reverified.length,
      groundTruthConfirmedCount: this.records.filter((r) => r.treatedAsGroundTruth).length,
    };
  }
}
