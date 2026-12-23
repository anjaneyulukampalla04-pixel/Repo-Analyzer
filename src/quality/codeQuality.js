import crypto from 'node:crypto';
import { createFinding } from './classifier.js';

function stripStringsAndRegexes(line) {
  return line
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``')
    .replace(/\?\./g, '.');
}

function countBracesClean(line) {
  const cleaned = stripStringsAndRegexes(line);
  let delta = 0;
  let opened = false;
  for (const ch of cleaned) {
    if (ch === '{') {
      delta += 1;
      opened = true;
    } else if (ch === '}') {
      delta -= 1;
    }
  }
  return { delta, opened };
}

/**
 * Extract approximate function blocks and compute complexity, LOC, and nesting depth.
 * @param {{ relPath: string, ext: string, content: string }} file
 */
export function analyzeFunctionsInFile(file) {
  const lines = file.content.split(/\r?\n/);
  const isPython = file.ext === '.py';
  const results = [];

  if (isPython) {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(\s*)(?:async\s+)?def\s+([A-Za-z0-9_]+)\s*\(/);
      if (!m) continue;
      const baseIndent = m[1].length;
      const name = m[2];
      let endLine = i;
      for (let j = i + 1; j < lines.length; j++) {
        const trimmed = lines[j].trim();
        if (!trimmed) continue;
        const indent = lines[j].match(/^(\s*)/)[1].length;
        if (indent <= baseIndent && !trimmed.startsWith('#')) break;
        endLine = j;
      }
      const slice = lines.slice(i, endLine + 1);
      results.push(scoreBlock(name, i + 1, endLine + 1, slice, true));
    }
    return results;
  }

  // JS/TS/Go/Java-style brace-delimited functions
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const fnMatch =
      trimmed.match(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/) ||
      trimmed.match(/^(?:export\s+)?(?:const|let)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{/) ||
      trimmed.match(/^(?:async\s+)?([A-Za-z0-9_$]+)\s*\([^)]*\)\s*\{/) ||
      trimmed.match(/^func\s+(?:\([^)]*\)\s*)?([A-Za-z0-9_]+)\s*\(/);

    if (!fnMatch) continue;
    const name = fnMatch[1];
    if (['if', 'for', 'while', 'switch', 'catch', 'else'].includes(name)) continue;

    let braceDepth = 0;
    let opened = false;
    let endLine = i;
    for (let j = i; j < lines.length; j++) {
      const b = countBracesClean(lines[j]);
      if (b.opened) opened = true;
      braceDepth += b.delta;
      endLine = j;
      if (opened && braceDepth <= 0) break;
    }

    if (opened && endLine > i) {
      const slice = lines.slice(i, endLine + 1);
      results.push(scoreBlock(name, i + 1, endLine + 1, slice, false));
    }
  }

  return results;
}

function scoreBlock(name, startLine, endLine, sliceLines, isPython) {
  let complexity = 1;
  let maxNesting = 0;
  let currentNesting = 0;
  let nonEmpty = 0;

  for (const raw of sliceLines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#')) continue;
    nonEmpty += 1;

    const codeOnly = stripStringsAndRegexes(trimmed);
    const branchHits = codeOnly.match(/\b(if|else\s+if|elif|for|while|case|catch|except)\b|&&|\|\||\s\?\s/g);
    if (branchHits) complexity += branchHits.length;

    if (!isPython) {
      for (const ch of codeOnly) {
        if (ch === '{') {
          currentNesting += 1;
          if (currentNesting - 1 > maxNesting) maxNesting = currentNesting - 1;
        } else if (ch === '}') {
          currentNesting = Math.max(0, currentNesting - 1);
        }
      }
    } else {
      const indent = raw.match(/^(\s*)/)[1].length;
      const levels = Math.floor(indent / 4);
      if (levels > maxNesting) maxNesting = levels;
    }
  }

  return {
    name,
    startLine,
    endLine,
    loc: nonEmpty,
    complexity,
    maxNesting,
  };
}

/**
 * Detect non-trivial duplicated code blocks across files using normalized 6-line shingles.
 * @param {Array<{ relPath: string, content: string }>} files
 */
export function detectCodeDuplication(files) {
  const WINDOW = 6;
  const occurrences = new Map();

  for (const file of files) {
    const rawLines = file.content.split(/\r?\n/);
    const normLines = [];

    for (let i = 0; i < rawLines.length; i++) {
      const trimmed = rawLines[i].trim();
      if (
        !trimmed ||
        trimmed.startsWith('//') ||
        trimmed.startsWith('#') ||
        trimmed.startsWith('import ') ||
        trimmed.startsWith('export ') ||
        trimmed === '{' ||
        trimmed === '}' ||
        trimmed === '});'
      ) {
        continue;
      }
      normLines.push({ lineNum: i + 1, text: trimmed.replace(/\s+/g, ' ') });
    }

    if (normLines.length < WINDOW) continue;

    for (let i = 0; i <= normLines.length - WINDOW; i++) {
      const chunk = normLines.slice(i, i + WINDOW);
      const joined = chunk.map((c) => c.text).join('\n');
      if (joined.length < 120) continue;

      const hash = crypto.createHash('sha1').update(joined).digest('hex').slice(0, 16);
      if (!occurrences.has(hash)) occurrences.set(hash, []);
      occurrences.get(hash).push({
        file: file.relPath,
        startLine: chunk[0].lineNum,
        endLine: chunk[chunk.length - 1].lineNum,
        preview: chunk[0].text,
      });
    }
  }

  const duplicates = [];
  const seenFilePairs = new Set();

  for (const [, locs] of occurrences.entries()) {
    if (locs.length < 2) continue;
    const distinctFiles = Array.from(new Set(locs.map((l) => l.file)));
    const sameFileFar =
      distinctFiles.length === 1 && Math.abs(locs[locs.length - 1].startLine - locs[0].startLine) >= 12;

    if (distinctFiles.length < 2 && !sameFileFar) continue;

    const pairKey = distinctFiles.sort().join('|') + `:${Math.floor(locs[0].startLine / 10)}`;
    if (seenFilePairs.has(pairKey)) continue;
    seenFilePairs.add(pairKey);

    duplicates.push({
      locations: locs.slice(0, 4),
    });
  }

  return duplicates;
}

/**
 * Run deterministic code quality checks across scanned and parsed repository files.
 * @param {Array<object>} files
 * @param {Array<object>} parsedFiles
 * @returns {{ findings: Array<object>, stats: object }}
 */
export function assessCodeQuality(files, parsedFiles) {
  const findings = [];
  const parsedByPath = new Map(parsedFiles.map((p) => [p.relPath, p]));
  let totalFunctions = 0;
  let maxComplexityObserved = 0;
  let complexFunctionsCount = 0;

  for (const file of files) {
    const fnMetrics = analyzeFunctionsInFile(file);
    totalFunctions += fnMetrics.length;

    for (const fn of fnMetrics) {
      if (fn.complexity > maxComplexityObserved) maxComplexityObserved = fn.complexity;
      if (fn.complexity >= 10) complexFunctionsCount += 1;

      if (fn.complexity >= 10) {
        const isHigh = fn.complexity >= 18;
        findings.push(
          createFinding({
            category: 'Code Quality',
            classification: 'Confirmed Issue',
            severity: isHigh ? 'High' : 'Medium',
            confidence: 'High',
            title: `High cyclomatic complexity in ${fn.name} (${fn.complexity})`,
            description: `Function "${fn.name}" has an estimated cyclomatic complexity of ${fn.complexity} across ${fn.loc} lines (max nesting ${fn.maxNesting}).`,
            evidence: [
              {
                file: file.relPath,
                line: fn.startLine,
                snippet: `function ${fn.name} (lines ${fn.startLine}-${fn.endLine}, complexity=${fn.complexity}, nesting=${fn.maxNesting})`,
                rule: 'cyclomatic-complexity',
              },
            ],
            whyItMatters: 'High branching density increases bug likelihood and makes unit testing all execution paths exponentially harder.',
            potentialImpact: 'Regressions during refactoring and uncovered edge-case failure paths.',
            recommendedSolution: 'Decompose conditional branches into small, pure helper functions and use early returns to flatten control flow.',
            verificationSteps: [
              `Inspect ${file.relPath}:${fn.startLine}-${fn.endLine} and extract cohesive sub-functions.`,
              'Add targeted unit tests covering each branch before and after refactoring.',
            ],
          })
        );
      } else if (fn.loc > 75 || fn.maxNesting >= 5) {
        findings.push(
          createFinding({
            category: 'Code Quality',
            classification: 'Confirmed Issue',
            severity: fn.loc > 140 ? 'High' : 'Medium',
            confidence: 'High',
            title: `Oversized or deeply nested function ${fn.name} (${fn.loc} LOC, depth ${fn.maxNesting})`,
            description: `Function "${fn.name}" spans ${fn.loc} non-empty lines with nesting depth ${fn.maxNesting}, reducing readability.`,
            evidence: [
              {
                file: file.relPath,
                line: fn.startLine,
                snippet: `${fn.name} (${fn.loc} LOC, nesting=${fn.maxNesting})`,
                rule: 'function-size-nesting',
              },
            ],
            whyItMatters: 'Long, deeply nested functions mix multiple levels of abstraction and obscure intent.',
            potentialImpact: 'Slower developer onboarding and higher defect rate when modifying nested conditions.',
            recommendedSolution: 'Split responsibilities into single-purpose functions and invert conditionals with guard clauses.',
            verificationSteps: [`Review ${file.relPath}:${fn.startLine}-${fn.endLine} and re-run test suite after extraction.`],
          })
        );
      }
    }

    // Large class check
    const lines = file.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const clsMatch = lines[i].match(/^\s*(?:export\s+)?class\s+([A-Za-z0-9_$]+)/);
      if (!clsMatch) continue;
      let depth = 0;
      let opened = false;
      let end = i;
      for (let j = i; j < lines.length; j++) {
        for (const ch of lines[j]) {
          if (ch === '{') { depth += 1; opened = true; }
          else if (ch === '}') depth -= 1;
        }
        end = j;
        if (opened && depth <= 0) break;
      }
      const classLoc = lines.slice(i, end + 1).filter((l) => l.trim()).length;
      if (classLoc > 300) {
        findings.push(
          createFinding({
            category: 'Code Quality',
            classification: 'Architectural Recommendation',
            severity: 'Medium',
            confidence: 'High',
            title: `Large class ${clsMatch[1]} (${classLoc} LOC)`,
            description: `Class "${clsMatch[1]}" spans ${classLoc} non-empty lines, indicating potential multi-responsibility accumulation.`,
            evidence: [{ file: file.relPath, line: i + 1, snippet: lines[i].trim(), rule: 'large-class' }],
            whyItMatters: 'God classes violate the Single Responsibility Principle and accumulate coupling.',
            potentialImpact: 'Harder unit isolation and frequent merge conflicts.',
            recommendedSolution: 'Extract cohesive collaborators or domain services out of the large class.',
            verificationSteps: [`Audit methods of ${clsMatch[1]} in ${file.relPath}:${i + 1} and separate distinct concerns.`],
          })
        );
      }
    }

    // Error-handling weaknesses
    const emptyCatchRegex = /catch\s*(?:\([^)]*\))?\s*\{\s*(?:\/\/[^\n]*)?\s*\}/g;
    for (const m of file.content.matchAll(emptyCatchRegex)) {
      const lineNum = file.content.slice(0, m.index).split(/\r?\n/).length;
      findings.push(
        createFinding({
          category: 'Code Quality',
          classification: 'Confirmed Issue',
          severity: 'Medium',
          confidence: 'High',
          title: `Empty catch block swallows errors in ${file.relPath}`,
          description: 'An empty catch block silently discards runtime exceptions without logging, rethrowing, or recovery.',
          evidence: [{ file: file.relPath, line: lineNum, snippet: m[0].replace(/\s+/g, ' '), rule: 'empty-catch' }],
          whyItMatters: 'Swallowed exceptions mask failures and leave the system in an inconsistent state.',
          potentialImpact: 'Silent data corruption or difficult-to-diagnose production incidents.',
          recommendedSolution: 'Log structured context and either recover explicitly or rethrow a domain error.',
          verificationSteps: [`Inspect ${file.relPath}:${lineNum} and add failure handling + negative-path unit test.`],
        })
      );
    }

    const swallowedPromiseRegex = /\.catch\s*\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/g;
    for (const m of file.content.matchAll(swallowedPromiseRegex)) {
      const lineNum = file.content.slice(0, m.index).split(/\r?\n/).length;
      findings.push(
        createFinding({
          category: 'Code Quality',
          classification: 'Confirmed Issue',
          severity: 'Medium',
          confidence: 'High',
          title: `Swallowed promise rejection in ${file.relPath}`,
          description: 'A promise `.catch(() => {})` handler discards asynchronous errors silently.',
          evidence: [{ file: file.relPath, line: lineNum, snippet: m[0], rule: 'swallowed-promise' }],
          whyItMatters: 'Unhandled or swallowed async rejections conceal failed I/O or background tasks.',
          potentialImpact: 'Dropped operations and misleading success states.',
          recommendedSolution: 'Propagate or log the rejection with diagnostic context.',
          verificationSteps: [`Inspect ${file.relPath}:${lineNum} and test rejection handling.`],
        })
      );
    }

    // Python bare except / pass
    if (file.ext === '.py') {
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\s*except(?:\s+Exception)?\s*:\s*$/.test(lines[i]) && /^\s*pass\s*$/.test(lines[i + 1])) {
          findings.push(
            createFinding({
              category: 'Code Quality',
              classification: 'Confirmed Issue',
              severity: 'Medium',
              confidence: 'High',
              title: `Bare except/pass swallows errors in ${file.relPath}`,
              description: 'Catching broad exceptions with `pass` hides unexpected runtime errors.',
              evidence: [{ file: file.relPath, line: i + 1, snippet: `${lines[i].trim()} / pass`, rule: 'python-bare-except' }],
              whyItMatters: 'Broad silent exception handlers obscure bugs and interrupt signals.',
              potentialImpact: 'Masked failures and broken invariants.',
              recommendedSolution: 'Catch specific exception types and log or handle failures explicitly.',
              verificationSteps: [`Inspect ${file.relPath}:${i + 1} and narrow the exception type.`],
            })
          );
        }
      }
    }

    // Inconsistent module patterns (mixed ESM + CJS, or excessive var)
    const pf = parsedByPath.get(file.relPath);
    if (pf) {
      const hasEsm = pf.imports.some((imp) => imp.mechanism === 'esm-import');
      const hasCjs = pf.imports.some((imp) => imp.mechanism === 'cjs-require');
      if (hasEsm && hasCjs) {
        findings.push(
          createFinding({
            category: 'Code Quality',
            classification: 'Confirmed Issue',
            severity: 'Low',
            confidence: 'High',
            title: `Mixed ESM import and CommonJS require in ${file.relPath}`,
            description: 'Module mixes ES module `import` syntax with `require()`, creating inconsistent module semantics.',
            evidence: [{ file: file.relPath, line: 1, snippet: 'Mixed esm-import and cjs-require', rule: 'mixed-module-syntax' }],
            whyItMatters: 'Mixed module systems complicate bundling, tree-shaking, and tooling compatibility.',
            potentialImpact: 'Runtime interop edge cases across Node/bundler environments.',
            recommendedSolution: 'Standardize on ES module `import`/`export` syntax throughout the file.',
            verificationSteps: [`Convert require() calls in ${file.relPath} to static ES imports and run tests.`],
          })
        );
      }

      if ((pf.kind === 'controller' || pf.kind === 'component') && pf.dbOps.length > 0) {
        findings.push(
          createFinding({
            category: 'Code Quality',
            classification: 'Architectural Recommendation',
            severity: 'Medium',
            confidence: 'High',
            title: `Direct database operations inside ${pf.kind} (${file.relPath})`,
            description: `${pf.kind} file executes ${pf.dbOps.length} database operation(s) directly instead of delegating to a service or repository layer.`,
            evidence: pf.dbOps.slice(0, 2).map((op) => ({
              file: file.relPath,
              line: op.line,
              snippet: op.snippet,
              rule: 'separation-of-concerns',
            })),
            whyItMatters: 'Mixing transport/UI concerns with persistence logic reduces reuse and testability.',
            potentialImpact: 'Tighter coupling to database schema and duplicated query logic across endpoints.',
            recommendedSolution: 'Extract persistence queries into a dedicated repository or service module.',
            verificationSteps: [`Move DB calls out of ${file.relPath} into a service/repository and add unit tests.`],
          })
        );
      }
    }
  }

  // Code duplication across files
  const duplicates = detectCodeDuplication(files);
  for (const dup of duplicates) {
    findings.push(
      createFinding({
        category: 'Code Quality',
        classification: 'Confirmed Issue',
        severity: 'Medium',
        confidence: 'High',
        title: `Duplicated logic detected across ${dup.locations.map((l) => l.file).join(', ')}`,
        description: `Identical normalized code block (${dup.locations[0].endLine - dup.locations[0].startLine + 1}+ lines) repeated in multiple locations.`,
        evidence: dup.locations.map((l) => ({
          file: l.file,
          line: l.startLine,
          snippet: `${l.preview} (lines ${l.startLine}-${l.endLine})`,
          rule: 'code-duplication',
        })),
        whyItMatters: 'Duplicated business logic diverges over time when bug fixes are applied to only one copy.',
        potentialImpact: 'Inconsistent behavior and multiplied maintenance cost.',
        recommendedSolution: 'Extract the shared logic into a single parameterized helper function or shared service.',
        verificationSteps: ['Extract shared helper, replace duplicate blocks, and verify existing tests pass.'],
      })
    );
  }

  return {
    findings,
    stats: {
      totalFunctions,
      complexFunctionsCount,
      maxComplexityObserved,
      duplicationCount: duplicates.length,
    },
  };
}
