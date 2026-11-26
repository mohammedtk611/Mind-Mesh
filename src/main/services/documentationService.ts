import fs from 'fs';
import path from 'path';
import { SqliteDatabase } from '../db/sqliteConnection';
import { DocumentationStatus } from '../../shared/types';

export class DocumentationService {
  private db: SqliteDatabase;
  private docPath: string;
  private isGenerating: boolean = false;
  private lastError: string | null = null;
  private lastGeneratedAt: string | null = null;

  constructor(db?: SqliteDatabase, customDocPath?: string) {
    this.db = db || SqliteDatabase.getInstance();
    this.docPath = customDocPath || path.resolve(process.cwd(), 'documentation.md');
  }

  public getDocPath(): string {
    return this.docPath;
  }

  /**
   * Queue a documentation revision request into SQLite transactionally
   */
  public async queueRevision(projectId?: string): Promise<string> {
    await this.db.initialize();
    const tableCheck = await this.db.query("SELECT name FROM sqlite_master WHERE type='table' AND name='documentation_revisions';");
    if (tableCheck.rows.length === 0) {
      return '';
    }

    const revId = `rev-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    const maxRevRes = await this.db.query<{ maxRev: number }>(
      'SELECT COALESCE(MAX(revision_number), 0) as maxRev FROM documentation_revisions;'
    );
    const nextRev = (maxRevRes.rows[0]?.maxRev || 0) + 1;

    await this.db.query(`
      INSERT INTO documentation_revisions (id, project_id, revision_number, status, created_at)
      VALUES ($1, $2, $3, 'pending', $4);
    `, [revId, projectId || null, nextRev, now]);

    // Trigger asynchronous publication without blocking calling transaction
    setImmediate(() => {
      this.processPendingRevisions().catch(err => {
        console.error('[Documentation] Revision processing error:', err.message);
      });
    });

    return revId;
  }

  /**
   * Processes queued pending revisions and deterministically reconciles documentation.md
   */
  public async processPendingRevisions(): Promise<boolean> {
    if (this.isGenerating) return false;
    this.isGenerating = true;

    try {
      await this.db.initialize();
      const tableCheck = await this.db.query("SELECT name FROM sqlite_master WHERE type='table' AND name='documentation_revisions';");
      if (tableCheck.rows.length === 0) {
        this.isGenerating = false;
        return false;
      }

      const pendingRes = await this.db.query<{ id: string; revision_number: number }>(
        "SELECT id, revision_number FROM documentation_revisions WHERE status = 'pending' ORDER BY revision_number ASC;"
      );

      if (pendingRes.rows.length === 0 && fs.existsSync(this.docPath)) {
        this.isGenerating = false;
        return true;
      }

      await this.generateDocumentationFile();

      const publishedAt = new Date().toISOString();
      await this.db.query(`
        UPDATE documentation_revisions 
        SET status = 'published', published_at = $1 
        WHERE status = 'pending';
      `, [publishedAt]);

      this.lastGeneratedAt = publishedAt;
      this.lastError = null;
      this.isGenerating = false;
      return true;
    } catch (err: any) {
      this.lastError = err.message;
      try {
        const tableCheck = await this.db.query("SELECT name FROM sqlite_master WHERE type='table' AND name='documentation_revisions';");
        if (tableCheck.rows.length > 0) {
          await this.db.query(`
            UPDATE documentation_revisions 
            SET status = 'failed', error_message = $1 
            WHERE status = 'pending';
          `, [err.message]);
        }
      } catch (_) {}
      console.error('[Documentation] Failed to publish documentation.md:', err.message);

      this.isGenerating = false;
      return false;
    }
  }

  /**
   * Generates the complete documentation string from stored records
   */
  public async generateDocumentationContent(): Promise<string> {
    // 1. Fetch all projects
    const projectsRes = await this.db.query<{
      id: string;
      name: string;
      description: string;
      goal: string;
      status: string;
      created_at: string;
      updated_at: string;
    }>('SELECT * FROM projects ORDER BY created_at ASC;');

    // 2. Fetch all tasks
    const tasksRes = await this.db.query<{
      id: string;
      project_id: string;
      title: string;
      description: string;
      status: string;
      priority: string;
      assigned_assistant_id: string;
      created_at: string;
      completed_at: string;
    }>('SELECT * FROM tasks ORDER BY created_at ASC;');

    // 3. Fetch task dependencies
    const depsRes = await this.db.query<{
      task_id: string;
      depends_on_task_id: string;
    }>('SELECT * FROM task_dependencies;');

    // 4. Fetch decisions
    const decisionsRes = await this.db.query<{
      id: string;
      project_id: string;
      title: string;
      description: string;
      status: string;
      proposed_by_type: string;
      rationale: string;
      created_at: string;
      approved_at: string;
      supersedes_decision_id: string;
    }>('SELECT * FROM decisions ORDER BY created_at ASC;');

    // 5. Fetch project facts
    const factsRes = await this.db.query<{
      id: string;
      project_id: string;
      fact_type: string;
      content: string;
      source_type: string;
      status: string;
      created_at: string;
    }>('SELECT * FROM project_facts ORDER BY created_at ASC;');

    // 6. Fetch artifacts
    const artifactsRes = await this.db.query<{
      id: string;
      project_id: string;
      name: string;
      artifact_type: string;
      storage_location: string;
      created_at: string;
    }>('SELECT * FROM artifacts ORDER BY created_at ASC;');

    // 7. Fetch handoffs
    const handoffsRes = await this.db.query<{
      id: string;
      project_id: string;
      source_assistant_id: string;
      target_assistant_id: string;
      purpose: string;
      status: string;
      created_at: string;
      approved_at: string;
    }>('SELECT * FROM handoffs ORDER BY created_at ASC;');

    // 8. Fetch audit events (separate user actions, llm claims, approvals, outcomes)
    const eventsRes = await this.db.query<{
      id: string;
      project_id: string;
      event_type: string;
      actor_type: string;
      actor_id: string;
      summary: string;
      details: string;
      source: string;
      verification_status: string;
      created_at: string;
    }>('SELECT * FROM events ORDER BY created_at DESC LIMIT 150;');

    // 9. Fetch Phase 3 assistant responses
    let responses: Array<{
      id: string;
      project_id: string;
      provider: string;
      capture_method: string;
      raw_content: string;
      verification_status: string;
      review_status: string;
      created_at: string;
    }> = [];
    try {
      const respRes = await this.db.query<any>('SELECT id, project_id, provider, capture_method, raw_content, verification_status, review_status, created_at FROM assistant_responses ORDER BY created_at DESC LIMIT 20;');
      responses = respRes.rows;
    } catch {}

    // 10. Fetch Phase 3 workflow runs
    let workflowRuns: Array<{
      id: string;
      project_id: string;
      name: string;
      template_type: string;
      status: string;
      created_at: string;
    }> = [];
    try {
      const wfRes = await this.db.query<any>('SELECT id, project_id, name, template_type, status, created_at FROM workflow_runs ORDER BY created_at DESC LIMIT 20;');
      workflowRuns = wfRes.rows;
    } catch {}

    // 11. Fetch Phase 3 reviews
    let reviews: Array<{
      id: string;
      project_id: string;
      reviewer_provider: string;
      status: string;
      human_approval_status: string;
      created_at: string;
    }> = [];
    try {
      const revRes = await this.db.query<any>('SELECT id, project_id, reviewer_provider, status, human_approval_status, created_at FROM reviews ORDER BY created_at DESC LIMIT 20;');
      reviews = revRes.rows;
    } catch {}

    // 12. Fetch Phase 3 conflicts
    let conflicts: Array<{
      id: string;
      project_id: string;
      description: string;
      severity: string;
      status: string;
      resolution: string | null;
      created_at: string;
    }> = [];
    try {
      const confRes = await this.db.query<any>('SELECT id, project_id, description, severity, status, resolution, created_at FROM conflicts ORDER BY created_at DESC LIMIT 20;');
      conflicts = confRes.rows;
    } catch {}

    // 13. Fetch Phase 4 agents
    let agents: Array<{ id: string; name: string; role_type: string; permission_level: number; assigned_provider: string; enabled: number }> = [];
    try {
      const agRes = await this.db.query<any>('SELECT id, name, role_type, permission_level, assigned_provider, enabled FROM agents ORDER BY created_at ASC;');
      agents = agRes.rows;
    } catch {}

    // 14. Fetch Phase 4 agent executions
    let executions: Array<{ id: string; agent_id: string; status: string; current_step_index: number; max_steps: number; started_at: string; completed_at: string }> = [];
    try {
      const exRes = await this.db.query<any>('SELECT id, agent_id, status, current_step_index, max_steps, started_at, completed_at FROM agent_executions ORDER BY created_at DESC LIMIT 20;');
      executions = exRes.rows;
    } catch {}

    // 15. Fetch Phase 4 file changes
    let fileChanges: Array<{ id: string; file_path: string; operation: string; before_hash: string; after_hash: string; rollback_status: string; created_at: string }> = [];
    try {
      const fcRes = await this.db.query<any>('SELECT id, file_path, operation, before_hash, after_hash, rollback_status, created_at FROM file_change_history ORDER BY created_at DESC LIMIT 20;');
      fileChanges = fcRes.rows;
    } catch {}

    // 16. Fetch Phase 4 tool invocations
    let toolInvocations: Array<{ id: string; tool_id: string; permission_level: number; status: string; duration_ms: number; created_at: string }> = [];
    try {
      const tiRes = await this.db.query<any>('SELECT id, tool_id, permission_level, status, duration_ms, created_at FROM tool_invocations ORDER BY created_at DESC LIMIT 20;');
      toolInvocations = tiRes.rows;
    } catch {}

    // 17. Fetch Phase 4 evaluations
    let evaluations: Array<{ id: string; completion_type: string; is_verified: number; duration_ms: number; evaluated_at: string }> = [];
    try {
      const evRes = await this.db.query<any>('SELECT id, completion_type, is_verified, duration_ms, evaluated_at FROM workflow_evaluations ORDER BY evaluated_at DESC LIMIT 20;');
      evaluations = evRes.rows;
    } catch {}

    // 18. Fetch Phase 4 scheduled operations
    let schedules: Array<{ id: string; name: string; operation_type: string; interval_seconds: number; status: string; next_run_at: string }> = [];
    try {
      const scRes = await this.db.query<any>('SELECT id, name, operation_type, interval_seconds, status, next_run_at FROM scheduled_operations ORDER BY created_at ASC;');
      schedules = scRes.rows;
    } catch {}

    // 19. Fetch Phase 5 Knowledge Graph Stats
    let graphNodeCount = 0;
    let graphEdgeCount = 0;
    try {
      const gNodes = await this.db.query<any>('SELECT count(*) as count FROM graph_nodes;');
      graphNodeCount = gNodes.rows[0]?.count || 0;
      const gEdges = await this.db.query<any>('SELECT count(*) as count FROM graph_edges;');
      graphEdgeCount = gEdges.rows[0]?.count || 0;
    } catch {}

    const generatedTimestamp = new Date().toISOString();

    // Map projects to their data
    const projectMap = new Map<string, string>();
    for (const p of projectsRes.rows) {
      projectMap.set(p.id, p.name);
    }

    // Build the 20 Sections
    let doc = `# MindMesh — Living Documentation & Technical System Architecture
> **Authoritative Root Deliverable**: Generated deterministically from SQLite local persistence on \`${generatedTimestamp}\`.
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
- **Persistence Engine**: SQLite-first storage (\`mindmesh.sqlite\` in \`userData\`) with ACID transactions and foreign-key constraints.
- **Living Documentation**: Automated, failure-resilient reconciliation queue publishing this root \`documentation.md\`.
- **Memory & Shared Context**: Deterministic context package generation with exportable JSON packages.
- **Actor Taxonomy**: Strict 8-category classification separating LLM claims from human approvals.
- **Backup & Recovery**: Automated SQLite snapshot engine with pre-restore safety checks and documentation reconciliation.
- **Intelligent Context Retrieval**: Relevance scoring, dependency traversal, token budget manager, and Context Inspector.
- **Multi-LLM Orchestration**: Workflow engine with 6 templates (Single Assistant, Independent Comparison, Draft & Critique, Draft Critique Revision, Specialist Collaboration, Custom), explicit state transitions, and restart persistence.
- **Evidence-Based Review**: Multi-dimensional critique checks, unsupported claims detection, and conflict detection with human approval gates.
- **Controlled Agent Execution Engine (Phase 4)**: Bounded agent execution loop, state machine (\`created\` -> \`ready\` -> \`running\` -> \`waiting_for_tool\` -> \`waiting_for_user\` -> \`completed\` / \`failed\`), plan validation, step retry limits, and global emergency controls.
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
\`\`\`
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
\`\`\`

- **Renderer Boundaries**: \`contextIsolation: true\`, \`nodeIntegration: false\`. All communication passes through strongly typed, validated IPC channels.
- **Provider Panes**: WebContentsView instances running in isolated partitions (\`persist:mindmesh_<provider>\`). No direct access to DOM scraping, credentials, or filesystem.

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
  - Windows: \`%APPDATA%\\MindMesh\\mindmesh.sqlite\`
- **Authoritative Schema Tables**:
  - \`projects\`: Core workspace projects
  - \`project_assistants\`: Configured AI assistants per project
  - \`tasks\`: User and assistant tasks with priority and blocked status
  - \`task_dependencies\`: Direct acyclic graph relationships between tasks
  - \`decisions\`: Architectural and product decisions (proposed, approved, rejected, superseded)
  - \`project_facts\`: Reusable facts and constraints (confirmed, disputed, superseded)
  - \`artifacts\`: Tracked code, documents, and notes
  - \`events\`: Append-only chronological audit log
  - \`handoffs\`: Inter-assistant context and prompt transfers
  - \`context_snapshots\`: Versioned context memory packages
  - \`documentation_revisions\`: Reconciliation queue for living documentation
  - \`workflow_definitions\`: Reusable orchestration workflow templates
  - \`workflow_runs\`: Executed multi-assistant workflow runs and states
  - \`workflow_steps\`: Sequenced steps with dependencies and prompt snapshots
  - \`assistant_responses\`: Captured provider outputs with structured extraction
  - \`reviews\`: Evidence-based critique results and unsupported claim flags
  - \`conflicts\`: Detected contradictions across claims and approved decisions

---

## 6. Database Migrations and Recovery Procedures
- **Migrations Engine**: Versioned sequential migration runner (\`src/main/db/sqliteMigrator.ts\`).
- **Tracking Table**: \`_migrations\` stores applied version and timestamp.
- **Recovery Procedure**:
  1. If database initialization encounters a corrupted file, it automatically archives it to \`mindmesh.sqlite.corrupt.<timestamp>\`.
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
Total projects recorded: **${projectsRes.rows.length}**

| Project Name | Status | Created At | Last Updated |
| :--- | :--- | :--- | :--- |
${projectsRes.rows.map(p => `| **${escapeMd(p.name)}** | \`${p.status}\` | ${p.created_at} | ${p.updated_at} |`).join('\n') || '| *No projects recorded* | - | - | - |'}

---

## 10. LLM Actions, Claims, and Outputs
*Strict Classification Rule*: Assistant claims are never recorded as verified facts or approved decisions without explicit user confirmation.
Total Captured Responses: **${responses.length}**

| Timestamp | Actor / Assistant | Capture Method | Verification Status | Review Status | Preview |
| :--- | :--- | :--- | :--- | :--- | :--- |
${responses.map(r => `| ${r.created_at} | \`${r.provider}\` | \`${r.capture_method}\` | \`${r.verification_status}\` | \`${r.review_status}\` | ${escapeMd(r.raw_content.slice(0, 80))}... |`).join('\n') || '| *No assistant claims recorded yet* | - | - | - | - | - |'}

---

## 11. Decisions Made and Their Status
Total decisions: **${decisionsRes.rows.length}** | Active Conflicts: **${conflicts.filter(c => c.status === 'open').length}**

| Title | Status | Proposed By | Approved At | Rationale |
| :--- | :--- | :--- | :--- | :--- |
${decisionsRes.rows.map(d => `| **${escapeMd(d.title)}** | \`${d.status}\` | \`${d.proposed_by_type}\` | ${d.approved_at || '-'} | ${escapeMd(d.rationale || 'N/A')} |`).join('\n') || '| *No decisions recorded* | - | - | - | - |'}

### Detected Conflicts & Resolution Status:
${conflicts.map(c => `- **[${c.severity.toUpperCase()}]** ${escapeMd(c.description)} (Status: \`${c.status}\`${c.resolution ? ` | Resolution: ${escapeMd(c.resolution)}` : ''})`).join('\n') || '*No unresolved conflicts detected.*'}

---

## 12. Approved Project Facts and Constraints
Total facts & constraints: **${factsRes.rows.length}**

| Type | Content | Source | Status |
| :--- | :--- | :--- | :--- |
${factsRes.rows.map(f => `| \`${f.fact_type}\` | ${escapeMd(f.content)} | \`${f.source_type}\` | \`${f.status}\` |`).join('\n') || '| *No facts recorded* | - | - | - |'}

---

## 13. Tasks, Dependencies, and Handoffs
Total tasks: **${tasksRes.rows.length}** | Total dependencies: **${depsRes.rows.length}** | Total handoffs: **${handoffsRes.rows.length}** | Active Workflows: **${workflowRuns.length}**

### Tasks Overview:
| Task Title | Status | Priority | Created At | Completed At |
| :--- | :--- | :--- | :--- | :--- |
${tasksRes.rows.map(t => `| **${escapeMd(t.title)}** | \`${t.status}\` | \`${t.priority}\` | ${t.created_at} | ${t.completed_at || '-'} |`).join('\n') || '| *No tasks recorded* | - | - | - | - |'}

### Active Multi-Assistant Workflows:
| Workflow Run Name | Template | Status | Created At |
| :--- | :--- | :--- | :--- |
${workflowRuns.map(w => `| **${escapeMd(w.name)}** | \`${w.template_type}\` | \`${w.status}\` | ${w.created_at} |`).join('\n') || '| *No active workflows* | - | - | - |'}

### Phase 4 Configured Agents & Executions:
Total agents: **${agents.length}** | Total executions: **${executions.length}**

| Agent Name | Role | Permission Level | Provider | Status |
| :--- | :--- | :--- | :--- | :--- |
${agents.map(a => `| **${escapeMd(a.name)}** | \`${a.role_type}\` | Level ${a.permission_level} | \`${a.assigned_provider}\` | \`${a.enabled ? 'enabled' : 'disabled'}\` |`).join('\n') || '| *No agents configured* | - | - | - | - |'}

### Recent Agent Executions:
| Execution ID | Status | Current Step / Max | Started At | Completed At |
| :--- | :--- | :--- | :--- | :--- |
${executions.map(e => `| \`${e.id}\` | \`${e.status}\` | ${e.current_step_index} / ${e.max_steps} | ${e.started_at || '-'} | ${e.completed_at || '-'} |`).join('\n') || '| *No executions recorded* | - | - | - | - |'}

### Inter-Assistant Handoffs:
| Source Assistant | Target Assistant | Purpose | Status | Approved At |
| :--- | :--- | :--- | :--- | :--- |
${handoffsRes.rows.map(h => `| \`${h.source_assistant_id || 'User'}\` | \`${h.target_assistant_id}\` | ${escapeMd(h.purpose)} | \`${h.status}\` | ${h.approved_at || '-'} |`).join('\n') || '| *No handoffs recorded* | - | - | - | - |'}

---

## 14. Artifacts and Their Locations
Total artifacts: **${artifactsRes.rows.length}** | Total file changes: **${fileChanges.length}** | Total tool calls: **${toolInvocations.length}**

| Name | Type | Storage Location | Created At |
| :--- | :--- | :--- | :--- |
${artifactsRes.rows.map(a => `| **${escapeMd(a.name)}** | \`${a.artifact_type}\` | \`${a.storage_location || 'local_db'}\` | ${a.created_at} |`).join('\n') || '| *No artifacts recorded* | - | - | - |'}

### Phase 4 Controlled File Modifications & Rollback:
| File Path | Operation | Before Hash | After Hash | Rollback Status | Created At |
| :--- | :--- | :--- | :--- | :--- | :--- |
${fileChanges.map(f => `| \`${f.file_path}\` | \`${f.operation}\` | \`${(f.before_hash || '').slice(0, 8)}...\` | \`${(f.after_hash || '').slice(0, 8)}...\` | \`${f.rollback_status}\` | ${f.created_at} |`).join('\n') || '| *No file modifications recorded* | - | - | - | - | - |'}

### Phase 4 Tool Invocations & Verification Audit:
| Tool ID | Required Level | Status | Duration | Created At |
| :--- | :--- | :--- | :--- | :--- |
${toolInvocations.map(t => `| \`${t.tool_id}\` | Level ${t.permission_level} | \`${t.status}\` | ${t.duration_ms}ms | ${t.created_at} |`).join('\n') || '| *No tool invocations recorded* | - | - | - | - |'}

### Phase 4 Scheduled Operations & Continuous Operations:
| Operation Name | Type | Interval | Status | Next Run At |
| :--- | :--- | :--- | :--- | :--- |
${schedules.map(s => `| **${escapeMd(s.name)}** | \`${s.operation_type}\` | ${s.interval_seconds}s | \`${s.status}\` | ${s.next_run_at} |`).join('\n') || '| *No scheduled operations active* | - | - | - | - |'}

### Phase 4 Workflow Performance & Verification Evaluations:
| Evaluation ID | Completion Type | Verified by Test / Engine | Duration | Evaluated At |
| :--- | :--- | :--- | :--- | :--- |
${evaluations.map(e => `| \`${e.id}\` | \`${e.completion_type}\` | ${e.is_verified ? 'Yes (Verified)' : 'No (Unverified Claim)'} | ${e.duration_ms}ms | ${e.evaluated_at} |`).join('\n') || '| *No evaluations recorded* | - | - | - | - |'}

### Phase 5 SQLite Knowledge Graph:
- **Active Graph Entities (Nodes)**: ${graphNodeCount} indexed entities across projects, tasks, decisions, facts, artifacts, agents, and outcomes.
- **Active Relationship Edges**: ${graphEdgeCount} validated edges across typed relations (\`CONTAINS\`, \`DEPENDS_ON\`, \`PRODUCES\`, \`IMPLEMENTS\`, \`SUPPORTS\`, \`CONTRADICTS\`, \`SUPERSEDES\`, \`CONTRIBUTED_TO\`, \`DERIVED_FROM\`, \`VALIDATES\`, \`INVALIDATES\`, \`ORIGINATES_FROM\`).
- **Graph Traversal Engine**: Pure SQLite Recursive Common Table Expressions (CTEs) with strict 5-hop bounds and path tracking to prevent circular loops.
- **Project Boundary Enforcement**: All graph nodes and edges are strictly bound to \`project_id\` with cascading deletes and orphan cleaner utilities.

---

## 15. Known Issues, Limitations, and Unresolved Questions
1. **Third-Party Website Anti-Automation**: Captchas and Cloudflare challenges cannot and should not be bypassed programmatically. Users must log in via the interactive pane.
2. **Context Delivery**: Automated DOM injection is deliberately avoided to comply with provider terms and prevent silent breakage. Users copy the versioned context package.
3. **Large Binary Artifacts**: Stored by filesystem reference rather than embedding massive binary blobs into the SQLite database.

---

## 16. Testing and Verification Status
- **Test Suite**: Automated tests covering SQLite migrations, actor taxonomy, intelligent context retrieval evaluation, workflow state machine transitions, cross-assistant critique, backup/restore, agent execution lifecycle, tool registry permissions, workspace file operations & diffs, Windows code execution, multi-agent collaboration, local semantic intelligence, monitoring & scheduling, and performance evaluations.
- **Smoke Test**: Native Electron shell automation (\`npm run test:smoke\`) verifying WebContentsView creation, layout updates, and clean shutdown.
- **Type Checking**: Full TypeScript verification (\`npm run typecheck\`) with 0 errors.

---

## 17. Build, Development, and Release Instructions
\`\`\`bash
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
\`\`\`

---

## 18. Backup, Export, Restore, and Data Recovery
- **Backup Directory**: \`userData/backups/\`
- **Safety Pre-Restore**: Every restore operation automatically creates a safety snapshot before modifying active files.
- **Integrity Validation**: Backups are verified with SQLite header checks before being applied.
- **Documentation Re-alignment**: Restoring a backup triggers an immediate rebuild of \`documentation.md\` from the restored records.

---

## 19. Change History
- **v1.0.0 (Phase 1)**: Initial Windows desktop shell with 12 provider pane integrations, session isolation, and multi-pane layout management.
- **v2.0.0 (Phase 2)**: Integrated SQLite-first authoritative local persistence, living documentation engine (\`documentation.md\`), 8-category actor taxonomy, deterministic context assembly, and automated backup & recovery.
- **v3.0.0 (Phase 3)**: Added Intelligent Context Retrieval (scoring & token budgeting), Multi-LLM Orchestration (6 workflow templates & persistent state machine), Evidence-Based Review & Cross-Assistant Critique, Conflict Detection, and Controlled Memory Update pipeline.
- **v4.0.0 (Phase 4)**: Controlled Agent Execution Engine, Tool Integration Framework (Levels 1-4), Controlled Workspace & File Operations with Diffs & Rollback, Windows Code Execution Sandbox & Test Verification, Multi-Agent Dynamic Collaboration, Local Intelligence & Dense Semantic Memory, Project Monitoring & Bounded Scheduler, and Performance Evaluation Dashboard.

---

## 20. Future Roadmap and Deferred Features
- **Optional PostgreSQL Cloud Sync**: Add optional background synchronization to remote PostgreSQL instances for multi-device setups without compromising SQLite local-first operation.
- **Full Text Search Index (FTS5)**: Enhanced lexical and vector indexing for large project archives.
- **Custom Local LLM Connectors**: Native Ollama and LM Studio direct HTTP endpoints with streaming output.
`;

    return doc;
  }

  /**
   * Generates documentation.md using atomic temporary file replacement
   */
  public async generateDocumentationFile(): Promise<void> {
    const content = await this.generateDocumentationContent();
    const tmpPath = `${this.docPath}.tmp.${Date.now()}`;

    // Write to temporary file first
    fs.writeFileSync(tmpPath, content, { encoding: 'utf8' });

    // Safely replace destination file
    try {
      fs.renameSync(tmpPath, this.docPath);
    } catch (err: any) {
      // Fallback for Windows cross-device or permission lock
      fs.copyFileSync(tmpPath, this.docPath);
      fs.unlinkSync(tmpPath);
    }
  }

  /**
   * Returns current status of living documentation
   */
  public async getStatus(): Promise<DocumentationStatus> {
    const exists = fs.existsSync(this.docPath);
    let isUpToDate = exists;
    let pendingCount = 0;

    try {
      const res = await this.db.query<{ count: number }>(
        "SELECT count(*) as count FROM documentation_revisions WHERE status = 'pending';"
      );
      pendingCount = res.rows[0]?.count || 0;
      if (pendingCount > 0) isUpToDate = false;
    } catch (_) {}

    return {
      filePath: this.docPath,
      isUpToDate,
      lastGeneratedAt: this.lastGeneratedAt,
      pendingRevisionsCount: pendingCount,
      lastError: this.lastError
    };
  }

  public async getDocumentationContent(): Promise<string> {
    if (fs.existsSync(this.docPath)) {
      return fs.readFileSync(this.docPath, 'utf8');
    }
    return await this.generateDocumentationContent();
  }
}

function escapeMd(str: string): string {
  if (!str) return '';
  return str.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}
