# Repo Analyzer

[![Repository](https://img.shields.io/badge/GitHub-Repo--Analyzer-181717?logo=github)](https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Version](https://img.shields.io/badge/Version-1.0.0-blue.svg)](package.json)
[![Plugin](https://img.shields.io/badge/Plugin-Claude%20Code-6E4AFF)](https://claude.ai/claude-code)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer/pulls)
[![Issues](https://img.shields.io/github/issues/anjaneyulukampalla04-pixel/Repo-Analyzer)](https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer/issues)

**Repository:** <https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer>

**Repo Analyzer** is a zero-dependency AI coding agent skill, plugin, and standalone software intelligence platform for deep architectural analysis, interactive visualization, AI code quality & risk assessment, evidence-backed confidence scoring & hallucination detection, incremental caching, hybrid RAG code retrieval, cross-repository comparison, and conversational repository Q&A. Rather than simply listing what files contain, Repo Analyzer uncovers *why* system components are designed the way they are, scores every finding transparently by on-disk source evidence, and delivers offline interactive HTML dashboards, Mermaid/SVG diagrams, and source-grounded natural-language answers.

Compatible with [Claude Code](https://claude.ai/claude-code), [Antigravity](https://github.com/google-deepmind/antigravity), [OpenClaw](https://github.com/anthropics/openclaw), [OpenAI Codex](https://github.com/openai/codex), and other AI agents supporting standard skills or plugin interfaces.

---

## Table of Contents

- [Project Focus & Philosophy](#project-focus--philosophy)
- [When to Use (and When Not To)](#when-to-use-and-when-not-to)
- [Key Features](#key-features)
- [Architecture Diagrams](#architecture-diagrams)
- [Installation & Deployment](#installation--deployment)
- [GitHub Actions Integration](#github-actions-integration)
- [Usage & Working Demo](#usage--working-demo)
- [Automated Pull Request Review](#automated-pull-request-review-phase-3)
- [Analysis Depth & Quality Gates](#analysis-depth--quality-gates)
- [Output & Workspace Structure](#output--workspace-structure)
- [Multi-Format Report Export](#multi-format-report-export)
- [Repository History & Architecture Evolution](#repository-history--architecture-evolution)
- [AI Usage & Cost Tracking](#ai-usage--cost-tracking)
- [Repository Map](#repository-map)
- [Automated Tests & Verification](#automated-tests--verification)
- [Try It & Report Issues](#try-it--report-issues)
- [Contributing](#contributing)
- [Roadmap](#roadmap)
- [License & Links](#license--links)

---

## Project Focus & Philosophy

This repository follows a **depth-over-breadth** maintenance approach: instead of creating dozens of small, disconnected repositories, ongoing work focuses on continuously improving **Repo Analyzer** itself—refining its analysis methodology, coverage gates, documentation, verification tooling, and real-world usability.

Core design principles built into the skill:

- **Architecture First (`Why > What`):** Evaluates design motivation, trade-offs, and rejected alternatives rather than generating API dumps or line-by-line summaries.
- **Business-Problem Perspective:** Starts from *what problem the project solves* before diving into module boundaries.
- **Abstraction Discipline:** Prefers Mermaid diagrams, flows, and tables over pasting raw code—code snippets are included only when the implementation itself is uniquely insightful.
- **Evidence-Based Claims:** Every conclusion must cite source file paths (and line ranges where applicable), distinguishing design choices from design defects.
- **Global Coherence & Narrative Flow:** Every module analysis connects back to the repository's overarching design philosophy.

---

## When to Use (and When Not To)

| Good Fit | Not Intended For |
| :--- | :--- |
| Deep architectural study of an open-source repository | Quick syntax help or single-bug debugging |
| Comparing two competing frameworks or libraries | Single-file code reviews |
| Onboarding onto an unfamiliar, large codebase | Small code edits with no architectural scope |
| Evaluating design trade-offs before adopting a dependency | Automated static security scanning or linting |

---

## Key Features

- **Evidence-Based Confidence Scoring & AI Reliability Engine (`repo-analyzer-verify` & Reliability Overview):** Evaluates findings across documented dimensions (`Evidence Quality`, `Evidence Coverage`, `Evidence Consistency`, and optional `Retrieval Quality`) strictly orthogonal to Severity; classifies findings into `Strongly Supported`, `Partially Supported`, `Inferred Architectural Observation`, `Unverified Hypothesis`, `Conflicting Evidence`, or `Insufficient Evidence` (suppressing numeric scores as `null` when evidence is insufficient rather than inventing percentages); detects deterministic AI hallucinations (nonexistent files, fake symbols, fabricated dependencies, inverted edges, unsupported technology claims); tracks developer feedback without blindly promoting user input to ground truth; and includes an empirical calibration benchmark.
- **Incremental Repository Analysis & Intelligent Caching (`--strategy incremental`, `INCREMENTAL_ANALYSIS_REPORT.md`):** Combines Git (`git diff -M` + `git status --porcelain`) with deterministic SHA-256 content hashing (supporting repos both with and without Git history, including delete & rename detection); traces reverse/forward dependency impact to refresh only changed files and impacted dependents; invalidates caches automatically on source, manifest, config, depth-mode, `modelId`, `promptVersion`, or analyzer-version shifts; supports `full`, `incremental`, `targeted`, and `validation-only` strategies across `Quick`/`Standard`/`Deep`; selectively updates RAG embeddings; and records persistent execution history (`analysis-history.json`).
- **AI-Powered Repository Comparison Engine (`repo-analyzer-compare`):** Compares any two local repositories, Git URLs/`owner/repo` targets, or existing `$WORK_DIR` analysis bundles across 7 configurable dimensions (`architecture`, `techStack`, `modules`, `dependencies`, `codeQuality`, `security`, `performance`) using SHA-1 revision + config cache reuse; generates side-by-side Mermaid and SVG architecture diagrams, cross-repo dependency/module/package diffs, coverage-fairness checks (`Not Fairly Comparable` warnings instead of false equivalence), neutral trade-off reasoning (without declaring a universal winner), and zero-CDN interactive `COMPARISON_DASHBOARD.html`, `COMPARISON_REPORT.md`, `comparison-report.json`, and print-to-PDF exports.
- **RAG-Based Code Intelligence & Retrieval Engine (`repo-analyzer-rag`):** Indexes functions, classes, methods, interfaces, endpoints, modules, docs, and config using code-aware chunking and local SQLite vector storage (`node:sqlite`), excludes `.env`/private keys, supports configurable embedding providers (`local` offline default or `openai`/`custom`), runs hybrid search (semantic cosine + BM25 keyword + structural + metadata filters + RRF ranking), expands graph callers/callees within a token budget, detects stale indexes with incremental embedding-cache updates, and evaluates Precision@K, Recall@K, MRR, and Source Accuracy.
- **Conversational Repository Assistant (`repo-analyzer-chat` & Dashboard Chat Panel):** Lets developers ask natural-language questions about architecture, files, symbols, data flows, dependency impact, feature placement, and risks with multi-turn follow-up memory, strict repository session isolation, prompt-injection neutralization, secret redaction, configurable LLM providers (`local` offline default or optional OpenAI/Anthropic/custom), live HTTP streaming (`--serve`), and Phase 1 evidence validation on every cited source reference.
- **Analysis Coverage, Multi-Agent Validation & Benchmarking (`COVERAGE_AND_VALIDATION_REPORT.md`):** Tracks every discovered, supported, unsupported, ignored, skipped, analyzed, and failed file (never claiming complete coverage when files are excluded); validates structured agent schemas; detects cross-agent duplicates, tech mismatches, and contradictory descriptions; executes parallel module workers with timeouts, controlled retries, partial failure recovery, and secret-redacted observability; and includes a ground-truth benchmark suite across 8 repository archetypes.
- **Professional Interactive HTML Report Dashboard (`DASHBOARD_REPORT.html`):** Converts repository analysis results into a dark-themed, zero-dependency software intelligence dashboard featuring Repository Overview, Project Health SVG charts, Interactive Architecture & Data-Flow Explorer, searchable/sortable Module Explorer, filterable Risk & Evidence Explorers, Prioritized Recommendations (Immediate / Short-Term / Long-Term), Executive Summary, and Standalone HTML, Markdown, JSON, and Print-to-PDF exports.
- **GitHub Actions Integration:** Provides a reusable workflow, composite action, and repository CI workflow for push, pull request, manual, and scheduled analysis. It supports depth and strategy inputs, targeted modules, advisory or blocking failures, least-privilege permissions, summaries, and downloadable report artifacts.
- **Change-Aware Pull Request Review:** Inspects PR commits and changed lines, reuses incremental analysis, reports evidence-backed impact and risks, and can publish validated review feedback. Advisory, strict, and manual policies are available; fork PRs do not receive secrets or write permissions.
- **Versioned Multi-Format Exports:** Renders a validated analysis model to standalone HTML, paginated PDF, JSON, and Markdown. Example exports and the JSON schema are included in the repository.
- **Repository History & Evolution:** Stores compact analysis snapshots and compares revisions for module, dependency, coverage, and finding changes without storing source text in the history snapshots.
- **AI Usage & Cost Observability:** Tracks external model and embedding request usage, labels provider-reported versus estimated tokens, supports user-supplied versioned prices and optional budgets, and exports local summaries and an offline dashboard. Remote prices are intentionally not hard-coded.
- **Evidence-Backed Findings & Source Traceability (`CROSS_VALIDATION_REPORT.md`):** Maps findings, module responsibilities, dependencies, and data flows to exact repository-relative file paths, `startLine`–`endLine` spans, enclosing symbols, and GitHub/local source links; classifies evidence as `Direct`, `Corroborated`, `Inferred`, or `Insufficient`; detects stale modified files and contradictory claims without silently dropping uncertain findings.
- **Code Quality & Risk Assessment Engine (`QUALITY_AND_RISK_REPORT.md`):** Evaluates Code Quality (complexity, duplication, nesting, empty catches), Architecture Risks (cycles, high coupling, SPOFs, layer inversions), Security Risks (redacted secret detection, SQL/command injection, TLS/CORS/dependency checks), Performance Risks (N+1 loops, sync blocking I/O in server handlers, unbounded queries), and Maintainability (tests, docs, lockfile, debt markers).
- **Transparent Classification & Deterministic Indicators:** Separates **Confirmed Issues**, **Potential Risks**, and **Architectural Recommendations**, documents exact static rule formulas (`100 - weighted penalties`), and never exposes raw secret values.
- **Interactive Architecture Visualization (`ARCHITECTURE_INTERACTIVE.html`):** Generates a zero-dependency, offline-ready interactive graph explorer with zoom/pan, node dragging, search, filtering, cluster collapse for large repos, dependency & cycle highlighting, and an inspectable module detail panel.
- **Dependency, Cycle & Coupling Analysis:** Extracts direct (`confirmed` vs. `inferred`) and indirect transitive dependencies, detects circular dependency candidates via Tarjan's SCC algorithm, and flags highly coupled modules.
- **Evidence-Backed Data Flow Diagrams:** Traces entry points → controllers/components → services → models/databases → external APIs and response paths with source file/line evidence.
- **Multi-Format Diagram Export:** Exports Mermaid (`.mmd`), deterministic offline SVG (`.svg`), PNG (in-browser canvas export + optional CLI rasterizer with safe fallback), interactive HTML, and canonical `architecture-graph.json`.
- **Adaptive Report Structure:** Dynamically shapes report chapters based on repository characteristics and user intent instead of forcing a rigid template.
- **Parallel Subagent Orchestration:** Dispatches concurrent subagents to analyze core modules independently while batching secondary modules.
- **Multi-Level Depth Control:** Lets users choose `Quick`, `Standard`, or `Deep` coverage thresholds based on effective lines of code (LOC).
- **Coverage Gates & Cross-Validation:** Tracks actually read line ranges per module, flags under-covered modules, and spot-checks key claims directly against source code.
- **Mermaid Diagram Integration:** Generates topology, workflow, dataflow, and sequence diagrams directly inside `ANALYSIS_REPORT.md`.
- **External Research & Competitive Context:** Incorporates docs, RFCs/ADRs, official sites, and comparisons with peer projects when helpful.
- **Multilingual Output:** Supports English and Chinese trigger keywords and responds in the user's prompt language (defaults to Chinese in `SKILL.md` when ambiguous, following the user's language otherwise).

---

## Architecture Diagrams

### 1. System & Plugin Architecture

How the skill integrates with an AI coding agent and produces a local architectural report:

```mermaid
flowchart TB
    User["Developer Prompt (URL / owner-repo / local path)"]
    Agent["AI Coding Agent Host (Claude Code / Antigravity / Codex / OpenClaw)"]
    Plugin["Repo Analyzer Plugin (.claude-plugin/plugin.json & marketplace.json)"]
    Skill["Core Workflow (skills/repo-analyzer/SKILL.md)"]
    Refs["Reference Guides (analysis-guide.md & module-analysis-guide.md)"]
    Target["Target Repository (git clone --depth=1 or local directory)"]
    Web["External Research (Docs, Website, RFCs, Peer Projects)"]
    Sub["Parallel Subagents (Core & Secondary Modules)"]
    Work["Workspace (~/repo-analyses/project-date/drafts/)"]
    Report["Final Report (ANALYSIS_REPORT.md with Mermaid Diagrams)"]

    User --> Agent
    Agent --> Plugin
    Plugin --> Skill
    Skill --> Refs
    Skill --> Target
    Skill --> Web
    Skill --> Sub
    Sub --> Work
    Work --> Report
    Report --> User
```

### 2. Eight-Stage Analysis Pipeline

The end-to-end workflow defined in [`skills/repo-analyzer/SKILL.md`](skills/repo-analyzer/SKILL.md), including the Stage 7 coverage gate loop:

```mermaid
flowchart TD
    S1["1. Fetch Repo & Initialize Workspace"] --> S2["2. Scan Effective LOC & Select Depth Mode"]
    S2 --> S3["3. External Research & Read Project Docs"]
    S3 --> S4["4. Identify Repo Traits & Adaptive Q&A"]
    S4 --> S5["5. Design Dynamic Outline & Module Narrative"]
    S5 --> S6["6. Parallel Subagent Module Analysis"]
    S6 --> S7["7. Coverage Gate, Spot-Checks & Cross-Validation"]
    S7 --> Gate{"Coverage Threshold Met?"}
    Gate -- "No (supplement unread files)" --> S7
    Gate -- "Yes" --> S8["8. Multi-Source Fusion & Final Report"]
    S8 --> Out["Output: ~/repo-analyses/{repo}-{date}/ANALYSIS_REPORT.md"]
```

### 3. Multi-Agent Execution Sequence

Interaction between the developer, the orchestrator agent, and parallel module subagents:

```mermaid
sequenceDiagram
    actor Dev as Developer
    participant Main as Main Agent (Orchestrator)
    participant Docs as Target Repo & Docs
    participant Sub as Subagents (1 per Core Module)
    participant Out as ANALYSIS_REPORT.md

    Dev->>Main: "Analyze https://github.com/owner/repo"
    Main->>Docs: Clone (or read local), scan LOC & docs
    Main->>Dev: Report scale & ask depth mode + focus questions
    Dev-->>Main: Choose mode (Quick / Standard / Deep) & goals
    Main->>Dev: Share dynamic outline for confirmation
    Dev-->>Main: Approve outline
    par Analyze Core Modules in Parallel
        Main->>Sub: Assign module, design philosophy & coverage target
        Sub->>Docs: Read source lines & write drafts/06-module-*.md
        Sub-->>Main: Return draft + coverage table
    end
    Main->>Docs: Spot-check claims & fill coverage gaps
    Main->>Out: Synthesize narrative, insights & Mermaid diagrams
    Main-->>Dev: Deliver final report path & summary
```

### 4. Complete Phase 1 & Phase 2 Intelligence Pipeline

```mermaid
flowchart LR
    Repo["Target Repository"] --> Delta["Incremental Change & Impact Engine (Git diff + SHA-256)"]
    Delta --> Scan["Scanner & Multi-Lang Parsers"]
    Scan --> Graph["Architecture Graph & Data Flows"]
    Graph --> Quality["Quality, Security & Perf Engine"]
    Quality --> Evidence["Evidence Cross-Validator & Hallucination Detector"]
    Evidence --> Conf["Confidence Scorer & Reliability Overview"]
    Conf --> Orch["Parallel Orchestrator, Cache Store & Coverage Ledger"]
    Orch --> Outputs["DASHBOARD_REPORT.html / ARCHITECTURE_INTERACTIVE.html / MD / SVG"]
    Orch --> Compare["Repository Comparison Engine (COMPARISON_DASHBOARD.html)"]

    Repo --> Ingest["RAG Ingestor & Secret Filter"]
    Ingest --> Chunks["Code-Aware Chunker"]
    Chunks --> SQLite["SQLite Vector & Metadata Store (node:sqlite)"]
    SQLite --> Hybrid["Hybrid Search (Semantic + BM25 + Structural)"]
    Hybrid --> Expand["Graph Context Expander"]
    Expand --> Chat["Conversational Assistant (CLI / Live Server / Dashboard)"]
    Conf --> Chat
```

### 5. Phase 3 Delivery, Review & Observability

```mermaid
flowchart LR
  Events[Push / Pull Request / Dispatch / Schedule] --> Actions[Reusable Workflow / Composite Action]
  Actions --> Core[Analyzer and Existing Phase 1–2 Engines]
  PR[Pull Request Changes] --> Review[Change Detection and Impact Review]
  Review --> Core
  Core --> Model[Validated Canonical Analysis Model]
  Model --> Formats[HTML / PDF / JSON / Markdown]
  Core --> History[Versioned Analysis Snapshots]
  LLM[External Model or Embedding Request] --> Ledger[Local Usage Ledger]
  Core --> Ledger
  Formats --> Artifact[GitHub Artifacts and Job Summary]
  Review --> Publish[Guarded PR Review / Optional Strict Gate]
  Ledger --> Usage[Usage CLI and Offline Dashboard]
```

The analysis engines produce source-grounded results locally. GitHub Actions checks out the analyzer and target repository separately; the PR workflow analyzes changes and writes reports before its permission-limited publishing job. Export formats share one validated model, while repository history and usage are stored separately from source files.

---

## Installation & Deployment

### Prerequisites

- **Git** installed and available on `PATH`
- **Node.js `>= 20.0.0`** (uses built-in `node:test`; uses `node:sqlite` when available and falls back where it is not; zero external npm packages required)
- An AI coding agent that supports skills or plugins (e.g., Claude Code, Antigravity, OpenClaw, OpenAI Codex)
- *(Optional)* [`cloc`](https://github.com/AlDanial/cloc) for faster effective LOC scanning (standard shell utilities work as fallback)

### Installation Options

#### Option 1: Skills CLI (Recommended)

```bash
npx skills add anjaneyulukampalla04-pixel/Repo-Analyzer
```

#### Option 2: Claude Code Plugin Marketplace

```text
/plugin marketplace add anjaneyulukampalla04-pixel/Repo-Analyzer
/plugin install repo-analyzer@repo-analyzer
```

#### Option 3: Manual Git Clone

```bash
# macOS / Linux
git clone https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer.git ~/.claude/skills/repo-analyzer

# Windows (PowerShell)
git clone https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer.git "$HOME\.claude\skills\repo-analyzer"
```

### Verify Installation

Confirm the skill manifest and core files are in place:

```bash
# macOS / Linux
ls -la ~/.claude/skills/repo-analyzer/skills/repo-analyzer/SKILL.md

# Windows (PowerShell)
Test-Path "$HOME\.claude\skills\repo-analyzer\skills\repo-analyzer\SKILL.md"
```

### Deployment (Teams, Forks & Local Hosting)

Because Repo Analyzer is a zero-runtime-dependency prompt/skill plugin, deployment means distributing the repository version you want your team or environment to run:

1. **Pin a Specific Revision (Recommended for Teams):**
   ```bash
   git clone https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer.git ~/.claude/skills/repo-analyzer
   cd ~/.claude/skills/repo-analyzer
   git checkout <commit-sha-or-tag>
   ```
2. **Update an Existing Installation:**
   ```bash
   cd ~/.claude/skills/repo-analyzer
   git pull origin master
   ```
3. **Host via a Fork / Internal Git Mirror:**
   - Fork <https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer> (or mirror it internally).
   - Update `.claude-plugin/plugin.json` and `package.json` repository URLs if pointing to an internal mirror.
   - Install from your organization's fork with `/plugin marketplace add <your-org>/Repo-Analyzer`.
4. **Offline / Air-Gapped Environments:**
   - Package the repository directory (no `npm install` or build step is required) and copy it into the agent's skills directory.
   - Standalone CLIs run offline with default local embeddings and deterministic static analysis. Persistent stores use SQLite when the Node runtime supports `node:sqlite`, with local fallback behavior where it does not.
5. **Local Live Dashboard & Streaming Chat Server Deployment:**
   ```bash
   node bin/repo-analyzer-chat.js /path/to/target-repo --serve --port 4173
   # Open http://127.0.0.1:4173 in your browser for interactive charts, graph, and live streaming Q&A
   ```
6. **Uninstall:**
   ```bash
   # macOS / Linux
   rm -rf ~/.claude/skills/repo-analyzer

   # Windows (PowerShell)
   Remove-Item -Recurse -Force "$HOME\.claude\skills\repo-analyzer"
   ```

---

## GitHub Actions Integration

Repo Analyzer includes a reusable workflow, a composite action, and a working CI workflow at [`.github/workflows/repo-analyzer-ci.yml`](.github/workflows/repo-analyzer-ci.yml). The default analysis runs the existing local CLI; it does not need npm package installation, an AI API key, or write access to the repository.

### Call the Reusable Workflow

Add a workflow to the repository you want to analyze. Set the branch filters to match your default and release branches. The workflow can run on pushes, pull requests, manual dispatch, and a weekly schedule:

```yaml
name: Repository analysis

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
    types: [opened, synchronize, reopened]
  workflow_dispatch:
  schedule:
    - cron: '17 4 * * 1'

permissions:
  contents: read

concurrency:
  group: repo-analysis-${{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: true

jobs:
  analyze:
    uses: anjaneyulukampalla04-pixel/Repo-Analyzer/.github/workflows/repo-analyzer-reusable.yml@master
    with:
      depth: standard
      strategy: incremental
      failure-mode: advisory
      timeout-minutes: 30
      retention-days: 14
```

For production use, replace `@master` with a reviewed, immutable Repo Analyzer commit SHA. The reusable workflow checks out your repository and the analyzer separately, runs on Node.js 22, restores incremental cache for trusted branches, and uploads its output as a workflow artifact.

### Call the Composite Action

For a workflow that needs its own job steps, check out the target repository and call the composite action directly:

```yaml
steps:
  - uses: actions/checkout@v7
    with:
      persist-credentials: false
  - uses: actions/setup-node@v7
    with:
      node-version: '22'
  - uses: anjaneyulukampalla04-pixel/Repo-Analyzer/.github/actions/repo-analyzer@master
    with:
      depth: deep
      strategy: targeted
      targets: src/auth,src/api
      failure-mode: advisory
      retention-days: '14'
```

Use a reviewed commit SHA in place of `@master` for a pinned integration. Set a job-level `timeout-minutes` in the calling workflow so GitHub can stop a stalled run.

### Modes and Configuration

The supported depth values are `quick`, `standard`, and `deep`. Strategies are `full`, `incremental`, `targeted`, and `validation-only`. `targeted` requires comma-separated repository-relative file or module targets.

Configuration precedence is **action/workflow input → `REPO_ANALYZER_*` environment variable → JSON config → built-in default**. A repository can add `.repo-analyzer.json`:

```json
{
  "depth": "standard",
  "strategy": "incremental",
  "targets": "",
  "concurrency": 4,
  "maxRetries": 2,
  "timeoutMs": 5000,
  "failureMode": "advisory",
  "includeTests": false
}
```

To use another config path with the reusable workflow, pass `config-path: path/to/repo-analyzer.json`. Values are validated before the CLI starts. Concurrency is limited to 1–16 workers, retries to 0–5, and per-module timeout to 100–120000 milliseconds.

### Failure Policy, Artifacts, and Summary

- `failure-mode: advisory` records an analysis error in the job summary and allows the workflow job to continue. Use `blocking` when the analysis result should fail the job.
- Reports upload even when analysis fails. The artifact contains generated Markdown reports, HTML dashboards, JSON data, and architecture diagrams. The workflow summary links to the Actions run where the artifact can be downloaded.
- `retention-days` is passed to GitHub artifact upload and remains subject to the repository or organization retention policy.
- The summary takes file and module counts, findings, and Critical-risk counts from generated JSON. It labels missing values as unavailable.
- The workflow’s incremental cache is scoped by repository and ref. Fork pull requests do not restore or save that cache.

The built-in `repo-analyzer-run` does not call an external LLM, so no API credentials are required. The Actions integration does not accept or forward API secrets. If you separately use an external provider through the chat or RAG features, keep those credentials out of fork pull request workflows and do not pass them through `secrets: inherit`.

### Public Repositories and Fork Pull Requests

The provided workflow uses the normal `pull_request` event, checks out the PR merge commit without persisting checkout credentials, and declares `contents: read`. It does not use `pull_request_target`, post comments, or request write permissions. GitHub withholds repository secrets and gives fork PR workflows a read-only token; first-time contributors may still need a maintainer to approve a run. See GitHub’s [fork workflow behavior](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows) and [guidance for safely using `pull_request_target`](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target).

Repo Analyzer reads target files but does not run target-repository scripts. Optional linter execution is disabled. Treat reports and artifacts as source-derived data and set retention according to your repository’s privacy requirements.

### Troubleshooting

- **Invalid mode or target error:** Check the allowed values above; targeted analysis needs at least one target.
- **No artifact appears:** Open the workflow run and inspect the upload step. If analysis failed before creating output, the upload step reports that no files were found.
- **Node or SQLite errors:** Use Node.js 22 or newer; SQLite is provided by the Node runtime.
- **Fork run is waiting for approval:** A maintainer may need to approve first-time contributor runs in repository Actions settings.
- **Incremental run behaves like a full run:** A new branch without a matching cache starts from a fresh baseline. The analyzer will reuse the restored cache when its repository/config fingerprints match.
- **Workflow exceeds its limit:** Increase `timeout-minutes` for the reusable workflow or lower depth/concurrency; the per-module timeout is separate.

---

## Usage & Working Demo

### Quick Prompts

Ask your AI coding agent to analyze a local directory, `owner/repo` shorthand, or full Git URL (GitHub, GitLab, Gitee):

```text
Analyze project https://github.com/astral-sh/ruff
```

```text
Deep architectural analysis of ollama/ollama repository
```

```text
Compare design architecture between Express and Fastify
```

### Automatic Trigger Keywords

The skill activates on prompts matching phrases such as:

- **English:** `Analyze project`, `Analyze repo`, `Architectural analysis`, `Source code analysis`
- **Chinese:** `分析项目`, `分析仓库`, `架构分析`, `源码分析`, `对比两个项目`, `框架评测`

### Standalone Visualization & Quality CLIs

You can also run the architecture visualizer and quality/risk engine directly from the command line without invoking an AI agent:

```bash
# 1. Interactive Architecture Visualization (HTML, SVG, Mermaid, JSON, optional PNG)
node bin/repo-analyzer-viz.js analyze /path/to/target-repo --out ./viz-output
node bin/repo-analyzer-viz.js render ./viz-output/architecture-graph.json --out ./viz-output
npm run viz -- analyze . --out ./viz-output

# 2. Code Quality & Risk Assessment (QUALITY_AND_RISK_REPORT.md + quality-assessment.json + cross-validation)
node bin/repo-analyzer-assess.js /path/to/target-repo --out ./quality-output
npm run assess -- /path/to/target-repo --out ./quality-output --run-tools

# 3. Evidence Validation & Cross-Validation (CROSS_VALIDATION_REPORT.md + evidence-traceability.json)
node bin/repo-analyzer-verify.js /path/to/target-repo --graph ./viz-output/architecture-graph.json --quality ./quality-output/quality-assessment.json --out ./verify-output
npm run verify -- /path/to/target-repo --quality ./quality-output/quality-assessment.json --out ./verify-output --refresh

# 4. Professional HTML Report Dashboard (DASHBOARD_REPORT.html + dashboard-data.json)
node bin/repo-analyzer-dashboard.js /path/to/target-repo --out ./dashboard-output
node bin/repo-analyzer-dashboard.js /path/to/work-dir --from-dir --out ./dashboard-output
npm run dashboard -- /path/to/target-repo --out ./dashboard-output

# 5. Unified Validated & Incremental Pipeline (All reports, coverage ledger, incremental caching & observability)
node bin/repo-analyzer-run.js /path/to/target-repo --depth standard --strategy incremental --out ./full-output
node bin/repo-analyzer-run.js /path/to/target-repo --strategy targeted --targets src/services/auth.service.js --out ./full-output
node bin/repo-analyzer-run.js /path/to/target-repo --strategy validation-only --refresh --out ./full-output
npm run run -- /path/to/target-repo --depth deep --force-full --out ./full-output

# 6. Conversational Repository Assistant (CLI --ask, interactive REPL, or live --serve Dashboard Chat)
node bin/repo-analyzer-chat.js /path/to/target-repo --ask "Explain the architecture of this repository."
node bin/repo-analyzer-chat.js /path/to/target-repo --serve --port 4173
npm run chat -- /path/to/target-repo

# 7. RAG Code Intelligence & Hybrid Retrieval (SQLite index management + hybrid search)
node bin/repo-analyzer-rag.js index /path/to/target-repo --storage ./.rag-store
node bin/repo-analyzer-rag.js search <repo-id> "authentication middleware" --storage ./.rag-store --expand
node bin/repo-analyzer-rag.js update <repo-id> /path/to/target-repo --storage ./.rag-store
npm run rag -- status <repo-id> --storage ./.rag-store

# 8. AI-Powered Repository Comparison Engine (COMPARISON_DASHBOARD.html, COMPARISON_REPORT.md, comparison-report.json)
node bin/repo-analyzer-compare.js /path/to/repo-a /path/to/repo-b --out ./compare-out
node bin/repo-analyzer-compare.js /path/to/work-a /path/to/work-b --cache-dir ./.compare-cache --dimensions architecture,techStack,codeQuality
npm run compare -- /path/to/repo-a /path/to/repo-b --out ./compare-out
```

- `repo-analyzer-compare` options: `--out <dir>`, `--depth <quick|standard|deep>`, `--cache-dir <dir>`, `--dimensions <list>`, `--label-a <name>`, `--label-b <name>`, `--include-tests`, `--no-clone`.
- `repo-analyzer-rag` options: `--storage <dir>`, `--repo-id <id>`, `--top-k <n>`, `--lang <lang>`, `--type <symbolType>`, `--path <prefix>`, `--expand`, `--include-tests`.
- `repo-analyzer-chat` options: `--ask "<q>"`, `--session <id>`, `--session-file <path>` (persist multi-turn CLI context), `--provider <local|openai|anthropic>`, `--model <name>`, `--allow-external-llm`, `--serve`, `--port <n>`.
- `repo-analyzer-run` options: `--depth <quick|standard|deep>`, `--strategy <full|incremental|targeted|validation-only>`, `--cache-dir <dir>`, `--targets <list>`, `--model-id <id>`, `--prompt-version <ver>`, `--rag-dir <dir>`, `--force-full`, `--refresh`, `--history`, `--concurrency <n>`, `--max-retries <n>`, `--timeout-ms <ms>`, `--include-tests`, `--run-tools`, `--no-png`.
- `repo-analyzer-viz` options: `--enrich <json-path>`, `--include-tests`, `--cluster-threshold <n>`, `--clustered`, `--full`, `--no-png`.
- `repo-analyzer-assess` options: `--run-tools` (runs locally installed `eslint`/`ruff` if available), `--ai-findings <json>`, `--include-tests`.
- `repo-analyzer-verify` options: `--graph <json>`, `--quality <json>`, `--claims <json>`, `--refresh` (relocates stale references after source edits), `--feedback-file <path>`, `--mark-finding <id>`, `--verdict <verdict>`, `--comment <text>`, `--reverify <fb-id>`.
- `repo-analyzer-dashboard` options: `--from-dir` (assemble from existing `$WORK_DIR` artifacts), `--depth <label>`, `--ai-findings <json>`, `--run-tools`.

### Working Demo

Repo-Analyzer is available as local CLIs and an agent skill; this repository does not host a live demo service. Run the core analysis and all four report exports against an included fixture:

```bash
npm run run -- test/fixtures/multi-module-app \
  --out ./repo-analysis-out/demo \
  --strategy full \
  --export html,json,markdown,pdf \
  --no-png
```

Open `repo-analysis-out/demo/DASHBOARD_REPORT.html` for the interactive dashboard. The same run writes the validated HTML, PDF, JSON, and Markdown exports alongside architecture, quality, evidence, and coverage artifacts. For a quick comparison demo, run:

```bash
npm run compare -- test/fixtures/multi-module-app test/fixtures/monolith-app --out ./repo-analysis-out/compare-demo
```

Checked-in example artifacts are available in [`docs/examples/simple-app-export/`](docs/examples/simple-app-export/): [Markdown report](docs/examples/simple-app-export/ANALYSIS_REPORT.md), [PDF](docs/examples/simple-app-export/ANALYSIS_REPORT.pdf), [JSON export](docs/examples/simple-app-export/ANALYSIS_EXPORT.json), [standalone HTML](docs/examples/simple-app-export/ANALYSIS_REPORT.html), and [history snapshot](docs/examples/simple-app-export/analysis-history.json).

### Screenshots & Visual Demos

Below are real SVG architecture previews generated directly by `repo-analyzer-viz` (zero manual editing):

#### Clustered Overview of `Repo-Analyzer` Itself
![Repo-Analyzer Clustered Architecture](docs/screenshots/repo-analyzer-architecture.svg)

#### Layered Architecture of `multi-module-app` Fixture
![Multi-Module Architecture Preview](docs/screenshots/multi-module-architecture.svg)

#### Example CLI Outputs
These commands exercise the local Phase 1 and Phase 2 paths without API credentials:
```text
$ node bin/repo-analyzer-viz.js analyze . --out ./out --no-png
-> Extracted 71 nodes across 16 directory clusters, 158 direct edges (155 confirmed, 3 inferred), 457 indirect edges, 0 circular cycles

$ node bin/repo-analyzer-run.js test/fixtures/multi-module-app --out ./repo-analysis-out/demo --strategy full --export html,json,markdown,pdf --no-png
-> Writes the canonical reports, interactive dashboard, architecture and quality artifacts, and selected exports.

$ node bin/repo-analyzer-verify.js . --graph ./out/architecture-graph.json --quality ./out/quality-assessment.json --out ./out
-> Validated 217 findings: 185 Verified, 32 Inferred, 0 Unsupported Claims, 0 Hallucination Flags

$ node bin/repo-analyzer-rag.js index test/fixtures/multi-module-app --storage ./.rag-store
-> Creates or refreshes a local RAG index (SQLite where supported; local embedding mode needs no API key).

$ node bin/repo-analyzer-chat.js . --ask "Where is confidence scoring implemented?"
-> Answers from indexed repository context and validates cited source references.

$ node bin/repo-analyzer-compare.js test/fixtures/multi-module-app test/fixtures/monolith-app --out ./repo-analysis-out/compare-demo
-> Writes a comparison dashboard, Markdown report, and JSON comparison model.
```

Additional interactive HTML dashboard screenshots or terminal GIFs under `docs/screenshots/` are warmly welcomed—see [Contributing](#contributing).

---

## Analysis Depth & Quality Gates

Repo Analyzer scans effective lines of code (filtering out test files, CI/Docker configs, lockfiles, generated code, and docs) and enforces coverage thresholds per module:

| Mode | Core Module Coverage | Secondary Coverage | Ideal Use Case |
| :--- | :---: | :---: | :--- |
| **Quick** | ≥ 30% | ≥ 10% | Fast high-level system overview |
| **Standard** *(Default)* | ≥ 60% | ≥ 30% | Comprehensive architectural review |
| **Deep** | ≥ 90% | ≥ 60% | Exhaustive study of design & implementation decisions |

**How Coverage Is Tracked:**
- Coverage is calculated as the union of line ranges actually read via the agent's file-read tool divided by total file lines.
- Reading `< 30%` of a file does not count as covered.
- Large files (`> 500` lines) must be read in segments covering imports/types, core logic, and key entry points.
- Stage 7 performs a coverage gate check, spot-checks 2–3 key claims per core module against raw source code, and cross-validates module boundaries before writing the final report.

---

## Output & Workspace Structure

Reports and intermediate analysis drafts are saved under your home directory (`$HOME` on macOS/Linux, `$USERPROFILE` on Windows):

```text
~/repo-analyses/{project-name}-{YYYYMMDD}/
├── ANALYSIS_REPORT.md                  # Final unified architectural report
├── ANALYSIS_REPORT.html                # Standalone, searchable, print-ready technical report
├── ANALYSIS_REPORT.pdf                 # Optional paginated PDF rendered from the same HTML report
├── ANALYSIS_EXPORT.json                # Versioned, secret-redacted canonical export data
├── DASHBOARD_REPORT.html               # Professional offline interactive HTML intelligence dashboard
├── ARCHITECTURE_INTERACTIVE.html       # Self-contained offline interactive architecture explorer
├── QUALITY_AND_RISK_REPORT.md          # Actionable code quality, architecture, security & performance report
├── CROSS_VALIDATION_REPORT.md          # Evidence classification, reference validation & contradiction checks
├── COVERAGE_AND_VALIDATION_REPORT.md   # File/module coverage ledger, consistency & retry observability
├── INCREMENTAL_ANALYSIS_REPORT.md      # Git/SHA-256 change diff, impact blast radius & cache hit ratio
├── analysis-history.json               # Persistent run history (revisions, changed files, avoided calls)
├── RUN_SUMMARY.json                    # Full orchestrated execution, validation & observability metadata
├── architecture-graph.json             # Canonical nodes, edges, cycles, clusters & data-flow evidence
├── quality-assessment.json             # Classified findings, deterministic health index & methodology
├── evidence-traceability.json          # Validated finding-to-source mappings & verification summary
├── dashboard-data.json                 # Normalized dashboard view-model payload
├── diagrams/
│   ├── architecture.mmd                # Mermaid architecture flowchart
│   ├── dataflow.mmd                    # Mermaid evidence-backed data-flow diagram
│   ├── architecture.svg                # Deterministic offline SVG export
│   └── architecture.png                # Optional PNG export (generated when local rasterizer is available)
└── drafts/                             # Intermediate working artifacts
    ├── 03-research.md                  # External research & problem context
    ├── 03-plan.md                      # LOC stats, mode & analysis plan
    ├── 05-modules-plan.md              # Module map & narrative sequence
    ├── 06-module-{name}.md             # Per-module subagent analysis + coverage table
    ├── 07-cross-validation.md          # Cross-module checks & spot-check notes
    ├── 08-insights.md                  # Synthesized philosophy & redesign ideas
    └── 08-coverage.md                  # Coverage summary table (kept out of final report)
```

## Multi-Format Report Export

`repo-analyzer-run` exports HTML, JSON, and Markdown from one validated report model by default. PDF uses the same standalone HTML as its input, so the analysis content stays aligned across formats.

```bash
npm run run -- ./path/to/repository --out ./analysis-out
npm run run -- ./path/to/repository --out ./analysis-out --export html,json,markdown,pdf
npm run run -- ./path/to/repository --out ./analysis-out --sections summary,architecture,findings,evidence,recommendations
npm run run -- ./path/to/repository --out ./analysis-out --no-diagrams --appendix
```

PDF creation uses a small built-in PDF writer with no browser or native runtime dependency. It creates a cover, contents, paginated report sections, and page-number footers. The standalone HTML works offline and has text filtering and clickable contents links. The existing dashboard and architecture explorer continue to be written.

`src/exports/schema.json` documents JSON schema version `1.0.0`. The exporter omits absolute workspace paths and source snippets, redacts secret-like strings, and validates required fields and evidence line ranges. Finding IDs are stable across export formats. Future incompatible shape changes must increment `schemaVersion`; additive optional fields may be introduced compatibly.

The `--sections` choices are `summary`, `architecture`, `modules`, `findings`, `evidence`, `recommendations`, and `validation`. `--appendix` adds technical counts and execution details. Example HTML, JSON, Markdown, and PDF exports are available under [`docs/examples/simple-app-export/`](docs/examples/simple-app-export/).

## Repository History & Architecture Evolution

Each completed analysis using the persistent incremental cache also records a compact snapshot of repository metadata, commit/branch/tag, analyzer and prompt/model versions, coverage status, architecture modules/relationships, and findings/evidence references. Snapshot records do not include repository source text. The existing SQLite cache is extended with a versioned `analysis_snapshots` table and indexes; JSON fallback stores use the same snapshot shape. Local cache files remain private to the machine and should be included in your own backup plan if you need to retain history.

The history CLI uses the same cache directory as analysis (by default `./repo-analysis-out/.repo-analyzer-cache`):

```bash
npm run history -- ./path/to/repository list
npm run history -- ./path/to/repository list --branch main --mode standard --commit abc123
npm run history -- ./path/to/repository dashboard --out ./analysis-history.html
npm run history -- ./path/to/repository compare <before-snapshot-id> <after-snapshot-id> --out ./evolution
npm run history -- ./path/to/repository export --out ./analysis-history.json
npm run history -- ./path/to/repository stats
npm run history -- ./path/to/repository prune --keep 100
npm run history -- ./path/to/repository delete <snapshot-id>
```

## AI Usage & Cost Tracking

Repo-Analyzer records external model and embedding requests in a shared local ledger. OpenAI and Anthropic assistant requests, OpenAI embeddings, and custom provider callbacks are tracked with provider/model, component, analysis/repository context, duration, retry count, success state, and provider-reported token usage when returned. Prompt contents are not stored; a SHA-256 fingerprint supports repeated-request analysis. Local deterministic assistant and embedding work is not recorded as a remote request and is treated as zero-cost by the pricing calculator.

The ledger uses SQLite when the installed Node runtime provides `node:sqlite`, with a JSON fallback. Its default location is `repo-analysis-out/.repo-analyzer-usage`; set `REPO_ANALYZER_USAGE_DIR` to choose another directory. The usage commands support summary, event listing, JSON export, and a standalone offline HTML dashboard:

```bash
npm run usage -- summary
npm run usage -- events --provider openai --component assistant
npm run usage -- export --out ./usage.json --from 2026-01-01
npm run usage -- dashboard --out ./usage.html
```

Remote model prices change over time, so no provider rates are embedded in the application. Copy [`.repo-analyzer-pricing.example.json`](.repo-analyzer-pricing.example.json) to `.repo-analyzer-pricing.json`, add the current per-million-token rates from your provider’s billing documentation, and set a pricing `version`. Rates are keyed by `provider:model` and may optionally include `cachedInputPerMillion`. Set `REPO_ANALYZER_PRICING_FILE` to load a pricing file elsewhere. Unknown rates are shown as unavailable, never as zero; local deterministic work is explicitly zero-cost. The pricing document format is described by [`pricing.schema.json`](src/observability/pricing.schema.json).

Optional budgets can be set in `.repo-analyzer.json`. `mode` accepts `off`, `warning`, or `enforce`; limits are `perAnalysisTokens`, `perAnalysisUsd`, `perRepositoryUsd`, `dailyUsd`, and `monthlyUsd`. For example:

```json
{
  "usage": {
    "mode": "warning",
    "perAnalysisTokens": 120000,
    "perAnalysisUsd": 2.5,
    "dailyUsd": 20
  }
}
```

Warning mode allows calls and attaches budget warnings to usage events. Enforce mode checks estimates before the provider request and refuses calls projected to exceed configured limits; budget estimates cannot know provider output tokens in advance. The dashboard includes summaries by provider, model, component, repository, and analysis mode, plus retry, estimation, repeated-prompt, large-context, and unknown-price signals. Usage data remains on the machine that ran the analysis; do not publish its ledger when repository identifiers or operational patterns are private.

The dashboard filters by date, branch, commit, and analysis mode. `compare` writes Markdown and JSON evolution reports with module, relationship, external-integration, finding, severity, evidence, and health deltas. Finding matching uses the stable snapshot ID when available plus category/rule/evidence-path/title fingerprints. A finding is marked resolved only when the snapshots have compatible analyzer, prompt, model, mode, configuration, and complete coverage; otherwise it is reported as uncomparable. Module matching currently uses repository-relative module IDs, so a rename appears as removal plus addition unless the analyzer exposes a stable equivalent ID.

Retention is opt-in via `prune`; the default keeps all SQLite snapshots. Use `--keep N` and optional `--before ISO_DATE` to remove older entries. `export` creates a versioned snapshot archive for backup or transfer. The `schemaVersion` allows later format upgrades without silently interpreting incompatible histories.

Each `ANALYSIS_REPORT.md` typically covers:
1. **Problem Context & Domain Map** *(optional for well-known repos)*
2. **Competitive Positioning** *(design philosophy differences vs. peers)*
3. **System Architecture Overview** *(topology, entry points & Mermaid diagrams)*
4. **Deep Module Analysis** *(narrative transitions, dataflow & trade-offs)*
5. **Evaluation, Weaknesses & Takeaways** *(honest strengths, bottlenecks & "if redesigned")*

Running `repo-analyzer-compare` generates a comparison workspace (`./compare-out/` by default):
- `COMPARISON_DASHBOARD.html` — zero-CDN interactive side-by-side HTML dashboard with category filters (`architecture`, `techStack`, `modules`, `dependencies`, `codeQuality`, `security`, `performance`), side-by-side SVG/Mermaid diagrams, fairness banners, and HTML/Markdown/JSON/PDF export actions
- `COMPARISON_REPORT.md` — structured Markdown comparison with side-by-side Mermaid diagrams, technology/package diffs, unequal-coverage notices, and source-backed claims
- `comparison-report.json` — canonical comparison schema, metrics, claims, and neutral comparative reasoning payload

---

## Repository Map

```text
Repo-Analyzer/
├── .github/
│   ├── actions/repo-analyzer/action.yml       # Composite action for analysis and report artifacts
│   └── workflows/                             # CI, reusable analysis, and PR review workflows
├── bin/                                       # CLI entry points for analysis, visualization, quality, RAG, chat, compare, PR review, history, and usage
├── docs/
│   ├── examples/simple-app-export/            # Generated HTML, PDF, JSON, Markdown, diagrams, and history examples
│   └── screenshots/                           # Architecture visualization examples
├── skills/repo-analyzer/                      # Agent skill and reference guides
├── src/
│   ├── assistant/                             # Grounded Q&A, retrieval context, privacy, and server
│   ├── compare/                               # Cross-repository comparisons and report rendering
│   ├── dashboard/                             # Interactive analysis dashboard
│   ├── evidence/                              # Evidence collection, validation, and cross-validation
│   ├── exports/                               # Canonical export model, JSON schema, and HTML/PDF/JSON/Markdown renderers
│   ├── extractor/ and graph/                  # Repository scanning, architecture graph, and data flows
│   ├── history/                               # Analysis snapshots and architecture evolution
│   ├── incremental/                           # Change detection, impact analysis, and persistent caches
│   ├── observability/                         # Provider usage ledger, pricing, budgets, and offline dashboard
│   ├── quality/ and reliability/              # Quality/risk rules, confidence, and hallucination checks
│   ├── rag/                                   # Code-aware indexing, embedding, hybrid search, and evaluation
│   ├── review/                                # PR diff mapping, review report, and guarded publisher
│   └── validation/ and orchestrator/          # Coverage, worker validation, retry, and benchmark pipeline
├── test/                                      # Automated suites and ground-truth repository fixtures
├── package.json                               # Node engine, CLI commands, and `npm test`
└── README.md                                  # Setup, usage, architecture, and contribution guide
```
## Automated Tests & Verification

Repo Analyzer includes a zero-dependency automated test suite powered by Node.js's built-in test runner (`node --test`).

### Run the Automated Test Suite

```bash
npm test
```

The test suite includes dedicated tests for architecture, quality, evidence, dashboards, assistant, RAG, comparison, incremental analysis, reliability, GitHub Actions, pull request review, exports, history, and usage. Run `npm test` from the repository root. It verifies:
- **Evidence-Based Confidence & AI Reliability Engine:** Verifies multi-dimension `Q`/`C`/`K`/`R` confidence scoring, Severity orthogonality & `null` score suppression on Insufficient Evidence, deterministic hallucination detection (nonexistent files, fake functions/symbols, fabricated deps, inverted module edges, unsupported tech claims), contradictory evidence caps, Assistant/Dashboard/Comparison integration, untrusted feedback re-verification (`DeveloperFeedbackStore`), and empirical precision/ECE/Brier calibration across a 9-case benchmark.
- **Incremental Analysis & Caching Engine:** Verifies 100% cache reuse on unchanged repeats with exact graph/quality parity, reverse-dependent impact propagation (`auth.service` → `auth.middleware`) avoiding unrelated modules, file additions/deletions/renames in both Git (`git diff -M`) and non-Git repos (content-hash matching), cache invalidation on `package.json`/config/`promptVersion`/`modelId`/`depthMode`/cache corruption, `targeted` & `validation-only` CLI/API strategies, selective RAG updates, and a measured 65-module benchmark (1 file modified: `1/65` files reanalyzed, `2/65` worker calls, `63` LLM calls avoided, `130` embedding ops avoided, `97.7%` cache hit ratio, `296ms` vs `1514ms` full).
- **Repository Comparison Engine:** Verifies similar repositories and architectural style comparisons (`monolith` vs `microservices`), polyglot & incomplete-doc comparisons, unequal-coverage & missing-analysis fairness labeling (`Not Fairly Comparable`), SHA-1 revision+config cache reuse across repeated runs, 60+ module comparison scaling, neutral trade-off reasoning, and HTML/Markdown/JSON/PDF exports via CLI and API.
- **RAG Code Retrieval Engine:** Verifies multi-language code/doc/config ingestion, secret exclusion, prompt-injection neutralization, duplicate elimination, semantic vs. exact symbol queries, metadata filters, cross-module context expansion, SQLite persistence, stale-index detection & incremental updates, empty & 60+ module repos, Precision@K/Recall@K/MRR/Source Accuracy, and `ConversationManager` + `repo-analyzer-rag` CLI integration.
- **Conversational Repository Assistant:** Verifies architecture, file/symbol, dataflow, and dependency-impact Q&A, multi-turn follow-up resolution, strict cross-repo session isolation, missing-evidence honesty, prompt-injection neutralization, hallucinated-citation rejection, 60+ module repos, live HTTP streaming (`/api/chat`), and CLI `--ask`.
- **Simple & Multi-Module Apps:** Entrypoint, controller, component, service, model, database, and external API classification plus direct/indirect edges and data-flow traces.
- **Ground-Truth Benchmark Suite:** Evaluates module F1, dependency F1, file coverage, finding precision/completeness, evidence validity, consistency, and worker failure recovery across 8 repository archetypes (small, monolith, microservices, polyglot JS+Python, full-stack, incomplete docs/risky, circular, and large 46-module repos).
- **Coverage, Depth & Multi-Agent Validation:** Verifies incomplete-coverage honesty, `Quick`/`Standard`/`Deep` depth invariants, agent schema validation, cross-agent consistency (refusing multi-agent agreement as proof), timeouts, bounded retries, partial failure recovery, and secret-redacted observability.
- **Circular Dependencies:** Tarjan SCC detection across 2-node and 3-node import cycles.
- **Large Dependency Graphs:** Automatic directory clustering and readable Mermaid/SVG output on 60+ module graphs.
- **Professional HTML Dashboard:** Verifies all 8 dashboard sections, inline SVG charts, Mermaid embedding, zero-finding clean repos, missing/malformed data resilience, 60+ module scaling, HTML/Markdown/JSON/PDF export hooks, and `--from-dir` CLI assembly.
- **Missing & Dynamic References:** Safe degradation marking unresolved/dynamic references without crashing or fabricating nodes.
- **Evidence Validation & Cross-Validation:** Verifies `Direct`/`Corroborated`/`Inferred`/`Insufficient` classification, missing files, out-of-bounds line numbers, mismatched evidence content, contradictory findings, source modification staleness & refresh, and unsupported claim metrics.
- **Code Quality, Security & False-Positive Resistance:** Detection of complexity, duplication, empty catch, SQL interpolation, redacted secrets (verifying plaintext is never emitted), N+1 loops, sync blocking I/O, and zero High/Critical false positives on `clean-app` and `Repo-Analyzer` itself.
- **Exporters & CLIs:** Valid Mermaid, SVG, zero-CDN interactive HTML, `analyze` / `render` / `assess` / `verify` CLIs, PNG fallback behavior, Python module extraction, and plugin manifest integrity.
- **GitHub Actions integration:** Verifies workflow and action input precedence, local execution without API credentials, report artifacts and summaries, advisory/blocking failure modes, branch and event coverage, and larger repositories.
- **Pull request review:** Verifies added-line mapping, invalid or missing patches, fork write protection, live diff revalidation, and report policy rendering.
- **Report exports:** Verifies schema and evidence validation, consistent HTML/Markdown/JSON/PDF output, special characters, missing fields, and large paginated reports.
- **History and usage:** Verifies persistent snapshots, evolution comparisons and retention, usage schema/pricing, measured and estimated provider tokens, privacy-safe records, budget enforcement, and local embedding behavior.

### Quick Manifest Verification Commands

After modifying manifests or skill files, you can also validate metadata directly:

```bash
node -e "
const fs = require('fs');
for (const f of ['package.json', '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json']) {
  const data = JSON.parse(fs.readFileSync(f, 'utf8'));
  console.log('OK:', f, '-> name:', data.name, 'version:', data.version || data.plugins?.[0]?.version);
}
"
```

---

## Try It & Report Issues

Real-world feedback from developers is the fastest way to make Repo Analyzer better! Please try it on an open-source repository you know well (or one you are trying to understand) and share what worked and what missed the mark.

- **Browse Issues:** <https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer/issues>
- **Report a Bug or Suggest an Improvement:** <https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer/issues/new>

When opening an issue, helpful details include:
1. **AI Agent & Version** (e.g., Claude Code, Antigravity, OpenClaw, Codex)
2. **Target Repository & Depth Mode** (`Quick`, `Standard`, or `Deep`)
3. **What Happened vs. What You Expected** (e.g., broken Mermaid syntax, shallow trade-off analysis, missed module, trigger keyword mismatch)
4. **Short Excerpt or Screenshot** (redact any private code or credentials)

---

## Contributing

External contributions are warmly welcomed! Whether you are fixing a typo, refining analysis prompts, translating documentation, sharing screenshots, or adding automated tests, PRs are encouraged.

### How to Contribute

1. **Fork the repository** on GitHub: <https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer>
2. **Clone your fork and add upstream:**
   ```bash
   git clone https://github.com/<your-username>/Repo-Analyzer.git
   cd Repo-Analyzer
   git remote add upstream https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer.git
   ```
3. **Create a feature branch:**
   ```bash
   git checkout -b docs/improve-guide
   ```
4. **Make your changes** and run `npm test` to verify all automated checks pass.
5. **Commit with a clear message and push:**
   ```bash
   git add .
   git commit -m "Describe your change concisely"
   git push origin docs/improve-guide
   ```
6. **Open a Pull Request** against `master` at <https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer/pulls>.

### Good First Contributions

- Expand GitHub Actions CI coverage with additional end-to-end provider and artifact checks
- Expand language parsers (Go/Java/Rust AST-level call graphs) and add `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, and `.github/ISSUE_TEMPLATE/` templates
- Contribute real terminal/report screenshots or demo GIFs under `docs/screenshots/`
- Provide an English edition of `skills/repo-analyzer/SKILL.md` and reference guides (or improve bilingual trigger coverage)
- Share curated sample `ANALYSIS_REPORT.md` outputs for popular open-source repositories

---

## Roadmap

- [x] Core 8-stage architectural analysis workflow (`SKILL.md`)
- [x] Reference frameworks for critical evaluation & subagent coordination
- [x] Plugin marketplace & Skills CLI packaging
- [x] Expanded README with architecture diagrams, deployment, demo walkthrough & contributor guide
- [x] Interactive Architecture Visualization (`ARCHITECTURE_INTERACTIVE.html`, dependency/cycle/dataflow analysis, Mermaid/SVG/PNG/JSON exports)
- [x] AI Code Quality & Risk Assessment Engine (`QUALITY_AND_RISK_REPORT.md`, redacted security checks, performance/maintainability/architecture risk analysis, deterministic health index)
- [x] Evidence-Backed Findings & Source Traceability (`CROSS_VALIDATION_REPORT.md`, `Direct`/`Corroborated`/`Inferred`/`Insufficient` classification, staleness refresh & contradiction detection)
- [x] Professional Interactive HTML Report Dashboard (`DASHBOARD_REPORT.html`, dark-theme UI, SVG charts, searchable explorers, HTML/MD/JSON/PDF exports)
- [x] Analysis Accuracy, Coverage, Multi-Agent Validation & Benchmarking Engine (`COVERAGE_AND_VALIDATION_REPORT.md`, `RUN_SUMMARY.json`, bounded retries/timeouts, cross-agent consistency & 8-archetype benchmark suite)
- [x] Conversational Repository Assistant (`repo-analyzer-chat`, Dashboard Chat Panel, follow-up memory, session isolation, prompt-injection defense & source-verified answers)
- [x] RAG-Based Code Intelligence & Retrieval Engine (`repo-analyzer-rag`, SQLite vector store, code-aware chunking, hybrid semantic/BM25/structural search, incremental updates & Precision@K/MRR evaluation)
- [x] AI-Powered Repository Comparison & Architecture Intelligence Engine (`repo-analyzer-compare`, 7-dimension comparison, coverage fairness gates, revision+config caching, neutral trade-offs & `COMPARISON_DASHBOARD.html`)
- [x] Incremental Repository Analysis & Intelligent Caching Engine (Git + SHA-256 change/rename detection, dependency-aware impact propagation, `full`/`incremental`/`targeted`/`validation-only` strategies, persistent SQLite cache & `analysis-history.json`)
- [x] Evidence-Based Confidence Scoring & AI Reliability Engine (multi-dimension `Q/C/K/R` evidence confidence, hallucination checks, severity orthogonality, developer feedback re-verification & ECE/Brier calibration benchmark)
- [x] Automated `node:test` suite with ground-truth fixtures covering visualization, quality/risk, traceability, dashboard, validation, benchmarking, conversational Q&A, RAG retrieval, repository comparison, incremental caching, and AI reliability
- [x] Phase 3 GitHub Actions reusable workflow, composite action, scheduled CI, artifact uploads, summaries, and advisory/blocking behavior
- [x] Phase 3 change-aware pull request review with evidence validation, optional AI context, guarded inline comments, and strict/advisory/manual policies
- [x] Phase 3 validated HTML/PDF/JSON/Markdown exports from one canonical analysis model, with schema and example reports
- [x] Phase 3 repository snapshot history, evolution comparisons, filtering, retention, and export
- [x] Phase 3 AI token usage ledger, configurable pricing, budget controls, and offline observability dashboard
- [ ] Dedicated `CONTRIBUTING.md` and GitHub issue/PR templates
- [x] Architecture visualization examples in `docs/screenshots/`; [ ] recorded demo GIFs
- [ ] Full English translation of `SKILL.md` and `references/` guides
- [x] Sample generated HTML, PDF, JSON, Markdown, diagram, and history artifacts in `docs/examples/simple-app-export/`

---

## Automated Pull Request Review (Phase 3)

The [`repo-analyzer-pr-review.yml`](.github/workflows/repo-analyzer-pr-review.yml) workflow runs on PR open, update, reopen, review request, and manual dispatch. It fetches PR metadata, changed files, patches, and commits through the GitHub REST API, then runs the existing incremental repository analysis against the checked out PR head. The report includes affected modules when available, evidence-backed findings associated with changed files, verification status, and testing recommendations.

### Setup

1. Copy `.github/workflows/repo-analyzer-pr-review.yml` into the repository to analyze.
2. Ensure Actions are enabled and allow the workflow’s default `GITHUB_TOKEN` permissions. The analyzer uses `contents: read` and `pull-requests: read` for analysis; a separate publishing job requests `pull-requests: write` only for same-repository pull requests.
3. Open or update a pull request. To run manually, use **Actions → Repo-Analyzer PR Review → Run workflow**, enter the PR number, and select `advisory`, `strict`, or `manual`.
4. Download the `repo-analyzer-pr-N` artifact for `PR_REVIEW_REPORT.md` and `pr-review.json`. The Markdown report also appears in the job summary.

No provider secret is required for the static evidence-backed review path. To enable optional AI contextual review, set the repository variable `REPO_ANALYZER_LLM_PROVIDER` to `openai` or `anthropic` and configure the matching `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` Actions secret. AI comments are treated as potential risks and are published only after the existing source, changed-line, confidence, and hallucination checks pass. Fork PR workflows receive GitHub’s restricted token and do not receive repository secrets. Analysis does not install or execute the PR’s project dependencies or scripts. The workflow uses `pull_request`; it does not use `pull_request_target`.

### Review modes and controls

- `advisory` publishes a single `COMMENT` review for same-repository PRs when there are evidence-backed results. It does not approve, request changes, or merge.
- `strict` adds a failing quality gate only for high or critical findings classified as confirmed and strongly supported by validated source evidence.
- `manual` generates the report without posting a review.

Inline comments are limited to added lines represented in the current GitHub diff. The publisher re-fetches the PR head and diff before writing, skips stale heads, caps inline comments, and uses a head-SHA/mode marker to avoid duplicate review submissions. Forks still receive the analysis artifact; inline comments are skipped because fork workflows do not have write access. GitHub’s changed-file API caps responses at 3,000 files, and files without a patch can appear in the report but cannot receive inline comments.

The root `.repo-analyzer.json` accepts a `review` object (`mode`, `maxInlineComments`, `strictSeverities`, `minConfidence`, `depth`) for repository policy documentation/configuration. Workflow inputs select the run mode. Keep API keys in Actions secrets if an optional external provider is configured; never put credentials in this file.

Run the local tests with `npm test`. Focused review unit tests are in [`test/pr-review.test.js`](test/pr-review.test.js); they cover diff locations, fork publishing restrictions, and live-line validation.

## License & Links

- **License:** Distributed under the [MIT License](LICENSE).
- **GitHub Repository:** <https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer>
- **Clone URL:** `https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer.git`
- **Issue Tracker:** <https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer/issues>
- **Pull Requests:** <https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer/pulls>
