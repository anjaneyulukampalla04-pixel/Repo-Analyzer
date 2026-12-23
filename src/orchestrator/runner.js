import { redactSecrets } from '../quality/classifier.js';
import { resolveDepthProfile } from '../validation/depthProfiles.js';
import { computeAnalysisCoverage } from '../validation/coverage.js';
import { REQUIRED_AGENT_FIELDS, validateAgentOutput } from '../validation/agentValidator.js';
import { checkCrossAgentConsistency } from '../validation/consistency.js';

/**
 * Create a structured analysis plan before launching parallel module agents.
 * @param {{ scan: object, graph: object, depthMode?: string }} input
 */
export function createAnalysisPlan({ scan, graph, depthMode = 'standard' }) {
  const profile = resolveDepthProfile(depthMode);
  const internalNodes = (graph?.nodes || []).filter((n) => !n.external);
  const coreKinds = new Set(['entrypoint', 'controller', 'service', 'model', 'database', 'component']);

  // In Quick mode, prioritize core modules (still keeping deterministic coverage accounting of all files)
  const plannedNodes =
    profile.id === 'quick'
      ? internalNodes.filter((n) => coreKinds.has(n.kind) || n.metrics?.couplingScore > 0)
      : internalNodes;

  const finalNodes = plannedNodes.length > 0 ? plannedNodes : internalNodes;
  const edgeMap = new Map();
  for (const e of graph?.edges || []) {
    if (!edgeMap.has(e.source)) edgeMap.set(e.source, []);
    edgeMap.get(e.source).push(e.target);
  }

  const tasks = finalNodes.map((node, idx) => {
    const isCore = coreKinds.has(node.kind);
    return {
      taskId: `task-${String(idx + 1).padStart(3, '0')}`,
      agentId: `agent-${node.kind}-${idx + 1}`,
      moduleId: node.id,
      isCore,
      dependencies: edgeMap.get(node.id) || [],
      requiredTasks: ['summarize-purpose', 'extract-responsibilities', 'verify-dependencies', 'attach-evidence'],
      expectedSchema: REQUIRED_AGENT_FIELDS,
      targetCoveragePercent: isCore ? profile.coreCoverageTarget : profile.secondaryCoverageTarget,
      validationRequirements: profile.validationRequirements,
    };
  });

  return {
    schemaVersion: '1.0.0',
    repoName: graph?.repoName || scan?.repoName || 'Repository',
    depthMode: profile.id,
    depthProfile: profile,
    totalModulesInRepo: internalNodes.length,
    plannedModuleCount: tasks.length,
    dependenciesBetweenModules: (graph?.edges || []).map((e) => ({ source: e.source, target: e.target, confidence: e.confidence })),
    tasks,
  };
}

/**
 * Default deterministic worker producing a schema-compliant module analysis record
 * from verified repository graph/scan facts. Custom async worker functions can be injected
 * for LLM-backed or test-simulated execution (including timeouts & failures).
 */
export async function defaultModuleWorker(task, context) {
  const node = context.nodeById.get(task.moduleId);
  const file = context.fileByPath.get(task.moduleId);
  const linesCount = file?.lineCount ?? node?.loc ?? 0;

  return {
    agentId: task.agentId,
    moduleId: task.moduleId,
    status: 'completed',
    summary: node?.purpose || `Analyzed module ${task.moduleId}`,
    responsibilities: node?.responsibilities || [],
    technologies: context.technologies || [],
    dependencies: (task.dependencies || []).map((dep) => ({ target: dep, status: 'present' })),
    patterns: node?.patterns || [],
    findings: (context.findingsByFile.get(task.moduleId) || []).slice(0, 20),
    evidence: node?.evidence || [],
    coverage: {
      totalLines: linesCount,
      readLines: linesCount,
    },
  };
}

async function runWithTimeout(promiseFactory, timeoutMs) {
  let timer = null;
  try {
    return await Promise.race([
      Promise.resolve().then(promiseFactory),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Task timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Execute planned module analysis tasks in parallel with controlled retries, timeouts,
 * partial failure recovery, agent output validation, cross-agent consistency checks,
 * and secret-redacted observability logs.
 */
export async function runOrchestratedAnalysis({
  scan,
  graph,
  findings = [],
  depthMode = 'standard',
  concurrency = 4,
  maxRetries = 2,
  timeoutMs = 5000,
  worker = null,
  modelInfo = null,
  toolVersion = '1.0.0',
}) {
  const startTime = Date.now();
  const plan = createAnalysisPlan({ scan, graph, depthMode });
  const profile = plan.depthProfile;

  const nodeById = new Map((graph?.nodes || []).map((n) => [n.id, n]));
  const fileByPath = new Map((scan?.files || []).map((f) => [f.relPath, f]));
  const findingsByFile = new Map();
  for (const f of findings) {
    const primaryFile = f.affectedFiles?.[0];
    if (primaryFile) {
      if (!findingsByFile.has(primaryFile)) findingsByFile.set(primaryFile, []);
      findingsByFile.get(primaryFile).push(f);
    }
  }
  const technologies = Object.keys({
    ...(scan?.packageJson?.dependencies || {}),
    ...(scan?.packageJson?.devDependencies || {}),
  }).slice(0, 12);

  const workerFn = worker || defaultModuleWorker;
  const events = [];
  const logEvent = (level, message, meta = {}) => {
    events.push({
      timestamp: new Date().toISOString(),
      level,
      message: redactSecrets(message),
      ...meta,
    });
  };

  logEvent('info', `Initialized ${profile.label} analysis plan with ${plan.tasks.length} module task(s).`);

  const agentStatuses = [];
  const agentOutputs = [];
  const agentValidationResults = [];
  const failedTasks = [];
  let totalRetries = 0;

  const safeMaxRetries = Math.max(0, Math.min(5, Number(maxRetries ?? 2)));
  const safeConcurrency = Math.max(1, Math.min(16, Number(concurrency ?? 4)));
  const queue = [...plan.tasks];

  async function runNextTask() {
    while (queue.length > 0) {
      const task = queue.shift();
      let attempts = 0;
      let lastError = null;
      let output = null;
      const taskStart = Date.now();

      while (attempts <= safeMaxRetries) {
        attempts += 1;
        if (attempts > 1) totalRetries += 1;
        try {
          output = await runWithTimeout(
            () =>
              workerFn(task, {
                nodeById,
                fileByPath,
                findingsByFile,
                technologies,
                depthProfile: profile,
                attempt: attempts,
              }),
            timeoutMs
          );
          break;
        } catch (err) {
          lastError = redactSecrets(err?.message || String(err));
          logEvent('warn', `Task ${task.taskId} (${task.moduleId}) attempt ${attempts} failed: ${lastError}`, {
            taskId: task.taskId,
            attempt: attempts,
          });
        }
      }

      if (!output) {
        // Partial failure recovery: record failed task AND preserve deterministic fallback node record
        failedTasks.push({
          taskId: task.taskId,
          agentId: task.agentId,
          moduleId: task.moduleId,
          attempts,
          error: lastError || 'Unknown worker failure',
        });
        const fallback = await defaultModuleWorker(task, {
          nodeById,
          fileByPath,
          findingsByFile,
          technologies,
          depthProfile: profile,
        });
        fallback.status = 'recovered';
        fallback.recoveryNote = `Recovered from worker error after ${attempts} attempt(s): ${lastError}`;
        agentOutputs.push(fallback);
        agentStatuses.push({
          taskId: task.taskId,
          agentId: task.agentId,
          moduleId: task.moduleId,
          status: 'failed_recovered',
          attempts,
          retriesUsed: attempts - 1,
          durationMs: Date.now() - taskStart,
          error: lastError,
        });
      } else {
        const validation = validateAgentOutput(output, {
          rootDir: scan?.rootDir,
          depthProfile: profile,
          isCoreModule: task.isCore,
        });
        agentValidationResults.push(validation);
        agentOutputs.push(validation.normalizedOutput || output);
        agentStatuses.push({
          taskId: task.taskId,
          agentId: task.agentId,
          moduleId: task.moduleId,
          status: validation.valid ? 'completed' : 'schema_invalid',
          attempts,
          retriesUsed: attempts - 1,
          durationMs: Date.now() - taskStart,
          validationErrors: validation.errors,
          validationWarnings: validation.warnings,
        });
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(safeConcurrency, Math.max(1, plan.tasks.length)) }, () => runNextTask()));

  const consistency = checkCrossAgentConsistency({
    agentOutputs,
    graph,
  });

  const coverage = computeAnalysisCoverage({
    scan,
    graph,
    agentOutputs,
    failedTasks,
    depthProfile: profile,
  });

  const durationMs = Date.now() - startTime;
  const completedCount = agentStatuses.filter((s) => s.status === 'completed').length;
  const failedCount = failedTasks.length;

  logEvent(
    'info',
    `Completed ${completedCount}/${plan.tasks.length} module tasks (${failedCount} failed/recovered, ${totalRetries} retries) in ${durationMs}ms.`
  );

  return {
    schemaVersion: '1.0.0',
    metadata: {
      toolVersion,
      nodeVersion: process.version,
      repoName: plan.repoName,
      repoRevision: scan?.repoMeta?.revision || null,
      branch: scan?.repoMeta?.branch || null,
      depthMode: profile.id,
      modelInfo: modelInfo || 'deterministic-local-engine',
      executedAt: new Date().toISOString(),
      durationMs,
    },
    plan,
    coverage,
    agentValidation: {
      totalValidated: agentValidationResults.length,
      validOutputs: agentValidationResults.filter((v) => v.valid).length,
      invalidOutputs: agentValidationResults.filter((v) => !v.valid).length,
      results: agentValidationResults,
    },
    consistency,
    observability: {
      progressPercent: 100,
      completedTasks: completedCount,
      failedTasksCount: failedCount,
      failedTasks,
      retryCount: totalRetries,
      durationMs,
      agentStatuses,
      events,
    },
  };
}

/**
 * Render `COVERAGE_AND_VALIDATION_REPORT.md` documenting coverage ledger,
 * depth mode contract, agent validation, consistency, and execution observability.
 */
export function renderCoverageAndValidationMarkdown(runResult) {
  const { metadata, coverage, agentValidation, consistency, observability } = runResult;
  const lines = [
    `# Coverage, Consistency & Validation Report — ${metadata.repoName}`,
    '',
    `- **Depth Mode:** ${metadata.depthMode} | **Duration:** ${metadata.durationMs}ms | **Revision:** ${metadata.repoRevision || 'N/A'} | **Tool Version:** ${metadata.toolVersion} | **Model/Engine:** ${metadata.modelInfo}`,
    '',
    '## 1. Systematic Analysis Coverage',
    '',
    `> **Coverage Statement:** ${coverage.coverageClaimStatement}`,
    '',
    '| Metric | Count |',
    '| :--- | :---: |',
    `| Total Discovered Files | ${coverage.totalDiscoveredFiles} |`,
    `| Supported Source Files | ${coverage.supportedFiles} |`,
    `| Unsupported Files | ${coverage.unsupportedFiles} |`,
    `| Ignored Directory Entries | ${coverage.ignoredFiles} |`,
    `| Skipped Files (tests / size limit) | ${coverage.skippedFiles} |`,
    `| Analyzed Files | ${coverage.analyzedFiles} |`,
    `| Failed Files / Tasks | ${coverage.failedFiles} |`,
    `| Identified Modules | ${coverage.identifiedModules} |`,
    `| Analyzed Modules | ${coverage.analyzedModules} |`,
    `| Unresolved Dependencies | ${coverage.unresolvedDependencies} |`,
    `| Supported File Coverage | ${coverage.supportedCoveragePercentage}% (Target >= ${coverage.targetCoreCoverage}%) |`,
    `| Complete Repository Coverage? | ${coverage.isCompleteRepositoryCoverage ? 'Yes' : 'No (Exclusions Present)'} |`,
    '',
    '## 2. Agent Output Validation & Cross-Agent Consistency',
    '',
    `- **Schema Validated Agents:** ${agentValidation.validOutputs}/${agentValidation.totalValidated} valid (${agentValidation.invalidOutputs} invalid)`,
    `- **Cross-Agent Consistency:** ${consistency.consistent ? 'Consistent' : `${consistency.issueCount} issue(s) flagged`} *(Multi-agent agreement alone is NOT treated as independent proof)*`,
    '',
    '## 3. Execution Observability',
    '',
    `- **Completed Tasks:** ${observability.completedTasks} | **Failed/Recovered Tasks:** ${observability.failedTasksCount} | **Retries:** ${observability.retryCount} | **Duration:** ${observability.durationMs}ms`,
    '',
  ];

  if (consistency.issues.length > 0) {
    lines.push('### Consistency Issues', '');
    for (const iss of consistency.issues) {
      lines.push(`- **[${iss.type}] (${iss.severity})** ${iss.description}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}
