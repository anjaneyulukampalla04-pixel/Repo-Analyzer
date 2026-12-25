import path from 'node:path';
import { sanitizeUntrustedCode } from '../assistant/security.js';

const EXT_TO_LANG = new Map([
  ['.js', 'JavaScript'],
  ['.mjs', 'JavaScript'],
  ['.cjs', 'JavaScript'],
  ['.jsx', 'JavaScript (React JSX)'],
  ['.ts', 'TypeScript'],
  ['.tsx', 'TypeScript (React TSX)'],
  ['.py', 'Python'],
  ['.go', 'Go'],
  ['.java', 'Java'],
  ['.rb', 'Ruby'],
  ['.rs', 'Rust'],
  ['.vue', 'Vue'],
  ['.svelte', 'Svelte'],
]);

const KNOWN_FRAMEWORKS = new Map([
  ['express', 'Express'],
  ['fastify', 'Fastify'],
  ['koa', 'Koa'],
  ['hono', 'Hono'],
  ['next', 'Next.js'],
  ['react', 'React'],
  ['vue', 'Vue'],
  ['svelte', 'Svelte'],
  ['@nestjs/core', 'NestJS'],
  ['prisma', 'Prisma'],
  ['@prisma/client', 'Prisma'],
  ['mongoose', 'Mongoose'],
  ['pg', 'PostgreSQL (pg)'],
  ['stripe', 'Stripe SDK'],
  ['openai', 'OpenAI SDK'],
  ['@anthropic-ai/sdk', 'Anthropic SDK'],
  ['tailwindcss', 'Tailwind CSS'],
]);

function detectLanguages(nodes) {
  const counts = new Map();
  for (const n of nodes || []) {
    if (n.external) continue;
    const ext = path.posix.extname(n.id || '').toLowerCase();
    const lang = EXT_TO_LANG.get(ext);
    if (lang) counts.set(lang, (counts.get(lang) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, fileCount]) => ({ name, fileCount }));
}

function detectFrameworks(packageJson, nodes) {
  const found = new Set();
  const deps = { ...(packageJson?.dependencies || {}), ...(packageJson?.devDependencies || {}) };
  for (const pkg of Object.keys(deps)) {
    if (KNOWN_FRAMEWORKS.has(pkg)) found.add(KNOWN_FRAMEWORKS.get(pkg));
  }
  for (const n of nodes || []) {
    if (n.external && n.label) found.add(n.label);
  }
  return [...found];
}

function buildRecommendations(findings) {
  const immediate = [];
  const shortTerm = [];
  const longTerm = [];

  for (const f of findings || []) {
    const item = {
      id: f.id,
      title: f.title,
      category: f.category,
      severity: f.severity,
      classification: f.classification,
      affectedFiles: f.affectedFiles || [],
      whyItMatters: f.whyItMatters,
      recommendedSolution: f.recommendedSolution,
      verificationSteps: f.verificationSteps || [],
    };
    if (f.severity === 'Critical' || f.severity === 'High') {
      immediate.push(item);
    } else if (f.severity === 'Medium') {
      shortTerm.push(item);
    } else {
      longTerm.push(item);
    }
  }

  return { immediate, shortTerm, longTerm };
}

function buildExecutiveSummary({ repoName, overview, graph, qualityReport, recommendations }) {
  const nodes = graph?.nodes || [];
  const internalCount = nodes.filter((n) => !n.external).length;
  const externalCount = nodes.filter((n) => n.external).length;
  const layers = Array.from(new Set(nodes.map((n) => n.layer).filter(Boolean)));
  const entryPoints = nodes.filter((n) => n.kind === 'entrypoint' || (n.entryPoints || []).length > 0);
  const findings = qualityReport?.findings || [];
  const ho = qualityReport?.healthOverview;

  const whatItDoes =
    overview.description ||
    `${repoName} is a ${overview.languages[0]?.name || 'software'} repository comprising ${internalCount} internal module(s)${
      externalCount > 0 ? ` and ${externalCount} external/database integration(s)` : ''
    }${overview.frameworks.length > 0 ? ` using ${overview.frameworks.slice(0, 4).join(', ')}` : ''}.`;

  const howItWorks = `The codebase is organized across ${layers.length} architectural layer(s) (${
    layers.slice(0, 5).join(', ') || 'Core'
  }) with ${entryPoints.length} entry point(s), ${graph?.edges?.length || 0} direct dependency link(s), and ${
    (graph?.dataFlows || []).length
  } evidence-backed data flow(s).`;

  const workingWell = [];
  if ((graph?.cycles || []).length === 0) workingWell.push('Acyclic module dependency graph (0 circular dependencies detected).');
  if (overview.repoMeta?.hasReadme) workingWell.push('Root README documentation is present.');
  if (overview.repoMeta?.hasTestScript || (overview.repoMeta?.testFileCount || 0) > 0) {
    workingWell.push(`Automated tests detected (${overview.repoMeta?.testFileCount || 0} test file(s)).`);
  }
  if (ho && ho.deterministicOverallIndex >= 85) {
    workingWell.push(`Strong deterministic static health index (${ho.deterministicOverallIndex}/100).`);
  }
  if (workingWell.length === 0) {
    workingWell.push('Modular file layout extracted with verifiable source references.');
  }

  const needsImprovement = [];
  if (recommendations.immediate.length > 0) {
    needsImprovement.push(`${recommendations.immediate.length} Critical/High-priority finding(s) require immediate attention.`);
  }
  if (recommendations.shortTerm.length > 0) {
    needsImprovement.push(`${recommendations.shortTerm.length} Medium-severity quality/maintainability item(s) identified for short-term cleanup.`);
  }
  if ((graph?.cycles || []).length > 0) {
    needsImprovement.push(`${graph.cycles.length} circular dependency cycle(s) weaken module boundaries.`);
  }
  if (needsImprovement.length === 0) {
    needsImprovement.push('No major static risk clusters detected in scanned source files.');
  }

  const topRisks = findings
    .filter((f) => f.severity === 'Critical' || f.severity === 'High')
    .slice(0, 5)
    .map((f) => `[${f.id}] ${f.title} (${f.category}, ${f.severity})`);

  return {
    whatItDoes,
    howItWorks,
    workingWell,
    needsImprovement,
    topRisks,
  };
}

/**
 * Transform actual Repo-Analyzer outputs into a resilient, normalized Dashboard ViewModel.
 * Safely handles missing, partial, or empty inputs without crashing.
 */
export function buildDashboardViewModel(input = {}) {
  const graph = input.graph && typeof input.graph === 'object' ? input.graph : {};
  const nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  const edges = Array.isArray(graph.edges) ? graph.edges : [];
  const clusters = Array.isArray(graph.clusters) ? graph.clusters : [];
  const dataFlows = Array.isArray(graph.dataFlows) ? graph.dataFlows : [];
  const cycles = Array.isArray(graph.cycles) ? graph.cycles : [];

  const qualityReport = input.qualityReport && typeof input.qualityReport === 'object' ? input.qualityReport : null;
  const findings = Array.isArray(qualityReport?.findings) ? qualityReport.findings : [];
  const traceability = input.traceability || qualityReport?.traceability || null;
  const repoMeta = input.repoMeta || graph.repoMeta || {};
  const packageJson = input.packageJson || null;

  const repoName = graph.repoName || qualityReport?.repoName || input.repoName || 'Repository';
  const analysisDate = qualityReport?.generatedAt || graph.generatedAt || new Date().toISOString();
  const internalNodes = nodes.filter((n) => !n.external);
  const totalLoc = internalNodes.reduce((sum, n) => sum + (n.loc || 0), 0);

  const overview = {
    repoName,
    description: packageJson?.description || '',
    languages: detectLanguages(nodes),
    frameworks: detectFrameworks(packageJson, nodes),
    structureClusters: clusters.map((c) => ({
      id: c.id,
      label: c.label,
      moduleCount: (c.nodeIds || []).length,
      totalLoc: c.totalLoc || 0,
    })),
    analysisDate,
    analysisDepth: input.analysisDepth || 'Standard (Static + Traceability)',
    totalModules: nodes.length,
    internalModules: internalNodes.length,
    externalIntegrations: nodes.length - internalNodes.length,
    totalFilesAnalyzed: internalNodes.length,
    totalLoc,
    analysisStatus: nodes.length > 0 ? 'Completed' : 'Partial / Empty Repository',
    repoMeta,
  };

  // Enrich each module with incoming/outgoing lists and associated findings
  const findingsByFile = new Map();
  for (const f of findings) {
    for (const af of f.affectedFiles || []) {
      if (!findingsByFile.has(af)) findingsByFile.set(af, []);
      findingsByFile.get(af).push({ id: f.id, title: f.title, severity: f.severity, category: f.category });
    }
  }

  const nodeLabelMap = new Map(nodes.map((n) => [n.id, n.label || n.id]));
  const modules = nodes.map((n) => {
    const deps = edges
      .filter((e) => e.source === n.id)
      .map((e) => ({ id: e.target, label: nodeLabelMap.get(e.target) || e.target, confidence: e.confidence, isCycle: Boolean(e.isCycleEdge) }));
    const dependents = edges
      .filter((e) => e.target === n.id)
      .map((e) => ({ id: e.source, label: nodeLabelMap.get(e.source) || e.source, confidence: e.confidence, isCycle: Boolean(e.isCycleEdge) }));

    return {
      id: n.id,
      label: n.label || n.id,
      kind: n.kind || 'module',
      layer: n.layer || 'Core & Utilities',
      cluster: n.cluster || 'root',
      purpose: n.purpose || '',
      responsibilities: Array.isArray(n.responsibilities) ? n.responsibilities : [],
      importantFiles: Array.isArray(n.importantFiles) ? n.importantFiles : [],
      dependencies: deps,
      dependents,
      patterns: Array.isArray(n.patterns) ? n.patterns : [],
      findings: findingsByFile.get(n.id) || [],
      evidence: Array.isArray(n.evidence) ? n.evidence : [],
      metrics: n.metrics || { fanIn: dependents.length, fanOut: deps.length, couplingScore: deps.length + dependents.length, inCycle: false, isHighlyCoupled: false },
      loc: n.loc || 0,
      external: Boolean(n.external),
    };
  });

  const recommendations = buildRecommendations(findings);
  const executiveSummary = input.executiveSummary || buildExecutiveSummary({
    repoName,
    overview,
    graph: { nodes, edges, dataFlows, cycles },
    qualityReport,
    recommendations,
  });

  const health = qualityReport?.healthOverview || null;
  const scoringMethodology = qualityReport?.scoringMethodology || null;
  const reliabilityOverview =
    traceability?.reliabilityOverview || qualityReport?.healthOverview?.reliabilityOverview || null;
  const confidenceMethodology = traceability?.confidenceMethodology || null;

  const assistantSnippets = Array.isArray(input.files)
    ? input.files.slice(0, 60).map((f) => ({
        file: f.relPath,
        startLine: 1,
        endLine: Math.min(f.lineCount || 20, 20),
        snippet: sanitizeUntrustedCode(String(f.content || '').split(/\r?\n/).slice(0, 20).join('\n')).sanitizedText,
      }))
    : Array.isArray(input.assistantSnippets)
      ? input.assistantSnippets
      : [];

  return {
    schemaVersion: '1.0.0',
    overview,
    health,
    scoringMethodology,
    reliabilityOverview,
    confidenceMethodology,
    architecture: {
      nodes,
      edges,
      clusters,
      clusterEdges: graph.clusterEdges || [],
      cycles,
      dataFlows,
      mermaidArch: input.mermaidArch || '',
      mermaidDataFlow: input.mermaidDataFlow || '',
      isLargeGraph: Boolean(graph.summary?.isLargeGraph),
    },
    modules,
    findings,
    traceability,
    recommendations,
    executiveSummary,
    assistantSnippets,
    markdownExport: input.analysisReportMarkdown || input.qualityMarkdown || '',
  };
}
