#!/usr/bin/env node
import path from 'node:path';
import { writeComparisonArtifacts } from '../src/index.js';

function printHelp() {
  console.log(`Repo Analyzer Repository Comparison Engine CLI

Usage:
  repo-analyzer-compare <repoA> <repoB> [options]

Options:
  --out <dir>            Output directory (default: ./compare-out)
  --depth <mode>         Analysis depth when analyzing local/cloned repos: quick | standard | deep
  --cache-dir <dir>      Directory for revision + config analysis cache reuse
  --dimensions <list>    Comma-separated dimensions (architecture,techStack,modules,dependencies,codeQuality,security,performance)
  --label-a <name>       Display label override for Repository A
  --label-b <name>       Display label override for Repository B
  --include-tests        Include test files in repository scans
  --no-clone             Disallow cloning remote Git URLs
  -h, --help             Show this help message
`);
}

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    return { help: true };
  }
  const opts = {
    positional: [],
    outDir: path.join(process.cwd(), 'compare-out'),
    depthMode: 'standard',
    cacheDir: null,
    dimensions: null,
    labelA: undefined,
    labelB: undefined,
    includeTests: false,
    allowClone: true,
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--out' && args[i + 1]) opts.outDir = args[++i];
    else if (a === '--depth' && args[i + 1]) opts.depthMode = args[++i];
    else if (a === '--cache-dir' && args[i + 1]) opts.cacheDir = args[++i];
    else if (a === '--dimensions' && args[i + 1]) opts.dimensions = args[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--label-a' && args[i + 1]) opts.labelA = args[++i];
    else if (a === '--label-b' && args[i + 1]) opts.labelB = args[++i];
    else if (a === '--include-tests') opts.includeTests = true;
    else if (a === '--no-clone') opts.allowClone = false;
    else if (!a.startsWith('-')) opts.positional.push(a);
  }
  return opts;
}

async function main() {
  const parsed = parseArgs(process.argv);
  if (parsed.help || parsed.positional.length < 2) {
    printHelp();
    process.exit(parsed.help ? 0 : 1);
  }

  const [repoA, repoB] = parsed.positional;
  const result = await writeComparisonArtifacts(repoA, repoB, parsed.outDir, {
    depthMode: parsed.depthMode,
    cacheDir: parsed.cacheDir,
    dimensions: parsed.dimensions,
    labelA: parsed.labelA,
    labelB: parsed.labelB,
    includeTests: parsed.includeTests,
    allowClone: parsed.allowClone,
  });

  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
