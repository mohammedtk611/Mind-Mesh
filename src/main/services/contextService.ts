import { SqliteDatabase } from '../db/sqliteConnection';
import {
  StructuredContextPackage,
  ContextSnapshot,
  Handoff,
  HandoffStatus
} from '../../shared/types';
import { EventService } from './eventService';
import { DocumentationService } from './documentationService';

export class ContextService {
  private db: SqliteDatabase;
  private eventService: EventService;
  private docService: DocumentationService | null;

  constructor(db?: SqliteDatabase, eventService?: EventService, docService?: DocumentationService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService || new EventService(this.db);
    this.docService = docService || null;
  }

  /**
   * Alias for assembleContextPackage
   */
  public async generateContextPackage(projectId: string, taskId?: string): Promise<StructuredContextPackage> {
    return this.assembleContextPackage(projectId, taskId);
  }

  /**
   * Deterministically assemble machine-usable context package for a project or specific task
   */
  public async assembleContextPackage(projectId: string, taskId?: string): Promise<StructuredContextPackage> {
    // 1. Project details
    const projRes = await this.db.query('SELECT id, name, goal, status FROM projects WHERE id = $1', [projectId]);
    if (projRes.rows.length === 0) {
      throw new Error(`Project with id ${projectId} not found.`);
    }
    const project = projRes.rows[0];

    // 2. Current task (if provided or active)
    let currentTask: StructuredContextPackage['current_task'] = null;
    if (taskId) {
      const taskRes = await this.db.query(`
        SELECT t.id, t.title, t.status, t.priority, pa.display_name as assigned_assistant
        FROM tasks t
        LEFT JOIN project_assistants pa ON t.assigned_assistant_id = pa.id
        WHERE t.id = $1 AND t.project_id = $2;
      `, [taskId, projectId]);
      if (taskRes.rows.length > 0) {
        const row = taskRes.rows[0];
        currentTask = {
          id: row.id,
          title: row.title,
          status: row.status,
          priority: row.priority,
          assigned_assistant: row.assigned_assistant || undefined
        };
      }
    }

    // 3. Approved decisions
    const decisionsRes = await this.db.query(`
      SELECT id, title, description, rationale, approved_at
      FROM decisions
      WHERE project_id = $1 AND status = 'approved'
      ORDER BY approved_at DESC
      LIMIT 10;
    `, [projectId]);

    const approved_decisions = decisionsRes.rows.map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
      rationale: r.rationale,
      approved_at: r.approved_at || null
    }));

    // 3b. Unapproved proposals (for open questions / proposals tracking)
    const proposedRes = await this.db.query(`
      SELECT id, title, description
      FROM decisions
      WHERE project_id = $1 AND status = 'proposed'
      ORDER BY created_at DESC
      LIMIT 5;
    `, [projectId]);

    // 4. Relevant facts & constraints
    const factsRes = await this.db.query(`
      SELECT id, fact_type, content, status, source_type
      FROM project_facts
      WHERE project_id = $1 AND status IN ('confirmed', 'disputed')
      ORDER BY created_at DESC
      LIMIT 20;
    `, [projectId]);

    const relevant_facts: StructuredContextPackage['relevant_facts'] = [];
    const constraints: string[] = [];
    const open_questions: string[] = [];

    for (const p of proposedRes.rows) {
      open_questions.push(`Unapproved Proposal: "${p.title}" - ${p.description}`);
    }

    for (const r of factsRes.rows) {
      relevant_facts.push({
        id: r.id,
        fact_type: r.fact_type,
        content: r.content,
        status: r.status,
        source_type: r.source_type
      });

      if (r.fact_type === 'constraint' && r.status === 'confirmed') {
        constraints.push(r.content);
      }
      if (r.status === 'disputed' || r.fact_type === 'assumption') {
        open_questions.push(`Unresolved ${r.fact_type}: ${r.content}`);
      }
    }

    // 5. Task dependencies for this project
    const depsRes = await this.db.query(`
      SELECT 
        td.task_id, t.title as task_title,
        td.depends_on_task_id, dt.title as depends_on_title,
        dt.status as depends_on_status
      FROM task_dependencies td
      JOIN tasks t ON td.task_id = t.id
      JOIN tasks dt ON td.depends_on_task_id = dt.id
      WHERE t.project_id = $1;
    `, [projectId]);

    const dependencies = depsRes.rows.map((r) => ({
      task_id: r.task_id,
      task_title: r.task_title,
      depends_on_task_id: r.depends_on_task_id,
      depends_on_title: r.depends_on_title,
      is_satisfied: r.depends_on_status === 'completed'
    }));

    // 6. Recent chronological events (limit 15 for concise package)
    const eventsRes = await this.db.query(`
      SELECT id, event_type, actor_type, summary, created_at
      FROM events
      WHERE project_id = $1
      ORDER BY created_at DESC
      LIMIT 15;
    `, [projectId]);

    const recent_events = eventsRes.rows.map((r) => ({
      id: r.id,
      event_type: r.event_type,
      actor_type: r.actor_type,
      summary: r.summary,
      created_at: r.created_at
    }));

    // 7. Recent artifacts
    const artifactsRes = await this.db.query(`
      SELECT id, name, artifact_type, storage_location
      FROM artifacts
      WHERE project_id = $1
      ORDER BY created_at DESC
      LIMIT 10;
    `, [projectId]);

    const artifacts = artifactsRes.rows.map((r) => ({
      id: r.id,
      name: r.name,
      artifact_type: r.artifact_type,
      storage_location: r.storage_location
    }));

    // Next recommended action
    let next_action = 'Review open tasks and project requirements.';
    if (currentTask) {
      next_action = `Continue execution of task "${currentTask.title}".`;
    } else if (open_questions.length > 0) {
      next_action = `Clarify open questions: ${open_questions[0]}`;
    }

    return {
      schema_version: 1,
      generated_at: new Date().toISOString(),
      project: {
        id: project.id,
        name: project.name,
        goal: project.goal || 'No explicit goal defined.',
        status: project.status
      },
      current_task: currentTask,
      approved_decisions,
      relevant_facts,
      constraints,
      dependencies,
      open_questions,
      recent_events,
      artifacts,
      next_action
    };
  }

  /**
   * Save a versioned snapshot of the current project state
   */
  public async createSnapshot(
    projectId: string,
    summaryText: string,
    structuredContext: StructuredContextPackage
  ): Promise<ContextSnapshot> {
    const latestRes = await this.db.query<{ max_version: number }>(`
      SELECT MAX(version) as max_version FROM context_snapshots WHERE project_id = $1;
    `, [projectId]);

    const nextVersion = (latestRes.rows[0]?.max_version || 0) + 1;
    const id = `snap-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    const insertSql = `
      INSERT INTO context_snapshots (
        id, project_id, version, summary_text, structured_context, created_by_type, created_at
      ) VALUES ($1, $2, $3, $4, $5, 'system', $6)
      RETURNING *;
    `;

    const res = await this.db.query(insertSql, [
      id,
      projectId,
      nextVersion,
      summaryText,
      JSON.stringify(structuredContext),
      now
    ]);

    const snapshot = this.mapRowToSnapshot(res.rows[0]);

    await this.eventService.recordEvent({
      projectId,
      eventType: 'snapshot_created',
      actorType: 'system',
      actorCategory: 'application_action',
      summary: `Created versioned context snapshot (v${snapshot.version})`,
      details: { snapshotId: snapshot.id, version: snapshot.version }
    });

    if (this.docService) {
      await this.docService.queueRevision(projectId);
    }

    return snapshot;
  }

  /**
   * Get the latest context snapshot for a project
   */
  public async getLatestSnapshot(projectId: string): Promise<ContextSnapshot | null> {
    const res = await this.db.query(`
      SELECT * FROM context_snapshots 
      WHERE project_id = $1 
      ORDER BY version DESC 
      LIMIT 1;
    `, [projectId]);

    return res.rows.length > 0 ? this.mapRowToSnapshot(res.rows[0]) : null;
  }

  /**
   * Prepare a new context handoff package for a target assistant
   */
  public async prepareHandoff(data: {
    projectId: string;
    targetAssistantId: string;
    sourceAssistantId?: string;
    taskId?: string;
    purpose: string;
    customPrompt?: string;
  }): Promise<Handoff> {
    const contextPackage = await this.assembleContextPackage(data.projectId, data.taskId);

    let prompt = data.customPrompt;
    if (!prompt) {
      prompt = this.buildDeterministicPrompt(contextPackage, data.purpose);
    }

    const id = `hand-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    return await this.db.withTransaction(async (client?: any) => {
      const runner = client || this.db;
      const sql = `
        INSERT INTO handoffs (
          id, project_id, task_id, source_assistant_id, target_assistant_id, status, purpose, context_package, prepared_prompt, created_at
        ) VALUES ($1, $2, $3, $4, $5, 'ready', $6, $7, $8, $9)
        RETURNING *;
      `;

      const res = await runner.query(sql, [
        id,
        data.projectId,
        data.taskId || null,
        data.sourceAssistantId || null,
        data.targetAssistantId,
        data.purpose,
        JSON.stringify(contextPackage),
        prompt,
        now
      ]);

      const handoff = this.mapRowToHandoff(res.rows[0]);

      await this.eventService.recordEvent({
        projectId: data.projectId,
        eventType: 'handoff_prepared',
        actorType: 'user',
        actorCategory: 'user_action',
        assistantId: data.targetAssistantId,
        taskId: data.taskId,
        summary: `Prepared context handoff for purpose: "${handoff.purpose}"`,
        details: { handoffId: handoff.id, targetAssistantId: data.targetAssistantId }
      }, client);

      if (this.docService) {
        await this.docService.queueRevision(data.projectId);
      }

      return handoff;
    });
  }

  /**
   * User approves the handoff (optionally editing the prompt text)
   */
  public async approveHandoff(handoffId: string, editedPrompt?: string): Promise<Handoff> {
    const now = new Date().toISOString();

    return await this.db.withTransaction(async (client?: any) => {
      const runner = client || this.db;
      const updateSql = `
        UPDATE handoffs 
        SET status = 'approved',
            prepared_prompt = COALESCE($1, prepared_prompt),
            approved_at = '${now}'
        WHERE id = $2
        RETURNING *;
      `;

      const res = await runner.query(updateSql, [editedPrompt || null, handoffId]);
      if (res.rows.length === 0) {
        throw new Error(`Handoff with id ${handoffId} not found.`);
      }

      const handoff = this.mapRowToHandoff(res.rows[0]);

      await this.eventService.recordEvent({
        projectId: handoff.projectId,
        eventType: 'handoff_approved',
        actorType: 'user',
        actorCategory: 'approved_decision',
        assistantId: handoff.targetAssistantId,
        taskId: handoff.taskId,
        summary: `Approved context handoff for target assistant`,
        details: { handoffId: handoff.id }
      }, client);

      if (this.docService) {
        await this.docService.queueRevision(handoff.projectId);
      }

      return handoff;
    });
  }

  /**
   * Get all handoffs for a project
   */
  public async getHandoffs(projectId: string): Promise<Handoff[]> {
    const res = await this.db.query(`
      SELECT * FROM handoffs 
      WHERE project_id = $1 
      ORDER BY created_at DESC;
    `, [projectId]);

    return res.rows.map(r => this.mapRowToHandoff(r));
  }

  /**
   * Deterministic prompt generator
   */
  private buildDeterministicPrompt(pkg: StructuredContextPackage, purpose: string): string {
    const lines: string[] = [
      `# Project Context: ${pkg.project.name}`,
      `Goal: ${pkg.project.goal}`,
      `Purpose of this handoff: ${purpose}`,
      ''
    ];

    if (pkg.current_task) {
      lines.push(`## Active Task: ${pkg.current_task.title}`);
      lines.push(`Status: ${pkg.current_task.status} | Priority: ${pkg.current_task.priority}`);
      lines.push('');
    }

    if (pkg.approved_decisions.length > 0) {
      lines.push('## Established Decisions:');
      for (const d of pkg.approved_decisions) {
        lines.push(`- **${d.title}**: ${d.description}${d.rationale ? ` (Rationale: ${d.rationale})` : ''}`);
      }
      lines.push('');
    }

    if (pkg.constraints.length > 0) {
      lines.push('## Project Constraints:');
      for (const c of pkg.constraints) {
        lines.push(`- ${c}`);
      }
      lines.push('');
    }

    if (pkg.open_questions.length > 0) {
      lines.push('## Open Questions:');
      for (const q of pkg.open_questions) {
        lines.push(`- ${q}`);
      }
      lines.push('');
    }

    lines.push(`## Recommended Next Step:\n${pkg.next_action}`);
    return lines.join('\n');
  }

  private mapRowToSnapshot(row: any): ContextSnapshot {
    return {
      id: row.id,
      projectId: row.project_id,
      version: row.version,
      summaryText: row.summary_text,
      structuredContext: typeof row.structured_context === 'string'
        ? JSON.parse(row.structured_context)
        : row.structured_context || {},
      createdAt: row.created_at,
      createdByType: row.created_by_type,
      sourceEventId: row.source_event_id
    };
  }

  private mapRowToHandoff(row: any): Handoff {
    return {
      id: row.id,
      projectId: row.project_id,
      taskId: row.task_id,
      sourceAssistantId: row.source_assistant_id,
      targetAssistantId: row.target_assistant_id,
      status: row.status as HandoffStatus,
      purpose: row.purpose,
      contextPackage: typeof row.context_package === 'string'
        ? JSON.parse(row.context_package)
        : row.context_package || {},
      preparedPrompt: row.prepared_prompt,
      createdAt: row.created_at,
      approvedAt: row.approved_at || null,
      completedAt: row.completed_at || null
    };
  }
}
