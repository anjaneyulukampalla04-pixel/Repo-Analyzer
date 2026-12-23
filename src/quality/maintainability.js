import { createFinding } from './classifier.js';

/**
 * Assess repository maintainability indicators: testability, documentation,
 * dependency hygiene, modularity, and technical debt markers.
 * @param {{ files: Array<object>, parsedFiles: Array<object>, packageJson: object|null, repoMeta: object }} input
 * @returns {{ findings: Array<object>, stats: object }}
 */
export function assessMaintainability(input) {
  const findings = [];
  const { files, parsedFiles, packageJson, repoMeta } = input;
  const totalLoc = files.reduce((acc, f) => acc + (f.loc || 0), 0);

  // 1. Testability & test presence
  const testFileCount = repoMeta?.testFileCount || 0;
  const hasTestScript = Boolean(repoMeta?.hasTestScript);
  if (files.length >= 2 && testFileCount === 0 && !hasTestScript) {
    findings.push(
      createFinding({
        category: 'Maintainability',
        classification: 'Confirmed Issue',
        severity: 'Medium',
        confidence: 'High',
        title: 'No automated test suite or test runner detected',
        description: `Scanned ${files.length} source files (${totalLoc} LOC) with 0 test files and no active test script in package.json.`,
        evidence: [{ file: 'package.json', line: 1, snippet: 'testFileCount=0, hasTestScript=false', rule: 'missing-tests' }],
        whyItMatters: 'Without automated tests, refactoring and dependency upgrades carry high regression risk.',
        potentialImpact: 'Manual verification bottlenecks and undetected behavioral breaks.',
        recommendedSolution: 'Add unit and integration tests covering core business logic and configure `npm test` / CI checks.',
        verificationSteps: ['Add test files and verify `npm test` passes cleanly.'],
      })
    );
  }

  // 2. Documentation presence & inline doc comment density
  if (!repoMeta?.hasReadme && files.length >= 2) {
    const anchorFile = packageJson ? 'package.json' : files[0]?.relPath || 'unknown';
    findings.push(
      createFinding({
        category: 'Maintainability',
        classification: 'Confirmed Issue',
        severity: 'Low',
        confidence: 'High',
        title: 'Missing root README.md documentation',
        description: 'Repository lacks a root README.md explaining purpose, installation, and usage.',
        evidence: [{ file: anchorFile, line: 1, snippet: 'hasReadme=false', rule: 'missing-readme' }],
        whyItMatters: 'Developers need clear entry documentation to install, run, and contribute safely.',
        potentialImpact: 'Higher onboarding friction and repeated support questions.',
        recommendedSolution: 'Add a README.md with architecture overview, setup, tests, and usage examples.',
        verificationSteps: ['Verify README.md exists at repository root and covers setup and verification commands.'],
      })
    );
  }

  // JSDoc / docstring coverage across exported functions/classes
  let totalExports = 0;
  let documentedExports = 0;
  for (const file of files) {
    const lines = file.content.split(/\r?\n/);
    const pf = parsedFiles.find((p) => p.relPath === file.relPath);
    for (const exp of pf?.exports || []) {
      totalExports += 1;
      const prevLines = lines.slice(Math.max(0, exp.line - 4), exp.line - 1).join('\n');
      const nextLine = lines[exp.line] || '';
      if (/\/\*\*|^\s*#/.test(prevLines) || /^\s*"""/.test(nextLine)) {
        documentedExports += 1;
      }
    }
  }

  const docRatio = totalExports > 0 ? documentedExports / totalExports : 1;
  if (totalExports >= 8 && docRatio < 0.25) {
    findings.push(
      createFinding({
        category: 'Maintainability',
        classification: 'Architectural Recommendation',
        severity: 'Low',
        confidence: 'High',
        title: `Low inline documentation coverage on exported symbols (${documentedExports}/${totalExports})`,
        description: `Only ${Math.round(docRatio * 100)}% of exported symbols have preceding JSDoc or docstring comments.`,
        evidence: [
          {
            file: files[0]?.relPath || 'src',
            line: 1,
            snippet: `documentedExports=${documentedExports}/${totalExports}`,
            rule: 'low-doc-coverage',
          },
        ],
        whyItMatters: 'Documented module boundaries clarify contracts and invariants without requiring callers to read implementations.',
        potentialImpact: 'Misuse of internal APIs and slower code reviews.',
        recommendedSolution: 'Add concise docstrings describing parameters, invariants, and side effects on public exports.',
        verificationSteps: ['Document public module interfaces and re-run quality assessment.'],
      })
    );
  }

  // 3. Dependency hygiene (missing lockfile when external dependencies exist)
  const depCount = Object.keys(packageJson?.dependencies || {}).length + Object.keys(packageJson?.devDependencies || {}).length;
  if (packageJson && depCount > 0 && !repoMeta?.hasLockfile) {
    findings.push(
      createFinding({
        category: 'Maintainability',
        classification: 'Architectural Recommendation',
        severity: 'Low',
        confidence: 'High',
        title: 'External dependencies declared without a committed lockfile',
        description: `package.json declares ${depCount} dependency(ies), but no package-lock.json, pnpm-lock.yaml, or yarn.lock was found.`,
        evidence: [{ file: 'package.json', line: 1, snippet: `dependencies=${depCount}, hasLockfile=false`, rule: 'missing-lockfile' }],
        whyItMatters: 'Without a lockfile, fresh installs resolve different transitive package versions across environments.',
        potentialImpact: 'Non-reproducible builds ("works on my machine") and unexpected CI breakages.',
        recommendedSolution: 'Generate and commit a lockfile using your package manager.',
        verificationSteps: ['Commit lockfile and verify clean install in CI.'],
      })
    );
  }

  // 4. Technical debt markers (TODO / FIXME / HACK / XXX)
  const debtHits = [];
  for (const file of files) {
    const lines = file.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/\b(TODO|FIXME|HACK|XXX)\b[:\s-]*(.*)/);
      if (m && (lines[i].includes('//') || lines[i].includes('#') || lines[i].includes('/*'))) {
        debtHits.push({
          file: file.relPath,
          line: i + 1,
          snippet: `${m[1]}: ${m[2].trim()}`.slice(0, 120),
          rule: 'tech-debt-marker',
        });
      }
    }
  }

  if (debtHits.length > 0) {
    findings.push(
      createFinding({
        category: 'Maintainability',
        classification: 'Potential Risk',
        severity: debtHits.length >= 5 ? 'Medium' : 'Informational',
        confidence: 'High',
        title: `${debtHits.length} technical debt marker(s) (TODO/FIXME/HACK) found`,
        description: `Found ${debtHits.length} explicit technical debt comment(s) across the codebase.`,
        evidence: debtHits.slice(0, 8),
        whyItMatters: 'Untracked TODO/HACK comments often accumulate around brittle workarounds.',
        potentialImpact: 'Deferred fixes compounding into architectural debt.',
        recommendedSolution: 'Triage critical FIXME/HACK items into tracked GitHub issues with owners.',
        verificationSteps: ['Review cited TODO/FIXME locations and convert critical ones into tracked issues.'],
      })
    );
  }

  return {
    findings,
    stats: {
      totalLoc,
      fileCount: files.length,
      testFileCount,
      hasTestScript,
      hasReadme: Boolean(repoMeta?.hasReadme),
      hasLockfile: Boolean(repoMeta?.hasLockfile),
      totalExports,
      documentedExports,
      exportDocCoverageRatio: Number(docRatio.toFixed(2)),
      techDebtMarkerCount: debtHits.length,
    },
  };
}
