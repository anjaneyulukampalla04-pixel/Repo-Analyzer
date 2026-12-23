import { createFinding, redactSecrets } from './classifier.js';

const PLACEHOLDER_TERMS = [
  'placeholder',
  'example',
  'sample',
  'changeme',
  'your_api_key',
  'your-api-key',
  'dummy',
  'fake',
  'test_key',
  'redacted',
  'xxxx',
];

function looksLikePlaceholder(val) {
  const lower = val.toLowerCase();
  if (val.includes('${') || val.includes('<') || val.includes('>')) return true;
  return PLACEHOLDER_TERMS.some((term) => lower.includes(term));
}

function isCommentOrRegexLine(trimmed) {
  return (
    trimmed.startsWith('//') ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('*') ||
    trimmed.startsWith('/*') ||
    /^\/\S+\/[gimsuy]*[,;)]*$/.test(trimmed) ||
    /^(?:title|description|whyItMatters|potentialImpact|recommendedSolution|snippet)\s*:/.test(trimmed) ||
    trimmed.includes('RegExp(') ||
    trimmed.includes('.replace(') ||
    trimmed.includes('.match(') ||
    trimmed.includes('.test(')
  );
}

/**
 * Assess security risks deterministically while never exposing raw secret values
 * and separating confirmed evidence from heuristic potential risks.
 * @param {Array<object>} files
 * @param {object|null} packageJson
 * @returns {{ findings: Array<object>, stats: object }}
 */
export function assessSecurityRisks(files, packageJson) {
  const findings = [];

  for (const file of files) {
    const lines = file.content.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed || isCommentOrRegexLine(trimmed)) continue;

      // 1. Hardcoded secret / credential candidates (always redacted)
      const tokenPrefixMatch = trimmed.match(
        /\b(AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9_]{16,}|sk_live_[A-Za-z0-9]{12,}|sk-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,})\b/
      );
      if (tokenPrefixMatch && !looksLikePlaceholder(tokenPrefixMatch[1])) {
        findings.push(
          createFinding({
            category: 'Security',
            classification: 'Potential Risk',
            severity: 'Critical',
            confidence: 'High',
            title: `Potential hardcoded credential token in ${file.relPath}`,
            description: `A token matching a known credential prefix (${tokenPrefixMatch[1].slice(0, 4)}..., length ${tokenPrefixMatch[1].length}) appears in source code.`,
            evidence: [{ file: file.relPath, line: lineNum, snippet: redactSecrets(trimmed), rule: 'hardcoded-token-prefix' }],
            whyItMatters: 'Hardcoded credentials in version control can be extracted by anyone with repository read access.',
            potentialImpact: 'Unauthorized access to cloud, payment, or third-party APIs.',
            recommendedSolution: 'Revoke/rotate the credential if real and load secrets exclusively via environment variables or a secret manager.',
            verificationSteps: [
              `Inspect ${file.relPath}:${lineNum} and remove the literal token.`,
              'Verify environment variable injection and rotate the credential if previously committed.',
            ],
          })
        );
        continue;
      }

      const secretAssignMatch = trimmed.match(
        /\b(?:api[_-]?key|secret[_-]?key|client[_-]?secret|jwt[_-]?secret|db[_-]?password|password|passwd|auth[_-]?token|private[_-]?key)\b\s*[:=]\s*['"`]([^'"`\r\n]{8,})['"`]/i
      );
      if (secretAssignMatch && !looksLikePlaceholder(secretAssignMatch[1]) && !/\s/.test(secretAssignMatch[1])) {
        findings.push(
          createFinding({
            category: 'Security',
            classification: 'Potential Risk',
            severity: 'High',
            confidence: 'Medium',
            title: `Potential hardcoded secret assignment in ${file.relPath}`,
            description: 'A credential-named variable or property is assigned a non-placeholder string literal.',
            evidence: [{ file: file.relPath, line: lineNum, snippet: redactSecrets(trimmed), rule: 'hardcoded-secret-literal' }],
            whyItMatters: 'Static secrets embedded in source files risk accidental disclosure and make key rotation require code deployments.',
            potentialImpact: 'Credential exposure in repository history, build artifacts, or logs.',
            recommendedSolution: 'Move secret configuration to runtime environment variables (`process.env.*` / secret vault).',
            verificationSteps: [`Confirm ${file.relPath}:${lineNum} is not a real credential and externalize configuration.`],
          })
        );
      }

      if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(trimmed)) {
        findings.push(
          createFinding({
            category: 'Security',
            classification: 'Confirmed Issue',
            severity: 'Critical',
            confidence: 'High',
            title: `Embedded PEM private key block in ${file.relPath}`,
            description: 'A PEM-encoded private key header is embedded directly inside source code.',
            evidence: [{ file: file.relPath, line: lineNum, snippet: '[REDACTED_PRIVATE_KEY]', rule: 'embedded-private-key' }],
            whyItMatters: 'Private keys committed to code repositories compromise cryptographic identity and TLS/signing guarantees.',
            potentialImpact: 'Impersonation, token forgery, or encrypted traffic decryption.',
            recommendedSolution: 'Remove the key from source, purge from git history if committed, and provision keys via secure key storage.',
            verificationSteps: [`Inspect ${file.relPath}:${lineNum}, rotate keypair, and replace with secret path/env config.`],
          })
        );
      }

      // 2. SQL injection patterns (string interpolation/concatenation inside SQL queries)
      if (
        (/\b(?:query|execute|raw)\s*\(/.test(trimmed) || /\b(?:const|let|var|return)\s+\w*(?:sql|query)\w*\s*=/.test(trimmed)) &&
        (/`[^`]*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^`]*\$\{[^}]+\}/i.test(trimmed) ||
          /['"][^'"]*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^'"]*['"]\s*\+\s*[A-Za-z0-9_.$]+/i.test(trimmed) ||
          /f['"][^'"]*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^'"]*\{[^}]+\}/i.test(trimmed))
      ) {
        findings.push(
          createFinding({
            category: 'Security',
            classification: 'Confirmed Issue',
            severity: 'High',
            confidence: 'High',
            title: `Unsafe SQL string interpolation in ${file.relPath}`,
            description: 'SQL query string uses template interpolation or string concatenation instead of parameterized placeholders.',
            evidence: [{ file: file.relPath, line: lineNum, snippet: redactSecrets(trimmed), rule: 'sql-string-interpolation' }],
            whyItMatters: 'Interpolating untrusted variables directly into SQL syntax enables SQL injection attacks.',
            potentialImpact: 'Unauthorized data exfiltration, modification, or database compromise.',
            recommendedSolution: 'Use parameterized/prepared queries (`$1`, `?`, or ORM query builders) for all dynamic values.',
            verificationSteps: [
              `Refactor ${file.relPath}:${lineNum} to use bound query parameters.`,
              'Add a negative test verifying SQL metacharacters are treated as data.',
            ],
          })
        );
      }

      // 3. Command injection patterns
      if (
        /\b(?:exec|execSync|os\.system)\s*\(\s*(?:`[^`]*\$\{|[^,)]*\+\s*[A-Za-z0-9_.$]+)/.test(trimmed) ||
        /\bsubprocess\.\w+\([^)]*shell\s*=\s*True/.test(trimmed)
      ) {
        findings.push(
          createFinding({
            category: 'Security',
            classification: 'Potential Risk',
            severity: 'High',
            confidence: 'High',
            title: `Potential OS command injection via shell interpolation in ${file.relPath}`,
            description: 'Shell command execution constructs command strings dynamically or runs with `shell=True`.',
            evidence: [{ file: file.relPath, line: lineNum, snippet: redactSecrets(trimmed), rule: 'command-injection' }],
            whyItMatters: 'Passing interpolated values through a shell interpreter allows command chaining or flag injection.',
            potentialImpact: 'Arbitrary OS command execution if user-influenced data reaches the call.',
            recommendedSolution: 'Use `execFile`/`spawn` (or `subprocess.run(..., shell=False)`) with an explicit argument array and strict allowlist validation.',
            verificationSteps: [`Audit caller inputs reaching ${file.relPath}:${lineNum} and replace shell string execution with argv arrays.`],
          })
        );
      }

      // 4. Dynamic code evaluation & unescaped XSS sinks
      if (/\b(?:eval|new\s+Function)\s*\(\s*[^'")\s]/.test(trimmed)) {
        findings.push(
          createFinding({
            category: 'Security',
            classification: 'Potential Risk',
            severity: 'High',
            confidence: 'Medium',
            title: `Dynamic code evaluation (${trimmed.includes('eval') ? 'eval' : 'new Function'}) in ${file.relPath}`,
            description: 'Dynamic JavaScript/Python code evaluation executes runtime strings as code.',
            evidence: [{ file: file.relPath, line: lineNum, snippet: redactSecrets(trimmed), rule: 'dynamic-code-eval' }],
            whyItMatters: 'Dynamic evaluation turns data injection into arbitrary code execution.',
            potentialImpact: 'Remote code execution or XSS depending on runtime context.',
            recommendedSolution: 'Replace dynamic evaluation with structured data parsing (`JSON.parse`) or explicit dispatch tables.',
            verificationSteps: [`Verify input origin at ${file.relPath}:${lineNum} and eliminate dynamic evaluation.`],
          })
        );
      }

      const nextBlockLines = lines.slice(i, i + 10).join(' ');
      if (
        (/\.\s*innerHTML\s*=\s*[^'"`\s]/.test(trimmed) &&
          !/\b(?:escape(?:Js)?Html|esc|formatSafeProse|highlightSnippet|sanitizeHtml|DOMPurify)\s*\(/i.test(nextBlockLines)) ||
        /dangerouslySetInnerHTML\s*=\s*\{\s*\{\s*__html\s*:/.test(trimmed)
      ) {
        findings.push(
          createFinding({
            category: 'Security',
            classification: 'Potential Risk',
            severity: 'Medium',
            confidence: 'Medium',
            title: `Potential unescaped HTML/DOM injection sink in ${file.relPath}`,
            description: 'Raw HTML assignment (`innerHTML` or `dangerouslySetInnerHTML`) appears without visible escaping/sanitization.',
            evidence: [{ file: file.relPath, line: lineNum, snippet: redactSecrets(trimmed), rule: 'dom-xss-sink' }],
            whyItMatters: 'Assigning unsanitized strings to HTML sinks allows script execution in user browsers.',
            potentialImpact: 'Stored or reflected Cross-Site Scripting (XSS).',
            recommendedSolution: 'Use `textContent` / framework text bindings or sanitize with a vetted library (e.g., DOMPurify).',
            verificationSteps: [`Inspect data flowing into ${file.relPath}:${lineNum} and ensure escaping or text-only rendering.`],
          })
        );
      }

      // 5. Insecure TLS / CORS configuration
      if (
        /NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]0['"]/.test(trimmed) ||
        /rejectUnauthorized\s*:\s*false/.test(trimmed) ||
        /\bverify\s*=\s*False\b/.test(trimmed)
      ) {
        findings.push(
          createFinding({
            category: 'Security',
            classification: 'Confirmed Issue',
            severity: 'High',
            confidence: 'High',
            title: `TLS certificate verification disabled in ${file.relPath}`,
            description: 'Configuration explicitly disables TLS/SSL certificate validation.',
            evidence: [{ file: file.relPath, line: lineNum, snippet: redactSecrets(trimmed), rule: 'disabled-tls-verification' }],
            whyItMatters: 'Disabling certificate verification exposes encrypted connections to man-in-the-middle interception.',
            potentialImpact: 'Credential theft and tampered upstream responses.',
            recommendedSolution: 'Enable strict TLS verification and configure trusted custom CA certificates if needed for internal endpoints.',
            verificationSteps: [`Remove TLS bypass at ${file.relPath}:${lineNum} and test against valid certificates.`],
          })
        );
      }

      if (/(?:^|[{,\s])origin\s*:\s*['"]\*['"]/.test(trimmed) && !trimmed.includes('`origin') && /credentials\s*:\s*true/.test(file.content)) {
        findings.push(
          createFinding({
            category: 'Security',
            classification: 'Potential Risk',
            severity: 'High',
            confidence: 'Medium',
            title: `Permissive CORS wildcard combined with credentials in ${file.relPath}`,
            description: 'CORS configuration includes `origin: "*"` in a file that also enables `credentials: true`.',
            evidence: [{ file: file.relPath, line: lineNum, snippet: redactSecrets(trimmed), rule: 'permissive-cors' }],
            whyItMatters: 'Combining credentialed requests with overly broad origins weakens cross-origin isolation.',
            potentialImpact: 'Unauthorized cross-site API requests using user cookies or tokens.',
            recommendedSolution: 'Replace wildcard origin with an explicit allowlist of trusted origins.',
            verificationSteps: [`Inspect CORS middleware in ${file.relPath}:${lineNum} and verify allowed origins.`],
          })
        );
      }
    }
  }

  // 6. Unsafe / unpinned dependencies in package.json
  const allDeps = { ...(packageJson?.dependencies || {}), ...(packageJson?.devDependencies || {}) };
  for (const [pkg, ver] of Object.entries(allDeps)) {
    const verStr = String(ver);
    if (verStr === '*' || verStr === 'latest' || /^git\+http:\/\//i.test(verStr)) {
      findings.push(
        createFinding({
          category: 'Security',
          classification: 'Potential Risk',
          severity: /^git\+http:\/\//i.test(verStr) ? 'High' : 'Medium',
          confidence: 'High',
          title: `Unpinned or insecure dependency specifier for "${pkg}" (${verStr})`,
          description: `Package "${pkg}" uses "${verStr}" in package.json rather than a pinned semver range or HTTPS source.`,
          evidence: [{ file: 'package.json', line: 1, snippet: `"${pkg}": "${verStr}"`, rule: 'unsafe-dependency-spec' }],
          whyItMatters: 'Unpinned or plaintext-HTTP dependencies compromise reproducible builds and supply-chain integrity.',
          potentialImpact: 'Unexpected breaking changes or unverified code execution during dependency installation.',
          recommendedSolution: 'Pin exact or caret semver ranges over HTTPS and commit a lockfile.',
          verificationSteps: ['Update package.json to a pinned semver version and regenerate lockfile.'],
        })
      );
    }
  }

  return {
    findings,
    stats: {
      securityFindingsCount: findings.length,
      criticalOrHighCount: findings.filter((f) => f.severity === 'Critical' || f.severity === 'High').length,
    },
  };
}
