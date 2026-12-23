#!/usr/bin/env node
import path from 'node:path';
import { writeDashboardArtifacts } from '../src/index.js';

function printHelp() {
  console.log(`Repo Analyzer Professional HTML Report Dashboard CLI

Usage:
  repo-analyzer-dashboard <repo-path-or-work-dir> [options]

Options:
  --from-dir             Assemble dashboard from an existing $WORK_DIR with JSON/Markdown artifacts
  --out <dir>            Output directory for DASHBOARD_REPORT.html (default: ./dashboard-out)
  --depth <label>        Analysis depth label (e.g. Quick, Standard, Deep)
  --ai-findings <json>   Optional JSON file of AI-contextual findings
  --run-tools            Run locally installed deterministic linters (eslint/ruff)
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
    fromDir: false,
    outDir: null,
    depth: undefined,
    aiFindingsPath: null,
    runTools: false,
  };
  for (let i = 1; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--from-dir') opts.fromDir = true;
    else if (flag === '--out' && args[i + 1]) opts.outDir = args[++i];
    else if (flag === '--depth' && args[i + 1]) opts.depth = args[++i];
    else if (flag === '--ai-findings' && args[i + 1]) opts.aiFindingsPath = args[++i];
    else if (flag === '--run-tools') opts.runTools = true;
  }
  return opts;
}

function main() {
  const parsed = parseArgs(process.argv);
  if (parsed.help) {
    printHelp();
    process.exit(0);
  }
  const outDir = parsed.outDir || (parsed.fromDir ? parsed.target : path.join(process.cwd(), 'dashboard-out'));
  const result = writeDashboardArtifacts(parsed.target, outDir, {
    fromDir: parsed.fromDir,
    analysisDepth: parsed.depth,
    aiFindingsPath: parsed.aiFindingsPath,
    runTools: parsed.runTools,
  });
  console.log(JSON.stringify(result, null, 2));
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
