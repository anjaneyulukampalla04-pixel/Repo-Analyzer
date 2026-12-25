import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChangedLineIndex, isChangedRightLine, parseUnifiedDiffPatch } from '../src/review/diff.js';
import { renderPullRequestReport } from '../src/review/report.js';
import { publishPullRequestReview } from '../src/review/publisher.js';

test('unified diff maps added and deleted lines, including multiple hunks', () => {
  const parsed = parseUnifiedDiffPatch('@@ -2,2 +2,3 @@\n a\n-old\n+new\n+extra\n@@ -20 +21,2 @@\n-x\n+y\n+z');
  assert.deepEqual([...parsed.addedLines], [3, 4, 21, 22]);
  assert.deepEqual([...parsed.deletedLines], [3, 20]);
});

test('only added right-side lines are commentable; missing patches are not', () => {
  const index = buildChangedLineIndex([{ filename: 'src/a.js', patch: '@@ -1 +1,2 @@\n old\n+new' }, { filename: 'bin.dat' }]);
  assert.equal(isChangedRightLine(index, 'src/a.js', 2), true);
  assert.equal(isChangedRightLine(index, 'src/a.js', 1), false);
  assert.equal(isChangedRightLine(index, 'bin.dat', 1), false);
});

test('report renders explicit evidence and strict status', () => {
  const text = renderPullRequestReport({ number: 4, title: 'Change', repository: 'o/r', base: { ref: 'main', sha: 'b' }, head: { ref: 'feature', sha: 'h' }, mode: 'strict', gateFailed: true, findings: [], files: { files: 1 }, analysis: {}, recommendations: [] });
  assert.match(text, /Strict gate failed/);
  assert.match(text, /No evidence-backed findings/);
});

test('publisher skips fork pull requests before attempting a write', async () => {
  const review = { repository: 'owner/repo', number: 7, head: { sha: 'head' }, mode: 'advisory' };
  const fetchImpl = async (url) => {
    if (String(url).includes('/files?') || String(url).includes('/commits?')) return { ok: true, json: async () => [] };
    return { ok: true, json: async () => ({ head: { sha: 'head', repo: { full_name: 'fork/repo' } }, base: { sha: 'base', ref: 'main' }, number: 7 }) };
  };
  const result = await publishPullRequestReview({ review, token: 'token', fetchImpl });
  assert.equal(result.reason, 'fork-read-only');
});

test('publisher revalidates comment line against the live diff', async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const u = String(url);
    if (init.method === 'POST') return { ok: true, status: 200, json: async () => ({ id: 1 }) };
    if (u.endsWith('/pulls/8')) return { ok: true, status: 200, json: async () => ({ head: { sha: 'h', repo: { full_name: 'owner/repo' } }, base: { sha: 'b', ref: 'main' }, number: 8 }) };
    if (u.includes('/files?')) return { ok: true, status: 200, json: async () => [{ filename: 'src/a.js', patch: '@@ -1 +1,2 @@\n old\n+new' }] };
    if (u.includes('/commits?') || u.includes('/reviews?')) return { ok: true, status: 200, json: async () => [] };
    throw new Error(`unexpected ${u}`);
  };
  const result = await publishPullRequestReview({ review: { repository: 'owner/repo', number: 8, head: { sha: 'h' }, mode: 'advisory', architectureImpact: 'impact', findings: [], comments: [{ path: 'src/a.js', line: 1, body: 'invalid old line' }, { path: 'src/a.js', line: 2, body: 'valid added line' }] }, token: 't', fetchImpl });
  assert.equal(result.published, true);
  const post = calls.find((c) => c.init.method === 'POST');
  const body = JSON.parse(post.init.body);
  assert.equal(body.comments.length, 1);
  assert.equal(body.comments[0].line, 2);
  assert.equal(body.event, 'COMMENT');
});
