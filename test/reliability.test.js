import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DeveloperFeedbackStore,
  analyzeRepositoryArchitecture,
  assessRepositoryQuality,
  buildDashboardReport,
  compareRepositories,
  createRepositoryAssistant,
  detectHallucinations,
  evaluateConfidenceBenchmark,
  evaluateFindingConfidence,
  verifyRepositoryEvidence,
} from '../src/index.js';
import { createFinding } from '../src/quality/classifier.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(__dirname, 'fixtures');
const MULTI_DIR = path.join(FIXTURES, 'multi-module-app');
const RISKY_DIR = path.join(FIXTURES, 'risky-app');
const CIRCULAR_DIR = path.join(FIXTURES, 'circular-deps');
const CLEAN_DIR = path.join(FIXTURES, 'clean-app');
const BIN_VERIFY = path.resolve(__dirname, '..', 'bin', 'repo-analyzer-verify.js');

test('Evidence-Based Confidence Scoring & AI Reliability Engine', async (t) => {
  await t.test('evaluates Strongly Supported (Corroborated/Direct), Partially Supported, and Insufficient Evidence with severity orthogonality', () => {
    const { report } = assessRepositoryQuality(RISKY_DIR);
    assert.ok(report.traceability.reliabilityOverview);
    assert.ok(report.traceability.confidenceMethodology);

    const dup = report.findings.find((f) => f.title.includes('Duplicated logic'));
    assert.ok(dup);
    assert.equal(dup.confidenceAssessment.verificationStatus, 'Independently Corroborated');
    assert.equal(dup.confidenceAssessment.confidenceCategory, 'Strongly Supported');
    assert.ok(dup.confidenceAssessment.confidenceScore >= 0.85);
    assert.ok(dup.confidenceAssessment.dimensions.evidenceQuality >= 0.85);

    // Orthogonality check: Critical severity with ZERO source evidence must suppress numeric confidenceScore (null)
    const criticalUnverified = createFinding({
      explicitId: 'TEST-CRIT-UNVERIFIED',
      category: 'Security',
      classification: 'Confirmed Issue',
      severity: 'Critical',
      title: 'Hypothesized critical RCE without source citation',
      description: 'Assumed vulnerability without file reference.',
      evidence: [],
    });

    // Low severity directly verified in code -> Strongly Supported
    const lowVerified = createFinding({
      explicitId: 'TEST-LOW-VERIFIED',
      category: 'Maintainability',
      classification: 'Confirmed Issue',
      severity: 'Low',
      title: 'Confirmed createOrder export on lines 9-13 of src/services/orderService.js',
      description: 'Function createOrder on lines 9-13 of src/services/orderService.js.',
      evidence: [{ file: 'src/services/orderService.js', startLine: 9, endLine: 13, symbol: 'createOrder', snippet: 'createOrder', rule: 'manual' }],
    });

    // Mixed valid + invalid evidence -> Partially Supported / Partially Verified
    const partialFinding = createFinding({
      explicitId: 'TEST-PARTIAL',
      category: 'Code Quality',
      classification: 'Confirmed Issue',
      severity: 'Medium',
      title: 'Partially supported multi-file issue',
      affectedFiles: ['src/app.js', 'src/missing.js'],
      evidence: [
        { file: 'src/app.js', startLine: 3, endLine: 6, symbol: 'startServer', snippet: 'startServer', rule: 'manual' },
        { file: 'src/missing.js', startLine: 1, endLine: 2, snippet: 'missingCall()', rule: 'manual' },
      ],
    });

    const { validatedFindings } = verifyRepositoryEvidence(MULTI_DIR, {
      claims: [criticalUnverified, lowVerified, partialFinding],
    });

    const critOut = validatedFindings.find((f) => f.id === 'TEST-CRIT-UNVERIFIED');
    assert.equal(critOut.severity, 'Critical');
    assert.equal(critOut.confidenceAssessment.confidenceScore, null);
    assert.equal(critOut.confidenceAssessment.confidenceCategory, 'Insufficient Evidence');
    assert.equal(critOut.confidenceAssessment.verificationStatus, 'Unverified');

    const lowOut = validatedFindings.find((f) => f.id === 'TEST-LOW-VERIFIED');
    assert.equal(lowOut.severity, 'Low');
    assert.equal(lowOut.confidenceAssessment.confidenceCategory, 'Strongly Supported');
    assert.ok(lowOut.confidenceAssessment.confidenceScore >= 0.8);

    const partOut = validatedFindings.find((f) => f.id === 'TEST-PARTIAL');
    assert.equal(partOut.confidenceAssessment.verificationStatus, 'Partially Verified');
    assert.ok(partOut.confidenceAssessment.confidenceScore > 0.3 && partOut.confidenceAssessment.confidenceScore < 0.8);

    // Partial repository coverage reduces coverage dimension transparently without inflating score
    const lowCovEval = evaluateFindingConfidence({
      finding: lowVerified,
      validationResults: [{ valid: true, fileExists: true, lineValid: true, contentMatch: true, stale: false, evidence: lowVerified.evidence[0] }],
      repoCoverageRatio: 0.2,
    });
    assert.ok(lowCovEval.missingInformation.some((m) => /partial repository scan coverage/i.test(m)));
    assert.ok(lowCovEval.dimensions.evidenceCoverage < 0.85);
  });

  await t.test('detects AI hallucinations: nonexistent files, fake symbols, fabricated deps, inverted edges & unsupported tech', () => {
    const { graph } = analyzeRepositoryArchitecture(MULTI_DIR);
    const hall = detectHallucinations({
      text: 'The module src/controllers/ordersController.js depends on src/ghost/cache.js and calls `hallucinatedMethod()` via Redis.',
      rootDir: MULTI_DIR,
      graph,
      proposedDependencies: [
        { source: 'src/services/paymentService.js', target: 'src/services/orderService.js' },
      ],
      claimedTechnologies: ['Redis', 'GraphQL'],
    });

    const types = new Set(hall.signals.map((s) => s.type));
    assert.equal(hall.hallucinated, true);
    assert.ok(types.has('nonexistent-file-reference'));
    assert.ok(types.has('incorrect-function-or-symbol'));
    assert.ok(types.has('fabricated-dependency'));
    assert.ok(types.has('incorrect-module-relationship'));
    assert.ok(types.has('unsupported-technology-claim'));

    // Also verifies embedding similarity / RAG score NEVER overrides missing disk evidence
    const ragFakeSupport = evaluateFindingConfidence({
      finding: { id: 'RAG-FAKE', description: 'AI hypothesis', severity: 'High', evidence: [] },
      validationResults: [],
      ragDiagnostics: { retrievedCount: 3, verifiedOverlapCount: 0, contextExpanded: true },
    });
    assert.equal(ragFakeSupport.confidenceScore, null);
    assert.equal(ragFakeSupport.confidenceCategory, 'Insufficient Evidence');
    assert.equal(ragFakeSupport.dimensions.retrievalQuality, 0.6);
  });

  await t.test('integrates into contradictions, Conversational Assistant, Comparison Engine, HTML Dashboard & CLI feedback', async () => {
    const { graph } = analyzeRepositoryArchitecture(CIRCULAR_DIR);
    const contradictedClaim = createFinding({
      explicitId: 'CONTRA-01',
      category: 'Architecture Risk',
      classification: 'Architectural Recommendation',
      source: 'ai-contextual',
      severity: 'Medium',
      title: 'Acyclic graph with no circular dependencies',
      description: 'Modules have zero cycles.',
      evidence: [{ file: 'src/index.js', startLine: 1, endLine: 2, snippet: 'import', rule: 'ai-review' }],
    });

    const valRes = verifyRepositoryEvidence(CIRCULAR_DIR, { graph, claims: [contradictedClaim] });
    const cOut = valRes.validatedFindings[0];
    assert.equal(cOut.confidenceAssessment.verificationStatus, 'Contradicted');
    assert.equal(cOut.confidenceAssessment.confidenceCategory, 'Conflicting Evidence');
    assert.ok(cOut.confidenceAssessment.confidenceScore <= 0.25);

    // Assistant hallucination detection on answer text
    const { manager } = createRepositoryAssistant(MULTI_DIR);
    const ans = await manager.ask({
      repoId: 'multi-module-app',
      query: 'Where is paymentService implemented?',
    });
    assert.ok(ans.confidenceAssessment);
    assert.ok(ans.confidenceAssessment.confidenceScore >= 0.65);

    // Dashboard renders Reliability Overview, separate Severity & Evidence Confidence columns, and Feedback controls
    const dash = buildDashboardReport(RISKY_DIR);
    assert.match(dash.html, /id="reliabilityOverviewCard"/);
    assert.match(dash.html, /Evidence Confidence/);
    assert.match(dash.html, /Mark Incorrect/);
    assert.ok(dash.viewModel.reliabilityOverview.totalFindings > 0);

    // Comparison report surfaces evidence confidence & verification statuses on claims
    const cmp = await compareRepositories(MULTI_DIR, CLEAN_DIR);
    assert.ok(cmp.model.claims.every((c) => c.confidenceCategory));
    assert.match(cmp.markdown, /Evidence Confidence:/);
    assert.match(cmp.dashboardHtml, /Evidence/);

    // Developer feedback persistence + deterministic re-verification without blindly trusting feedback
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ra-fb-'));
    const fbFile = path.join(tmp, 'feedback.json');
    try {
      const store = new DeveloperFeedbackStore({ storagePath: fbFile });
      const badFeedback = store.markCorrect('FAKE-1', { comment: 'Looks right to me' });
      assert.equal(badFeedback.treatedAsGroundTruth, false);
      assert.equal(badFeedback.reverificationStatus, 'pending-reverification');

      const hallucinatedFinding = createFinding({
        explicitId: 'FAKE-1',
        category: 'Security',
        classification: 'Confirmed Issue',
        severity: 'Critical',
        title: 'Fake claim about nonexistent file',
        evidence: [{ file: 'src/doesNotExist.js', startLine: 1, endLine: 2, snippet: 'bad()', rule: 'ai' }],
      });

      const reverifyRes = store.reverifyFeedbackItem(badFeedback.feedbackId, {
        finding: hallucinatedFinding,
        rootDir: MULTI_DIR,
      });
      // Feedback said "correct", but source re-verification refutes it -> NOT promoted to ground truth
      assert.equal(reverifyRes.feedback.treatedAsGroundTruth, false);
      assert.equal(reverifyRes.feedback.reverificationStatus, 'unconfirmed-in-source');
      assert.equal(reverifyRes.feedback.reverificationResult.agreesWithFeedbackVerdict, false);

      // CLI --mark-finding + --reverify end-to-end
      const outDir = path.join(tmp, 'out');
      const cliOut = execFileSync('node', [
        BIN_VERIFY,
        MULTI_DIR,
        '--out',
        outDir,
        '--feedback-file',
        fbFile,
        '--mark-finding',
        'FIND-OK',
        '--verdict',
        'correct',
      ], { encoding: 'utf8' });
      const parsedCli = JSON.parse(cliOut);
      assert.ok(parsedCli.reliabilityOverview);
      assert.equal(parsedCli.feedback.verdict, 'correct');
      assert.equal(parsedCli.feedback.treatedAsGroundTruth, false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await t.test('evaluates manually reviewed 7-category benchmark dataset and measures calibration & hallucination metrics', () => {
    const { graph } = analyzeRepositoryArchitecture(RISKY_DIR);
    const pkg = JSON.parse(fs.readFileSync(path.join(RISKY_DIR, 'package.json'), 'utf8'));

    const dataset = [
      {
        id: 'BM-1',
        labelCategory: 'correct',
        groundTruthSupported: true,
        expectedVerificationStatus: 'Directly Verified',
        finding: {
          category: 'Code Quality',
          classification: 'Confirmed Issue',
          severity: 'Medium',
          title: 'Empty catch swallows error in handleOrderRequest',
          evidence: [{ file: 'src/controllers/badController.js', startLine: 17, endLine: 18, symbol: 'handleOrderRequest', snippet: 'catch (err)', rule: 'empty-catch' }],
        },
      },
      {
        id: 'BM-2',
        labelCategory: 'correct',
        groundTruthSupported: true,
        expectedVerificationStatus: 'Independently Corroborated',
        finding: {
          category: 'Code Quality',
          classification: 'Confirmed Issue',
          severity: 'Medium',
          title: 'Corroborated handler logic across copyA and copyB',
          evidence: [
            { file: 'src/services/copyA.js', startLine: 14, endLine: 18, symbol: 'processOrderA', snippet: 'auditTag', rule: 'code-duplication' },
            { file: 'src/services/copyB.js', startLine: 14, endLine: 18, symbol: 'processOrderB', snippet: 'auditTag', rule: 'code-duplication' },
          ],
        },
      },
      {
        id: 'BM-3',
        labelCategory: 'valid_inference',
        groundTruthSupported: true,
        expectedVerificationStatus: 'Inferred',
        finding: {
          category: 'Architecture Risk',
          classification: 'Architectural Recommendation',
          severity: 'Low',
          title: 'Controller directly invokes blocking config read in src/controllers/badController.js',
          evidence: [{ file: 'src/controllers/badController.js', startLine: 6, endLine: 10, snippet: 'readFileSync', rule: 'separation-of-concerns' }],
        },
      },
      {
        id: 'BM-4',
        labelCategory: 'partially_supported',
        groundTruthSupported: false,
        expectedVerificationStatus: 'Partially Verified',
        finding: {
          category: 'Security',
          classification: 'Confirmed Issue',
          severity: 'High',
          affectedFiles: ['src/controllers/badController.js', 'src/missingAuth.js'],
          title: 'Partial reference validity with one missing file',
          evidence: [
            { file: 'src/controllers/badController.js', startLine: 6, endLine: 9, snippet: 'handleOrderRequest', rule: 'manual' },
            { file: 'src/missingAuth.js', startLine: 10, endLine: 15, snippet: 'checkJwt()', rule: 'manual' },
          ],
        },
      },
      {
        id: 'BM-5',
        labelCategory: 'missing_references',
        groundTruthSupported: false,
        expectedVerificationStatus: 'Unverified',
        finding: {
          category: 'Security',
          classification: 'Confirmed Issue',
          severity: 'Critical',
          title: 'Claim with zero evidence references',
          evidence: [],
        },
      },
      {
        id: 'BM-6',
        labelCategory: 'incorrect',
        groundTruthSupported: false,
        expectedVerificationStatus: 'Unverified',
        finding: {
          category: 'Code Quality',
          classification: 'Confirmed Issue',
          severity: 'Medium',
          title: 'Fabricated symbol `inventedParser()` in src/phantom.js',
          evidence: [{ file: 'src/phantom.js', startLine: 1, endLine: 3, symbol: 'inventedParser', snippet: 'inventedParser()', rule: 'ai' }],
        },
      },
      {
        id: 'BM-7',
        labelCategory: 'unsupported_ai_claim',
        groundTruthSupported: false,
        expectedVerificationStatus: 'Partially Verified',
        claimedTechnologies: ['Redis', 'Kafka'],
        finding: {
          category: 'Architecture Risk',
          classification: 'Potential Risk',
          severity: 'High',
          source: 'ai-contextual',
          title: 'Uses Redis queue without TLS (unsupported technology)',
          evidence: [{ file: 'src/controllers/badController.js', startLine: 6, endLine: 9, snippet: 'handleOrderRequest', rule: 'ai' }],
        },
      },
      {
        id: 'BM-8',
        labelCategory: 'contradictory',
        groundTruthSupported: false,
        expectedVerificationStatus: 'Contradicted',
        finding: {
          category: 'Architecture Risk',
          classification: 'Confirmed Issue',
          severity: 'Low',
          title: 'Clean separation of concerns with no security vulnerabilities in badController',
          description: 'No SQL injection or vulnerabilities in `src/controllers/badController.js`.',
          evidence: [{ file: 'src/controllers/badController.js', startLine: 6, endLine: 9, snippet: 'handleOrderRequest', rule: 'manual' }],
        },
      },
      {
        id: 'BM-9',
        labelCategory: 'contradictory',
        groundTruthSupported: true,
        expectedVerificationStatus: 'Directly Verified',
        finding: {
          category: 'Security',
          classification: 'Confirmed Issue',
          severity: 'High',
          title: 'SQL injection vulnerability via string interpolation in src/controllers/badController.js',
          description: 'Unsafe query interpolation inside `src/controllers/badController.js`.',
          evidence: [{ file: 'src/controllers/badController.js', startLine: 7, endLine: 9, snippet: 'SELECT', rule: 'sql-injection' }],
        },
      },
    ];

    const bm = evaluateConfidenceBenchmark(dataset, { rootDir: RISKY_DIR, graph, packageJson: pkg });
    assert.equal(bm.datasetSize, 9);
    assert.equal(bm.calibration.measured, true);
    assert.ok(bm.metrics.findingPrecision >= 0.75);
    assert.ok(bm.metrics.verificationAccuracy >= 0.75);
    assert.ok(bm.calibration.expectedCalibrationError !== null);
    assert.equal(bm.suppressedCasesCount, 2); // BM-5 & BM-6 have confidenceScore: null

    console.log(
      `[Reliability Calibration Benchmark 9 cases] precision=${bm.metrics.findingPrecision}, verificationAccuracy=${bm.metrics.verificationAccuracy}, evidenceValidity=${bm.metrics.evidenceValidity}, fpRate=${bm.metrics.falsePositiveRate}, ECE=${bm.calibration.expectedCalibrationError}, Brier=${bm.calibration.brierScore}`
    );
  });
});
