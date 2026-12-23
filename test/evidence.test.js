import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  analyzeRepositoryArchitecture,
  assessRepositoryQuality,
  crossValidateRepository,
  verifyRepositoryEvidence,
  writeQualityAssessmentArtifacts,
} from '../src/index.js';
import { createFinding } from '../src/quality/classifier.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const MULTI_DIR = path.join(FIXTURES_DIR, 'multi-module-app');
const RISKY_DIR = path.join(FIXTURES_DIR, 'risky-app');
const CIRCULAR_DIR = path.join(FIXTURES_DIR, 'circular-deps');

describe('Evidence-Backed Findings & Source Traceability', () => {
  it('validates Direct and Corroborated references with exact line spans, symbols, and source links', () => {
    const { graph } = analyzeRepositoryArchitecture(MULTI_DIR);
    for (const node of graph.nodes.filter((n) => !n.external)) {
      assert.ok(node.evidence.length >= 1);
      for (const ev of node.evidence) {
        assert.ok(Number.isInteger(ev.startLine) && ev.startLine >= 1);
        assert.ok(Number.isInteger(ev.endLine) && ev.endLine >= ev.startLine);
        assert.ok(ev.fileHash, `Expected fileHash on evidence for ${node.id}`);
        assert.ok(ev.sourceLink, `Expected sourceLink on evidence for ${node.id}`);
      }
    }

    const { report } = assessRepositoryQuality(RISKY_DIR);
    const dupFinding = report.findings.find((f) => f.title.includes('Duplicated logic'));
    assert.ok(dupFinding, 'Expected duplicated logic finding across two files');
    assert.equal(dupFinding.evidenceType, 'Corroborated');
    assert.equal(dupFinding.evidenceStrength, 'Strong');
    assert.equal(dupFinding.verificationStatus, 'Validated');

    const catchFinding = report.findings.find((f) => f.title.includes('Empty catch'));
    assert.ok(catchFinding);
    assert.equal(catchFinding.evidenceType, 'Direct');
    assert.equal(catchFinding.verificationStatus, 'Validated');
    assert.ok(catchFinding.evidence[0].symbol === 'handleOrderRequest');
  });

  it('preserves findings with Insufficient Evidence when files are missing, lines are invalid, or content mismatches', () => {
    const claims = [
      createFinding({
        explicitId: 'CLAIM-MISSING',
        category: 'Security',
        classification: 'Confirmed Issue',
        severity: 'High',
        title: 'Claim referencing non-existent file',
        evidence: [{ file: 'src/nonExistentFile.js', startLine: 1, endLine: 5, snippet: 'secret()', rule: 'manual' }],
      }),
      createFinding({
        explicitId: 'CLAIM-BADLINE',
        category: 'Code Quality',
        classification: 'Confirmed Issue',
        severity: 'Medium',
        title: 'Claim referencing out-of-bounds line range',
        evidence: [{ file: 'src/app.js', startLine: 999, endLine: 1005, snippet: 'startServer', rule: 'manual' }],
      }),
      createFinding({
        explicitId: 'CLAIM-MISMATCH',
        category: 'Architecture Risk',
        classification: 'Confirmed Issue',
        severity: 'Medium',
        title: 'Claim with incorrect code snippet for cited lines',
        evidence: [
          {
            file: 'src/app.js',
            startLine: 1,
            endLine: 3,
            symbol: 'nonExistentSymbolName',
            snippet: 'totallyFabricatedFunctionCall()',
            rule: 'manual',
          },
        ],
      }),
    ];

    const { validatedFindings, traceability } = crossValidateRepository({
      rootDir: MULTI_DIR,
      findings: claims,
    });

    // Must never silently delete uncertain findings
    assert.equal(validatedFindings.length, 3);
    assert.equal(traceability.summary.unsupportedClaimsCount, 3);
    assert.equal(traceability.summary.validationFailuresCount, 3);

    for (const vf of validatedFindings) {
      assert.equal(vf.evidenceType, 'Insufficient');
      assert.equal(vf.verificationStatus, 'Insufficient Evidence');
      assert.equal(vf.confidence, 'Low');
      assert.ok(vf.validationWarnings.length >= 1);
      assert.ok(vf.limitations.length >= 1);
    }
  });

  it('detects contradictory findings against graph facts and opposing pairwise claims', () => {
    const { graph } = analyzeRepositoryArchitecture(CIRCULAR_DIR);
    const claims = [
      createFinding({
        explicitId: 'AI-ACYCLIC',
        category: 'Architecture Risk',
        classification: 'Architectural Recommendation',
        source: 'ai-contextual',
        severity: 'Informational',
        title: 'Repository has no circular dependencies',
        description: 'All modules form a clean acyclic dependency graph.',
        evidence: [{ file: 'src/index.js', startLine: 1, endLine: 5, snippet: 'boot', rule: 'ai-review' }],
      }),
      createFinding({
        explicitId: 'AI-CLEAN-LAYER',
        category: 'Architecture Risk',
        classification: 'Architectural Recommendation',
        source: 'ai-contextual',
        severity: 'Informational',
        title: 'Clean layering in moduleA',
        description: 'moduleA has low coupling and clean layering.',
        affectedFiles: ['src/moduleA.js'],
        evidence: [{ file: 'src/moduleA.js', startLine: 1, endLine: 5, snippet: 'alpha', rule: 'ai-review' }],
      }),
      createFinding({
        explicitId: 'DET-COUPLED',
        category: 'Architecture Risk',
        classification: 'Confirmed Issue',
        severity: 'High',
        title: 'High module coupling in moduleA',
        description: 'moduleA exhibits high module coupling.',
        affectedFiles: ['src/moduleA.js'],
        evidence: [{ file: 'src/moduleA.js', startLine: 1, endLine: 5, snippet: 'alpha', rule: 'high-coupling' }],
      }),
    ];

    const { validatedFindings, traceability } = crossValidateRepository({
      rootDir: CIRCULAR_DIR,
      graph,
      findings: claims,
    });

    assert.ok(traceability.summary.contradictionsCount >= 2);
    const acyclic = validatedFindings.find((f) => f.id === 'AI-ACYCLIC');
    assert.equal(acyclic?.verificationStatus, 'Contradicted');
    assert.equal(acyclic?.evidenceType, 'Insufficient');
  });

  it('detects modified source files (staleness) and refreshes references when requested', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-ev-'));
    try {
      fs.cpSync(RISKY_DIR, tempDir, { recursive: true });
      const outDir = path.join(tempDir, 'out');
      const written = writeQualityAssessmentArtifacts(tempDir, outDir);
      const initialQuality = JSON.parse(fs.readFileSync(written.files.jsonPath, 'utf8'));

      // Modify source file by inserting comment lines at top so line numbers and hash shift
      const controllerPath = path.join(tempDir, 'src', 'controllers', 'badController.js');
      const origContent = fs.readFileSync(controllerPath, 'utf8');
      fs.writeFileSync(controllerPath, `// Added header comment 1\n// Added header comment 2\n${origContent}`, 'utf8');

      // 1. Validate without refresh -> detects stale modified source files
      const staleCheck = verifyRepositoryEvidence(tempDir, {
        qualityPath: written.files.jsonPath,
      });
      assert.ok(staleCheck.traceability.summary.staleReferencesCount >= 1);
      assert.ok(
        staleCheck.validatedFindings.some((f) => f.verificationStatus === 'Stale / Source Modified' || f.verificationStatus === 'Partially Validated')
      );

      // 2. Validate with refresh: true -> relocates & re-validates shifted lines
      const refreshed = verifyRepositoryEvidence(tempDir, {
        quality: initialQuality,
        refresh: true,
        outDir: path.join(tempDir, 'verify-out'),
      });
      assert.equal(refreshed.traceability.summary.staleReferencesCount, 0);
      assert.ok(fs.existsSync(refreshed.files.traceabilityPath));
      assert.ok(fs.existsSync(refreshed.files.reportPath));
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('classifies inferred relationships explicitly and runs repo-analyzer-verify CLI end-to-end', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-analyzer-verify-cli-'));
    try {
      const { report } = assessRepositoryQuality(RISKY_DIR);
      const nPlusOne = report.findings.find((f) => f.title.includes('N+1'));
      assert.ok(nPlusOne);
      assert.equal(nPlusOne.evidenceType, 'Inferred');
      assert.ok(nPlusOne.limitations.length >= 1);

      const qRes = writeQualityAssessmentArtifacts(RISKY_DIR, outDir);
      const verifyDir = path.join(outDir, 'verified');
      const stdout = execFileSync(
        process.execPath,
        [
          path.join(ROOT_DIR, 'bin', 'repo-analyzer-verify.js'),
          RISKY_DIR,
          '--quality',
          qRes.files.jsonPath,
          '--out',
          verifyDir,
        ],
        { encoding: 'utf8' }
      );
      const parsed = JSON.parse(stdout);
      assert.ok(parsed.summary.totalFindings >= 5);
      assert.ok(fs.existsSync(parsed.files.traceabilityPath));
      assert.ok(fs.existsSync(parsed.files.reportPath));

      const crossMd = fs.readFileSync(parsed.files.reportPath, 'utf8');
      assert.match(crossMd, /# Evidence Traceability & Cross-Validation Report/);
      assert.match(crossMd, /\*\*Evidence Type:\*\*/);
      assert.match(crossMd, /\*\*Verification:\*\*/);
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
});
