#!/usr/bin/env node
import path from 'node:path';
import { createRagEngine, scanRepository, parseSourceFile, buildArchitectureGraph } from '../src/index.js';

function printHelp() {
  console.log(`Repo Analyzer RAG Code Intelligence & Retrieval CLI

Usage:
  repo-analyzer-rag index <repo-path> [--storage <dir>] [--repo-id <id>] [--include-tests]
  repo-analyzer-rag search <repo-id> "<query>" [--storage <dir>] [--top-k <n>] [--lang <lang>] [--type <symbolType>] [--expand]
  repo-analyzer-rag update <repo-id> [<repo-path>] [--storage <dir>]
  repo-analyzer-rag status <repo-id> [--storage <dir>]
  repo-analyzer-rag delete <repo-id> [--storage <dir>]

Options:
  --storage <dir>   Persistent SQLite index directory (default: ./.repo-analyzer-rag)
  --repo-id <id>    Explicit repository index ID
  --top-k <n>       Number of hybrid retrieval results (default: 8)
  --lang <lang>     Metadata filter by language (e.g. javascript, python, markdown)
  --type <type>     Metadata filter by symbolType (function, class, method, module, documentation, configuration)
  --path <prefix>   Metadata filter by file path prefix
  --expand          Expand retrieved chunks with parent class/module & graph context
  --include-tests   Include test files in ingestion
  -h, --help        Show this help message
`);
}

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    return { help: true };
  }
  const command = args[0];
  const opts = {
    command,
    positional: [],
    storageDir: path.join(process.cwd(), '.repo-analyzer-rag'),
    repoId: null,
    topK: 8,
    filters: {},
    expand: false,
    includeTests: false,
  };

  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === '--storage' && args[i + 1]) opts.storageDir = args[++i];
    else if (a === '--repo-id' && args[i + 1]) opts.repoId = args[++i];
    else if (a === '--top-k' && args[i + 1]) opts.topK = Number(args[++i]) || 8;
    else if (a === '--lang' && args[i + 1]) opts.filters.language = args[++i];
    else if (a === '--type' && args[i + 1]) opts.filters.symbolType = args[++i];
    else if (a === '--path' && args[i + 1]) opts.filters.pathPrefix = args[++i];
    else if (a === '--expand') opts.expand = true;
    else if (a === '--include-tests') opts.includeTests = true;
    else if (!a.startsWith('-')) opts.positional.push(a);
  }
  return opts;
}

async function main() {
  const parsed = parseArgs(process.argv);
  if (parsed.help) {
    printHelp();
    process.exit(0);
  }

  const engine = await createRagEngine({ storageDir: parsed.storageDir });
  try {
    if (parsed.command === 'index') {
      const repoPath = parsed.positional[0];
      if (!repoPath) throw new Error('Missing <repo-path>.');
      const scan = scanRepository(repoPath, { includeTests: parsed.includeTests });
      const knownFiles = new Set(scan.files.map((f) => f.relPath));
      const parsedFiles = scan.files.map((f) => parseSourceFile(f, { knownFiles, packageJson: scan.packageJson }));
      const graph = buildArchitectureGraph({ repoName: scan.repoName, rootDir: scan.rootDir, repoMeta: scan.repoMeta, parsedFiles });
      const res = await engine.indexRepository(repoPath, {
        repoId: parsed.repoId || undefined,
        includeTests: parsed.includeTests,
        graph,
      });
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    if (parsed.command === 'search') {
      const [repoId, query] = parsed.positional;
      if (!repoId || !query) throw new Error('Usage: repo-analyzer-rag search <repo-id> "<query>"');
      const res = await engine.search(repoId, query, {
        topK: parsed.topK,
        filters: parsed.filters,
        expandContext: parsed.expand,
      });
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    if (parsed.command === 'update') {
      const [repoId, repoPath] = parsed.positional;
      if (!repoId) throw new Error('Missing <repo-id>.');
      const res = await engine.updateRepositoryIndex(repoId, repoPath || null, { includeTests: parsed.includeTests });
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    if (parsed.command === 'status') {
      const repoId = parsed.positional[0];
      if (!repoId) throw new Error('Missing <repo-id>.');
      const res = await engine.status(repoId);
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    if (parsed.command === 'delete') {
      const repoId = parsed.positional[0];
      if (!repoId) throw new Error('Missing <repo-id>.');
      const res = await engine.deleteRepositoryIndex(repoId);
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    printHelp();
    process.exit(1);
  } finally {
    engine.close();
  }
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
