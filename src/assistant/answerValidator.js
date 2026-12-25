import { validateEvidenceItem } from '../evidence/validator.js';
import { classifyFindingEvidence } from '../evidence/classifier.js';
import { buildSourceLink } from '../evidence/collector.js';
import { redactSecrets } from '../quality/classifier.js';
import { evaluateFindingConfidence } from '../reliability/confidenceScorer.js';
import { detectHallucinations } from '../reliability/hallucinationDetector.js';

/**
 * Extract explicit file-path citations from generated LLM text (e.g. `src/app.js` or `src/app.js:12`)
 * so hallucinated paths in external LLM outputs are caught and validated.
 */
function extractMentionedFileCitations(text) {
  const refs = [];
  const regex = /\b([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\.(?:js|mjs|cjs|jsx|ts|tsx|py|go|java|rb|rs|vue|svelte|json|md))(?::(\d+)(?:-(\d+))?)?\b/g;
  for (const m of String(text || '').matchAll(regex)) {
    const startLine = m[2] ? Number(m[2]) : 1;
    const endLine = m[3] ? Number(m[3]) : startLine;
    refs.push({
      file: m[1],
      line: startLine,
      startLine,
      endLine,
      rule: 'llm-text-citation',
    });
  }
  return refs;
}

/**
 * Validate every source reference attached to or mentioned in an assistant response
 * against live repository files using Phase 1's evidence validator.
 */
export function validateAssistantAnswer({
  rawAnswer,
  context,
  rootDir,
  repoMeta = null,
  graph = null,
  ragDiagnostics = null,
}) {
  const fileCache = new Map();
  const candidates = [...(rawAnswer.proposedCitations || [])];

  // Also check file paths mentioned directly inside LLM response text
  const textRefs = extractMentionedFileCitations(rawAnswer.text);
  const existingKeys = new Set(candidates.map((c) => `${c.file}:${c.startLine || c.line || 1}`));
  for (const tr of textRefs) {
    const key = `${tr.file}:${tr.startLine}`;
    if (!existingKeys.has(key)) {
      existingKeys.add(key);
      candidates.push(tr);
    }
  }

  const validatedRefs = [];
  const seenValidKeys = new Set();
  const invalidRefs = [];

  for (const ref of candidates) {
    const check = rootDir ? validateEvidenceItem(ref, rootDir, { fileCache, repoMeta }) : { valid: Boolean(ref.file), evidence: ref, reason: 'No rootDir' };
    if (check.valid) {
      const sLine = check.evidence.startLine || check.evidence.line || 1;
      const eLine = check.evidence.endLine || sLine;
      const refKey = `${check.evidence.file}:${sLine}-${eLine}`;
      if (seenValidKeys.has(refKey)) continue;
      seenValidKeys.add(refKey);
      validatedRefs.push({
        file: check.evidence.file,
        startLine: sLine,
        endLine: eLine,
        symbol: check.evidence.symbol || null,
        snippet: redactSecrets(check.evidence.snippet || ''),
        sourceLink: check.evidence.sourceLink || buildSourceLink(check.evidence.file, sLine, eLine, repoMeta),
      });
    } else {
      invalidRefs.push({
        file: ref.file,
        line: ref.startLine || ref.line || 1,
        reason: check.reason,
      });
    }
  }

  const validationResults = [
    ...validatedRefs.map((v) => ({ valid: true, fileExists: true, lineValid: true, stale: false, evidence: v })),
    ...invalidRefs.map((inv) => ({ valid: false, fileExists: false, lineValid: false, stale: false, evidence: inv })),
  ];

  const classification = classifyFindingEvidence(
    { classification: rawAnswer.insufficientEvidence ? 'Potential Risk' : 'Confirmed Issue', confidence: 'High' },
    { results: validationResults }
  );

  const hallucinationReport = detectHallucinations({
    text: rawAnswer.text || '',
    evidenceResults: validationResults,
    rootDir,
    graph,
  });

  const confidenceAssessment = evaluateFindingConfidence({
    finding: {
      id: 'ANS',
      description: rawAnswer.text || '',
      severity: 'Informational',
      classification: rawAnswer.insufficientEvidence ? 'Potential Risk' : 'Confirmed Issue',
      affectedFiles: Array.from(new Set(validatedRefs.map((r) => r.file))),
      evidence: validatedRefs,
    },
    validationResults,
    hallucinationReport,
    ragDiagnostics: ragDiagnostics
      ? {
          retrievedCount: ragDiagnostics.retrievedCount ?? ragDiagnostics.resultCount ?? 0,
          verifiedOverlapCount: validatedRefs.length,
          contextExpanded: Boolean(ragDiagnostics.expandedCount || ragDiagnostics.contextExpanded),
        }
      : null,
  });

  const limitations = [];
  if (rawAnswer.insufficientEvidence || validatedRefs.length === 0) {
    limitations.push('Insufficient verified source evidence in repository for this query.');
  }
  if (invalidRefs.length > 0) {
    limitations.push(
      `Rejected/flagged ${invalidRefs.length} unverified reference(s): ${invalidRefs.map((r) => `${r.file} (${r.reason})`).join('; ')}`
    );
  }
  if (hallucinationReport.signalCount > 0) {
    limitations.push(
      `Hallucination detector flagged ${hallucinationReport.signalCount} unsupported item(s): ${hallucinationReport.signals.map((s) => `${s.type}:${s.target}`).join(', ')}`
    );
  }
  if ((context.injectionWarnings || []).length > 0) {
    limitations.push('Prompt-injection directives detected in repository content were neutralized.');
  }

  return {
    answer: redactSecrets(rawAnswer.text || ''),
    sourceReferences: validatedRefs,
    rejectedReferences: invalidRefs,
    moduleContext: (context.matchedModules || []).map((m) => ({
      id: m.id,
      label: m.label,
      kind: m.kind,
      layer: m.layer,
    })),
    importantDependencies: [
      ...(context.directDependencies || []).slice(0, 8).map((e) => ({ source: e.source, target: e.target, direction: 'outgoing', confidence: e.confidence })),
      ...(context.dependentModules || []).slice(0, 8).map((e) => ({ source: e.source, target: e.target, direction: 'incoming', confidence: e.confidence })),
    ],
    evidenceType: validatedRefs.length === 0 ? 'Insufficient' : classification.evidenceType,
    verificationStatus:
      invalidRefs.length > 0 && validatedRefs.length === 0
        ? 'Insufficient Evidence'
        : invalidRefs.length > 0 || hallucinationReport.signalCount > 0
          ? 'Partially Validated'
          : validatedRefs.length > 0
            ? 'Validated'
            : 'Insufficient Evidence',
    confidence: validatedRefs.length === 0 ? 'Low' : classification.confidence,
    confidenceAssessment,
    hallucinationReport,
    limitations,
    securityWarnings: context.injectionWarnings || [],
  };
}
