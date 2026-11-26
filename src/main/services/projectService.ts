import { SqliteDatabase } from '../db/sqliteConnection';
import {
  DbProject,
  ProjectAssistant,
  ProjectStatus,
  ProviderId,
  PaneLayout
} from '../../shared/types';
import { PROVIDERS, DEFAULT_PROJECT_ID } from '../../shared/constants';
import { EventService } from './eventService';
import { DocumentationService } from './documentationService';
import { ProjectPurgeService, PurgeResult } from './projectPurgeService';
import fs from 'fs';
import path from 'path';

export class ProjectService {
  private db: SqliteDatabase;
  private eventService: EventService;
  private docService: DocumentationService | null;

  constructor(db?: SqliteDatabase, eventService?: EventService, docService?: DocumentationService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService || new EventService(this.db);
    this.docService = docService || null;
  }

  /**
   * Get all active (or non-archived) projects
   */
  public async getProjects(includeArchived: boolean = false): Promise<DbProject[]> {
    const where = includeArchived ? '' : "WHERE status != 'archived'";
    const res = await this.db.query(`
      SELECT * FROM projects 
      ${where}
      ORDER BY updated_at DESC;
    `);

    return res.rows.map(r => this.mapRowToProject(r));
  }

  /**
   * Get project by ID
   */
  public async getProjectById(id: string): Promise<DbProject | null> {
    const res = await this.db.query('SELECT * FROM projects WHERE id = $1;', [id]);
    return res.rows.length > 0 ? this.mapRowToProject(res.rows[0]) : null;
  }

  /**
   * Create a new project
   */
  public async createProject(data: {
    id?: string;
    name: string;
    description?: string;
    goal?: string;
    selectedProviders?: ProviderId[];
    paneLayout?: PaneLayout;
  }): Promise<DbProject> {
    if (!data.name || data.name.trim().length === 0) {
      throw new Error('Project name cannot be empty.');
    }

    const id = data.id || `proj-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const providers = data.selectedProviders || [];

    return await this.db.withTransaction(async () => {
      const sql = `
        INSERT INTO projects (
          id, name, description, goal, selected_providers, pane_layout, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING *;
      `;

      const res = await this.db.query(sql, [
        id,
        data.name.trim(),
        data.description || '',
        data.goal || '',
        JSON.stringify(providers),
        data.paneLayout || 'single',
        now,
        now
      ]);

      const project = this.mapRowToProject(res.rows[0]);

      // Initialize default assistants for this project
      for (const pId of providers) {
        const config = PROVIDERS[pId];
        if (config) {
          const asstId = `asst-${project.id}-${pId}`;
          await this.db.query(`
            INSERT INTO project_assistants (
              id, project_id, provider, display_name, selected, role, created_at, updated_at
            ) VALUES ($1, $2, $3, $4, 1, $5, $6, $7)
            ON CONFLICT (project_id, provider) DO NOTHING;
          `, [asstId, project.id, pId, config.name, config.defaultRole, now, now]);
        }
      }

      await this.eventService.recordEvent({
        projectId: project.id,
        eventType: 'project_created',
        actorType: 'user',
        actorCategory: 'user_action',
        summary: `Created project "${project.name}"`,
        details: { projectId: project.id, name: project.name }
      });

      if (this.docService) {
        await this.docService.queueRevision(project.id);
      }

      return project;
    });
  }

  /**
   * Update project details (name, goal, description, status)
   */
  public async updateProject(id: string, updates: {
    name?: string;
    description?: string;
    goal?: string;
    status?: ProjectStatus;
    selectedProviders?: ProviderId[];
    paneLayout?: PaneLayout;
  }): Promise<DbProject> {
    const now = new Date().toISOString();

    return await this.db.withTransaction(async () => {
      const fields: string[] = [`updated_at = '${now}'`];
      const values: any[] = [id];
      let idx = 2;

      if (updates.name !== undefined) {
        fields.push(`name = $${idx++}`);
        values.push(updates.name.trim());
      }
      if (updates.description !== undefined) {
        fields.push(`description = $${idx++}`);
        values.push(updates.description);
      }
      if (updates.goal !== undefined) {
        fields.push(`goal = $${idx++}`);
        values.push(updates.goal);
      }
      if (updates.status !== undefined) {
        fields.push(`status = $${idx++}`);
        values.push(updates.status);
        if (updates.status === 'archived') {
          fields.push(`archived_at = '${now}'`);
        }
      }
      if (updates.selectedProviders !== undefined) {
        fields.push(`selected_providers = $${idx++}`);
        values.push(JSON.stringify(updates.selectedProviders));
      }
      if (updates.paneLayout !== undefined) {
        fields.push(`pane_layout = $${idx++}`);
        values.push(updates.paneLayout);
      }

      const sql = `
        UPDATE projects 
        SET ${fields.join(', ')} 
        WHERE id = $1 
        RETURNING *;
      `;

      const res = await this.db.query(sql, values);
      if (res.rows.length === 0) {
        throw new Error(`Project with id ${id} not found.`);
      }

      const project = this.mapRowToProject(res.rows[0]);

      // If selectedProviders changed, sync project_assistants
      if (updates.selectedProviders) {
        for (const pId of updates.selectedProviders) {
          const config = PROVIDERS[pId];
          if (config) {
            const asstId = `asst-${project.id}-${pId}`;
            await this.db.query(`
              INSERT INTO project_assistants (
                id, project_id, provider, display_name, selected, role, created_at, updated_at
              ) VALUES ($1, $2, $3, $4, 1, $5, $6, $7)
              ON CONFLICT (project_id, provider) DO UPDATE SET selected = 1;
            `, [asstId, project.id, pId, config.name, config.defaultRole, now, now]);
          }
        }
      }

      await this.eventService.recordEvent({
        projectId: project.id,
        eventType: 'project_updated',
        actorType: 'user',
        actorCategory: 'user_action',
        summary: `Updated project "${project.name}" properties`,
        details: { updates }
      });

      if (this.docService) {
        await this.docService.queueRevision(project.id);
      }

      return project;
    });
  }

  /**
   * Archive a project
   */
  public async archiveProject(id: string): Promise<DbProject> {
    return this.updateProject(id, { status: 'archived' });
  }

  /**
   * Delete or purge a project.
   * If the project contains protected execution records, an authorized purge token is strictly required.
   */
  public async deleteProject(id: string, options?: { purgeToken?: string; operator?: string }): Promise<boolean> {
    if (options?.purgeToken) {
      const purgeService = new ProjectPurgeService(this.db);
      const res = await purgeService.executePurge(id, options.purgeToken, options.operator || 'user');
      if (res.success) {
        if (this.docService) {
          await this.docService.queueRevision(id);
        }
        return true;
      }
      return false;
    }

    // Check if project contains protected execution records
    const execRes = await this.db.query<{ count: number }>(
      'SELECT count(*) as count FROM step_execution_records WHERE project_id = $1;',
      [id]
    );
    if (Number(execRes.rows[0]?.count || 0) > 0) {
      throw new Error(
        `PURGE_AUTHORIZATION_REQUIRED: Project "${id}" contains protected execution records. Authorized project purge with a valid token is required.`
      );
    }

    const res = await this.db.query('DELETE FROM projects WHERE id = $1 RETURNING id, name;', [id]);
    if (res.rows.length > 0) {
      if (this.docService) {
        await this.docService.queueRevision(id);
      }
      return true;
    }
    return false;
  }

  /**
   * Request a single-use authorized project purge token
   */
  public async requestPurge(projectId: string, requestedBy: string, reason: string, expiresInMs?: number) {
    const purgeService = new ProjectPurgeService(this.db);
    return await purgeService.requestPurgeAuthorization({ projectId, requestedBy, reason, expiresInMs });
  }

  /**
   * Execute authorized project purge
   */
  public async purgeProject(projectId: string, rawToken: string, operator: string = 'user'): Promise<PurgeResult> {
    const purgeService = new ProjectPurgeService(this.db);
    const res = await purgeService.executePurge(projectId, rawToken, operator);
    if (res.success && this.docService) {
      await this.docService.queueRevision(projectId);
    }
    return res;
  }

  /**
   * Get all assistants for a project
   */
  public async getAssistants(projectId: string): Promise<ProjectAssistant[]> {
    const res = await this.db.query(`
      SELECT * FROM project_assistants 
      WHERE project_id = $1 
      ORDER BY created_at ASC;
    `, [projectId]);

    return res.rows.map(r => this.mapRowToAssistant(r));
  }

  /**
   * Update assistant role (e.g. Researcher, Implementer, Reviewer)
   */
  public async updateAssistantRole(assistantId: string, role: string): Promise<ProjectAssistant> {
    const now = new Date().toISOString();
    const res = await this.db.query(`
      UPDATE project_assistants 
      SET role = $1, updated_at = '${now}' 
      WHERE id = $2 
      RETURNING *;
    `, [role, assistantId]);

    if (res.rows.length === 0) {
      throw new Error(`Assistant with id ${assistantId} not found.`);
    }

    return this.mapRowToAssistant(res.rows[0]);
  }

  /**
   * Get aggregated project overview stats
   */
  public async getProjectOverview(projectId: string) {
    const project = await this.getProjectById(projectId);
    if (!project) throw new Error(`Project with id ${projectId} not found.`);

    const assistants = await this.getAssistants(projectId);

    // Active vs Blocked tasks count
    const tasksRes = await this.db.query(`
      SELECT 
        COUNT(CASE WHEN status IN ('ready', 'in_progress', 'review') THEN 1 END) as active_count,
        COUNT(CASE WHEN status = 'blocked' THEN 1 END) as blocked_count
      FROM tasks WHERE project_id = $1;
    `, [projectId]);

    // Decisions count
    const decRes = await this.db.query(`
      SELECT COUNT(*) as dec_count FROM decisions WHERE project_id = $1;
    `, [projectId]);

    // Facts count
    const factRes = await this.db.query(`
      SELECT COUNT(*) as fact_count FROM project_facts WHERE project_id = $1;
    `, [projectId]);

    // Recent decisions (limit 5)
    const recentDecRes = await this.db.query(`
      SELECT * FROM decisions WHERE project_id = $1 ORDER BY created_at DESC LIMIT 5;
    `, [projectId]);

    // Recent events (limit 10)
    const recentEventsRes = await this.db.query(`
      SELECT * FROM events WHERE project_id = $1 ORDER BY created_at DESC LIMIT 10;
    `, [projectId]);

    return {
      project,
      assistants,
      activeTaskCount: parseInt(String(tasksRes.rows[0]?.active_count || '0'), 10),
      blockedTaskCount: parseInt(String(tasksRes.rows[0]?.blocked_count || '0'), 10),
      decisionCount: parseInt(String(decRes.rows[0]?.dec_count || '0'), 10),
      factCount: parseInt(String(factRes.rows[0]?.fact_count || '0'), 10),
      recentDecisions: recentDecRes.rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        title: r.title,
        description: r.description,
        status: r.status,
        proposedByType: r.proposed_by_type,
        proposedById: r.proposed_by_id,
        rationale: r.rationale,
        evidence: typeof r.evidence === 'string' ? JSON.parse(r.evidence) : r.evidence || {},
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        approvedAt: r.approved_at || null,
        supersedesDecisionId: r.supersedes_decision_id
      })),
      recentEvents: recentEventsRes.rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        eventType: r.event_type,
        actorType: r.actor_type,
        actorCategory: r.source || 'user_action',
        actorId: r.actor_id,
        taskId: r.task_id,
        assistantId: r.assistant_id,
        summary: r.summary,
        details: typeof r.details === 'string' ? JSON.parse(r.details) : r.details || {},
        createdAt: r.created_at
      }))
    };
  }

  /**
   * Safely import projects and activities from Phase 1 local store file without destroying the file
   */
  public async importPhase1LocalData(userDataPath?: string): Promise<{ imported: boolean; message: string }> {
    const targetDir = userDataPath || path.join(process.env.APPDATA || '', 'mindmesh');
    const storeFile = path.join(targetDir, 'mindmesh_storage_v1.json');

    if (!fs.existsSync(storeFile)) {
      // Check if we need to ensure at least one default project exists in SQLite
      const existing = await this.db.query('SELECT count(*) as count FROM projects;');
      if ((existing.rows[0]?.count || 0) === 0) {
        await this.createProject({
          id: DEFAULT_PROJECT_ID,
          name: 'My First Project',
          description: 'A unified workspace for AI assistants',
          goal: 'Coordinate work across multiple assistants seamlessly',
          selectedProviders: ['chatgpt', 'claude']
        });
        return { imported: true, message: 'Initialized default project in SQLite.' };
      }
      return { imported: false, message: 'No Phase 1 local store file found to import.' };
    }

    try {
      const raw = fs.readFileSync(storeFile, 'utf-8');
      const data = JSON.parse(raw);

      if (!Array.isArray(data.projects) || data.projects.length === 0) {
        return { imported: false, message: 'Phase 1 store contained no projects.' };
      }

      let importedProjects = 0;
      await this.db.withTransaction(async () => {
        for (const p of data.projects) {
          const exists = await this.db.query('SELECT id FROM projects WHERE id = $1 OR name = $2 LIMIT 1;', [p.id, p.name]);
          if (exists.rows.length === 0) {
            const now = new Date(p.createdAt || Date.now()).toISOString();
            const updated = new Date(p.updatedAt || Date.now()).toISOString();

            await this.db.query(`
              INSERT INTO projects (
                id, name, description, goal, selected_providers, pane_layout, created_at, updated_at
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8);
            `, [
              p.id || `proj-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
              p.name,
              'Imported from Phase 1 workspace',
              'Collaborative multi-LLM workspace project',
              JSON.stringify(p.selectedProviders || []),
              p.paneLayout || 'single',
              now,
              updated
            ]);

            // Import assistants
            if (Array.isArray(p.selectedProviders)) {
              for (const pId of p.selectedProviders) {
                const config = PROVIDERS[pId as ProviderId];
                if (config) {
                  const asstId = `asst-${p.id}-${pId}`;
                  await this.db.query(`
                    INSERT INTO project_assistants (
                      id, project_id, provider, display_name, selected, role, created_at, updated_at
                    ) VALUES ($1, $2, $3, $4, 1, $5, $6, $7)
                    ON CONFLICT (project_id, provider) DO NOTHING;
                  `, [asstId, p.id, pId, config.name, config.defaultRole, now, updated]);
                }
              }
            }

            // Record import event
            const evtId = `evt-import-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
            await this.db.query(`
              INSERT INTO events (
                id, project_id, event_type, actor_type, summary, details, created_at
              ) VALUES ($1, $2, 'phase1_imported', 'system', $3, $4, $5);
            `, [
              evtId,
              p.id,
              `Imported project "${p.name}" from Phase 1 local storage`,
              JSON.stringify({ originalId: p.id }),
              now
            ]);

            importedProjects++;
          }
        }
      });

      if (this.docService) {
        await this.docService.queueRevision();
      }

      return {
        imported: true,
        message: `Successfully imported ${importedProjects} project(s) from Phase 1 store into SQLite.`
      };
    } catch (err: any) {
      return { imported: false, message: `Failed to import Phase 1 store: ${err.message}` };
    }
  }

  private mapRowToProject(row: any): DbProject {
    let providers: ProviderId[] = [];
    try {
      providers = typeof row.selected_providers === 'string'
        ? JSON.parse(row.selected_providers)
        : (row.selected_providers || []);
    } catch (_) {}

    return {
      id: row.id,
      name: row.name,
      description: row.description || '',
      goal: row.goal || '',
      status: row.status as ProjectStatus,
      selectedProviders: providers,
      paneLayout: row.pane_layout as PaneLayout,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      archivedAt: row.archived_at || null
    };
  }

  private mapRowToAssistant(row: any): ProjectAssistant {
    return {
      id: row.id,
      projectId: row.project_id,
      provider: row.provider as ProviderId,
      displayName: row.display_name,
      selected: Boolean(row.selected),
      role: row.role,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }
}
