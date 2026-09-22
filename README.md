# Repo Analyzer

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Plugin](https://img.shields.io/badge/Plugin-Claude%20Code-blue)](https://claude.ai/claude-code)

**Repo Analyzer** is an AI coding agent skill and plugin for deep, architectural analysis of open-source repositories. Rather than simply describing what code files contain, Repo Analyzer delivers senior-level architectural reports—uncovering *why* system components are designed the way they are, analyzing technical trade-offs, comparing against industry benchmarks, and visualizing system topology with Mermaid diagrams.

Compatible with [Claude Code](https://claude.ai/claude-code), [Antigravity](https://github.com/google-deepmind/antigravity), [OpenClaw](https://github.com/anthropics/openclaw), [OpenAI Codex](https://github.com/openai/codex), and any agent supporting standard skills / plugin interfaces.

---

## 🚀 Quick Start

### Installation

#### Option 1: Skills CLI (Recommended)
```bash
npx skills add anjaneyulukampalla04-pixel/Repo-Analyzer
```

#### Option 2: Plugin Marketplace
```bash
/plugin marketplace add anjaneyulukampalla04-pixel/Repo-Analyzer
/plugin install repo-analyzer@repo-analyzer
```

#### Option 3: Manual Git Clone
```bash
# macOS / Linux
git clone https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer.git ~/.claude/skills/repo-analyzer

# Windows (PowerShell)
git clone https://github.com/anjaneyulukampalla04-pixel/Repo-Analyzer.git $HOME\.claude\skills\repo-analyzer
```

---

## ✨ Key Features

- **Architecture-First Philosophy (Why > What):** Evaluates design decisions, trade-offs, and design patterns instead of generating code line counters or basic API docs.
- **Adaptive Report Structure:** Dynamically formats chapters and analysis angles based on unique project characteristics rather than using a static template.
- **Parallel Subagent Execution:** Automatically launches parallel subagents to analyze separate core modules concurrently in complex codebases.
- **Multi-Level Depth Control:** Supports customizable coverage thresholds depending on review needs.
- **Mermaid Diagram Integration:** Embedded architecture topology, dataflow, and interaction sequence diagrams.
- **Competitive Positioning & Context:** Evaluates system architecture against market alternatives and industry best practices.

---

## 🎯 Usage & Triggers

Simply ask your AI coding agent to analyze a local directory or remote repository URL:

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
The skill triggers automatically on prompts matching phrases like:
- `Analyze project` / `Analyze repo` / `Architectural analysis` / `Source code analysis`
- `分析项目` / `分析仓库` / `架构分析` / `源码分析`

*Note: Reports follow the user's prompt language (defaulting to English or Chinese depending on query).*

---

## 🔍 Analysis Depth Levels

Repo Analyzer scans effective lines of code (LOC) and prompts for a depth mode:

| Mode | Core Module Coverage | Secondary Coverage | Ideal Use Case |
| :--- | :---: | :---: | :--- |
| **Quick** | $\ge 30\%$ | $\ge 10\%$ | Fast high-level system overview |
| **Standard** *(Default)* | $\ge 60\%$ | $\ge 30\%$ | Comprehensive architectural review |
| **Deep** | $\ge 90\%$ | $\ge 60\%$ | Exhaustive study of design & implementation decisions |

---

## 🛠️ How It Works

```mermaid
flowchart TD
    A[1. Clone & Scan LOC] --> B[2. External & Doc Research]
    B --> C[3. Adaptive Q&A]
    C --> D[4. Dynamic Outline Design]
    D --> E[5. Concurrent Subagent Analysis]
    E --> F[6. Cross-Validation & Coverage Gate]
    F --> G[7. Multi-Source Fusion]
    G --> H[8. Final Report Output]
```

1. **Clone & Scan:** Identifies module layout and counts effective LOC (filtering test files, generated locks, and configs).
2. **External Research:** Queries external docs, architectural posts, and competitive benchmarks.
3. **Adaptive Q&A:** Formulates target questions based on observed repository characteristics.
4. **Dynamic Outline:** Customizes report schema based on prompt intent and project features.
5. **Parallel Subagents:** Launches concurrent subagents to read and analyze individual core modules.
6. **Cross-Validation:** Verifies cross-module references and checks total coverage threshold gates.
7. **Multi-Source Fusion:** Synthesizes module analysis drafts into a single coherent narrative.
8. **Final Report Output:** Generates a unified Markdown file complete with Mermaid diagrams.

---

## 📂 Output Structure

Reports are saved locally under your user home directory:

```text
~/repo-analyses/{project-name}-{date}/ANALYSIS_REPORT.md
```

Each report contains:
- **Problem Context & Domain Map:** Core problems solved and domain challenges.
- **Competitive Positioning:** Design philosophy differences vs alternatives.
- **System Architecture Overview:** Topology, entry points, and Mermaid diagrams.
- **Deep Module Analysis:** In-depth trade-off evaluations and design rationale.
- **Evaluation & Takeaways:** Strengths, potential bottlenecks, and key learnings.

---

## 📁 Repository Map

```text
Repo-Analyzer/
├── .claude-plugin/
│   ├── marketplace.json                # Plugin marketplace configuration
│   └── plugin.json                     # Plugin manifest & metadata
├── package.json                        # Package definition
├── skills/
│   └── repo-analyzer/
│       ├── SKILL.md                    # Main skill definition & prompt workflow
│       └── references/
│           ├── analysis-guide.md       # Architecture philosophy & evaluation framework
│           └── module-analysis-guide.md# Subagent templates & coverage standards
├── README.md                           # Documentation
└── LICENSE                             # MIT License
```

---

## 📜 License

Distributed under the [MIT License](LICENSE).
