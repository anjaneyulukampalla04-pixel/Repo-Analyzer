import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { createFinding } from './classifier.js';

function isCommandAvailable(cmd) {
  try {
    const locator = process.platform === 'win32' ? 'where' : 'which';
    execFileSync(locator, [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Optionally invoke locally available deterministic tools (eslint, ruff)
 * without requiring network access or paid external APIs.
 * Gracefully skips tools that are absent or not configured in the repo.
 * @param {string} rootDir
 * @param {{ runTools?: boolean }} [options]
 */
export function runOptionalLocalTools(rootDir, options = {}) {
  const toolReports = [];
  const findings = [];

  if (!options.runTools) {
    return {
      executed: false,
      toolReports: [{ tool: 'local-linters', status: 'skipped', reason: 'Not requested (pass --run-tools to enable).' }],
      findings,
    };
  }

  // 1. ESLint (offline JSON report if locally installed and configured)
  if (isCommandAvailable('eslint')) {
    try {
      const stdout = execFileSync('eslint', ['.', '--format', 'json', '--no-error-on-unmatched-pattern'], {
        cwd: rootDir,
        encoding: 'utf8',
        timeout: 15000,
      });
      const parsed = JSON.parse(stdout || '[]');
      let count = 0;
      for (const fileRes of parsed) {
        const rel = path.relative(rootDir, fileRes.filePath || '').replace(/\\/g, '/');
        for (const msg of (fileRes.messages || []).slice(0, 10)) {
          count += 1;
          findings.push(
            createFinding({
              category: 'Code Quality',
              classification: 'Confirmed Issue',
              severity: msg.severity === 2 ? 'Medium' : 'Low',
              confidence: 'High',
              title: `ESLint (${msg.ruleId || 'rule'}): ${msg.message}`,
              description: `Reported by local ESLint analyzer at ${rel}:${msg.line || 1}.`,
              evidence: [{ file: rel, line: msg.line || 1, snippet: msg.message, rule: `eslint:${msg.ruleId || 'lint'}` }],
              whyItMatters: 'Linter violations indicate static defects or deviations from project standards.',
              potentialImpact: 'Reduced code consistency or subtle runtime bugs.',
              recommendedSolution: `Resolve the ESLint ${msg.ruleId || ''} diagnostic in ${rel}.`,
              verificationSteps: [`Run eslint ${rel} and confirm 0 errors.`],
              source: 'external-tool',
            })
          );
        }
      }
      toolReports.push({ tool: 'eslint', status: 'executed', findingsCount: count });
    } catch {
      toolReports.push({ tool: 'eslint', status: 'skipped', reason: 'ESLint config missing or exited with non-JSON error.' });
    }
  } else {
    toolReports.push({ tool: 'eslint', status: 'unavailable', reason: 'eslint binary not found on PATH.' });
  }

  // 2. Ruff (offline Python linter if installed)
  if (isCommandAvailable('ruff')) {
    try {
      const stdout = execFileSync('ruff', ['check', '.', '--output-format', 'json'], {
        cwd: rootDir,
        encoding: 'utf8',
        timeout: 15000,
      });
      const parsed = JSON.parse(stdout || '[]');
      for (const item of parsed.slice(0, 20)) {
        const rel = path.relative(rootDir, item.filename || '').replace(/\\/g, '/');
        findings.push(
          createFinding({
            category: 'Code Quality',
            classification: 'Confirmed Issue',
            severity: 'Low',
            confidence: 'High',
            title: `Ruff (${item.code || 'rule'}): ${item.message}`,
            description: `Reported by local Ruff analyzer at ${rel}:${item.location?.row || 1}.`,
            evidence: [{ file: rel, line: item.location?.row || 1, snippet: item.message, rule: `ruff:${item.code}` }],
            whyItMatters: 'Static Python lint diagnostics flag unused symbols, style drift, or bug patterns.',
            potentialImpact: 'Lower readability and latent defects.',
            recommendedSolution: `Address Ruff rule ${item.code} in ${rel}.`,
            verificationSteps: [`Run ruff check ${rel}.`],
            source: 'external-tool',
          })
        );
      }
      toolReports.push({ tool: 'ruff', status: 'executed', findingsCount: parsed.length });
    } catch {
      toolReports.push({ tool: 'ruff', status: 'skipped', reason: 'Ruff returned diagnostics or could not run.' });
    }
  } else {
    toolReports.push({ tool: 'ruff', status: 'unavailable', reason: 'ruff binary not found on PATH.' });
  }

  return { executed: true, toolReports, findings };
}
