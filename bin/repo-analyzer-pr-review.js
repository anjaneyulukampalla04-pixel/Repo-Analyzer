#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPullRequestContext } from '../src/review/githubClient.js';
import { analyzePullRequest } from '../src/review/engine.js';
import { renderPullRequestReport, writePullRequestArtifacts } from '../src/review/report.js';
import { publishPullRequestReview } from '../src/review/publisher.js';

function eventPullNumber() {
  if (process.env.REPO_ANALYZER_PR_NUMBER) return Number(process.env.REPO_ANALYZER_PR_NUMBER);
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (eventPath && fs.existsSync(eventPath)) {
    const event = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
    return Number(event.pull_request?.number || event.number || event.inputs?.pull_number);
  }
  return 0;
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${String(value)}\n`);
}

async function main() {
  const command = process.argv[2] || 'analyze';
  if (!['analyze', 'publish'].includes(command)) throw new Error('Usage: repo-analyzer-pr-review.js <analyze|publish>');
  const repository = process.env.GITHUB_REPOSITORY;
  const number = eventPullNumber();
  if (!repository || !number) throw new Error('Set GITHUB_REPOSITORY and provide a pull request event or REPO_ANALYZER_PR_NUMBER.');
  if (command === 'publish') {
    const reviewPath = process.env.REPO_ANALYZER_REVIEW_JSON || path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'repo-analyzer-pr-review', 'pr-review.json');
    const review = JSON.parse(fs.readFileSync(reviewPath, 'utf8'));
    const result = await publishPullRequestReview({ review, token: process.env.GITHUB_TOKEN });
    console.log(`Review publish status: ${result.reason || 'published'}`);
    return;
  }
  const token = process.env.GITHUB_TOKEN;
  const pullRequest = await getPullRequestContext({ repository, pullNumber: number, token });
  const repoPath = process.env.GITHUB_WORKSPACE || process.cwd();
  let repositoryConfig = {};
  try { repositoryConfig = JSON.parse(fs.readFileSync(path.join(repoPath, '.repo-analyzer.json'), 'utf8')); } catch { /* optional configuration */ }
  const reviewConfig = repositoryConfig.review || {};
  const mode = process.env.REPO_ANALYZER_REVIEW_MODE || reviewConfig.mode || 'advisory';
  const review = await analyzePullRequest({ repoPath, pullRequest, mode, options: { depth: process.env.REPO_ANALYZER_DEPTH || reviewConfig.depth || repositoryConfig.depth || 'standard', includeTests: true, maxComments: reviewConfig.maxInlineComments, strictSeverities: reviewConfig.strictSeverities } });
  const outDir = process.env.REPO_ANALYZER_OUT_DIR || path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'repo-analyzer-pr-review');
  const artifacts = writePullRequestArtifacts(review, outDir);
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) fs.appendFileSync(summaryPath, `${renderPullRequestReport(review)}\n`);
  output('report-ready', 'true'); output('head-sha', pullRequest.head.sha); output('gate-failed', review.gateFailed); output('mode', mode);
  console.log(`PR review report written: ${artifacts.markdownPath}`);
  if (review.gateFailed) process.exitCode = 1;
}

main().catch((error) => { console.error(`Repo-Analyzer PR review failed: ${error.message}`); process.exitCode = 1; });
