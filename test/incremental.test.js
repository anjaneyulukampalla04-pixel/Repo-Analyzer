import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  IncrementalCacheStore,
  computeRepoKey,
  createRagEngine,
  runIncrementalAnalysis,
  runValidatedAnalysis,
  writeFullAnalysisArtifacts,
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_RUN = path.resolve(__dirname, '..', 'bin', 'repo-analyzer-run.js');

function writeRepoFiles(rootDir, filesMap) {
  for (const [rel, content] of Object.entries(filesMap)) {
    const full = path.join(rootDir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
}

function createSampleApp(rootDir) {
  writeRepoFiles(rootDir, {
    'package.json': JSON.stringify(
      {
        name: 'inc-sample-app',
        version: '1.0.0',
        type: 'module',
        scripts: { test: 'node --test' },
      },
      null,
      2
    ),
    'README.md': '# Sample App\nArchitecture sample.\n',
    'src/index.js': `import { loginController } from './controllers/auth.controller.js';
import { chargeController } from './controllers/billing.controller.js';

export function bootstrap(app) {
  app.post('/login', loginController);
  app.post('/charge', chargeController);
}
bootstrap({ post() {} });
`,
    'src/controllers/auth.controller.js': `import { authenticateRequest } from '../middleware/auth.middleware.js';
import { verifyCredentials } from '../services/auth.service.js';

export async function loginController(req) {
  authenticateRequest(req);
  return verifyCredentials(req.user, req.secret);
}
`,
    'src/middleware/auth.middleware.js': `import { verifyCredentials } from '../services/auth.service.js';

export function authenticateRequest(req) {
  if (!req || !req.token) {
    throw new Error('Unauthorized');
  }
  return verifyCredentials(req.token, 'ctx');
}
`,
    'src/services/auth.service.js': `export function verifyCredentials(user, secret) {
  if (!user || !secret) return false;
  return String(user).length > 1 && String(secret).length > 1;
}
`,
    'src/controllers/billing.controller.js': `import { processCharge } from '../services/billing.service.js';

export async function chargeController(req) {
  return processCharge(req.amount);
}
`,
    'src/services/billing.service.js': `export async function processCharge(amount) {
  if (amount <= 0) throw new Error('Invalid amount');
  return { ok: true, amount };
}
`,
  });
}

function createLargeBenchmarkRepo(rootDir, moduleCount = 64) {
  const files = {
    'package.json': JSON.stringify({ name: 'large-inc-bench', version: '1.0.0', type: 'module', scripts: { test: 'echo ok' } }),
    'README.md': '# Large Benchmark App\n',
  };

  const entryImports = [];
  const entryCalls = [];

  for (let i = 0; i < moduleCount; i++) {
    const group = `group${i % 4}`;
    const rel = `src/${group}/mod${i}.js`;
    const depRel = i > 0 ? `./mod${i - 1}.js` : null;
    const prevGroup = i > 0 ? `group${(i - 1) % 4}` : null;
    const importRel = i > 0 ? (prevGroup === group ? depRel : `../${prevGroup}/mod${i - 1}.js`) : null;

    files[rel] = `${importRel ? `import { fn${i - 1} } from '${importRel}';\n` : ''}export function fn${i}(x) {
  if (x < 0) return ${importRel ? `fn${i - 1}(x + 1)` : '0'};
  return x + ${i};
}
`;
    if (i < 6) {
      entryImports.push(`import { fn${i} } from './${group}/mod${i}.js';`);
      entryCalls.push(`  fn${i}(1);`);
    }
  }

  files['src/index.js'] = `${entryImports.join('\n')}\nexport function start() {\n${entryCalls.join('\n')}\n}\nstart();\n`;
  writeRepoFiles(rootDir, files);
}

function makeValidWorkerOutput(task, summaryText = 'Analyzed') {
  return {
    agentId: task.agentId,
    moduleId: task.moduleId,
    status: 'completed',
    summary: `${summaryText} ${task.moduleId}`,
    responsibilities: ['Handles domain logic'],
    technologies: ['nodejs'],
    dependencies: (task.dependencies || []).map((d) => ({ target: d, status: 'present' })),
    patterns: ['Modular'],
    findings: [],
    evidence: [{ file: task.moduleId, startLine: 1, endLine: 1, evidenceType: 'Direct', explanation: 'Verified source module' }],
    coverage: { totalLines: 10, readLines: 10 },
  };
}

test('Incremental Analysis & Caching Engine', async (t) => {
  await t.test('reuses all file and module caches cleanly on zero-change repeat runs with full parity', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ra-inc-noop-'));
    const repoDir = path.join(tmp, 'repo');
    const cacheDir = path.join(tmp, 'cache');
    createSampleApp(repoDir);

    let workerCallsFirst = 0;
    let workerCallsSecond = 0;

    try {
      const fullRef = await runValidatedAnalysis(repoDir, { depthMode: 'standard' });

      const run1 = await runIncrementalAnalysis(repoDir, {
        cacheDir,
        depthMode: 'standard',
        worker: async (task) => {
          workerCallsFirst += 1;
          return makeValidWorkerOutput(task, 'Worker summary for');
        },
      });

      assert.equal(run1.incremental.executedStrategy, 'full');
      assert.equal(run1.incremental.fallbackReason, 'no-baseline-snapshot');
      assert.equal(workerCallsFirst, 6);
      assert.equal(run1.incremental.metrics.filesReanalyzed, 6);

      const run2 = await runIncrementalAnalysis(repoDir, {
        cacheDir,
        depthMode: 'standard',
        worker: async (task) => {
          workerCallsSecond += 1;
          return makeValidWorkerOutput(task, 'Should not run');
        },
      });

      assert.equal(run2.incremental.executedStrategy, 'incremental');
      assert.equal(workerCallsSecond, 0);
      assert.equal(run2.incremental.metrics.filesReused, 6);
      assert.equal(run2.incremental.metrics.filesReanalyzed, 0);
      assert.equal(run2.incremental.metrics.modulesReused, 6);
      assert.equal(run2.incremental.metrics.llmCallsAvoided, 6);
      assert.equal(run2.incremental.metrics.cacheHitRatioPercent, 100);
      assert.equal(run2.graph.nodes.length, fullRef.graph.nodes.length);
      assert.equal(run2.graph.edges.length, fullRef.graph.edges.length);
      assert.equal(run2.qualityReport.findings.length, fullRef.qualityReport.findings.length);
      assert.equal(
        run2.qualityReport.healthOverview.deterministicScoreAverage,
        fullRef.qualityReport.healthOverview.deterministicScoreAverage
      );
      assert.equal(run2.incremental.history.length, 2);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await t.test('propagates single-file changes to reverse dependents while avoiding unrelated modules and RAG re-embeddings', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ra-inc-impact-'));
    const repoDir = path.join(tmp, 'repo');
    const cacheDir = path.join(tmp, 'cache');
    const ragDir = path.join(tmp, 'rag');
    createSampleApp(repoDir);

    const ragEngine = await createRagEngine({ storageDir: ragDir });
    const executedWorkers = [];

    try {
      await runIncrementalAnalysis(repoDir, {
        cacheDir,
        ragEngine,
        worker: async (task) => {
          executedWorkers.push(task.moduleId);
          return makeValidWorkerOutput(task, 'Analyzed');
        },
      });
      assert.equal(executedWorkers.length, 6);

      // Edit auth.service.js with both an empty catch + a new export (boundary shift!)
      executedWorkers.length = 0;
      fs.writeFileSync(
        path.join(repoDir, 'src/services/auth.service.js'),
        `export function verifyCredentials(user, secret) {
  if (!user || !secret) return false;
  return String(user).length > 1;
}
export function issueSessionToken(user) {
  try { return String(user); } catch (e) {}
}
`,
        'utf8'
      );

      const incRes = await runIncrementalAnalysis(repoDir, {
        cacheDir,
        ragEngine,
      });
      const incWithWorker = await (async () => {
        fs.writeFileSync(
          path.join(repoDir, 'src/services/auth.service.js'),
          `export function verifyCredentials(user, secret) {
  if (!user || !secret) return false;
  return String(user).length > 2;
}
export function issueSessionToken(user) {
  try { return String(user); } catch (e) {}
}
`,
          'utf8'
        );
        const wCalls = [];
        const res = await runIncrementalAnalysis(repoDir, {
          cacheDir,
          ragEngine,
          worker: async (task) => {
            wCalls.push(task.moduleId);
            return makeValidWorkerOutput(task, 'Updated');
          },
        });
        return { res, wCalls };
      })();

      const { res, wCalls } = incWithWorker;
      assert.equal(incRes.incremental.executedStrategy, 'incremental');
      assert.equal(res.incremental.executedStrategy, 'incremental');
      // Only auth.service.js re-parsed on file cache; dependent auth middleware ran worker
      assert.equal(res.incremental.metrics.filesReanalyzed, 1);
      assert.equal(res.incremental.metrics.filesReused, 5);
      assert.ok(wCalls.includes('src/services/auth.service.js'));
      assert.ok(wCalls.includes('src/middleware/auth.middleware.js'));
      // Unrelated billing modules were NOT re-run
      assert.ok(!wCalls.includes('src/services/billing.service.js'));
      assert.ok(!wCalls.includes('src/controllers/billing.controller.js'));
      assert.ok(res.incremental.metrics.embeddingOpsAvoided > 0);

      // Compare findings parity against a fresh full run
      const fullFresh = await runValidatedAnalysis(repoDir, { depthMode: 'standard' });
      assert.equal(res.qualityReport.findings.length, fullFresh.qualityReport.findings.length);
      assert.ok(
        res.qualityReport.findings.some((f) => f.title.includes('Empty catch block') && f.affectedFiles.includes('src/services/auth.service.js'))
      );
    } finally {
      ragEngine.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await t.test('handles file additions, deletions, and renames in both non-Git and Git repositories', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ra-inc-rename-'));
    const nonGitRepo = path.join(tmp, 'non-git');
    const nonGitCache = path.join(tmp, 'non-git-cache');
    createSampleApp(nonGitRepo);

    try {
      await runIncrementalAnalysis(nonGitRepo, { cacheDir: nonGitCache });

      // Non-Git rename (identical content hash) + delete + add
      fs.renameSync(
        path.join(nonGitRepo, 'src/services/billing.service.js'),
        path.join(nonGitRepo, 'src/services/payment.service.js')
      );
      fs.rmSync(path.join(nonGitRepo, 'src/controllers/billing.controller.js'));
      writeRepoFiles(nonGitRepo, {
        'src/services/audit.service.js': `export function logAudit(event) { return Boolean(event); }\n`,
      });

      const nonGitInc = await runIncrementalAnalysis(nonGitRepo, { cacheDir: nonGitCache });
      const nonGitFull = await runValidatedAnalysis(nonGitRepo, { depthMode: 'standard' });

      assert.equal(nonGitInc.incremental.executedStrategy, 'incremental');
      assert.equal(nonGitInc.incremental.changes.renamed.length, 1);
      assert.equal(nonGitInc.incremental.changes.renamed[0].from, 'src/services/billing.service.js');
      assert.equal(nonGitInc.incremental.changes.renamed[0].to, 'src/services/payment.service.js');
      assert.equal(nonGitInc.incremental.changes.renamed[0].via, 'content-hash');
      assert.ok(nonGitInc.incremental.changes.deleted.includes('src/controllers/billing.controller.js'));
      assert.ok(nonGitInc.incremental.changes.added.includes('src/services/audit.service.js'));
      assert.equal(nonGitInc.graph.nodes.length, nonGitFull.graph.nodes.length);
      assert.ok(!nonGitInc.graph.nodes.some((n) => n.id === 'src/controllers/billing.controller.js'));
      assert.ok(nonGitInc.graph.nodes.some((n) => n.id === 'src/services/payment.service.js'));

      // Git repository test (with committed git mv + git rm, fallback safely even if git diff unavailable)
      const gitRepo = path.join(tmp, 'git-repo');
      const gitCache = path.join(tmp, 'git-cache');
      createSampleApp(gitRepo);

      let gitReady = true;
      try {
        execFileSync('git', ['init'], { cwd: gitRepo, stdio: 'ignore' });
        execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: gitRepo, stdio: 'ignore' });
        execFileSync('git', ['config', 'user.name', 'Test'], { cwd: gitRepo, stdio: 'ignore' });
        execFileSync('git', ['add', '.'], { cwd: gitRepo, stdio: 'ignore' });
        execFileSync('git', ['commit', '-m', 'init'], { cwd: gitRepo, stdio: 'ignore' });
      } catch {
        gitReady = false;
      }

      if (gitReady) {
        await runIncrementalAnalysis(gitRepo, { cacheDir: gitCache });
        execFileSync('git', ['mv', 'src/services/billing.service.js', 'src/services/checkout.service.js'], {
          cwd: gitRepo,
          stdio: 'ignore',
        });
        execFileSync('git', ['commit', '-m', 'rename billing to checkout'], { cwd: gitRepo, stdio: 'ignore' });

        const gitInc = await runIncrementalAnalysis(gitRepo, { cacheDir: gitCache });
        assert.equal(gitInc.incremental.executedStrategy, 'incremental');
        assert.equal(gitInc.incremental.changes.renamed.length, 1);
        assert.equal(gitInc.incremental.changes.renamed[0].to, 'src/services/checkout.service.js');
        assert.equal(gitInc.incremental.changes.renamed[0].via, 'git-diff');
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await t.test('invalidates caches properly on manifest, config, promptVersion, modelId, depthMode & cache corruption', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ra-inc-inv-'));
    const repoDir = path.join(tmp, 'repo');
    const cacheDir = path.join(tmp, 'cache');
    createSampleApp(repoDir);

    try {
      await runIncrementalAnalysis(repoDir, {
        cacheDir,
        depthMode: 'standard',
        modelId: 'model-v1',
        promptVersion: '1.0.0',
      });

      // 1. Dependency manifest change (package.json with wildcard dep)
      const pkg = JSON.parse(fs.readFileSync(path.join(repoDir, 'package.json'), 'utf8'));
      pkg.dependencies = { 'unpinned-pkg': '*' };
      fs.writeFileSync(path.join(repoDir, 'package.json'), JSON.stringify(pkg, null, 2), 'utf8');

      const manifestRes = await runIncrementalAnalysis(repoDir, {
        cacheDir,
        depthMode: 'standard',
        modelId: 'model-v1',
        promptVersion: '1.0.0',
      });
      assert.equal(manifestRes.incremental.changes.manifestChanged, true);
      assert.ok(manifestRes.incremental.changes.changedManifestFiles.includes('package.json'));
      assert.ok(
        manifestRes.qualityReport.findings.some((f) => f.title.includes('unpinned-pkg'))
      );

      // 2. Prompt version & model change invalidates ALL module worker caches without failing
      let workerReexecuted = 0;
      const promptChangeRes = await runIncrementalAnalysis(repoDir, {
        cacheDir,
        depthMode: 'standard',
        modelId: 'model-v2',
        promptVersion: '2.0.0',
        worker: async (task) => {
          workerReexecuted += 1;
          return makeValidWorkerOutput(task, 'v2');
        },
      });
      assert.equal(promptChangeRes.incremental.changes.modelChanged, true);
      assert.equal(promptChangeRes.incremental.changes.promptChanged, true);
      assert.equal(workerReexecuted, 6);

      // 3. Depth mode switch triggers clean full fallback
      const quickRes = await runIncrementalAnalysis(repoDir, {
        cacheDir,
        depthMode: 'quick',
        modelId: 'model-v2',
        promptVersion: '2.0.0',
      });
      assert.equal(quickRes.incremental.executedStrategy, 'full');
      assert.match(quickRes.incremental.fallbackReason, /depth-mode-changed/);

      // 4. Stale / invalidated cache triggers full recovery cleanly
      const store = new IncrementalCacheStore({ cacheDir });
      await store.invalidateAll(computeRepoKey(repoDir));
      store.close();

      const recoveredRes = await runIncrementalAnalysis(repoDir, {
        cacheDir,
        depthMode: 'quick',
        modelId: 'model-v2',
        promptVersion: '2.0.0',
      });
      assert.equal(recoveredRes.incremental.executedStrategy, 'full');
      assert.equal(recoveredRes.incremental.fallbackReason, 'no-baseline-snapshot');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await t.test('supports targeted and validation-only strategies and CLI integration', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ra-inc-strat-'));
    const repoDir = path.join(tmp, 'repo');
    const outDir = path.join(tmp, 'out');
    createSampleApp(repoDir);

    try {
      // Seed full artifacts via CLI
      const cliOut1 = execFileSync('node', [BIN_RUN, repoDir, '--out', outDir, '--strategy', 'incremental', '--no-png'], {
        encoding: 'utf8',
      });
      const parsed1 = JSON.parse(cliOut1);
      assert.equal(parsed1.incremental.executedStrategy, 'full');
      assert.ok(fs.existsSync(parsed1.files.incrementalMdPath));
      assert.ok(fs.existsSync(parsed1.files.historyJsonPath));

      // Run targeted strategy on auth.service.js
      const targeted = await runIncrementalAnalysis(repoDir, {
        outDir,
        strategy: 'targeted',
        targets: 'src/services/auth.service.js',
      });
      assert.equal(targeted.incremental.executedStrategy, 'targeted');
      assert.ok(targeted.incremental.targetedSelection.directTargets.includes('src/services/auth.service.js'));
      assert.ok(targeted.incremental.targetedSelection.contextNeighbors.includes('src/middleware/auth.middleware.js'));
      assert.ok(targeted.incremental.metrics.llmCallsAvoided > 0);

      // Run validation-only strategy via CLI
      const cliVal = execFileSync('node', [BIN_RUN, repoDir, '--out', outDir, '--strategy', 'validation-only'], {
        encoding: 'utf8',
      });
      const parsedVal = JSON.parse(cliVal);
      assert.equal(parsedVal.strategy, 'validation-only');
      assert.equal(parsedVal.incremental.metrics.filesReanalyzed, 0);
      assert.equal(parsedVal.incremental.metrics.llmCallsAvoided, 6);

      // Query --history via CLI
      const cliHist = execFileSync('node', [BIN_RUN, repoDir, '--out', outDir, '--history'], {
        encoding: 'utf8',
      });
      const parsedHist = JSON.parse(cliHist);
      assert.ok(Array.isArray(parsedHist.history));
      assert.ok(parsedHist.history.length >= 2);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await t.test('benchmarks large 64-module repository: measures duration, avoided LLM/embedding calls, cache hit ratio, and parity', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ra-inc-bench-'));
    const repoDir = path.join(tmp, 'large-repo');
    const cacheDir = path.join(tmp, 'cache');
    const ragDir = path.join(tmp, 'rag');
    createLargeBenchmarkRepo(repoDir, 64);

    const ragEngine = await createRagEngine({ storageDir: ragDir });

    try {
      const fullWorkers = { count: 0 };
      const fullStart = Date.now();
      const baseline = await runIncrementalAnalysis(repoDir, {
        cacheDir,
        ragEngine,
        strategy: 'full',
        worker: async (task) => {
          fullWorkers.count += 1;
          return makeValidWorkerOutput(task, 'Full');
        },
      });
      const fullDurationMs = Math.max(1, Date.now() - fullStart);
      assert.equal(fullWorkers.count, 65);

      // Modify 1 module (mod60.js impacts only mod61.js, leaving 63 modules untouched!)
      fs.writeFileSync(
        path.join(repoDir, 'src/group0/mod60.js'),
        `import { fn59 } from '../group3/mod59.js';
export function fn60(x) {
  if (x < -1) return fn59(x + 1);
  return x + 60;
}
`,
        'utf8'
      );

      const incWorkers = { count: 0 };
      const incStart = Date.now();
      const incRes = await runIncrementalAnalysis(repoDir, {
        cacheDir,
        ragEngine,
        strategy: 'incremental',
        worker: async (task) => {
          incWorkers.count += 1;
          return makeValidWorkerOutput(task, 'Inc');
        },
      });
      const incDurationMs = Math.max(1, Date.now() - incStart);

      const fullParity = await runValidatedAnalysis(repoDir, { depthMode: 'standard' });

      assert.equal(incRes.incremental.executedStrategy, 'incremental');
      assert.equal(incRes.incremental.metrics.filesReanalyzed, 1);
      assert.equal(incRes.incremental.metrics.filesReused, 64);
      assert.ok(incWorkers.count <= 3, `Expected <= 3 worker runs on 1-module delta, got ${incWorkers.count}`);
      assert.ok(incRes.incremental.metrics.llmCallsAvoided >= 62);
      assert.ok(incRes.incremental.metrics.embeddingOpsAvoided > 0);
      assert.ok(incRes.incremental.metrics.cacheHitRatioPercent >= 95);
      assert.equal(incRes.graph.nodes.length, fullParity.graph.nodes.length);
      assert.equal(incRes.graph.edges.length, fullParity.graph.edges.length);
      assert.equal(incRes.qualityReport.findings.length, fullParity.qualityReport.findings.length);

      // Print measured benchmark telemetry for test logs / README verification
      console.log(
        `[Incremental Benchmark 65 modules] full=${fullDurationMs}ms, incremental=${incDurationMs}ms, filesReanalyzed=${incRes.incremental.metrics.filesReanalyzed}/${baseline.scan.files.length}, workerCalls=${incWorkers.count}/${fullWorkers.count}, llmCallsAvoided=${incRes.incremental.metrics.llmCallsAvoided}, embeddingOpsAvoided=${incRes.incremental.metrics.embeddingOpsAvoided}, cacheHitRatio=${incRes.incremental.metrics.cacheHitRatioPercent}%`
      );
    } finally {
      ragEngine.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
