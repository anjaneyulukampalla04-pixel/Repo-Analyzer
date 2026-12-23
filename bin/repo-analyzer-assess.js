#!/usr/bin/env node
import path from 'node:path';
import { writeQualityAssessmentArtifacts } from '../src/index.js';

function printHelp() {
  console.log(`Repo Analyzer Code Quality & Risk Assessment CLI

Usage:
  repo-analyzer-assess <repo-path> [options]

Options:
  --out <dir>            Output directory (default: ./quality-out)
  --run-tools            Run locally installed deterministic linters (eslint/ruff) if available
  --ai-findings <json>   Optional JSON file of AI-contextual architectural recommendations
  --include-tests        Include test files in static code quality/security scans
  -h, --help             Show this help message
`);
}

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    return { help: true };
  }

  const target = args[0];
  const opts = {
    target,
    out: path.join(process.cwd(), 'quality-out'),
    runTools: false,
    aiFindingsPath: null,
    includeTests: false,
  };

  for (let i = 1; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--out' && args[i + 1]) {
      opts.out = args[++i];
    } else if (flag === '--run-tools') {
      opts.runTools = true;
    } else if (flag === '--ai-findings' && args[i + 1]) {
      opts.aiFindingsPath = args[++i];
    } else if (flag === '--include-tests') {
      opts.includeTests = true;
    }
  }
  return opts;
}

function main() {
  const parsed = parseArgs(process.argv);
  if (parsed.help) {
    printHelp();
    process.exit(0);
  }
  if (!parsed.target) {
    printHelp();
    process.exit(1);
  }

  const result = writeQualityAssessmentArtifacts(parsed.target, parsed.out, {
    runTools: parsed.runTools,
    aiFindingsPath: parsed.aiFindingsPath,
    includeTests: parsed.includeTests,
  });

  console.log(JSON.stringify(result, null, 2));
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
