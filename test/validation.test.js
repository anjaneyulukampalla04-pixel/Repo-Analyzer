import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEPTH_PROFILES,
  checkCrossAgentConsistency,
  computeAnalysisCoverage,
  createAnalysisPlan,
  defaultModuleWorker,
  resolveDepthProfile,
  runOrchestratedAnalysis,
  runValidatedAnalysis,
  scanRepository,
  validateAgentOutput,
  writeFullAnalysisArtifacts,
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const CLEAN_DIR = path.join(FIXTURES_DIR, 'clean-app');
const MULTI_DIR = path.join(FIXTURES_DIR, 'multi-module-app');

describe('Analysis Accuracy, Coverage & Multi-Agent Validation Engine', () => {
  it('tracks complete coverage ledger and refuses to claim 100% coverage when files are excluded', () => {
    const scan = scanRepository(CLEAN_DIR);
    const coverage = computeAnalysisCoverage({
      scan,
      graph: { nodes: scan.files.map((f) => ({ id: f.relPath, external: false })), unresolvedReferences: [] },
      depthProfile: resolveDepthProfile('standard'),
    });

    // clean-app has package.json (unsupported .json), README.md (unsupported .md), 4 src/*.js files, and 1 skipped test/app.test.js
    assert.ok(coverage.totalDiscoveredFiles >= 7);
    assert.equal(coverage.supportedFiles, 5);
    assert.ok(coverage.unsupportedFiles >= 2);
    assert.equal(coverage.skippedFiles, 1);
    assert.equal(coverage.analyzedFiles, 4);
    assert.equal(coverage.supportedCoveragePercentage, 80);
    assert.equal(coverage.isCompleteRepositoryCoverage, false);
    assert.match(coverage.coverageClaimStatement, /Partial repository coverage/);
    assert.ok(coverage.exclusions.length >= 2);
  });

  it('enforces Quick, Standard, and Deep depth profiles without disabling essential validation', () => {
    for (const mode of ['quick', 'standard', 'deep']) {
      const p = resolveDepthProfile(mode);
      assert.equal(p.validationRequirements.requireSchemaValidation, true);
      assert.equal(p.validationRequirements.requireEvidenceValidation, true);
      assert.equal(p.validationRequirements.requireCoverageLedger, true);
      assert.equal(p.validationRequirements.requireCrossAgentConsistency, true);
    }
    assert.ok(DEPTH_PROFILES.quick.coreCoverageTarget < DEPTH_PROFILES.standard.coreCoverageTarget);
    assert.ok(DEPTH_PROFILES.standard.coreCoverageTarget < DEPTH_PROFILES.deep.coreCoverageTarget);
  });

  it('validates structured agent outputs and flags missing fields, duplicates, incomplete coverage, and unsupported findings', () => {
    const badResult = validateAgentOutput(
      {
        agentId: 'agent-1',
        moduleId: 'src/app.js',
        status: 'completed',
        summary: 'ok', // too short
        responsibilities: 'not-an-array',
        technologies: [],
        dependencies: [],
        patterns: [],
        findings: [
          { category: 'Security', title: 'Duplicate risk', evidence: [] },
          { category: 'Security', title: 'Duplicate risk', evidence: [] },
        ],
        evidence: [],
        coverage: { totalLines: 100, readLines: 20 },
      },
      { rootDir: MULTI_DIR, depthProfile: resolveDepthProfile('standard'), isCoreModule: true }
    );

    assert.equal(badResult.valid, false);
    assert.ok(badResult.errors.some((e) => e.includes('responsibilities')));
    assert.ok(badResult.errors.some((e) => e.includes('summary')));
    assert.equal(badResult.duplicateFindingsCount, 1);
    assert.equal(badResult.unsupportedFindingsCount, 2);
    assert.ok(badResult.warnings.some((w) => w.includes('Incomplete module coverage')));
  });

  it('detects cross-agent duplicates, contradictory descriptions, tech mismatches, missing module refs, and refuses agreement-as-proof', () => {
    const consistency = checkCrossAgentConsistency({
      graph: {
        nodes: [{ id: 'src/app.js' }, { id: 'src/controllers/ordersController.js' }],
        edges: [{ source: 'src/app.js', target: 'src/controllers/ordersController.js' }],
        cycles: [],
      },
      agentOutputs: [
        {
          agentId: 'agent-A',
          moduleId: 'src/app.js',
          summary: 'Stateless router entrypoint with no database access.',
          technologies: ['Express', 'Node.js'],
          dependencies: [{ target: 'src/controllers/ordersController.js', status: 'absent' }],
          findings: [{ title: 'Shared Risk X', affectedFiles: ['src/app.js'] }],
          evidence: [],
        },
        {
          agentId: 'agent-B',
          moduleId: 'src/app.js',
          summary: 'Stateful service that persists sessions to database.',
          technologies: ['Fastify', 'Node.js'],
          dependencies: [{ target: 'src/hallucinatedModule.js', status: 'present' }],
          findings: [{ title: 'Shared Risk X', affectedFiles: ['src/app.js'] }],
          evidence: [{ file: 'src/app.js', line: 1 }],
        },
      ],
    });

    assert.equal(consistency.consistent, false);
    assert.equal(consistency.multiAgentAgreementIsNotProof, true);
    const types = new Set(consistency.issues.map((i) => i.type));
    assert.ok(types.has('duplicate-finding-across-agents'));
    assert.ok(types.has('contradictory-module-description'));
    assert.ok(types.has('inconsistent-technology-identification'));
    assert.ok(types.has('conflicting-dependency-relationship'));
    assert.ok(types.has('missing-module-reference'));
    assert.ok(types.has('missing-source-evidence'));
    assert.ok(consistency.targetedVerificationRequests.length >= 2);
  });

  it('handles controlled retries, timeouts, partial failure recovery, and redacts secrets in observability logs', async () => {
    const scan = scanRepository(MULTI_DIR);
    const graph = {
      repoName: 'multi-module-app',
      nodes: scan.files.map((f) => ({ id: f.relPath, kind: 'service', responsibilities: [], patterns: [], evidence: [{ file: f.relPath, line: 1 }] })),
      edges: [],
      unresolvedReferences: [],
    };

    const attemptsByMod = new Map();
    const flakySecret = 'sk_live_' + '99887766554433221100';

    const result = await runOrchestratedAnalysis({
      scan,
      graph,
      depthMode: 'standard',
      maxRetries: 1,
      timeoutMs: 80,
      worker: async (task, ctx) => {
        const count = (attemptsByMod.get(task.moduleId) || 0) + 1;
        attemptsByMod.set(task.moduleId, count);

        // Permanently fail one module with a secret-bearing error message to test recovery + redaction
        if (task.moduleId === 'src/app.js') {
          throw new Error(`Upstream failed with token ${flakySecret}`);
        }
        // Fail once then succeed on retry for a second module
        if (task.moduleId === 'src/models/orderModel.js' && count === 1) {
          await new Promise((r) => setTimeout(r, 140)); // triggers timeoutMs=80
        }
        return defaultModuleWorker(task, ctx);
      },
    });

    assert.ok(result.observability.retryCount >= 2);
    assert.equal(result.observability.failedTasksCount, 1);
    assert.equal(result.coverage.failedFiles, 1);
    assert.ok(result.observability.completedTasks >= 6);

    // Secrets must NEVER appear in observability logs or error records
    const serializedObs = JSON.stringify(result.observability);
    assert.ok(!serializedObs.includes(flakySecret));
    assert.ok(serializedObs.includes('[REDACTED:len='));
  });

  it('runs unified CLI repo-analyzer-run end-to-end and generates all reproducible outputs', async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-run-'));
    try {
      const stdout = execFileSync(
        process.execPath,
        [path.join(ROOT_DIR, 'bin', 'repo-analyzer-run.js'), MULTI_DIR, '--depth', 'deep', '--out', outDir, '--no-png'],
        { encoding: 'utf8' }
      );
      const summary = JSON.parse(stdout);
      assert.equal(summary.metadata.depthMode, 'deep');
      assert.ok(fs.existsSync(summary.files.runSummaryPath));
      assert.ok(fs.existsSync(summary.files.coverageMdPath));
      assert.ok(fs.existsSync(summary.files.dashboardPath));
      assert.ok(fs.existsSync(summary.files.crossValidationPath));

      const memRes = await runValidatedAnalysis(MULTI_DIR, { depthMode: 'quick' });
      assert.equal(memRes.orchestration.metadata.depthMode, 'quick');
      assert.ok(createAnalysisPlan({ scan: memRes.scan, graph: memRes.graph, depthMode: 'quick' }).tasks.length >= 1);

      const apiOut = path.join(outDir, 'api-run');
      const apiRes = await writeFullAnalysisArtifacts(CLEAN_DIR, apiOut, { skipPng: true });
      assert.ok(fs.existsSync(apiRes.files.coverageMdPath));
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
});
