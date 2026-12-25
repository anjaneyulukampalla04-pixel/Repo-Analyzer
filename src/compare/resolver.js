import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJsonSafe } from '../extractor/scanner.js';
import { renderArchitectureMermaid, renderDataFlowMermaid } from '../renderers/mermaid.js';
import { renderArchitectureSvg } from '../renderers/svg.js';
import { buildDashboardViewModel } from '../dashboard/viewModel.js';

function isGitTarget(target) {
  return /^(https?:\/\/|git@|ssh:\/\/)/i.test(target) || /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(target);
}

function normalizeGitUrl(target) {
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(target)) {
    return `https://github.com/${target}.git`;
  }
  return target;
}

function getGitRevision(dir) {
  try {
    const rev = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).trim();
    if (!rev) return null;
    // Do not treat dirty working trees as matching a clean HEAD commit revision
    const dirty = execFileSync('git', ['status', '--porcelain'], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).trim();
    return dirty ? null : rev;
  } catch {
    return null;
  }
}

/**
 * Load a repository from:
 * 1) Pre-analyzed $WORK_DIR containing `architecture-graph.json` (and optional `quality-assessment.json`, `RUN_SUMMARY.json`)
 * 2) Local repository directory (checking revision cache if `cacheDir` is provided)
 * 3) Public Git URL or `owner/repo` shorthand (cloned shallowly when `allowClone` is true)
 *
 * @param {string} target
 * @param {{
 *   label?: string,
 *   depthMode?: string,
 *   includeTests?: boolean,
 *   cacheDir?: string|null,
 *   allowClone?: boolean,
 *   runAnalysisFn: (repoPath: string, opts?: object) => Promise<object>
 * }} options
 */
export async function loadOrAnalyzeRepository(target, options = {}) {
  if (!target || typeof target !== 'string') {
    throw new Error('Repository target path or URL is required.');
  }

  const depthMode = options.depthMode || 'standard';
  const includeTests = Boolean(options.includeTests);
  let workDir = null;
  let clonedTempDir = null;

  try {
    // 1. Check if target is a Git URL / owner/repo shorthand
    if (isGitTarget(target) && !fs.existsSync(target)) {
      if (options.allowClone === false) {
        throw new Error(`Remote repository cloning disabled for "${target}".`);
      }
      const url = normalizeGitUrl(target);
      clonedTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-cmp-clone-'));
      execFileSync('git', ['clone', '--depth=1', url, clonedTempDir], {
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 60000,
      });
      workDir = clonedTempDir;
    } else {
      workDir = path.resolve(target);
    }

    if (!fs.existsSync(workDir)) {
      throw new Error(`Repository path does not exist: ${workDir}`);
    }
    const stat = fs.statSync(workDir);
    if (!stat.isDirectory()) {
      throw new Error(`Repository path is not a directory: ${workDir}`);
    }
    fs.accessSync(workDir, fs.constants.R_OK);

    // 2. Check if target is already a pre-analyzed $WORK_DIR bundle
    const preGraphPath = path.join(workDir, 'architecture-graph.json');
    const hasSrcSignals = fs.existsSync(path.join(workDir, 'package.json')) || fs.existsSync(path.join(workDir, 'src'));
    if (fs.existsSync(preGraphPath) && (!hasSrcSignals || options.preferPrecomputed !== false)) {
      const graph = readJsonSafe(preGraphPath);
      if (graph && Array.isArray(graph.nodes)) {
        const qualityReport = readJsonSafe(path.join(workDir, 'quality-assessment.json'));
        const runSummary = readJsonSafe(path.join(workDir, 'RUN_SUMMARY.json'));
        const dashboardData = readJsonSafe(path.join(workDir, 'dashboard-data.json'));
        const packageJson = dashboardData?.overview
          ? { description: dashboardData.overview.description, dependencies: {}, devDependencies: {} }
          : null;

        const mermaidArch = fs.existsSync(path.join(workDir, 'diagrams', 'architecture.mmd'))
          ? fs.readFileSync(path.join(workDir, 'diagrams', 'architecture.mmd'), 'utf8')
          : renderArchitectureMermaid(graph);
        const mermaidDataFlow = fs.existsSync(path.join(workDir, 'diagrams', 'dataflow.mmd'))
          ? fs.readFileSync(path.join(workDir, 'diagrams', 'dataflow.mmd'), 'utf8')
          : renderDataFlowMermaid(graph);
        const svg = fs.existsSync(path.join(workDir, 'diagrams', 'architecture.svg'))
          ? fs.readFileSync(path.join(workDir, 'diagrams', 'architecture.svg'), 'utf8')
          : renderArchitectureSvg(graph);

        const viewModel =
          dashboardData ||
          buildDashboardViewModel({
            graph,
            qualityReport,
            traceability: qualityReport?.traceability || null,
            mermaidArch,
            mermaidDataFlow,
            packageJson,
            repoMeta: graph.repoMeta || {},
            analysisDepth: runSummary?.metadata?.depthMode || depthMode,
          });

        return {
          sourceType: 'precomputed-workdir',
          cacheHit: true,
          target,
          repoName: options.label || graph.repoName || path.basename(workDir),
          revision: runSummary?.metadata?.repoRevision || graph.repoMeta?.revision || null,
          graph,
          qualityReport,
          coverage: runSummary?.coverage || buildFallbackCoverageFromGraph(graph),
          packageJson,
          viewModel,
          diagrams: { mermaidArch, mermaidDataFlow, svg },
        };
      }
    }

    // 3. Check revision + configuration cache if cacheDir is specified
    const revision = getGitRevision(workDir);
    let cacheFilePath = null;
    if (options.cacheDir && revision) {
      const cacheKey = crypto
        .createHash('sha1')
        .update(`${workDir}|${revision}|${depthMode}|${includeTests}`)
        .digest('hex')
        .slice(0, 16);
      cacheFilePath = path.join(path.resolve(options.cacheDir), `cmp-cache-${cacheKey}.json`);
      const cached = readJsonSafe(cacheFilePath);
      if (cached && cached.revision === revision && cached.depthMode === depthMode && cached.includeTests === includeTests) {
        return {
          ...cached.bundle,
          repoName: options.label || cached.bundle.repoName,
          sourceType: 'revision-cache',
          cacheHit: true,
        };
      }
    }

    // 4. Execute Phase 1 validated (and optionally cached/incremental) analysis pipeline
    const analyzed = await options.runAnalysisFn(workDir, {
      depthMode,
      includeTests,
      clustered: options.clustered,
      cacheDir: options.cacheDir || null,
      strategy: options.cacheDir ? 'incremental' : 'full',
    });

    const bundle = {
      sourceType: clonedTempDir ? 'git-clone' : 'local-analysis',
      cacheHit: false,
      target,
      repoName: options.label || analyzed.graph.repoName || path.basename(workDir),
      revision: analyzed.orchestration?.metadata?.repoRevision || revision,
      graph: analyzed.graph,
      qualityReport: analyzed.qualityReport,
      coverage: analyzed.orchestration?.coverage || buildFallbackCoverageFromGraph(analyzed.graph),
      packageJson: analyzed.scan?.packageJson || null,
      viewModel: analyzed.viewModel,
      diagrams: {
        mermaidArch: analyzed.artifacts.mermaidArch,
        mermaidDataFlow: analyzed.artifacts.mermaidDataFlow,
        svg: analyzed.artifacts.svg,
      },
    };

    if (cacheFilePath) {
      fs.mkdirSync(path.dirname(cacheFilePath), { recursive: true });
      fs.writeFileSync(
        cacheFilePath,
        JSON.stringify({ revision, depthMode, includeTests, bundle }, null, 2),
        'utf8'
      );
    }

    return bundle;
  } finally {
    if (clonedTempDir && fs.existsSync(clonedTempDir)) {
      fs.rmSync(clonedTempDir, { recursive: true, force: true });
    }
  }
}

function buildFallbackCoverageFromGraph(graph) {
  const internalCount = (graph?.nodes || []).filter((n) => !n.external).length;
  return {
    totalDiscoveredFiles: internalCount,
    supportedFiles: internalCount,
    analyzedFiles: internalCount,
    skippedFiles: graph?.skippedFilesCount || 0,
    failedFiles: 0,
    identifiedModules: internalCount,
    analyzedModules: internalCount,
    supportedCoveragePercentage: internalCount > 0 ? 100 : 0,
    isCompleteRepositoryCoverage: false,
    coverageClaimStatement: `Partial coverage estimate derived from graph (${internalCount} internal module(s)); full scan ledger unavailable.`,
    isEstimatedFromGraphOnly: true,
  };
}
