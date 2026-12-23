#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { createRepositoryAssistant, startChatServer } from '../src/index.js';

function printHelp() {
  console.log(`Repo Analyzer Conversational Repository Assistant CLI

Usage:
  repo-analyzer-chat <repo-path> [options]

Options:
  --ask "<question>"     Ask a single question and output JSON response (ideal for agent/CLI use)
  --session <id>         Use or resume a specific session ID
  --session-file <path>  Persist/restore multi-turn conversation state across CLI invocations
  --provider <name>      LLM provider: local (default) | openai | anthropic
  --model <name>         Optional model override for external provider
  --allow-external-llm   Explicitly allow sending sanitized snippets to configured external LLM
  --serve                Start local interactive Dashboard + Chat HTTP server
  --port <n>             Port for --serve (default: 4173)
  -h, --help             Show this help message
`);
}

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    return { help: true };
  }
  const opts = {
    repos: [],
    ask: null,
    sessionId: null,
    sessionFile: null,
    provider: 'local',
    model: null,
    allowExternalLlm: false,
    serve: false,
    port: 4173,
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--ask' && args[i + 1]) opts.ask = args[++i];
    else if (a === '--session' && args[i + 1]) opts.sessionId = args[++i];
    else if (a === '--session-file' && args[i + 1]) opts.sessionFile = args[++i];
    else if (a === '--provider' && args[i + 1]) opts.provider = args[++i];
    else if (a === '--model' && args[i + 1]) opts.model = args[++i];
    else if (a === '--allow-external-llm') opts.allowExternalLlm = true;
    else if (a === '--serve') opts.serve = true;
    else if (a === '--port' && args[i + 1]) opts.port = Number(args[++i]) || 4173;
    else if (!a.startsWith('-')) opts.repos.push(a);
  }
  return opts;
}

async function main() {
  const parsed = parseArgs(process.argv);
  if (parsed.help || parsed.repos.length === 0) {
    printHelp();
    process.exit(parsed.help ? 0 : 1);
  }

  const { manager, primaryDashboardHtml } = createRepositoryAssistant(parsed.repos, {
    providerConfig: { provider: parsed.provider, model: parsed.model },
    privacyPolicy: { allowExternalLlm: parsed.allowExternalLlm },
  });

  const firstRepoId = manager.listRepositories()[0]?.repoId;
  let activeSessionId = parsed.sessionId || undefined;

  if (parsed.sessionFile && fs.existsSync(path.resolve(parsed.sessionFile))) {
    try {
      const saved = JSON.parse(fs.readFileSync(path.resolve(parsed.sessionFile), 'utf8'));
      manager.importSession(saved);
      activeSessionId = saved.sessionId;
    } catch {
      // Ignore corrupt/mismatched state file and start fresh session
    }
  }

  if (parsed.serve) {
    const srv = await startChatServer({
      manager,
      dashboardHtml: primaryDashboardHtml,
      port: parsed.port,
    });
    console.log(`Repo-Analyzer Chat & Dashboard server running at ${srv.url}`);
    return;
  }

  if (parsed.ask) {
    const result = await manager.ask({
      sessionId: activeSessionId,
      repoId: firstRepoId,
      query: parsed.ask,
    });
    if (parsed.sessionFile) {
      const absSessionFile = path.resolve(parsed.sessionFile);
      fs.mkdirSync(path.dirname(absSessionFile), { recursive: true });
      fs.writeFileSync(absSessionFile, JSON.stringify(manager.exportSession(result.sessionId), null, 2), 'utf8');
    }
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  // Interactive terminal REPL
  const session = manager.createSession(firstRepoId, parsed.sessionId || undefined);
  console.log(`Interactive session started for "${firstRepoId}" (session: ${session.sessionId}). Type "exit" to quit.`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'repo-chat> ' });
  rl.prompt();
  rl.on('line', async (line) => {
    const q = line.trim();
    if (!q) {
      rl.prompt();
      return;
    }
    if (q === 'exit' || q === 'quit') {
      rl.close();
      return;
    }
    try {
      const res = await manager.ask({ sessionId: session.sessionId, repoId: firstRepoId, query: q });
      console.log(`\n${res.answer}\n`);
      if (res.sourceReferences.length > 0) {
        console.log(
          'Sources:',
          res.sourceReferences.map((r) => `${r.file}:${r.startLine}-${r.endLine}`).join(', ')
        );
      }
      console.log(`[${res.evidenceType} | ${res.verificationStatus}]\n`);
    } catch (err) {
      console.error(`Error: ${err.message}`);
    }
    rl.prompt();
  });
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
