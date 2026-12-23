#!/usr/bin/env node
import path from 'node:path';
import { verifyRepositoryEvidence } from '../src/index.js';

function printHelp() {
  console.log(`Repo Analyzer Evidence Validation & Cross-Validation CLI

Usage:
  repo-analyzer-verify <repo-path> [options]

Options:
  --graph <json-path>     Path to architecture-graph.json
  --quality <json-path>   Path to quality-assessment.json
  --claims <json-path>    Path to external/AI claims JSON to cross-validate
  --out <dir>             Output directory for evidence-traceability.json & CROSS_VALIDATION_REPORT.md
  --refresh               Attempt to refresh stale references when source files changed
  -h, --help              Show this help message
`);
}

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    return { help: true };
  }
  const opts = {
    target: args[0],
    graphPath: null,
    qualityPath: null,
    claimsPath: null,
    outDir: path.join(process.cwd(), 'verify-out'),
    refresh: false,
  };
  for (let i = 1; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--graph' && args[i + 1]) opts.graphPath = args[++i];
    else if (flag === '--quality' && args[i + 1]) opts.qualityPath = args[++i];
    else if (flag === '--claims' && args[i + 1]) opts.claimsPath = args[++i];
    else if (flag === '--out' && args[i + 1]) opts.outDir = args[++i];
    else if (flag === '--refresh') opts.refresh = true;
  }
  return opts;
}

function main() {
  const parsed = parseArgs(process.argv);
  if (parsed.help) {
    printHelp();
    process.exit(0);
  }
  const result = verifyRepositoryEvidence(parsed.target, {
    graphPath: parsed.graphPath,
    qualityPath: parsed.qualityPath,
    claimsPath: parsed.claimsPath,
    outDir: parsed.outDir,
    refresh: parsed.refresh,
  });
  console.log(
    JSON.stringify(
      {
        summary: result.traceability.summary,
        files: result.files,
      },
      null,
      2
    )
  );
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
