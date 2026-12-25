import { CATEGORIES, CLASSIFICATIONS, SEVERITIES, classifyAndSortFindings, createFinding } from './classifier.js';
import { enrichEvidenceList } from '../evidence/collector.js';
import { crossValidateRepository } from '../evidence/crossValidator.js';

export const SEVERITY_WEIGHTS = {
  Critical: 25,
  High: 12,
  Medium: 5,
  Low: 2,
  Informational: 0,
};

export const SCORING_METHODOLOGY = {
  formula: 'categoryScore = max(0, 100 - sum(SEVERITY_WEIGHTS[f.severity] for deterministic findings in category))',
  severityWeights: SEVERITY_WEIGHTS,
  disclaimer:
    'Deterministic indicator scores measure weighted static rule detections only. They do not measure runtime test coverage percentages, business-logic correctness, or subjective AI quality opinions.',
};

function computeCategoryHealth(findings) {
  const result = {};
  for (const cat of CATEGORIES) {
    const catFindings = findings.filter((f) => f.category === cat);
    const deterministicFindings = catFindings.filter((f) => f.source !== 'ai-contextual');
    const penalty = deterministicFindings.reduce((acc, f) => acc + (SEVERITY_WEIGHTS[f.severity] ?? 0), 0);
    const bySeverity = {};
    for (const s of SEVERITIES) {
      bySeverity[s] = catFindings.filter((f) => f.severity === s).length;
    }
    result[cat] = {
      totalFindings: catFindings.length,
      deterministicFindings: deterministicFindings.length,
      deterministicScore: Math.max(0, 100 - penalty),
      bySeverity,
    };
  }
  return result;
}

/**
 * Build the complete structured quality & risk assessment payload.
 */
export function buildQualityAssessmentReport({
  repoName,
  rootDir,
  graph,
  parsedFiles = [],
  files = [],
  repoMeta = null,
  codeQuality,
  architectureRisks,
  securityRisks,
  performanceRisks,
  maintainability,
  externalTools,
  aiFindings = [],
}) {
  const normalizedAi = (aiFindings || []).map((item) =>
    createFinding({
      ...item,
      source: 'ai-contextual',
      classification: item.classification || 'Architectural Recommendation',
    })
  );

  const allRaw = [
    ...codeQuality.findings,
    ...architectureRisks.findings,
    ...securityRisks.findings,
    ...performanceRisks.findings,
    ...maintainability.findings,
    ...externalTools.findings,
    ...normalizedAi,
  ];

  const parsedByPath = new Map((parsedFiles || []).map((p) => [p.relPath, p]));
  const filesByPath = new Map((files || []).map((f) => [f.relPath, f]));

  const sorted = classifyAndSortFindings(allRaw).map((f) => ({
    ...f,
    evidence: enrichEvidenceList(f.evidence, { parsedByPath, filesByPath, repoMeta }),
  }));

  const { validatedFindings: findings, traceability } = crossValidateRepository({
    rootDir,
    graph,
    findings: sorted,
    repoMeta,
    files,
  });

  const categoryHealth = computeCategoryHealth(findings);
  const deterministicAvg =
    Math.round(
      (Object.values(categoryHealth).reduce((acc, c) => acc + c.deterministicScore, 0) / CATEGORIES.length) * 10
    ) / 10;

  const byClassification = {};
  for (const cls of CLASSIFICATIONS) {
    byClassification[cls] = findings.filter((f) => f.classification === cls).length;
  }

  const bySeverity = {};
  for (const sev of SEVERITIES) {
    bySeverity[sev] = findings.filter((f) => f.severity === sev).length;
  }

  return {
    schemaVersion: '1.0.0',
    generatedAt: new Date().toISOString(),
    repoName,
    rootDir,
    scoringMethodology: SCORING_METHODOLOGY,
    healthOverview: {
      deterministicOverallIndex: deterministicAvg,
      totalFindings: findings.length,
      bySeverity,
      byClassification,
      categoryHealth,
      indicators: {
        codeQuality: codeQuality.stats,
        architecture: architectureRisks.stats,
        security: securityRisks.stats,
        performance: performanceRisks.stats,
        maintainability: maintainability.stats,
      },
      evidenceSummary: traceability.summary,
      reliabilityOverview: traceability.reliabilityOverview,
      externalTools: externalTools.toolReports,
    },
    traceability,
    findings,
  };
}

/**
 * Render an actionable, evidence-backed Markdown report (`QUALITY_AND_RISK_REPORT.md`).
 * @param {object} report
 * @returns {string}
 */
export function renderQualityMarkdownReport(report) {
  const { healthOverview: ho, findings, scoringMethodology: sm } = report;
  const lines = [
    `# Code Quality & Risk Assessment — ${report.repoName}`,
    '',
    `Generated: ${report.generatedAt}`,
    '',
    '## 1. Repository Health Overview',
    '',
    `- **Deterministic Health Index:** \`${ho.deterministicOverallIndex} / 100\` *(computed strictly from static rule penalties; see Methodology below)*`,
    `- **Total Findings:** ${ho.totalFindings} (Confirmed Issues: ${ho.byClassification['Confirmed Issue']}, Potential Risks: ${ho.byClassification['Potential Risk']}, Architectural Recommendations: ${ho.byClassification['Architectural Recommendation']})`,
    `- **Severity Breakdown:** Critical: ${ho.bySeverity.Critical} | High: ${ho.bySeverity.High} | Medium: ${ho.bySeverity.Medium} | Low: ${ho.bySeverity.Low} | Informational: ${ho.bySeverity.Informational}`,
    '',
    '### Category Indicators',
    '',
    '| Category | Deterministic Index | Findings | Critical | High | Medium | Low | Info |',
    '| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |',
  ];

  for (const cat of CATEGORIES) {
    const ch = ho.categoryHealth[cat];
    lines.push(
      `| ${cat} | ${ch.deterministicScore}/100 | ${ch.totalFindings} | ${ch.bySeverity.Critical} | ${ch.bySeverity.High} | ${ch.bySeverity.Medium} | ${ch.bySeverity.Low} | ${ch.bySeverity.Informational} |`
    );
  }

  lines.push(
    '',
    '### Engineering Metrics Snapshot',
    '',
    `- **Code Quality:** ${ho.indicators.codeQuality.totalFunctions} function(s) analyzed, ${ho.indicators.codeQuality.complexFunctionsCount} high-complexity (>=10), max complexity ${ho.indicators.codeQuality.maxComplexityObserved}, ${ho.indicators.codeQuality.duplicationCount} duplicated block(s)`,
    `- **Architecture:** ${ho.indicators.architecture.cycleCount} cycle(s), ${ho.indicators.architecture.highlyCoupledCount} highly coupled module(s), cross-cluster edge ratio ${ho.indicators.architecture.crossClusterEdgeRatio}`,
    `- **Security & Performance:** ${ho.indicators.security.securityFindingsCount} security finding(s) (${ho.indicators.security.criticalOrHighCount} Critical/High), ${ho.indicators.performance.performanceFindingsCount} performance concern(s)`,
    `- **Testing & Documentation:** ${ho.indicators.maintainability.fileCount} source files (${ho.indicators.maintainability.totalLoc} LOC), ${ho.indicators.maintainability.testFileCount} test file(s), test script: ${ho.indicators.maintainability.hasTestScript ? 'yes' : 'no'}, README: ${ho.indicators.maintainability.hasReadme ? 'yes' : 'no'}, lockfile: ${ho.indicators.maintainability.hasLockfile ? 'yes' : 'no'}, export doc coverage: ${Math.round(ho.indicators.maintainability.exportDocCoverageRatio * 100)}%`,
    '',
    '### Scoring Methodology (Transparent & Deterministic)',
    '',
    `- **Formula:** \`${sm.formula}\``,
    `- **Weights:** Critical=-${sm.severityWeights.Critical}, High=-${sm.severityWeights.High}, Medium=-${sm.severityWeights.Medium}, Low=-${sm.severityWeights.Low}, Informational=${sm.severityWeights.Informational}`,
    `- **Note:** ${sm.disclaimer}`,
    ''
  );

  for (const classification of CLASSIFICATIONS) {
    const group = findings.filter((f) => f.classification === classification);
    lines.push(`## ${classification}s (${group.length})`, '');
    if (group.length === 0) {
      lines.push(`No ${classification.toLowerCase()}s detected.`, '');
      continue;
    }

    for (const f of group) {
      const ca = f.confidenceAssessment;
      const confScoreLabel =
        ca?.confidenceScore !== null && ca?.confidenceScore !== undefined
          ? `${ca.confidenceCategory} (${ca.confidenceScore})`
          : ca?.confidenceCategory || f.confidence;
      lines.push(
        `### [${f.id}] ${f.title}`,
        `- **Category:** ${f.category} | **Severity:** ${f.severity} | **Evidence Confidence:** ${confScoreLabel} | **Source:** ${f.source}`,
        `- **Evidence Type:** ${f.evidenceType || 'Insufficient'} | **Strength:** ${f.evidenceStrength || 'None'} | **Verification:** ${ca?.verificationStatus || f.verificationStatus || 'Unverified'}`,
        `- **Affected Files:** ${f.affectedFiles.length ? f.affectedFiles.map((p) => `\`${p}\``).join(', ') : 'Repository-wide'}`,
        `- **Description:** ${f.description}`,
        `- **Why It Matters:** ${f.whyItMatters}`,
        `- **Possible Consequences:** ${f.potentialImpact}`,
        `- **Recommended Fix:** ${f.recommendedSolution}`,
        `- **Verification Steps:** ${f.verificationSteps.join(' ')}`
      );
      if (f.limitations?.length > 0) {
        lines.push(`- **Limitations:** ${f.limitations.join(' ')}`);
      }
      if (f.validationWarnings?.length > 0) {
        lines.push(`- **Validation Warnings:** ${f.validationWarnings.join('; ')}`);
      }
      if (f.evidence.length > 0) {
        lines.push('- **Evidence:**');
        for (const ev of f.evidence.slice(0, 5)) {
          const span = ev.endLine && ev.endLine !== ev.startLine ? `lines ${ev.startLine}-${ev.endLine}` : `line ${ev.startLine || ev.line || 1}`;
          const sym = ev.symbol ? ` [${ev.symbol}]` : '';
          const link = ev.sourceLink && ev.sourceLink.startsWith('http') ? ` ([link](${ev.sourceLink}))` : '';
          lines.push(`  - \`${ev.file}\` — ${span}${sym} (${ev.rule})${link} — \`${ev.snippet.replace(/`/g, "'")}\``);
        }
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}
