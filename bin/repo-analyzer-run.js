#!/usr/bin/env node
import path from 'node:path';
import { IncrementalCacheStore, computeRepoKey, writeFullAnalysisArtifacts } from '../src/index.js';

function printHelp() {
  console.log(`Repo Analyzer Unified Accuracy, Incremental Caching & Validation CLI

Usage:
  repo-analyzer-run <repo-path> [options]

Options:
  --out <dir>              Output directory (default: ./repo-analysis-out)
  --depth <mode>           Analysis depth: quick | standard | deep (default: standard)
  --strategy <mode>        Analysis strategy: full | incremental | targeted | validation-only (default: incremental)
  --cache-dir <dir>        Persistent incremental cache directory (default: <out>/.repo-analyzer-cache)
  --targets <list>         Comma-separated files/modules for targeted analysis
  --model-id <id>          Model identifier tracked in cache keys & history
  --prompt-version <ver>   Prompt template version tracked in cache keys & invalidation
  --rag-dir <dir>          Optional SQLite RAG storage dir for selective chunk/embedding updates
  --force-full             Bypass incremental reuse and force complete fresh analysis
  --refresh                Relocate stale evidence line references during validation-only
  --history                Print stored incremental analysis history for <repo-path> and exit
  --concurrency <n>        Max parallel module workers (default: 4)
  --max-retries <n>        Controlled retry limit per worker task (default: 2)
  --timeout-ms <ms>        Per-task timeout in milliseconds (default: 5000)
  --include-tests          Include test files in analysis
  --run-tools              Run locally installed deterministic linters (eslint/ruff)
  --no-png                 Skip CLI PNG rasterization attempt
  -h, --help               Show this help message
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
    strategy: 'incremental',
    cacheDir: null,
    targets: null,
    modelId: null,
    promptVersion: null,
    ragDir: null,
    forceFull: false,
    refresh: false,
    showHistory: false,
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
    else if (f === '--strategy' && args[i + 1]) opts.strategy = args[++i];
    else if (f === '--cache-dir' && args[i + 1]) opts.cacheDir = args[++i];
    else if (f === '--targets' && args[i + 1]) opts.targets = args[++i];
    else if (f === '--model-id' && args[i + 1]) opts.modelId = args[++i];
    else if (f === '--prompt-version' && args[i + 1]) opts.promptVersion = args[++i];
    else if (f === '--rag-dir' && args[i + 1]) opts.ragDir = args[++i];
    else if (f === '--force-full') opts.forceFull = true;
    else if (f === '--refresh') opts.refresh = true;
    else if (f === '--history') opts.showHistory = true;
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

  const effectiveCacheDir = parsed.cacheDir || path.join(path.resolve(parsed.outDir), '.repo-analyzer-cache');
  if (parsed.showHistory) {
    const store = new IncrementalCacheStore({ cacheDir: effectiveCacheDir });
    try {
      const history = await store.getHistory(computeRepoKey(path.resolve(parsed.target)), 50);
      console.log(JSON.stringify({ repo: path.resolve(parsed.target), cacheDir: effectiveCacheDir, history }, null, 2));
    } finally {
      store.close();
    }
    return;
  }

  const result = await writeFullAnalysisArtifacts(parsed.target, parsed.outDir, {
    depthMode: parsed.depthMode,
    strategy: parsed.strategy,
    cacheDir: effectiveCacheDir,
    targets: parsed.targets,
    modelId: parsed.modelId,
    promptVersion: parsed.promptVersion,
    ragDir: parsed.ragDir,
    forceFull: parsed.forceFull,
    refresh: parsed.refresh,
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
