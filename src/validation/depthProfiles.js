/**
 * Formal Analysis Depth Mode contracts.
 * Essential validation (schema, source existence/line bounds, secret redaction,
 * and incomplete-coverage honesty) is strictly enforced in EVERY mode.
 */
export const DEPTH_PROFILES = {
  quick: {
    id: 'quick',
    label: 'Quick',
    scope: 'Top-level entry points, core modules, direct dependencies, and Critical/High risks',
    tasks: ['scan-files', 'build-graph', 'detect-cycles', 'critical-risk-scan', 'essential-validation'],
    coreCoverageTarget: 30,
    secondaryCoverageTarget: 10,
    maxIndirectHops: 2,
    maxFlows: 5,
    architecturalReasoningDepth: 'High-level system topology and primary entry-to-sink flows',
    validationRequirements: {
      requireSchemaValidation: true,
      requireEvidenceValidation: true,
      requireCoverageLedger: true,
      requireCrossAgentConsistency: true,
      requireFullCorroborationCheck: false,
    },
    expectedOutputs: ['ANALYSIS_REPORT.md', 'architecture-graph.json', 'COVERAGE_AND_VALIDATION_REPORT.md'],
  },
  standard: {
    id: 'standard',
    label: 'Standard',
    scope: 'Balanced coverage of core & secondary modules, quality/security/performance assessment, and cross-validation',
    tasks: [
      'scan-files',
      'build-graph',
      'detect-cycles',
      'extract-dataflows',
      'full-quality-risk-assessment',
      'cross-validate-evidence',
      'cross-agent-consistency',
      'render-dashboard',
    ],
    coreCoverageTarget: 60,
    secondaryCoverageTarget: 30,
    maxIndirectHops: 4,
    maxFlows: 12,
    architecturalReasoningDepth: 'Module responsibilities, design trade-offs, coupling/cycle analysis, and peer context',
    validationRequirements: {
      requireSchemaValidation: true,
      requireEvidenceValidation: true,
      requireCoverageLedger: true,
      requireCrossAgentConsistency: true,
      requireFullCorroborationCheck: true,
    },
    expectedOutputs: [
      'ANALYSIS_REPORT.md',
      'ARCHITECTURE_INTERACTIVE.html',
      'QUALITY_AND_RISK_REPORT.md',
      'CROSS_VALIDATION_REPORT.md',
      'DASHBOARD_REPORT.html',
      'COVERAGE_AND_VALIDATION_REPORT.md',
    ],
  },
  deep: {
    id: 'deep',
    label: 'Deep',
    scope: 'Exhaustive module coverage, extended transitive dependencies, deep design rationale, and strict corroboration',
    tasks: [
      'scan-files',
      'build-graph',
      'detect-cycles',
      'extract-dataflows',
      'full-quality-risk-assessment',
      'cross-validate-evidence',
      'cross-agent-consistency',
      'targeted-verification-followup',
      'render-dashboard',
    ],
    coreCoverageTarget: 90,
    secondaryCoverageTarget: 60,
    maxIndirectHops: 6,
    maxFlows: 20,
    architecturalReasoningDepth: 'Exhaustive design rationale, rejected alternatives, failure modes, and redesign trade-offs',
    validationRequirements: {
      requireSchemaValidation: true,
      requireEvidenceValidation: true,
      requireCoverageLedger: true,
      requireCrossAgentConsistency: true,
      requireFullCorroborationCheck: true,
    },
    expectedOutputs: [
      'ANALYSIS_REPORT.md',
      'ARCHITECTURE_INTERACTIVE.html',
      'QUALITY_AND_RISK_REPORT.md',
      'CROSS_VALIDATION_REPORT.md',
      'DASHBOARD_REPORT.html',
      'COVERAGE_AND_VALIDATION_REPORT.md',
    ],
  },
};

/**
 * Resolve a depth profile by name (case-insensitive), defaulting to `standard`.
 * @param {string} [mode='standard']
 */
export function resolveDepthProfile(mode = 'standard') {
  const key = String(mode || 'standard').trim().toLowerCase();
  return DEPTH_PROFILES[key] || DEPTH_PROFILES.standard;
}
