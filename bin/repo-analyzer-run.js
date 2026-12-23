#!/usr/bin/env node
import path from 'node:path';
import { writeFullAnalysisArtifacts } from '../src/index.js';

function printHelp() {
  console.log(`Repo Analyzer Unified Accuracy, Validation & Reporting CLI

Usage:
  repo-analyzer-run <repo-path> [options]

Options:
  --out <dir>            Output directory (default: ./repo-analysis-out)
  --depth <mode>         Analysis depth: quick | standard | deep (default: standard)
  --concurrency <n>      Max parallel module workers (default: 4)
  --max-retries <n>      Controlled retry limit per worker task (default: 2)
  --timeout-ms <ms>      Per-task timeout in milliseconds (default: 5000)
  --include-tests        Include test files in analysis
  --run-tools            Run locally installed deterministic linters (eslint/ruff)
  --no-png               Skip CLI PNG rasterization attempt
  -h, --help             Show this help message
`);
}

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    return { help: true };
  }
  const opts = {
    target: args[0],
    outDir: path.join(process.cwd(), 'repo-analysis-out'),
    depthMode: 'standard',
    concurrency: 4,
    maxRetries: 2,
    timeoutMs: 5000,
    includeTests: false,
    runTools: false,
    skipPng: false,
  };
  for (let i = 1; i < args.length; i++) {
    const f = args[i];
    if (f === '--out' && args[i + 1]) opts.outDir = args[++i];
    else if (f === '--depth' && args[i + 1]) opts.depthMode = args[++i];
    else if (f === '--concurrency' && args[i + 1]) opts.concurrency = Number(args[++i]) || 4;
    else if (f === '--max-retries' && args[i + 1]) opts.maxRetries = Number(args[++i]) ?? 2;
    else if (f === '--timeout-ms' && args[i + 1]) opts.timeoutMs = Number(args[++i]) || 5000;
    else if (f === '--include-tests') opts.includeTests = true;
    else if (f === '--run-tools') opts.runTools = true;
    else if (f === '--no-png') opts.skipPng = true;
  }
  return opts;
}

async function main() {
  const parsed = parseArgs(process.argv);
  if (parsed.help) {
    printHelp();
    process.exit(0);
  }
  const result = await writeFullAnalysisArtifacts(parsed.target, parsed.outDir, {
    depthMode: parsed.depthMode,
    concurrency: parsed.concurrency,
    maxRetries: parsed.maxRetries,
    timeoutMs: parsed.timeoutMs,
    includeTests: parsed.includeTests,
    runTools: parsed.runTools,
    skipPng: parsed.skipPng,
  });
  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
