const API_VERSION = '2026-03-10';
const API_ROOT = 'https://api.github.com';

function validateRepository(repository) {
  const match = String(repository || '').match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (!match) throw new Error('Repository must use owner/repository format.');
  return { owner: match[1], repo: match[2] };
}

async function requestJson(url, { token, fetchImpl = fetch, method = 'GET', body = undefined } = {}) {
  const response = await fetchImpl(url, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': API_VERSION,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error(`GitHub API request failed with HTTP ${response.status}.`);
  return response.status === 204 ? null : response.json();
}

async function listPages(urlForPage, { token, fetchImpl, limit = 3000 } = {}) {
  const records = [];
  let page = 1;
  while (records.length < limit) {
    const pageItems = await requestJson(urlForPage(page), { token, fetchImpl });
    if (!Array.isArray(pageItems)) throw new Error('GitHub API returned an unexpected paginated response.');
    records.push(...pageItems);
    if (pageItems.length < 100) return { records, truncated: false };
    page += 1;
  }
  return { records: records.slice(0, limit), truncated: true };
}

export async function getPullRequestContext({ repository, pullNumber, token, fetchImpl = fetch }) {
  const { owner, repo } = validateRepository(repository);
  const number = Number(pullNumber);
  if (!Number.isInteger(number) || number < 1) throw new Error('Pull request number must be a positive integer.');
  const base = `${API_ROOT}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const pullRequest = await requestJson(`${base}/pulls/${number}`, { token, fetchImpl });
  if (!pullRequest?.head?.sha || !pullRequest?.base?.sha) throw new Error('Pull request response is missing base or head commit information.');
  const [filePage, commitPage] = await Promise.all([
    listPages((page) => `${base}/pulls/${number}/files?per_page=100&page=${page}`, { token, fetchImpl, limit: 3000 }),
    listPages((page) => `${base}/pulls/${number}/commits?per_page=100&page=${page}`, { token, fetchImpl, limit: 1000 }),
  ]);
  return {
    repository: `${owner}/${repo}`,
    number,
    title: pullRequest.title || '',
    body: pullRequest.body || '',
    state: pullRequest.state,
    base: { ref: pullRequest.base.ref, sha: pullRequest.base.sha },
    head: {
      ref: pullRequest.head.ref,
      sha: pullRequest.head.sha,
      repository: pullRequest.head.repo?.full_name || null,
      user: pullRequest.head.user?.login || null,
    },
    htmlUrl: pullRequest.html_url,
    author: pullRequest.user?.login || null,
    files: filePage.records,
    filesTruncated: filePage.truncated,
    commits: commitPage.records.map((commit) => ({
      sha: commit.sha,
      message: String(commit.commit?.message || '').split(/\r?\n/, 1)[0],
      author: commit.author?.login || commit.commit?.author?.name || null,
      date: commit.commit?.author?.date || null,
    })),
    commitsTruncated: commitPage.truncated,
  };
}

export async function listPullRequestReviews({ repository, pullNumber, token, fetchImpl = fetch }) {
  const { owner, repo } = validateRepository(repository);
  const base = `${API_ROOT}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  return (await listPages((page) => `${base}/pulls/${Number(pullNumber)}/reviews?per_page=100&page=${page}`, {
    token,
    fetchImpl,
    limit: 10000,
  })).records;
}

export async function createPullRequestReview({
  repository,
  pullNumber,
  token,
  commitId,
  body,
  comments = [],
  fetchImpl = fetch,
}) {
  const { owner, repo } = validateRepository(repository);
  const url = `${API_ROOT}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${Number(pullNumber)}/reviews`;
  return requestJson(url, {
    token,
    fetchImpl,
    method: 'POST',
    body: {
      commit_id: commitId,
      body,
      event: 'COMMENT',
      comments: comments.map((comment) => ({
        path: comment.path,
        line: comment.line,
        side: 'RIGHT',
        body: comment.body,
      })),
    },
  });
}

export { validateRepository };
