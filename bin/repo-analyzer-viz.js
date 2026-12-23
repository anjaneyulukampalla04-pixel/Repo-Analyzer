#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  writeVisualizationArtifacts,
  renderAllFromGraph,
  persistRenderedBundle,
} from '../src/index.js';

function printHelp() {
  console.log(`Repo Analyzer Interactive Visualization CLI

Usage:
  repo-analyzer-viz analyze <repo-path> [options]
  repo-analyzer-viz render <architecture-graph.json> [options]

Options:
  --out <dir>                 Output directory (default: <repo-path>/.repo-analyzer-out or ./viz-out)
  --enrich <json-path>        Optional JSON metadata overrides to enrich modules
  --include-tests             Include test/spec files in the architecture graph
  --cluster-threshold <n>     Node threshold for clustered overview (default: 35)
  --clustered                 Force clustered Mermaid/SVG output
  --full                      Force unclustered full Mermaid/SVG output
  --no-png                    Skip CLI PNG export attempt
  -h, --help                  Show this help message
`);
}

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    return { help: true };
  }

  const command = args[0];
  const target = args[1];
  const opts = {
    command,
    target,
    out: null,
    enrichPath: null,
    includeTests: false,
    clusterThreshold: 35,
    clustered: undefined,
    skipPng: false,
  };

  for (let i = 2; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--out' && args[i + 1]) {
      opts.out = args[++i];
    } else if (flag === '--enrich' && args[i + 1]) {
      opts.enrichPath = args[++i];
    } else if (flag === '--include-tests') {
      opts.includeTests = true;
    } else if (flag === '--cluster-threshold' && args[i + 1]) {
      opts.clusterThreshold = Number(args[++i]) || 35;
    } else if (flag === '--clustered') {
      opts.clustered = true;
    } else if (flag === '--full') {
      opts.clustered = false;
    } else if (flag === '--no-png') {
      opts.skipPng = true;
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

  if (!parsed.target || !['analyze', 'render'].includes(parsed.command)) {
    printHelp();
    process.exit(1);
  }

  if (parsed.command === 'analyze') {
    const outDir = parsed.out || path.join(process.cwd(), 'viz-out');
    const result = writeVisualizationArtifacts(parsed.target, outDir, {
      enrichPath: parsed.enrichPath,
      includeTests: parsed.includeTests,
      clusterThreshold: parsed.clusterThreshold,
      clustered: parsed.clustered,
      skipPng: parsed.skipPng,
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (parsed.command === 'render') {
    const graphPath = path.resolve(parsed.target);
    const graph = JSON.parse(fs.readFileSync(graphPath, 'utf8'));
    const outDir = parsed.out || path.dirname(graphPath);
    const bundle = renderAllFromGraph(graph, { clustered: parsed.clustered });
    const result = persistRenderedBundle(bundle, outDir, { skipPng: parsed.skipPng });
    console.log(JSON.stringify(result, null, 2));
  }
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
