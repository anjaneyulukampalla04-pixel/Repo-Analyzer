import { validateFinding } from '../evidence/validator.js';

export const REQUIRED_AGENT_FIELDS = [
  'agentId',
  'moduleId',
  'status',
  'summary',
  'responsibilities',
  'technologies',
  'dependencies',
  'patterns',
  'findings',
  'evidence',
  'coverage',
];

/**
 * Validate a single module analysis agent's structured output against the common schema,
 * depth coverage target, intra-agent duplicate findings, and source evidence existence.
 *
 * @param {object} output
 * @param {{ rootDir?: string, depthProfile?: object, isCoreModule?: boolean, fileCache?: Map }} [options]
 */
export function validateAgentOutput(output, options = {}) {
  const errors = [];
  const warnings = [];

  if (!output || typeof output !== 'object' || Array.isArray(output)) {
    return {
      valid: false,
      agentId: 'unknown',
      moduleId: 'unknown',
      errors: ['Agent output must be a non-null JSON object.'],
      warnings: [],
      unsupportedFindingsCount: 0,
      duplicateFindingsCount: 0,
      coveragePercent: 0,
      normalizedOutput: null,
    };
  }

  for (const field of REQUIRED_AGENT_FIELDS) {
    if (output[field] === undefined || output[field] === null) {
      errors.push(`Missing required field: "${field}"`);
    }
  }

  const arrayFields = ['responsibilities', 'technologies', 'dependencies', 'patterns', 'findings', 'evidence'];
  for (const af of arrayFields) {
    if (output[af] !== undefined && !Array.isArray(output[af])) {
      errors.push(`Field "${af}" must be an array.`);
    }
  }

  if (typeof output.summary !== 'string' || output.summary.trim().length < 5) {
    errors.push('Field "summary" must be a meaningful non-empty string.');
  }

  // Coverage completeness check
  const totalLines = Number(output.coverage?.totalLines ?? 0);
  const readLines = Number(output.coverage?.readLines ?? 0);
  const coveragePercent = totalLines > 0 ? Math.round((readLines / totalLines) * 1000) / 10 : 100;

  const target = options.depthProfile
    ? options.isCoreModule !== false
      ? options.depthProfile.coreCoverageTarget
      : options.depthProfile.secondaryCoverageTarget
    : 60;

  if (totalLines > 0 && coveragePercent < target) {
    warnings.push(
      `Incomplete module coverage for ${output.moduleId}: ${coveragePercent}% read < ${target}% target (${
        options.depthProfile?.label || 'Standard'
      } mode).`
    );
  }

  // Intra-agent duplicate findings detection
  const seenFindingKeys = new Set();
  let duplicateFindingsCount = 0;
  const rawFindings = Array.isArray(output.findings) ? output.findings : [];
  for (const f of rawFindings) {
    const key = `${String(f.category || '').toLowerCase()}|${String(f.title || '').trim().toLowerCase()}`;
    if (seenFindingKeys.has(key)) {
      duplicateFindingsCount += 1;
      warnings.push(`Duplicate finding inside agent "${output.agentId}": "${f.title}"`);
    }
    seenFindingKeys.add(key);
  }

  // Evidence verification on findings and top-level claims when rootDir is provided
  let unsupportedFindingsCount = 0;
  const validatedFindings = [];
  for (const f of rawFindings) {
    if (!Array.isArray(f.evidence) || f.evidence.length === 0) {
      unsupportedFindingsCount += 1;
      warnings.push(`Unsupported conclusion in agent "${output.agentId}": finding "${f.title}" has no evidence.`);
      validatedFindings.push({ ...f, verificationStatus: 'Insufficient Evidence', evidenceType: 'Insufficient' });
      continue;
    }

    if (options.rootDir) {
      const res = validateFinding(f, options.rootDir, { fileCache: options.fileCache });
      validatedFindings.push(res.finding);
      if (res.finding.evidenceType === 'Insufficient' || res.finding.verificationStatus === 'Insufficient Evidence') {
        unsupportedFindingsCount += 1;
        warnings.push(`Finding "${f.title}" failed source evidence validation.`);
      }
    } else {
      validatedFindings.push(f);
    }
  }

  if (Array.isArray(output.evidence) && output.evidence.length === 0) {
    warnings.push(`Agent "${output.agentId}" returned 0 module-level evidence references.`);
  }

  return {
    valid: errors.length === 0,
    agentId: output.agentId || 'unknown',
    moduleId: output.moduleId || 'unknown',
    errors,
    warnings,
    unsupportedFindingsCount,
    duplicateFindingsCount,
    coveragePercent,
    normalizedOutput: {
      ...output,
      findings: validatedFindings,
    },
  };
}
