import { validateEvidenceItem, validateFinding } from './validator.js';
import { evaluateFindingConfidence, CONFIDENCE_METHODOLOGY } from '../reliability/confidenceScorer.js';
import { detectHallucinations } from '../reliability/hallucinationDetector.js';
import { buildRepositoryReliabilityOverview } from '../reliability/overview.js';

/**
 * Detect contradictory claims across deterministic repository facts and findings.
 * @param {Array<object>} findings
 * @param {object|null} graph
 */
export function detectContradictions(findings, graph) {
  const contradictions = [];
  const contradictedIndices = new Set();

  const cycleCount = graph?.cycles?.length || 0;
  const hasTests = (graph?.summary?.testFileCount ?? null) !== null ? graph.summary.testFileCount > 0 : null;

  for (let i = 0; i < findings.length; i++) {
    const f = findings[i];
    const text = `${f.title} ${f.description}`.toLowerCase();

    // 1. Contradiction against verified cycle graph facts
    if (cycleCount > 0 && /\bno circular dependenc|\bacyclic\b|\bzero cycles\b/.test(text)) {
      contradictedIndices.add(i);
      contradictions.push({
        type: 'graph-fact-contradiction',
        findingId: f.id,
        description: `Claim "${f.title}" asserts no circular dependencies, but Tarjan SCC detected ${cycleCount} cycle(s).`,
      });
    }
    if (cycleCount === 0 && /\bcircular dependenc/.test(text) && f.source === 'ai-contextual') {
      contradictedIndices.add(i);
      contradictions.push({
        type: 'graph-fact-contradiction',
        findingId: f.id,
        description: `AI claim "${f.title}" asserts circular dependencies, but graph analysis found 0 cycles.`,
      });
    }

    if (hasTests === true && /\bno automated test|\bzero tests\b/.test(text) && f.source === 'ai-contextual') {
      contradictedIndices.add(i);
      contradictions.push({
        type: 'repo-fact-contradiction',
        findingId: f.id,
        description: `Claim "${f.title}" asserts missing tests, contradicting scanned test files.`,
      });
    }

    // 2. Pairwise opposing claims on the same file
    for (let j = i + 1; j < findings.length; j++) {
      const g = findings[j];
      const sharedFiles = (f.affectedFiles || []).filter((af) => (g.affectedFiles || []).includes(af));
      if (sharedFiles.length === 0) continue;

      const textG = `${g.title} ${g.description}`.toLowerCase();
      const oppositePairs = [
        [/\bno (?:sql injection|vulnerabilit|security issue|issues)\b/, /\b(?:sql injection|hardcoded|insecure|vulnerable)\b/],
        [/\bwell[- ]separated\b|\bclean layering\b/, /\blayer (?:inversion|bypass)\b|\bpoor separation\b/],
        [/\blow coupling\b|\bloosely coupled\b/, /\bhigh (?:module )?coupling\b|\bhighly coupled\b/],
      ];

      for (const [posRe, negRe] of oppositePairs) {
        if ((posRe.test(text) && negRe.test(textG)) || (posRe.test(textG) && negRe.test(text))) {
          contradictedIndices.add(i);
          contradictedIndices.add(j);
          contradictions.push({
            type: 'pairwise-contradiction',
            findingIds: [f.id, g.id],
            sharedFiles,
            description: `Findings "${f.title}" and "${g.title}" make conflicting claims about ${sharedFiles.join(', ')}.`,
          });
        }
      }
    }
  }

  return { contradictions, contradictedIndices };
}

/**
 * Cross-validate findings, architecture graph dependencies, and data flows against disk.
 * @param {{
 *   rootDir: string,
 *   graph?: object|null,
 *   findings?: Array<object>,
 *   repoMeta?: object|null,
 *   refresh?: boolean
 * }} input
 */
export function crossValidateRepository(input) {
  const fileCache = new Map();
  const rootDir = input.rootDir;
  const graph = input.graph || null;
  const rawFindings = input.findings || [];

  const { contradictions, contradictedIndices } = detectContradictions(rawFindings, graph);

  // 1. Validate every finding without dropping uncertain/invalid ones
  const validatedFindings = [];
  let unsupportedClaimsCount = 0;
  let validationFailuresCount = 0;
  let staleReferencesCount = 0;

  for (let i = 0; i < rawFindings.length; i++) {
    const res = validateFinding(rawFindings[i], rootDir, {
      fileCache,
      refresh: Boolean(input.refresh),
      repoMeta: input.repoMeta,
      hasContradiction: contradictedIndices.has(i),
    });

    const itemContradictions = contradictions.filter(
      (c) =>
        c.findingId === res.finding.id ||
        (Array.isArray(c.findingIds) && c.findingIds.includes(res.finding.id))
    );
    const hall = detectHallucinations({
      finding: res.finding,
      evidenceResults: res.results,
      rootDir,
      graph,
      packageJson: input.packageJson || null,
      files: input.files || null,
    });
    const confidenceAssessment = evaluateFindingConfidence({
      finding: res.finding,
      validationResults: res.results,
      hallucinationReport: hall,
      hasContradiction: contradictedIndices.has(i),
      contradictions: itemContradictions,
      repoCoverageRatio: input.repoCoverageRatio ?? 1,
      ragDiagnostics: input.ragDiagnostics || null,
    });

    const enrichedFinding = {
      ...res.finding,
      confidenceScore: confidenceAssessment.confidenceScore,
      confidenceCategory: confidenceAssessment.confidenceCategory,
      hallucinationSignals: hall.signals,
      confidenceAssessment,
    };

    validatedFindings.push(enrichedFinding);

    if (enrichedFinding.evidenceType === 'Insufficient' || enrichedFinding.verificationStatus === 'Insufficient Evidence') {
      unsupportedClaimsCount += 1;
    }
    for (const r of res.results) {
      if (!r.valid) validationFailuresCount += 1;
      if (r.stale) staleReferencesCount += 1;
    }
  }

  // 2. Check graph node/edge/dataflow consistency
  const dependencyConsistencyIssues = [];
  if (graph) {
    const nodeIds = new Set(graph.nodes.map((n) => n.id));
    for (const node of graph.nodes) {
      if (!node.external) {
        for (const ev of node.evidence || []) {
          const r = validateEvidenceItem(ev, rootDir, { fileCache, refresh: Boolean(input.refresh), repoMeta: input.repoMeta });
          if (!r.valid) {
            validationFailuresCount += 1;
            dependencyConsistencyIssues.push({
              kind: 'node-evidence',
              target: node.id,
              reason: r.reason,
            });
          }
        }
      }
    }

    for (const edge of graph.edges || []) {
      if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) {
        dependencyConsistencyIssues.push({
          kind: 'orphan-edge',
          target: edge.id,
          reason: `Edge references missing node (${edge.source} -> ${edge.target})`,
        });
        continue;
      }
      for (const ev of edge.evidence || []) {
        const r = validateEvidenceItem(ev, rootDir, { fileCache, refresh: Boolean(input.refresh), repoMeta: input.repoMeta });
        if (!r.valid) {
          validationFailuresCount += 1;
          dependencyConsistencyIssues.push({
            kind: 'edge-evidence',
            target: edge.id,
            reason: r.reason,
          });
        }
      }
    }
  }

  const evidenceBreakdown = {
    Direct: validatedFindings.filter((f) => f.evidenceType === 'Direct').length,
    Corroborated: validatedFindings.filter((f) => f.evidenceType === 'Corroborated').length,
    Inferred: validatedFindings.filter((f) => f.evidenceType === 'Inferred').length,
    Insufficient: validatedFindings.filter((f) => f.evidenceType === 'Insufficient').length,
  };

  const verificationBreakdown = {
    Validated: validatedFindings.filter((f) => f.verificationStatus === 'Validated').length,
    'Partially Validated': validatedFindings.filter((f) => f.verificationStatus === 'Partially Validated').length,
    'Stale / Source Modified': validatedFindings.filter((f) => f.verificationStatus === 'Stale / Source Modified').length,
    Contradicted: validatedFindings.filter((f) => f.verificationStatus === 'Contradicted').length,
    'Insufficient Evidence': validatedFindings.filter((f) => f.verificationStatus === 'Insufficient Evidence').length,
  };

  const summary = {
    totalFindings: validatedFindings.length,
    unsupportedClaimsCount,
    validationFailuresCount,
    staleReferencesCount,
    contradictionsCount: contradictions.length,
    dependencyConsistencyIssuesCount: dependencyConsistencyIssues.length,
    evidenceBreakdown,
    verificationBreakdown,
  };

  const reliabilityOverview = buildRepositoryReliabilityOverview({
    findings: validatedFindings,
    traceabilitySummary: summary,
    repoCoverageRatio: input.repoCoverageRatio ?? 1,
  });

  return {
    validatedFindings,
    traceability: {
      schemaVersion: '1.0.0',
      generatedAt: new Date().toISOString(),
      rootDir,
      summary,
      reliabilityOverview,
      confidenceMethodology: CONFIDENCE_METHODOLOGY,
      contradictions,
      dependencyConsistencyIssues,
      traceabilityIndex: validatedFindings.map((f) => ({
        id: f.id,
        category: f.category,
        severity: f.severity,
        title: f.title,
        evidenceType: f.evidenceType,
        evidenceStrength: f.evidenceStrength,
        confidence: f.confidence,
        confidenceScore: f.confidenceAssessment?.confidenceScore ?? null,
        confidenceCategory: f.confidenceAssessment?.confidenceCategory || 'Insufficient Evidence',
        verificationStatus: f.verificationStatus,
        reliabilityVerificationStatus: f.confidenceAssessment?.verificationStatus || 'Unverified',
        dimensions: f.confidenceAssessment?.dimensions || null,
        hallucinationSignals: f.confidenceAssessment?.hallucinationSignals || [],
        supportingObservations: f.confidenceAssessment?.supportingObservations || [],
        contradictoryObservations: f.confidenceAssessment?.contradictoryObservations || [],
        missingInformation: f.confidenceAssessment?.missingInformation || [],
        limitations: f.limitations,
        validationWarnings: f.validationWarnings,
        references: (f.evidence || []).map((ev) => ({
          file: ev.file,
          startLine: ev.startLine || ev.line || 1,
          endLine: ev.endLine || ev.line || 1,
          symbol: ev.symbol || null,
          sourceLink: ev.sourceLink || null,
          explanation: ev.explanation || ev.snippet || '',
        })),
      })),
    },
  };
}

/**
 * Render `CROSS_VALIDATION_REPORT.md` summarizing evidence verification,
 * unsupported claims, stale references, and contradictions.
 */
export function renderCrossValidationMarkdown(traceability) {
  const { summary, contradictions, dependencyConsistencyIssues, traceabilityIndex } = traceability;
  const lines = [
    '# Evidence Traceability & Cross-Validation Report',
    '',
    `Generated: ${traceability.generatedAt}`,
    '',
    '## Validation Summary',
    '',
    `- **Total Findings Checked:** ${summary.totalFindings}`,
    `- **Evidence Classification:** Direct: ${summary.evidenceBreakdown.Direct} | Corroborated: ${summary.evidenceBreakdown.Corroborated} | Inferred: ${summary.evidenceBreakdown.Inferred} | Insufficient: ${summary.evidenceBreakdown.Insufficient}`,
    `- **Verification Status:** Validated: ${summary.verificationBreakdown.Validated} | Partially Validated: ${summary.verificationBreakdown['Partially Validated']} | Stale: ${summary.verificationBreakdown['Stale / Source Modified']} | Contradicted: ${summary.verificationBreakdown.Contradicted} | Insufficient: ${summary.verificationBreakdown['Insufficient Evidence']}`,
    `- **Unsupported Claims Count:** ${summary.unsupportedClaimsCount}`,
    `- **Reference Validation Failures:** ${summary.validationFailuresCount}`,
    `- **Contradictions Detected:** ${summary.contradictionsCount}`,
    `- **Dependency Consistency Issues:** ${summary.dependencyConsistencyIssuesCount}`,
    '',
  ];

  if (contradictions.length > 0) {
    lines.push('## Contradictory Findings', '');
    for (const c of contradictions) {
      lines.push(`- **[${c.type}]** ${c.description}`);
    }
    lines.push('');
  }

  if (dependencyConsistencyIssues.length > 0) {
    lines.push('## Dependency & Graph Evidence Issues', '');
    for (const d of dependencyConsistencyIssues) {
      lines.push(`- **${d.kind}** (\`${d.target}\`): ${d.reason}`);
    }
    lines.push('');
  }

  if (traceability.reliabilityOverview) {
    const ro = traceability.reliabilityOverview;
    const ratioStr = ro.verifiedSupportRatio !== null ? `${Math.round(ro.verifiedSupportRatio * 100)}%` : 'N/A (0 findings)';
    lines.push(
      '## Repository AI Reliability Overview',
      '',
      `- **Verified Findings:** ${ro.verifiedFindings} (Directly Verified: ${ro.directlyVerifiedFindings}, Independently Corroborated: ${ro.independentlyCorroboratedFindings})`,
      `- **Partially Verified:** ${ro.partiallyVerifiedFindings} | **Inferred:** ${ro.inferredFindings} | **Unverified:** ${ro.unverifiedFindings} | **Contradicted:** ${ro.contradictedFindings}`,
      `- **Hallucination Flags:** ${ro.hallucinationFlagsCount} | **Validation Failures:** ${ro.validationFailures} | **Verified Support Ratio:** ${ratioStr}`,
      `- **Formula:** \`${ro.methodology.verifiedSupportRatioFormula}\``,
      `- **Limitation:** ${ro.methodology.limitations[0]}`,
      ''
    );
  }

  lines.push('## Finding-to-Source Traceability', '');
  if (traceabilityIndex.length === 0) {
    lines.push('No findings recorded.');
  } else {
    for (const item of traceabilityIndex) {
      const scoreText = item.confidenceScore !== null && item.confidenceScore !== undefined ? ` (${Math.round(item.confidenceScore * 100)}%)` : ' (Score suppressed — Insufficient Evidence)';
      lines.push(
        `### [${item.id}] ${item.title}`,
        `- **Evidence Type:** ${item.evidenceType} | **Strength:** ${item.evidenceStrength} | **Confidence Category:** ${item.confidenceCategory}${scoreText} | **Verification:** ${item.reliabilityVerificationStatus || item.verificationStatus}`
      );
      if (item.references.length > 0) {
        lines.push('- **Evidence:**');
        for (const r of item.references) {
          const span = r.startLine === r.endLine ? `line ${r.startLine}` : `lines ${r.startLine}-${r.endLine}`;
          const sym = r.symbol ? ` (${r.symbol})` : '';
          lines.push(`  - \`${r.file}\` — ${span}${sym}${r.sourceLink ? ` ([source](${r.sourceLink}))` : ''}`);
        }
      }
      if (item.validationWarnings?.length > 0) {
        lines.push(`- **Validation Warnings:** ${item.validationWarnings.join('; ')}`);
      }
      if (item.limitations?.length > 0) {
        lines.push(`- **Limitations:** ${item.limitations.join(' ')}`);
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}
