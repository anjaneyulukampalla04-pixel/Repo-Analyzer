const STOP_WORDS = new Set([
  'the', 'is', 'are', 'was', 'were', 'what', 'where', 'which', 'how', 'when', 'why', 'who',
  'this', 'that', 'these', 'those', 'does', 'do', 'did', 'can', 'could', 'would', 'should',
  'about', 'into', 'from', 'with', 'for', 'and', 'or', 'of', 'in', 'on', 'to', 'a', 'an',
  'explain', 'show', 'tell', 'me', 'there', 'any', 'have', 'has', 'if', 'i', 'we', 'you',
]);

export const INTENTS = [
  'architecture_overview',
  'feature_location',
  'flow_trace',
  'dependency_impact',
  'change_guidance',
  'risk_assessment',
  'symbol_lookup',
  'general_qa',
];

/**
 * Extract normalized search keywords from a natural-language question.
 * @param {string} query
 * @returns {string[]}
 */
export function extractKeywords(query) {
  const raw = String(query || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  const tokens = raw.match(/[a-z0-9_./-]{2,}/g) || [];
  return Array.from(new Set(tokens.filter((t) => !STOP_WORDS.has(t))));
}

/**
 * Classify user intent and resolve follow-up references using active session memory.
 * @param {string} query
 * @param {{ activeModules?: string[], activeTopic?: string|null, history?: Array<object> }} [sessionState]
 */
export function parseQueryIntent(query, sessionState = {}) {
  const text = String(query || '').trim();
  const lower = text.toLowerCase();
  const keywords = extractKeywords(text);

  const hasAnaphora = /\b(it|its|this module|that module|this file|that file|that service|them|those)\b/i.test(lower);
  const isFollowUp =
    hasAnaphora ||
    (/^(what|how|where|which|why)\b/i.test(lower) && keywords.length <= 2 && (sessionState.activeModules?.length || 0) > 0);

  let intent = 'general_qa';

  if (/\b(remove|delete|change|modify|refactor|break|affect|depend on|depends on|dependents|impact|who calls|who uses)\b/i.test(lower)) {
    intent = /\b(add|implement|new feature|extend|which files should i modify)\b/i.test(lower)
      ? 'change_guidance'
      : 'dependency_impact';
  } else if (/\b(add|implement|new feature|where to add|files should i modify|how to add)\b/i.test(lower)) {
    intent = 'change_guidance';
  } else if (/\b(problem|issue|risk|vulnerab|security|scalab|bottleneck|smell|cycle|circular|improve|weakness)\b/i.test(lower)) {
    intent = 'risk_assessment';
  } else if (/\b(flow|process|pipeline|lifecycle|request|happens when|interaction|sequence|step)\b/i.test(lower)) {
    intent = 'flow_trace';
  } else if (/\b(where is|located|which file|find|implemented)\b/i.test(lower)) {
    intent = 'feature_location';
  } else if (/\b(architecture|overview|structure|layers|how .* organized|explain .* repo|explain .* project)\b/i.test(lower)) {
    intent = 'architecture_overview';
  } else if (/[a-zA-Z0-9_-]+\.(js|ts|jsx|tsx|py|go|java|rb|rs)\b/.test(text) || /\b(function|class|service|controller|model|middleware)\b/i.test(lower)) {
    intent = 'symbol_lookup';
  }

  const resolvedTargets = isFollowUp && Array.isArray(sessionState.activeModules)
    ? [...sessionState.activeModules]
    : [];

  return {
    rawQuery: text,
    intent,
    keywords,
    isFollowUp,
    resolvedTargets,
    previousTopic: sessionState.activeTopic || null,
  };
}
