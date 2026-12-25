import fs from 'node:fs';
import path from 'node:path';

export function renderPullRequestReport(review) {
  const lines = [`# Repo-Analyzer Pull Request Review`, '', `PR: [#${review.number} ${review.title}](${review.htmlUrl || ''})`, '', `- Repository: ${review.repository}`, `- Base: \`${review.base?.ref || ''}\` (${review.base?.sha || ''})`, `- Head: \`${review.head?.ref || ''}\` (${review.head?.sha || ''})`, `- Mode: ${review.mode}`, `- Status: ${review.gateFailed ? 'Strict gate failed' : 'Advisory results'}`, `- Analysis duration: ${review.durationMs} ms`, `- Files: ${review.files?.files || 0} (+${review.files?.additions || 0} / -${review.files?.deletions || 0})`, `- Modules analyzed: ${review.analysis?.modulesAnalyzed || 0}`, '', '## Summary', '', review.architectureImpact, '', '## Findings', ''];
  if (!review.findings?.length) lines.push('No evidence-backed findings were associated with changed files.');
  for (const f of review.findings || []) lines.push(`### ${f.severity}: ${f.title}`, '', `- Category: ${f.category}; ${f.classification}`, `- Confidence: ${f.confidenceCategory || f.confidence}; verification: ${f.verificationStatus}`, `- Affected: ${(f.affectedFiles || []).join(', ')}`, `- Evidence: ${(f.evidence || []).map((e) => `${e.file}:${e.startLine || e.line}`).join(', ') || 'none'}`, '', f.description || '', '', `Recommended fix: ${f.recommendedSolution || 'Review the evidence and add a targeted test.'}`, '');
  if (review.aiAssessment) lines.push('## Optional AI assessment', '', review.aiAssessment, '');
  lines.push('## Testing recommendations', '', ...(review.recommendations || []).map((x) => `- ${x}`), '', '_This report describes static analysis observations; validate findings in the project context._');
  return lines.join('\n');
}

export function writePullRequestArtifacts(review, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, 'pr-review.json');
  const markdownPath = path.join(outDir, 'PR_REVIEW_REPORT.md');
  fs.writeFileSync(jsonPath, `${JSON.stringify(review, null, 2)}\n`);
  fs.writeFileSync(markdownPath, `${renderPullRequestReport(review)}\n`);
  const generated = { jsonPath, markdownPath };
  if (review.artifacts?.architectureMermaid) {
    generated.architectureMermaidPath = path.join(outDir, 'architecture.mmd');
    fs.writeFileSync(generated.architectureMermaidPath, `${review.artifacts.architectureMermaid}\n`);
  }
  if (review.artifacts?.architectureSvg) {
    generated.architectureSvgPath = path.join(outDir, 'architecture.svg');
    fs.writeFileSync(generated.architectureSvgPath, review.artifacts.architectureSvg);
  }
  if (review.artifacts?.dashboardHtml) {
    generated.dashboardPath = path.join(outDir, 'analysis-dashboard.html');
    fs.writeFileSync(generated.dashboardPath, review.artifacts.dashboardHtml);
  }
  return generated;
}
