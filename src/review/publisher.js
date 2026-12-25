import { buildChangedLineIndex, isChangedRightLine } from './diff.js';
import { createPullRequestReview, getPullRequestContext, listPullRequestReviews } from './githubClient.js';

const markerFor = (sha, mode) => `<!-- repo-analyzer-review:${sha}:${mode} -->`;

/** Publish one COMMENT review after checking fork status, current head SHA, and changed-line locations. */
export async function publishPullRequestReview({ review, token, fetchImpl = fetch }) {
  const current = await getPullRequestContext({ repository: review.repository, pullNumber: review.number, token, fetchImpl });
  if (current.head.sha !== review.head?.sha) return { published: false, reason: 'head-changed' };
  if (!current.head.repository || current.head.repository.toLowerCase() !== review.repository.toLowerCase()) return { published: false, reason: 'fork-read-only' };
  if (review.mode === 'manual') return { published: false, reason: 'manual-report-only' };
  const marker = markerFor(current.head.sha, review.mode);
  const prior = await listPullRequestReviews({ repository: review.repository, pullNumber: review.number, token, fetchImpl });
  if (prior.some((r) => String(r.body || '').includes(marker))) return { published: false, reason: 'already-published' };
  const lines = buildChangedLineIndex(current.files);
  const comments = (review.comments || []).filter((c) => isChangedRightLine(lines, c.path, c.line)).slice(0, 8);
  const body = `${marker}\n## Repo-Analyzer review\n\n${review.architectureImpact}\n\n${review.findings?.length || 0} evidence-backed finding(s); ${comments.length} inline comment(s). See the uploaded PR_REVIEW_REPORT.md artifact for details.\n\nAnalysis mode: ${review.mode}.`;
  try {
    await createPullRequestReview({ repository: review.repository, pullNumber: review.number, token, commitId: current.head.sha, body, comments, fetchImpl });
  } catch (error) {
    if (/HTTP 403|HTTP 404|HTTP 422/.test(error.message)) return { published: false, reason: 'github-permission-or-validation', detail: error.message };
    throw error;
  }
  return { published: true, comments: comments.length };
}
