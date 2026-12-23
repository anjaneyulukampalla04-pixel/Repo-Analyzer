import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { analyzeRepositoryArchitecture } from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, 'fixtures');

describe('Architecture extraction, graph metrics & dataflow', () => {
  it('analyzes a simple application accurately without inventing modules', () => {
    const result = analyzeRepositoryArchitecture(path.join(FIXTURES_DIR, 'simple-app'));
    const { graph } = result;

    assert.equal(graph.repoName, 'simple-app');
    assert.equal(graph.nodes.length, 3);

    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    assert.equal(byId.get('src/index.js')?.kind, 'entrypoint');
    assert.equal(byId.get('src/services/greeterService.js')?.kind, 'service');
    assert.equal(byId.get('src/models/greetingModel.js')?.kind, 'model');

    // Direct confirmed edges
    assert.equal(graph.edges.length, 2);
    assert.ok(graph.edges.every((e) => e.confidence === 'confirmed' && e.kind === 'direct'));

    // Indirect dependency: index -> greetingModel
    assert.ok(
      graph.indirectEdges.some((e) => e.source === 'src/index.js' && e.target === 'src/models/greetingModel.js' && e.hops === 2)
    );
    assert.equal(graph.cycles.length, 0);
    assert.ok(graph.dataFlows.length >= 1);
  });

  it('analyzes a multi-module app with controllers, services, models, DB, components, external APIs, and data flows', () => {
    const result = analyzeRepositoryArchitecture(path.join(FIXTURES_DIR, 'multi-module-app'), {
      enrichment: {
        modules: {
          'src/services/orderService.js': {
            purpose: 'Coordinates order creation, payment charging, and PostgreSQL persistence',
            patterns: ['Orchestrator Service'],
          },
        },
      },
    });
    const { graph } = result;
    const kinds = new Set(graph.nodes.map((n) => n.kind));

    for (const expected of ['entrypoint', 'controller', 'component', 'service', 'model', 'database', 'external']) {
      assert.ok(kinds.has(expected), `Expected node kind "${expected}" in multi-module-app`);
    }

    const orderService = graph.nodes.find((n) => n.id === 'src/services/orderService.js');
    assert.ok(orderService);
    assert.equal(orderService.purpose, 'Coordinates order creation, payment charging, and PostgreSQL persistence');
    assert.ok(orderService.patterns.includes('Orchestrator Service'));
    assert.ok(orderService.evidence.length >= 1);

    // Data flows from entrypoint/controller through services to DB and external API
    assert.ok(graph.dataFlows.length >= 2);
    const hasDbFlow = graph.dataFlows.some((f) => f.steps.some((s) => s.kind === 'database'));
    const hasExtFlow = graph.dataFlows.some((f) => f.steps.some((s) => s.kind === 'external'));
    assert.ok(hasDbFlow, 'Expected evidence-backed data flow reaching database');
    assert.ok(hasExtFlow, 'Expected evidence-backed data flow reaching external API');
    assert.ok(graph.dataFlows.some((f) => f.responsePath.length > 0), 'Expected response path on controller flow');
  });

  it('detects 2-node and 3-node circular dependency candidates', () => {
    const { graph } = analyzeRepositoryArchitecture(path.join(FIXTURES_DIR, 'circular-deps'));

    assert.equal(graph.cycles.length, 2);
    const nodeA = graph.nodes.find((n) => n.id === 'src/moduleA.js');
    const nodeB = graph.nodes.find((n) => n.id === 'src/moduleB.js');
    const nodeOne = graph.nodes.find((n) => n.id === 'src/cycle3/one.js');
    assert.ok(nodeA?.metrics.inCycle);
    assert.ok(nodeB?.metrics.inCycle);
    assert.ok(nodeOne?.metrics.inCycle);
    assert.ok(graph.edges.some((e) => e.isCycleEdge));
  });

  it('handles missing and dynamic references gracefully without crashing or fabricating targets', () => {
    const { graph } = analyzeRepositoryArchitecture(path.join(FIXTURES_DIR, 'incomplete-refs'));

    assert.equal(graph.nodes.length, 2);
    assert.equal(graph.edges.length, 0);
    assert.equal(graph.unresolvedReferences.length, 2);
    assert.ok(graph.unresolvedReferences.some((r) => r.specifier === './doesNotExist.js'));
    assert.ok(graph.unresolvedReferences.some((r) => r.specifier === '<dynamic>'));
    assert.equal(graph.dataFlows.length, 0);
  });

  it('clusters large dependency graphs (60+ modules) to keep visualizations readable', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-large-'));
    try {
      fs.writeFileSync(path.join(tempDir, 'package.json'), JSON.stringify({ name: 'large-app', main: 'src/app.js' }));
      const domains = ['auth', 'billing', 'catalog', 'orders', 'shipping', 'analytics'];
      fs.mkdirSync(path.join(tempDir, 'src'), { recursive: true });

      const appImports = [];
      for (const d of domains) {
        const domainDir = path.join(tempDir, 'src', d);
        fs.mkdirSync(domainDir, { recursive: true });
        for (let i = 0; i < 10; i++) {
          const next = i < 9 ? `import { fn${i + 1} } from './mod${i + 1}.js';\n` : '';
          const cross = i === 0 && d !== 'analytics' ? `import { fn0 as a0 } from '../analytics/mod0.js';\n` : '';
          fs.writeFileSync(
            path.join(domainDir, `mod${i}.js`),
            `${next}${cross}export function fn${i}() { return ${i}; }\n`
          );
        }
        appImports.push(`import { fn0 as ${d}Fn } from './${d}/mod0.js';`);
      }
      fs.writeFileSync(
        path.join(tempDir, 'src', 'app.js'),
        `${appImports.join('\n')}\nexport function start() { return true; }\n`
      );

      const result = analyzeRepositoryArchitecture(tempDir, { clusterThreshold: 35 });
      const { graph, mermaidArch, svg } = result;

      assert.equal(graph.nodes.length, 61);
      assert.equal(graph.summary.isLargeGraph, true);
      assert.ok(graph.clusters.length >= 6);
      assert.ok(graph.clusterEdges.length >= 5);
      assert.match(mermaidArch, /Clustered view for large repository readability/);
      assert.match(svg, /Clustered View/);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
