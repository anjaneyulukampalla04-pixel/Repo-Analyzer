import { createFinding } from './classifier.js';

/**
 * Assess deterministic performance risk indicators (N+1 loops, sync blocking I/O
 * in server paths, nested collection scans, and unbounded queries).
 * @param {Array<object>} files
 * @param {object} graph
 * @returns {{ findings: Array<object>, stats: object }}
 */
export function assessPerformanceRisks(files, graph) {
  const findings = [];
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

  for (const file of files) {
    const lines = file.content.split(/\r?\n/);
    const node = nodeById.get(file.relPath);
    const isCliScript = /^(bin|cli|scripts)\//i.test(file.relPath);
    const isServerRuntime =
      !isCliScript &&
      Boolean(
        node &&
          (['controller', 'service'].includes(node.kind) ||
            (node.kind === 'entrypoint' && /\.(?:listen|get|post|put|delete|use)\s*\(|createServer\s*\(/.test(file.content)))
      );

    // 1. N+1 query or external HTTP calls inside loops (tracked via clean brace-depth stack)
    let braceDepth = 0;
    const loopStack = [];

    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      const trimmed = lines[i].trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#')) continue;

      const codeOnly = trimmed
        .replace(/'(?:\\.|[^'\\])*'/g, "''")
        .replace(/"(?:\\.|[^"\\])*"/g, '""')
        .replace(/`(?:\\.|[^`\\])*`/g, '``');

      const startsLoop =
        /^(?:for|while)\s*\(/.test(codeOnly) ||
        /^for\s+.+\s+in\s+/.test(codeOnly) ||
        /\.(?:forEach|map)\s*\(\s*(?:async\s*)?\(?[^)]*\)?\s*=>\s*\{/.test(codeOnly);

      if (startsLoop) {
        loopStack.push({ startLine: lineNum, entryDepth: braceDepth });
      }

      if (loopStack.length > 0) {
        if (
          /\bawait\b.*\.(?:query|execute|find|findOne|findUnique|findMany|save|insert|update|delete)\s*\(/.test(codeOnly) ||
          /\bawait\s+(?:fetch|axios(?:\.\w+)?|got)\s*\(/.test(codeOnly)
        ) {
          findings.push(
            createFinding({
              category: 'Performance',
              classification: 'Potential Risk',
              severity: 'High',
              confidence: 'Medium',
              title: `Potential N+1 I/O or query inside loop in ${file.relPath}`,
              description: `Awaited database or network operation detected inside a loop starting near line ${loopStack[0].startLine}.`,
              evidence: [{ file: file.relPath, line: lineNum, snippet: trimmed, rule: 'n-plus-one-loop' }],
              whyItMatters: 'Sequential I/O inside loops multiplies round-trip latency linearly with collection size.',
              potentialImpact: 'High endpoint tail latency, connection pool exhaustion, and rate-limit failures under load.',
              recommendedSolution: 'Batch queries (`WHERE id IN (...)`), prefetch relations, or bound concurrency with `Promise.all` / chunking.',
              verificationSteps: [`Profile ${file.relPath}:${lineNum} with multi-item input and verify query count remains O(1).`],
            })
          );
        }

        // Nested loop + linear scan
        if (loopStack.length >= 2 && /\.(?:find|includes|indexOf|filter|some)\s*\(/.test(codeOnly) && !/\.includes\s*\(\s*['"]/.test(trimmed)) {
          findings.push(
            createFinding({
              category: 'Performance',
              classification: 'Potential Risk',
              severity: 'Medium',
              confidence: 'Medium',
              title: `Quadratic nested loop with linear scan in ${file.relPath}`,
              description: 'Inner array scan inside nested iteration can degrade to O(n*m) or O(n^2) time complexity.',
              evidence: [{ file: file.relPath, line: lineNum, snippet: trimmed, rule: 'nested-loop-scan' }],
              whyItMatters: 'Quadratic collection scans become CPU bottlenecks as dataset sizes grow.',
              potentialImpact: 'Event-loop stalls or request timeouts on larger payloads.',
              recommendedSolution: 'Pre-index the lookup collection in a `Map` or `Set` before iterating for O(1) lookups.',
              verificationSteps: [`Benchmark ${file.relPath}:${lineNum} before and after replacing linear lookup with a Map/Set.`],
            })
          );
        }
      }

      for (const ch of codeOnly) {
        if (ch === '{') braceDepth += 1;
        else if (ch === '}') {
          braceDepth = Math.max(0, braceDepth - 1);
          while (loopStack.length > 0 && braceDepth <= loopStack[loopStack.length - 1].entryDepth) {
            loopStack.pop();
          }
        }
      }

      // 2. Synchronous blocking I/O inside server/request runtime paths
      if (
        isServerRuntime &&
        /\b(?:readFileSync|writeFileSync|appendFileSync|existsSync|execSync|spawnSync)\s*\(/.test(trimmed) &&
        !/existsSync/.test(trimmed) // existsSync is occasionally used at init; keep focus on heavy I/O
      ) {
        findings.push(
          createFinding({
            category: 'Performance',
            classification: 'Potential Risk',
            severity: 'Medium',
            confidence: 'Medium',
            title: `Synchronous blocking I/O in runtime ${node.kind} (${file.relPath})`,
            description: 'Synchronous filesystem or subprocess API blocks the Node.js event loop while executing.',
            evidence: [{ file: file.relPath, line: lineNum, snippet: trimmed, rule: 'sync-blocking-io' }],
            whyItMatters: 'Blocking the single-threaded event loop stalls all concurrent requests in the process.',
            potentialImpact: 'Degraded throughput and elevated p99 latency under concurrent traffic.',
            recommendedSolution: 'Switch to asynchronous `fs/promises` or non-blocking child_process APIs outside startup initialization.',
            verificationSteps: [`Confirm whether ${file.relPath}:${lineNum} runs per-request and migrate to async I/O if so.`],
          })
        );
      }

      // 3. Unbounded SELECT * queries without LIMIT
      if (
        /\bSELECT\s+\*\s+FROM\b/i.test(trimmed) &&
        !/\bLIMIT\b/i.test(trimmed) &&
        !/\bWHERE\b/i.test(trimmed)
      ) {
        findings.push(
          createFinding({
            category: 'Performance',
            classification: 'Potential Risk',
            severity: 'Low',
            confidence: 'Medium',
            title: `Unbounded SELECT * query without WHERE/LIMIT in ${file.relPath}`,
            description: 'Query selects all columns and rows without pagination or filtering bounds.',
            evidence: [{ file: file.relPath, line: lineNum, snippet: trimmed, rule: 'unbounded-select' }],
            whyItMatters: 'Unbounded table scans transfer excessive rows and spike memory/network usage as tables grow.',
            potentialImpact: 'Slow queries and memory pressure in API workers.',
            recommendedSolution: 'Project only required columns and enforce explicit `LIMIT`/pagination parameters.',
            verificationSteps: [`Inspect ${file.relPath}:${lineNum} and add column selection + pagination bounds.`],
          })
        );
      }
    }
  }

  return {
    findings,
    stats: {
      performanceFindingsCount: findings.length,
    },
  };
}
