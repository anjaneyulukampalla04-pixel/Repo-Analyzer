import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assessRepositoryQuality,
  defaultModuleWorker,
  runBenchmarkSuite,
  scanRepository,
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, 'fixtures');

function benchmarkAnalyzeFn(repoPath, options = {}) {
  const scan = scanRepository(repoPath);
  const { report, graph } = assessRepositoryQuality(repoPath, options);
  return { scan, graph, report };
}

describe('Ground-Truth Evaluation & Benchmark Suite', () => {
  it('measures accuracy, coverage, precision, completeness, evidence validity, consistency, and failure recovery across 8+ repo archetypes', async () => {
    const largeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-bench-large-'));
    try {
      fs.writeFileSync(path.join(largeDir, 'package.json'), JSON.stringify({ name: 'large-bench', main: 'src/app.js' }));
      fs.mkdirSync(path.join(largeDir, 'src', 'core'), { recursive: true });
      fs.mkdirSync(path.join(largeDir, 'src', 'ext'), { recursive: true });
      const largeExpectedMods = ['src/app.js'];
      const largeExpectedEdges = [];
      const imports = [];
      for (let i = 0; i < 45; i++) {
        const sub = i % 2 === 0 ? 'core' : 'ext';
        const modPath = `src/${sub}/mod${i}.js`;
        fs.writeFileSync(path.join(largeDir, modPath), `export function fn${i}() { return ${i}; }\n`);
        imports.push(`import { fn${i} } from './${sub}/mod${i}.js';`);
        largeExpectedMods.push(modPath);
        largeExpectedEdges.push(`src/app.js->${modPath}`);
      }
      fs.writeFileSync(path.join(largeDir, 'src', 'app.js'), `${imports.join('\n')}\nexport function start() {}\n`);

      const specs = [
        {
          name: 'Small Project',
          archetype: 'small',
          repoPath: path.join(FIXTURES_DIR, 'simple-app'),
          expectedModules: ['src/index.js', 'src/services/greeterService.js', 'src/models/greetingModel.js'],
          expectedEdges: ['src/index.js->src/services/greeterService.js', 'src/services/greeterService.js->src/models/greetingModel.js'],
          expectedCycles: 0,
        },
        {
          name: 'Monolithic Layered App',
          archetype: 'monolith',
          repoPath: path.join(FIXTURES_DIR, 'monolith-app'),
          expectedModules: [
            'src/main.js',
            'src/controllers/userController.js',
            'src/services/userService.js',
            'src/models/userModel.js',
            'src/db/userRepo.js',
          ],
          expectedEdges: [
            'src/main.js->src/controllers/userController.js',
            'src/controllers/userController.js->src/services/userService.js',
            'src/services/userService.js->src/models/userModel.js',
            'src/services/userService.js->src/db/userRepo.js',
            'src/db/userRepo.js->db:PostgreSQL',
          ],
          expectedCycles: 0,
        },
        {
          name: 'Microservice Architecture',
          archetype: 'microservices',
          repoPath: path.join(FIXTURES_DIR, 'microservices-app'),
          expectedModules: [
            'services/gateway/src/server.js',
            'services/auth/src/authController.js',
            'services/auth/src/tokenService.js',
            'services/billing/src/billingHandler.js',
            'services/billing/src/invoiceService.js',
          ],
          expectedEdges: [
            'services/gateway/src/server.js->ext:External API (auth.internal)',
            'services/gateway/src/server.js->ext:External API (billing.internal)',
            'services/auth/src/authController.js->services/auth/src/tokenService.js',
            'services/billing/src/billingHandler.js->services/billing/src/invoiceService.js',
          ],
          expectedCycles: 0,
        },
        {
          name: 'Multi-Language Polyglot Repo (JS + Python)',
          archetype: 'polyglot',
          repoPath: path.join(FIXTURES_DIR, 'polyglot-app'),
          expectedModules: ['node/api.js', 'node/formatter.js', 'worker/main.py', 'worker/scorer.py'],
          expectedEdges: [
            'node/api.js->node/formatter.js',
            'node/api.js->ext:External API (localhost:5001)',
            'worker/main.py->worker/scorer.py',
          ],
          expectedCycles: 0,
        },
        {
          name: 'Full-Stack Frontend + Backend',
          archetype: 'fullstack',
          repoPath: path.join(FIXTURES_DIR, 'fullstack-app'),
          expectedModules: [
            'frontend/src/components/AppView.jsx',
            'frontend/src/api/client.js',
            'backend/src/routes/summaryRoute.js',
            'backend/src/services/summaryService.js',
          ],
          expectedEdges: [
            'frontend/src/components/AppView.jsx->frontend/src/api/client.js',
            'frontend/src/api/client.js->ext:External HTTP API',
            'backend/src/routes/summaryRoute.js->backend/src/services/summaryService.js',
          ],
          expectedCycles: 0,
        },
        {
          name: 'Incomplete Docs & Risky Patterns',
          archetype: 'incomplete-docs-risky',
          repoPath: path.join(FIXTURES_DIR, 'risky-app'),
          expectedModules: [
            'src/app.js',
            'src/controllers/badController.js',
            'src/services/copyA.js',
            'src/services/copyB.js',
          ],
          expectedEdges: ['src/app.js->src/controllers/badController.js', 'src/controllers/badController.js->src/services/copyA.js'],
          expectedFindings: ['sql-string-interpolation', 'empty-catch', 'code-duplication', 'missing-readme', 'missing-tests'],
          expectedCycles: 0,
        },
        {
          name: 'Circular Dependencies',
          archetype: 'circular-deps',
          repoPath: path.join(FIXTURES_DIR, 'circular-deps'),
          expectedModules: [
            'src/index.js',
            'src/moduleA.js',
            'src/moduleB.js',
            'src/cycle3/one.js',
            'src/cycle3/two.js',
            'src/cycle3/three.js',
          ],
          expectedEdges: [
            'src/index.js->src/moduleA.js',
            'src/index.js->src/cycle3/one.js',
            'src/moduleA.js->src/moduleB.js',
            'src/moduleB.js->src/moduleA.js',
            'src/cycle3/one.js->src/cycle3/two.js',
            'src/cycle3/two.js->src/cycle3/three.js',
            'src/cycle3/three.js->src/cycle3/one.js',
          ],
          expectedFindings: ['circular-dependency'],
          expectedCycles: 2,
        },
        {
          name: 'Large Project + Failure Recovery',
          archetype: 'large',
          repoPath: largeDir,
          expectedModules: largeExpectedMods,
          expectedEdges: largeExpectedEdges,
          expectedCycles: 0,
          maxRetries: 1,
          worker: async (task, ctx) => {
            if (task.moduleId === 'src/core/mod0.js') {
              throw new Error('Simulated transient worker outage');
            }
            return defaultModuleWorker(task, ctx);
          },
        },
      ];

      const benchmark = await runBenchmarkSuite(specs, benchmarkAnalyzeFn);

      assert.equal(benchmark.benchmarkCount, 8);
      assert.equal(benchmark.aggregate.meanModuleF1, 1);
      assert.equal(benchmark.aggregate.meanDependencyF1, 1);
      assert.equal(benchmark.aggregate.cycleDetectionPassRate, 1);
      assert.equal(benchmark.aggregate.meanFindingCompleteness, 1);
      assert.equal(benchmark.aggregate.meanFindingPrecision, 1);
      assert.equal(benchmark.aggregate.consistencyRate, 1);
      assert.ok(benchmark.aggregate.meanEvidenceValidityRate >= 0.9);

      const largeCase = benchmark.cases.find((c) => c.archetype === 'large');
      assert.equal(largeCase?.failureRecovery.failedTasks, 1);
      assert.equal(largeCase?.failureRecovery.recoveredModules, 1);
      assert.equal(largeCase?.failureRecovery.retriesUsed, 1);
    } finally {
      fs.rmSync(largeDir, { recursive: true, force: true });
    }
  });
});
