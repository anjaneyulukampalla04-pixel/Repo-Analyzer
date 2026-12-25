#!/usr/bin/env node
import path from 'node:path';
import { DeveloperFeedbackStore, verifyRepositoryEvidence } from '../src/index.js';

function printHelp() {
  console.log(`Repo Analyzer Evidence Validation, Confidence Scoring & Feedback CLI

Usage:
  repo-analyzer-verify <repo-path> [options]

Options:
  --graph <json-path>     Path to architecture-graph.json
  --quality <json-path>   Path to quality-assessment.json
  --claims <json-path>    Path to external/AI claims JSON to cross-validate
  --out <dir>             Output directory for evidence-traceability.json & CROSS_VALIDATION_REPORT.md
  --refresh               Attempt to refresh stale references when source files changed
  --feedback-file <path>  Path to persistent developer feedback JSON file
  --mark-finding <id>     Submit feedback for finding ID (use with --verdict & --comment)
  --verdict <verdict>     correct | incorrect | insufficient_evidence | correction | reverify_requested
  --comment <text>        Optional explanation or correction note
  --reverify <fb-id>      Deterministically re-verify a recorded feedback item against live source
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
    feedbackFile: null,
    markFinding: null,
    verdict: 'reverify_requested',
    comment: '',
    reverifyFeedbackId: null,
  };
  for (let i = 1; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--graph' && args[i + 1]) opts.graphPath = args[++i];
    else if (flag === '--quality' && args[i + 1]) opts.qualityPath = args[++i];
    else if (flag === '--claims' && args[i + 1]) opts.claimsPath = args[++i];
    else if (flag === '--out' && args[i + 1]) opts.outDir = args[++i];
    else if (flag === '--refresh') opts.refresh = true;
    else if (flag === '--feedback-file' && args[i + 1]) opts.feedbackFile = args[++i];
    else if (flag === '--mark-finding' && args[i + 1]) opts.markFinding = args[++i];
    else if (flag === '--verdict' && args[i + 1]) opts.verdict = args[++i];
    else if (flag === '--comment' && args[i + 1]) opts.comment = args[++i];
    else if (flag === '--reverify' && args[i + 1]) opts.reverifyFeedbackId = args[++i];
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

  let feedbackOutput = null;
  if (parsed.feedbackFile || parsed.markFinding || parsed.reverifyFeedbackId) {
    const fbPath = parsed.feedbackFile || path.join(path.resolve(parsed.outDir), 'feedback.json');
    const store = new DeveloperFeedbackStore({ storagePath: fbPath });
    if (parsed.markFinding) {
      feedbackOutput = store._addRecord(parsed.markFinding, parsed.verdict, { comment: parsed.comment });
    }
    if (parsed.reverifyFeedbackId) {
      const fbRec = store.listFeedback().find((r) => r.feedbackId === parsed.reverifyFeedbackId);
      const targetFinding = fbRec
        ? result.validatedFindings.find((f) => f.id === fbRec.findingId)
        : null;
      if (targetFinding) {
        feedbackOutput = store.reverifyFeedbackItem(parsed.reverifyFeedbackId, {
          finding: targetFinding,
          rootDir: path.resolve(parsed.target),
        });
      }
    }
  }

  console.log(
    JSON.stringify(
      {
        summary: result.traceability.summary,
        reliabilityOverview: result.traceability.reliabilityOverview,
        feedback: feedbackOutput,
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
