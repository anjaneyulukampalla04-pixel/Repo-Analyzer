import { detectContradictions } from '../evidence/crossValidator.js';

/**
 * Check cross-agent consistency against deterministic graph facts and other agents.
 * Explicitly enforces that multi-agent LLM agreement alone is NOT independent proof;
 * deterministic source/graph evidence is required.
 *
 * @param {{
 *   agentOutputs: Array<object>,
 *   graph?: object|null,
 *   knownModuleIds?: Set<string>
 * }} input
 */
export function checkCrossAgentConsistency(input) {
  const agentOutputs = Array.isArray(input.agentOutputs) ? input.agentOutputs : [];
  const graph = input.graph || null;
  const knownModuleIds =
    input.knownModuleIds || new Set((graph?.nodes || []).map((n) => n.id));

  const issues = [];
  const targetedVerificationRequests = [];

  // 1. Duplicate findings across multiple agents
  const findingRegistry = new Map();
  const allFindings = [];

  for (const agent of agentOutputs) {
    for (const f of agent.findings || []) {
      const tagged = { ...f, _agentId: agent.agentId, _moduleId: agent.moduleId };
      allFindings.push(tagged);

      const normTitle = String(f.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
      const filesKey = [...(f.affectedFiles || [agent.moduleId])].sort().join(',');
      const dupKey = `${normTitle}|${filesKey}`;

      if (!findingRegistry.has(dupKey)) {
        findingRegistry.set(dupKey, [tagged]);
      } else {
        findingRegistry.get(dupKey).push(tagged);
      }
    }
  }

  for (const [, group] of findingRegistry.entries()) {
    const distinctAgents = Array.from(new Set(group.map((g) => g._agentId)));
    if (distinctAgents.length > 1) {
      issues.push({
        type: 'duplicate-finding-across-agents',
        severity: 'Low',
        agents: distinctAgents,
        title: group[0].title,
        description: `Finding "${group[0].title}" was emitted redundantly by ${distinctAgents.join(', ')}. Deduplicate during fusion and verify underlying source evidence (agent agreement is not proof).`,
      });
    }
  }

  // 2. Group outputs by moduleId to detect contradictory descriptions & inconsistent tech tags
  const byModule = new Map();
  for (const agent of agentOutputs) {
    if (!agent.moduleId) continue;
    if (!byModule.has(agent.moduleId)) byModule.set(agent.moduleId, []);
    byModule.get(agent.moduleId).push(agent);
  }

  for (const [moduleId, outputs] of byModule.entries()) {
    if (outputs.length > 1) {
      // Compare summaries/roles for contradictions
      const summaries = outputs.map((o) => String(o.summary || '').toLowerCase());
      const hasStateless = summaries.some((s) => /\bstateless\b|\bno database\b|\bno persistence\b/.test(s));
      const hasStateful = summaries.some((s) => /\bstateful\b|\bdatabase\b|\bpersists\b|\bcache\b/.test(s));
      if (hasStateless && hasStateful) {
        issues.push({
          type: 'contradictory-module-description',
          severity: 'High',
          moduleId,
          agents: outputs.map((o) => o.agentId),
          description: `Agents disagree on whether module "${moduleId}" is stateless or stateful/persistent.`,
        });
        targetedVerificationRequests.push({
          moduleId,
          reason: 'Resolve contradictory stateless vs stateful description against source lines.',
        });
      }

      // Inconsistent technology identification on the same module
      const techSets = outputs.map((o) => new Set((o.technologies || []).map((t) => String(t).trim().toLowerCase()).filter(Boolean)));
      for (let i = 0; i < techSets.length; i++) {
        for (let j = i + 1; j < techSets.length; j++) {
          const aOnly = [...techSets[i]].filter((t) => !techSets[j].has(t));
          const bOnly = [...techSets[j]].filter((t) => !techSets[i].has(t));
          if (aOnly.length > 0 && bOnly.length > 0) {
            issues.push({
              type: 'inconsistent-technology-identification',
              severity: 'Medium',
              moduleId,
              agents: [outputs[i].agentId, outputs[j].agentId],
              description: `Technology mismatch for "${moduleId}": ${outputs[i].agentId} reported [${aOnly.join(', ')}] while ${outputs[j].agentId} reported [${bOnly.join(', ')}].`,
            });
            targetedVerificationRequests.push({
              moduleId,
              reason: 'Verify package imports and technology usage in module source.',
            });
          }
        }
      }
    }
  }

  // 3. Conflicting dependency relationships & missing module references vs deterministic graph
  const graphEdgeSet = new Set((graph?.edges || []).map((e) => `${e.source}->${e.target}`));
  for (const agent of agentOutputs) {
    for (const dep of agent.dependencies || []) {
      const targetId = typeof dep === 'string' ? dep : dep?.target;
      const relationStatus = typeof dep === 'object' ? dep?.status : 'present';
      if (!targetId) continue;

      if (knownModuleIds.size > 0 && !knownModuleIds.has(targetId)) {
        issues.push({
          type: 'missing-module-reference',
          severity: 'High',
          moduleId: agent.moduleId,
          agentId: agent.agentId,
          targetModule: targetId,
          description: `Agent "${agent.agentId}" references unknown target module "${targetId}" not present in repository graph.`,
        });
        targetedVerificationRequests.push({
          moduleId: agent.moduleId,
          reason: `Confirm whether "${targetId}" is an external package, typo, or hallucinated module.`,
        });
        continue;
      }

      const edgeKey = `${agent.moduleId}->${targetId}`;
      if (relationStatus === 'absent' && graphEdgeSet.has(edgeKey)) {
        issues.push({
          type: 'conflicting-dependency-relationship',
          severity: 'High',
          moduleId: agent.moduleId,
          agentId: agent.agentId,
          targetModule: targetId,
          description: `Agent "${agent.agentId}" claims no dependency to "${targetId}", contradicting confirmed static edge ${edgeKey}.`,
        });
      } else if (relationStatus !== 'absent' && graph && !graphEdgeSet.has(edgeKey)) {
        issues.push({
          type: 'conflicting-dependency-relationship',
          severity: 'Medium',
          moduleId: agent.moduleId,
          agentId: agent.agentId,
          targetModule: targetId,
          description: `Agent "${agent.agentId}" reports dependency ${edgeKey}, which was not confirmed by static import parsing.`,
        });
        targetedVerificationRequests.push({
          moduleId: agent.moduleId,
          reason: `Verify dynamic or indirect mechanism for ${edgeKey}.`,
        });
      }
    }

    if (!Array.isArray(agent.evidence) || agent.evidence.length === 0) {
      issues.push({
        type: 'missing-source-evidence',
        severity: 'Medium',
        moduleId: agent.moduleId,
        agentId: agent.agentId,
        description: `Agent "${agent.agentId}" provided no source evidence references for "${agent.moduleId}".`,
      });
    }
  }

  // 4. Cross-check architectural conclusions across agents using existing contradiction detector
  const { contradictions } = detectContradictions(allFindings, graph);
  for (const c of contradictions) {
    issues.push({
      type: 'inconsistent-architectural-conclusion',
      severity: 'High',
      description: c.description,
    });
  }

  return {
    consistent: issues.length === 0,
    multiAgentAgreementIsNotProof: true,
    issueCount: issues.length,
    issues,
    targetedVerificationRequests: deduplicateRequests(targetedVerificationRequests),
  };
}

function deduplicateRequests(reqs) {
  const seen = new Set();
  const out = [];
  for (const r of reqs) {
    const key = `${r.moduleId}|${r.reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}
