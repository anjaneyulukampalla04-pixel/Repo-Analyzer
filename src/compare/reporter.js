/**
 * Render an evidence-backed Markdown comparison report (`COMPARISON_REPORT.md`).
 */
export function renderComparisonMarkdown(model, reasoning) {
  const { repoA, repoB, fairness, architectureComparison: arch, techComparison: tech, moduleComparison: mods, qualityComparison: qual, claims } = model;

  const lines = [
    `# Repository Comparison Report: ${repoA.repoName} vs ${repoB.repoName}`,
    '',
    `Generated: ${model.generatedAt}`,
    '',
    `> **Neutrality & Fairness Notice:** ${reasoning.neutralityStatement}`,
    '',
  ];

  if (fairness.warnings.length > 0) {
    lines.push('## Fairness & Coverage Warnings', '');
    for (const w of fairness.warnings) lines.push(`- ${w}`);
    lines.push('');
  }

  lines.push(
    '## 1. Side-by-Side Overview',
    '',
    `| Metric | ${repoA.repoName} | ${repoB.repoName} |`,
    '| :--- | :--- | :--- |',
    `| Source / Cache | ${repoA.sourceType} (cacheHit: ${repoA.cacheHit}) | ${repoB.sourceType} (cacheHit: ${repoB.cacheHit}) |`,
    `| Architectural Style | ${arch.styleA} | ${arch.styleB} |`,
    `| Internal Modules | ${repoA.internalModulesCount} | ${repoB.internalModulesCount} |`,
    `| Effective LOC | ${repoA.totalLoc} | ${repoB.totalLoc} |`,
    `| Direct / Indirect Edges | ${repoA.directEdgesCount} / ${repoA.indirectEdgesCount} | ${repoB.directEdgesCount} / ${repoB.indirectEdgesCount} |`,
    `| Circular Cycles | ${repoA.cyclesCount} | ${repoB.cyclesCount} |`,
    `| Supported File Coverage | ${repoA.coverage?.supportedCoveragePercentage ?? 'N/A'}% | ${repoB.coverage?.supportedCoveragePercentage ?? 'N/A'}% |`,
    `| Deterministic Health Index | ${qual.comparable && qual.healthIndexA !== null ? `${qual.healthIndexA}/100` : 'Not Fairly Comparable'} | ${qual.comparable && qual.healthIndexB !== null ? `${qual.healthIndexB}/100` : 'Not Fairly Comparable'} |`,
    '',
    '## 2. Side-by-Side Architecture Diagrams',
    '',
    `### ${repoA.repoName}`,
    '```mermaid',
    model.diagramsA?.mermaidArch || 'flowchart TB\n  Empty["No diagram"]',
    '```',
    '',
    `### ${repoB.repoName}`,
    '```mermaid',
    model.diagramsB?.mermaidArch || 'flowchart TB\n  Empty["No diagram"]',
    '```',
    '',
    '## 3. Technology Stack & Dependencies',
    '',
    `- **Shared Languages:** ${tech.languages.shared.join(', ') || 'None'}`,
    `- **Only in ${repoA.repoName}:** ${tech.languages.onlyInA.join(', ') || 'None'}`,
    `- **Only in ${repoB.repoName}:** ${tech.languages.onlyInB.join(', ') || 'None'}`,
    `- **Shared Frameworks/Integrations:** ${tech.frameworksAndIntegrations.shared.join(', ') || 'None'}`,
    `- **Package Dependencies Compared:** ${tech.packageDependencies.length}`,
    '',
    '## 4. Module Comparison',
    '',
    `- **Equivalent Role Matches:** ${mods.sharedEquivalentModules.length}`,
    `- **Unique to ${repoA.repoName}:** ${mods.onlyInA.map((m) => `\`${m.id}\``).join(', ') || 'None'}`,
    `- **Unique to ${repoB.repoName}:** ${mods.onlyInB.map((m) => `\`${m.id}\``).join(', ') || 'None'}`,
    '',
    '## 5. Evidence-Backed Comparative Claims',
    ''
  );

  for (const c of claims) {
    const scoreTxt = c.confidenceScore !== null && c.confidenceScore !== undefined ? ` (${c.confidenceScore})` : ' (Suppressed — Insufficient Evidence)';
    lines.push(
      `### ${c.title} (${c.dimension})`,
      `- **Observation:** ${c.summary}`,
      `- **Methodology:** ${c.methodology}`,
      `- **Evidence Confidence:** ${c.confidenceCategory || 'Strongly Supported'}${scoreTxt} | **Verification Status:** ${c.verificationStatus}`
    );
    for (const ev of [...(c.evidenceA || []), ...(c.evidenceB || [])].slice(0, 4)) {
      lines.push(`  - [${ev.repo}] ${ev.file ? `\`${ev.file}\`` : ''} ${ev.note || ''}`.trimEnd());
    }
    lines.push('');
  }

  lines.push(
    '## 6. Comparative Reasoning (Observed vs. Theoretical Trade-offs)',
    '',
    '### Observed Implementation Differences',
    ...reasoning.observedDifferences.map((d) => `- ${d}`),
    '',
    '### Theoretical Architectural Trade-offs',
    ...reasoning.theoreticalTradeoffs.map((t) => `- ${t}`),
    '',
    `### ${repoA.repoName} — Fit & Trade-offs`,
    `- **Advantages:** ${reasoning.repoAProfile.advantages.join(' ') || 'None noted'}`,
    `- **Disadvantages:** ${reasoning.repoAProfile.disadvantages.join(' ') || 'None major observed'}`,
    `- **Suitable Use Cases:** ${reasoning.repoAProfile.suitableUseCases}`,
    '',
    `### ${repoB.repoName} — Fit & Trade-offs`,
    `- **Advantages:** ${reasoning.repoBProfile.advantages.join(' ') || 'None noted'}`,
    `- **Disadvantages:** ${reasoning.repoBProfile.disadvantages.join(' ') || 'None major observed'}`,
    `- **Suitable Use Cases:** ${reasoning.repoBProfile.suitableUseCases}`,
    ''
  );

  return lines.join('\n');
}
