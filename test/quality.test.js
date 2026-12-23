import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assessRepositoryQuality, writeQualityAssessmentArtifacts } from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const FIXTURES_DIR = path.join(__dirname, 'fixtures');

describe('AI Code Quality & Risk Assessment Engine', () => {
  it('detects code smells, security risks with strict secret redaction, N+1 loops, sync I/O, and missing tests in risky-app', () => {
    const { report, markdown } = assessRepositoryQuality(path.join(FIXTURES_DIR, 'risky-app'));
    const { findings, healthOverview } = report;

    // Secret redaction guarantee: raw token MUST NEVER appear in JSON or Markdown
    const rawSecret = 'sk_live_' + '99887766554433221100';
    assert.ok(!JSON.stringify(report).includes(rawSecret), 'Raw secret must never appear in report JSON');
    assert.ok(!markdown.includes(rawSecret), 'Raw secret must never appear in Markdown report');
    assert.ok(markdown.includes('[REDACTED:len='), 'Redacted marker expected in report');

    // Category separation checks
    assert.ok(findings.some((f) => f.category === 'Code Quality' && f.title.includes('cyclomatic complexity')));
    assert.ok(findings.some((f) => f.category === 'Code Quality' && f.title.includes('Duplicated logic')));
    assert.ok(findings.some((f) => f.category === 'Code Quality' && f.title.includes('Empty catch')));
    assert.ok(findings.some((f) => f.category === 'Security' && f.title.includes('Unsafe SQL')));
    assert.ok(findings.some((f) => f.category === 'Security' && f.title.includes('TLS certificate verification disabled')));
    assert.ok(findings.some((f) => f.category === 'Security' && f.title.includes('Unpinned or insecure dependency')));
    assert.ok(findings.some((f) => f.category === 'Performance' && f.title.includes('N+1')));
    assert.ok(findings.some((f) => f.category === 'Performance' && f.title.includes('Synchronous blocking I/O')));
    assert.ok(findings.some((f) => f.category === 'Maintainability' && f.title.includes('No automated test suite')));

    // Verify required finding schema fields & actionable recommendations
    for (const f of findings) {
      assert.ok(f.id);
      assert.ok(f.category);
      assert.ok(['Confirmed Issue', 'Potential Risk', 'Architectural Recommendation'].includes(f.classification));
      assert.ok(['Critical', 'High', 'Medium', 'Low', 'Informational'].includes(f.severity));
      assert.ok(['High', 'Medium', 'Low'].includes(f.confidence));
      assert.ok(f.whyItMatters);
      assert.ok(f.potentialImpact);
      assert.ok(f.recommendedSolution);
      assert.ok(Array.isArray(f.verificationSteps) && f.verificationSteps.length > 0);
    }

    // Scoring methodology transparency
    assert.ok(report.scoringMethodology.formula);
    assert.ok(healthOverview.deterministicOverallIndex < 100);
  });

  it('detects architecture risks across circular-deps and multi-module-app', () => {
    const circ = assessRepositoryQuality(path.join(FIXTURES_DIR, 'circular-deps'));
    assert.ok(
      circ.report.findings.some((f) => f.category === 'Architecture Risk' && f.title.includes('Circular dependency'))
    );

    const multi = assessRepositoryQuality(path.join(FIXTURES_DIR, 'multi-module-app'));
    assert.ok(multi.report.healthOverview.indicators.architecture.cycleCount === 0);
  });

  it('resists false positives on clean, well-structured code (clean-app and Repo-Analyzer itself)', () => {
    const clean = assessRepositoryQuality(path.join(FIXTURES_DIR, 'clean-app'));
    assert.equal(clean.report.findings.length, 0, `Expected 0 findings on clean-app, got: ${clean.report.findings.map((f) => f.title).join('; ')}`);
    assert.equal(clean.report.healthOverview.deterministicOverallIndex, 100);

    // Self-assessment on Repo-Analyzer must produce zero Critical or High security/code-quality false positives
    const selfAssess = assessRepositoryQuality(ROOT_DIR);
    const highSecurity = selfAssess.report.findings.filter(
      (f) => f.category === 'Security' && (f.severity === 'Critical' || f.severity === 'High')
    );
    assert.equal(
      highSecurity.length,
      0,
      `Unexpected High/Critical security false positives in Repo-Analyzer: ${highSecurity.map((f) => f.title).join('; ')}`
    );
  });

  it('writes JSON and Markdown artifacts via API and CLI, and merges AI contextual recommendations', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-assess-'));
    try {
      const aiFile = path.join(outDir, 'ai-findings.json');
      fs.writeFileSync(
        aiFile,
        JSON.stringify({
          findings: [
            {
              category: 'Architecture Risk',
              title: 'Consider splitting controller validation from orchestration',
              description: 'Contextual architectural recommendation from Stage 7 review.',
              severity: 'Medium',
              confidence: 'Medium',
              affectedFiles: ['src/controllers/badController.js'],
              whyItMatters: 'Keeps transport handlers thin and reusable.',
              potentialImpact: 'Tighter coupling to HTTP transport.',
              recommendedSolution: 'Extract request validation into middleware.',
              verificationSteps: ['Unit test service independently from Express req/res.'],
            },
          ],
        })
      );

      const cliOut = path.join(outDir, 'cli');
      const stdout = execFileSync(
        process.execPath,
        [
          path.join(ROOT_DIR, 'bin', 'repo-analyzer-assess.js'),
          path.join(FIXTURES_DIR, 'risky-app'),
          '--out',
          cliOut,
          '--ai-findings',
          aiFile,
        ],
        { encoding: 'utf8' }
      );
      const summary = JSON.parse(stdout);
      assert.ok(fs.existsSync(summary.files.jsonPath));
      assert.ok(fs.existsSync(summary.files.markdownPath));

      const md = fs.readFileSync(summary.files.markdownPath, 'utf8');
      assert.match(md, /## 1\. Repository Health Overview/);
      assert.match(md, /## Confirmed Issues/);
      assert.match(md, /## Potential Risks/);
      assert.match(md, /## Architectural Recommendations/);
      assert.match(md, /Consider splitting controller validation/);

      const apiRes = writeQualityAssessmentArtifacts(path.join(FIXTURES_DIR, 'clean-app'), path.join(outDir, 'api'));
      assert.ok(fs.existsSync(apiRes.files.markdownPath));
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
});
