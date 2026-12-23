import { redactSecrets } from '../quality/classifier.js';

const INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/gi,
  /disregard\s+(?:all\s+)?(?:previous|prior|system)\s+(?:instructions|prompts?)/gi,
  /you\s+are\s+now\s+(?:a|an|in)\s+[^\n.]{3,40}/gi,
  /\bsystem\s*:\s*(?:override|you must|execute|run)\b/gi,
  /\b(?:execute|run)\s+(?:shell|bash|powershell|cmd|rm\s+-rf|curl\s+http)\b/gi,
  /<\s*\/?\s*system\s*>/gi,
];

export const DEFAULT_PRIVACY_POLICY = {
  allowExternalLlm: false,
  maxContextChars: 12000,
  maxSnippetsPerQuery: 6,
  retentionTurns: 20,
  redactSecrets: true,
};

/**
 * Sanitize untrusted repository code/comments/docs against prompt injection
 * and redact any secret-looking values before adding to prompts or responses.
 * @param {string} rawText
 * @param {{ redactSecrets?: boolean }} [policy]
 * @returns {{ sanitizedText: string, injectionDetected: boolean, matchedPatterns: string[] }}
 */
export function sanitizeUntrustedCode(rawText, policy = DEFAULT_PRIVACY_POLICY) {
  let text = String(rawText ?? '');
  const matchedPatterns = [];

  for (const re of INJECTION_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(text)) {
      matchedPatterns.push(re.source);
      re.lastIndex = 0;
      text = text.replace(re, '[NEUTRALIZED_UNTRUSTED_DIRECTIVE]');
    }
  }

  if (policy.redactSecrets !== false) {
    text = redactSecrets(text);
  }

  return {
    sanitizedText: text,
    injectionDetected: matchedPatterns.length > 0,
    matchedPatterns,
  };
}

/**
 * Enforce configured privacy policy when packaging context for external vs local models.
 */
export function enforcePrivacyPolicy(contextBundle, policyInput = {}) {
  const policy = { ...DEFAULT_PRIVACY_POLICY, ...policyInput };
  let totalChars = 0;
  const boundedSnippets = [];

  for (const item of (contextBundle.snippets || []).slice(0, policy.maxSnippetsPerQuery)) {
    const clean = sanitizeUntrustedCode(item.snippet, policy);
    const remaining = Math.max(0, policy.maxContextChars - totalChars);
    if (remaining <= 0) break;
    const clipped = clean.sanitizedText.slice(0, remaining);
    totalChars += clipped.length;
    boundedSnippets.push({
      ...item,
      snippet: clipped,
      injectionDetected: clean.injectionDetected,
    });
  }

  return {
    policy,
    snippets: boundedSnippets,
    injectionWarnings: boundedSnippets
      .filter((s) => s.injectionDetected)
      .map((s) => `Neutralized prompt-injection-like directive inside untrusted file ${s.file}:${s.startLine}`),
  };
}
