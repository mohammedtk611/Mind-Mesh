# MindMesh — Living Documentation & Technical System Architecture
> **Authoritative Root Deliverable**: Generated deterministically from SQLite local persistence on `2026-11-18T17:26:57.785Z`.
> **Integrity Guarantee**: Reconciled from immutable audit trail records. LLM claims are strictly separated from verified facts.

---

## 1. Project Overview and Goals
MindMesh is a Windows-first desktop workspace designed for collaborative, multi-model AI workflows. It provides a unified, local-first environment where users interact with genuine AI provider websites (ChatGPT, Claude, Gemini, Perplexity, DeepSeek, Copilot, etc.) simultaneously.

### Core Goals:
- **Project Isolation**: Maintain strict context, task, decision, and history separation across independent projects.
- **Context Continuity**: Deterministically assemble relevant project goals, approved decisions, confirmed facts, and dependencies for handoff to any assistant.
- **Auditability & Ground Truth**: Enforce a strict distinction between **what happened**, **what an LLM claimed**, **what a user approved**, and **what has been verified**.
- **Local-First Resilience**: Operate out of the box with zero external dependencies (no required PostgreSQL or Docker) using local SQLite.

---

## 2. Current Implementation Status
- **Desktop Shell**: Electron 34 with secure multi-pane WebContentsView management and session partition isolation.
- **Persistence Engine**: SQLite-first storage (`mindmesh.sqlite` in `userData`) with ACID transactions and foreign-key constraints.
- **Living Documentation**: Automated, failure-resilient reconciliation queue publishing this root `documentation.md`.
- **Memory & Shared Context**: Deterministic context package generation with exportable JSON packages.
- **Actor Taxonomy**: Strict 8-category classification separating LLM claims from human approvals.
- **Backup & Recovery**: Automated SQLite snapshot engine with pre-restore safety checks and documentation reconciliation.
- **Intelligent Context Retrieval**: Relevance scoring, dependency traversal, token budget manager, and Context Inspector.
- **Multi-LLM Orchestration**: Workflow engine with 6 templates (Single Assistant, Independent Comparison, Draft & Critique, Draft Critique Revision, Specialist Collaboration, Custom), explicit state transitions, and restart persistence.
- **Evidence-Based Review**: Multi-dimensional critique checks, unsupported claims detection, and conflict detection with human approval gates.
- **Controlled Agent Execution Engine (Phase 4)**: Bounded agent execution loop, state machine (`created` -> `ready` -> `running` -> `waiting_for_tool` -> `waiting_for_user` -> `completed` / `failed`), plan validation, step retry limits, and global emergency controls.
- **Tool Integration Framework (Phase 4)**: Strict 4-level permission model (Level 1 Read-only to Level 4 permanently blocked), argument validation, secret redaction, and auditable invocation log.
- **Controlled Workspace & File Operations (Phase 4)**: Workspace boundary enforcement, path traversal protection, diff generation, before/after SHA-256 hashing, and reliable rollback.
- **Code Execution & Verification (Phase 4)**: Sanitized child process execution on Windows, output capture, exit code truthfulness verification, and Git status/diff/commit.
- **Multi-Agent Dynamic Collaboration (Phase 4)**: Delegation cycle detection, maximum depth enforcement, 5 coordination strategies, and evidence preservation on disagreement.
- **Local Intelligence & Semantic Retrieval (Phase 4)**: Zero-external-dependency local dense vector projection and hybrid retrieval (lexical + semantic + recency).
- **Project Monitoring & Bounded Scheduling (Phase 4)**: Long-running task health monitoring, local notification triggers, and bounded scheduled operations.
- **Evaluation & Performance Dashboard (Phase 4)**: Strict categorization of claimed vs application-executed vs test-verified completions.

---

## 3. Architecture and Process Boundaries
MindMesh strictly adheres to Electron security best practices:
```
+---------------------------------------------------------------------------------+
|                                 Electron Shell                                  |
|                                                                                 |
|  +--------------------+         Narrow IPC Bridge        +-------------------+  |
|  |   Renderer UI      | <==============================> |   Main Process    |  |
|  |  (React/TypeScript)|    (contextIsolation: true)      |  (Node / SQLite)  |  |
|  |                    |    (nodeIntegration: false)      | - Retrieval Engine|  |
|  +--------------------+                                  | - Workflow Engine |  |
|                                                          | - Review / Conflict| |
|                                                          +-------------------+  |
|                                                                    |            |
|  +-------------------------------------------------------+         |            |
|  |          Provider Panes (WebContentsView)             |         |            |
|  |  ChatGPT, Claude, Gemini, Perplexity, DeepSeek, etc.  |         v            |
|  |  - Isolated Session Partitions (persist:mindmesh_*)   |   Local SQLite DB    |
|  |  - No Node APIs / No Privileged DB Access             | (mindmesh.sqlite)    |
|  +-------------------------------------------------------+                      |
+---------------------------------------------------------------------------------+
```

- **Renderer Boundaries**: `contextIsolation: true`, `nodeIntegration: false`. All communication passes through strongly typed, validated IPC channels.
- **Provider Panes**: WebContentsView instances running in isolated partitions (`persist:mindmesh_<provider>`). No direct access to DOM scraping, credentials, or filesystem.

---

## 4. Technology Stack and Key Dependencies
- **Desktop Runtime**: Electron 34.2.0 (Windows x64)
- **Frontend Framework**: React 18, TypeScript 5.7, Vite 6
- **Database Engine**: SQLite 3 (C WebAssembly engine with atomic file writes)
- **Styling**: Vanilla CSS with modern dark glassmorphic design
- **Icons**: Lucide React
- **Test Framework**: Vitest 2.1

---

## 5. Database Location and Schema Overview
- **Storage Location**: Electron application-specific user data directory:
  - Windows: `%APPDATA%\MindMesh\mindmesh.sqlite`
- **Authoritative Schema Tables**:
  - `projects`: Core workspace projects
  - `project_assistants`: Configured AI assistants per project
  - `tasks`: User and assistant tasks with priority and blocked status
  - `task_dependencies`: Direct acyclic graph relationships between tasks
  - `decisions`: Architectural and product decisions (proposed, approved, rejected, superseded)
  - `project_facts`: Reusable facts and constraints (confirmed, disputed, superseded)
  - `artifacts`: Tracked code, documents, and notes
  - `events`: Append-only chronological audit log
  - `handoffs`: Inter-assistant context and prompt transfers
  - `context_snapshots`: Versioned context memory packages
  - `documentation_revisions`: Reconciliation queue for living documentation
  - `workflow_definitions`: Reusable orchestration workflow templates
  - `workflow_runs`: Executed multi-assistant workflow runs and states
  - `workflow_steps`: Sequenced steps with dependencies and prompt snapshots
  - `assistant_responses`: Captured provider outputs with structured extraction
  - `reviews`: Evidence-based critique results and unsupported claim flags
  - `conflicts`: Detected contradictions across claims and approved decisions

---

## 6. Database Migrations and Recovery Procedures
- **Migrations Engine**: Versioned sequential migration runner (`src/main/db/sqliteMigrator.ts`).
- **Tracking Table**: `_migrations` stores applied version and timestamp.
- **Recovery Procedure**:
  1. If database initialization encounters a corrupted file, it automatically archives it to `mindmesh.sqlite.corrupt.<timestamp>`.
  2. A fresh database is initialized and migrations applied automatically.
  3. User can restore any previous backup via the Backup & Recovery interface.

---

## 7. Security and Privacy Model
- **Zero Raw Secret Storage**: No passwords, tokens, or session cookies stored in plain records.
- **Untrusted Provider Content**: All LLM claims and outputs are treated as untrusted data.
- **Prompt Injection Defense**: LLM responses cannot invoke privileged IPC actions or mark tasks completed.
- **Parameterized SQL**: All database queries strictly use parameterized statements.

---

## 8. Supported AI Providers and Their Integration Limitations
| Provider | Default URL | Partition | Integration Mode | Limitations |
| :--- | :--- | :--- | :--- | :--- |
| **ChatGPT** | chatgpt.com | persist:mindmesh_chatgpt | User-managed web session | Cloudflare/CAPTCHA protected; context injected via clipboard |
| **Claude** | claude.ai | persist:mindmesh_claude | User-managed web session | Bot-detection active; transparent manual paste workflow |
| **Gemini** | gemini.google.com | persist:mindmesh_gemini | User-managed web session | Google Account auth; context copied via structured package |
| **Perplexity** | perplexity.ai | persist:mindmesh_perplexity | User-managed web session | Search engine assistant; manual verification of cited sources |
| **DeepSeek** | chat.deepseek.com | persist:mindmesh_deepseek | User-managed web session | Web session; user-driven prompt delivery |
| **Copilot** | copilot.microsoft.com | persist:mindmesh_copilot | User-managed web session | Microsoft Entra/Live auth boundary |
| **Mistral** | chat.mistral.ai | persist:mindmesh_mistral | User-managed web session | Web session; transparent manual workflow |
| **Meta AI** | meta.ai | persist:mindmesh_meta | User-managed web session | Region and account restricted |
| **HuggingChat** | huggingface.co/chat | persist:mindmesh_huggingchat | User-managed web session | Open model hub; session managed |
| **Ollama** | localhost:11434 | persist:mindmesh_ollama | Local API / WebUI | Local server availability required |
| **Grok** | x.com/i/grok | persist:mindmesh_grok | User-managed web session | X premium account requirements |
| **Poe** | poe.com | persist:mindmesh_poe | User-managed web session | Quota limitations |

---

## 9. User Actions and Activity History
Total projects recorded: **1**

| Project Name | Status | Created At | Last Updated |
| :--- | :--- | :--- | :--- |
| **My First Project** | `active` | 2023-11-14T22:13:20.000Z | 2026-11-18T10:52:42.535Z |

---

## 10. LLM Actions, Claims, and Outputs
*Strict Classification Rule*: Assistant claims are never recorded as verified facts or approved decisions without explicit user confirmation.
Total Captured Responses: **0**

| Timestamp | Actor / Assistant | Capture Method | Verification Status | Review Status | Preview |
| :--- | :--- | :--- | :--- | :--- | :--- |
| *No assistant claims recorded yet* | - | - | - | - | - |

---

## 11. Decisions Made and Their Status
Total decisions: **0** | Active Conflicts: **0**

| Title | Status | Proposed By | Approved At | Rationale |
| :--- | :--- | :--- | :--- | :--- |
| *No decisions recorded* | - | - | - | - |

### Detected Conflicts & Resolution Status:
*No unresolved conflicts detected.*

---

## 12. Approved Project Facts and Constraints
Total facts & constraints: **0**

| Type | Content | Source | Status |
| :--- | :--- | :--- | :--- |
| *No facts recorded* | - | - | - |

---

## 13. Tasks, Dependencies, and Handoffs
Total tasks: **0** | Total dependencies: **0** | Total handoffs: **0** | Active Workflows: **1**

### Tasks Overview:
| Task Title | Status | Priority | Created At | Completed At |
| :--- | :--- | :--- | :--- | :--- |
| *No tasks recorded* | - | - | - | - |

### Active Multi-Assistant Workflows:
| Workflow Run Name | Template | Status | Created At |
| :--- | :--- | :--- | :--- |
| **Independent Comparison - Project** | `independent_comparison` | `cancelled` | 2026-10-23T19:32:29.179Z |

### Phase 4 Configured Agents & Executions:
Total agents: **0** | Total executions: **0**

| Agent Name | Role | Permission Level | Provider | Status |
| :--- | :--- | :--- | :--- | :--- |
| *No agents configured* | - | - | - | - |

### Recent Agent Executions:
| Execution ID | Status | Current Step / Max | Started At | Completed At |
| :--- | :--- | :--- | :--- | :--- |
| *No executions recorded* | - | - | - | - |

### Inter-Assistant Handoffs:
| Source Assistant | Target Assistant | Purpose | Status | Approved At |
| :--- | :--- | :--- | :--- | :--- |
| *No handoffs recorded* | - | - | - | - |

---

## 14. Artifacts and Their Locations
Total artifacts: **0** | Total file changes: **0** | Total tool calls: **0**

| Name | Type | Storage Location | Created At |
| :--- | :--- | :--- | :--- |
| *No artifacts recorded* | - | - | - |

### Phase 4 Controlled File Modifications & Rollback:
| File Path | Operation | Before Hash | After Hash | Rollback Status | Created At |
| :--- | :--- | :--- | :--- | :--- | :--- |
| *No file modifications recorded* | - | - | - | - | - |

### Phase 4 Tool Invocations & Verification Audit:
| Tool ID | Required Level | Status | Duration | Created At |
| :--- | :--- | :--- | :--- | :--- |
| *No tool invocations recorded* | - | - | - | - |

### Phase 4 Scheduled Operations & Continuous Operations:
| Operation Name | Type | Interval | Status | Next Run At |
| :--- | :--- | :--- | :--- | :--- |
| *No scheduled operations active* | - | - | - | - |

### Phase 4 Workflow Performance & Verification Evaluations:
| Evaluation ID | Completion Type | Verified by Test / Engine | Duration | Evaluated At |
| :--- | :--- | :--- | :--- | :--- |
| *No evaluations recorded* | - | - | - | - |

### Phase 5 SQLite Knowledge Graph:
- **Active Graph Entities (Nodes)**: 0 indexed entities across projects, tasks, decisions, facts, artifacts, agents, and outcomes.
- **Active Relationship Edges**: 0 validated edges across typed relations (`CONTAINS`, `DEPENDS_ON`, `PRODUCES`, `IMPLEMENTS`, `SUPPORTS`, `CONTRADICTS`, `SUPERSEDES`, `CONTRIBUTED_TO`, `DERIVED_FROM`, `VALIDATES`, `INVALIDATES`, `ORIGINATES_FROM`).
- **Graph Traversal Engine**: Pure SQLite Recursive Common Table Expressions (CTEs) with strict 5-hop bounds and path tracking to prevent circular loops.
- **Project Boundary Enforcement**: All graph nodes and edges are strictly bound to `project_id` with cascading deletes and orphan cleaner utilities.

---

## 15. Known Issues, Limitations, and Unresolved Questions
1. **Third-Party Website Anti-Automation**: Captchas and Cloudflare challenges cannot and should not be bypassed programmatically. Users must log in via the interactive pane.
2. **Context Delivery**: Automated DOM injection is deliberately avoided to comply with provider terms and prevent silent breakage. Users copy the versioned context package.
3. **Large Binary Artifacts**: Stored by filesystem reference rather than embedding massive binary blobs into the SQLite database.

---

## 16. Testing and Verification Status
- **Test Suite**: 32 automated test suites covering SQLite migrations (001-009), actor taxonomy, intelligent context retrieval evaluation, workflow state machine transitions, cross-assistant critique, backup/restore, agent execution lifecycle, tool registry permissions, workspace file operations & diffs, Windows code execution, multi-agent collaboration, local semantic intelligence, monitoring & scheduling, performance evaluations, SQLite Knowledge Graph (recursive CTE traversal & cycle prevention), cross-project knowledge reuse & redaction, adaptive agent routing & configuration rollback, multi-agent structured review & disagreement adjudication, predictive project risk detection & Brier calibration, Intelligence & Performance Center metrics with 5-tier evidence trust separation, full integration hardening, and the Phase 5 comprehensive verification campaign.
- **Verification Metrics**: 232 passing automated tests (0 failures, 0 skipped), 100% type-checked (`npm run typecheck` with 0 errors), and successful production build (`npm run build` in <2.2s).
- **Smoke Test**: Native Electron shell automation (`npm run test:smoke`) verifying WebContentsView creation, layout updates, and clean shutdown.
- **Type Checking**: Full TypeScript verification (`npm run typecheck`) with 0 errors across main, preload, and renderer configurations.

---

## 17. Build, Development, and Release Instructions
```bash
# Install dependencies
npm install

# Run in development mode (hot-reloading React + Electron)
npm run dev

# Run automated tests
npm test

# Run Electron desktop smoke test
npm run test:smoke

# Compile production bundle for Windows
npm run dist
```

---

## 18. Backup, Export, Restore, and Data Recovery
- **Backup Directory**: `userData/backups/`
- **Safety Pre-Restore**: Every restore operation automatically creates a safety snapshot before modifying active files.
- **Integrity Validation**: Backups are verified with SQLite header checks before being applied.
- **Documentation Re-alignment**: Restoring a backup triggers an immediate rebuild of `documentation.md` from the restored records.
- **Phase 5 Data Continuity**: Restorations preserve 100% of graph nodes/edges, cross-project shares, adaptive evidence records, collaboration disagreements, predictive risks, and performance benchmark evaluations.

---

## 19. Change History
- **v1.0.0 (Phase 1)**: Initial Windows desktop shell with 12 provider pane integrations, session isolation, and multi-pane layout management.
- **v2.0.0 (Phase 2)**: Integrated SQLite-first authoritative local persistence, living documentation engine (`documentation.md`), 8-category actor taxonomy, deterministic context assembly, and automated backup & recovery.
- **v3.0.0 (Phase 3)**: Added Intelligent Context Retrieval (scoring & token budgeting), Multi-LLM Orchestration (6 workflow templates & persistent state machine), Evidence-Based Review & Cross-Assistant Critique, Conflict Detection, and Controlled Memory Update pipeline.
- **v4.0.0 (Phase 4)**: Controlled Agent Execution Engine, Tool Integration Framework (Levels 1-4), Controlled Workspace & File Operations with Diffs & Rollback, Windows Code Execution Sandbox & Test Verification, Multi-Agent Dynamic Collaboration, Local Intelligence & Dense Semantic Memory, Project Monitoring & Bounded Scheduler, and Performance Evaluation Dashboard.
- **v5.0.0 (Phase 5)**: SQLite Knowledge Graph Engine (`004`, 11 entity types, 12 relation kinds, recursive CTEs), Controlled Cross-Project Knowledge Sharing & Redaction (`005`), Adaptive Agent Intelligence & Evidence-Based Learning (`006`), Advanced Multi-Agent Collaboration & Review (`007`), Predictive Project Intelligence & Grounded Risk Detection (`008`), and Intelligence & Performance Center (`009`, 5-tier evidence trust model, benchmark engine, 8 operational analytics domains). Full hardening, integration, and comprehensive testing campaign verified with 32 test suites and 232 passing tests (0 failures, 0 skipped).

---

## 20. Future Roadmap and Deferred Features
- **Optional PostgreSQL Cloud Sync**: Add optional background synchronization to remote PostgreSQL instances for multi-device setups without compromising SQLite local-first operation.
- **Full Text Search Index (FTS5)**: Enhanced lexical and vector indexing for large project archives.
- **Custom Local LLM Connectors**: Native Ollama and LM Studio direct HTTP endpoints with streaming output.
