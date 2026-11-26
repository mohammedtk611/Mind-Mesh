import { SqliteDatabase } from '../db/sqliteConnection';
import { Task, TaskStatus, TaskPriority } from '../../shared/types';
import { EventService } from './eventService';
import { DocumentationService } from './documentationService';

export class TaskService {
  private db: SqliteDatabase;
  private eventService: EventService;
  private docService: DocumentationService | null;

  constructor(db?: SqliteDatabase, eventService?: EventService, docService?: DocumentationService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService || new EventService(this.db);
    this.docService = docService || null;
  }

  /**
   * Get all tasks for a project with their dependencies and blocked state
   */
  public async getTasks(projectId: string): Promise<Task[]> {
    const tasksRes = await this.db.query(`
      SELECT 
        t.*,
        pa.display_name as assigned_assistant_name
      FROM tasks t
      LEFT JOIN project_assistants pa ON t.assigned_assistant_id = pa.id
      WHERE t.project_id = $1
      ORDER BY 
        CASE t.priority 
          WHEN 'urgent' THEN 1 
          WHEN 'high' THEN 2 
          WHEN 'medium' THEN 3 
          ELSE 4 
        END,
        t.created_at ASC;
    `, [projectId]);

    const depsRes = await this.db.query(`
      SELECT td.task_id, td.depends_on_task_id, dt.title as depends_on_title, dt.status as depends_on_status
      FROM task_dependencies td
      JOIN tasks t ON td.task_id = t.id
      JOIN tasks dt ON td.depends_on_task_id = dt.id
      WHERE t.project_id = $1;
    `, [projectId]);

    const depsMap = new Map<string, string[]>();
    const blockedByMap = new Map<string, Array<{ id: string; title: string; status: TaskStatus }>>();

    for (const row of depsRes.rows) {
      if (!depsMap.has(row.task_id)) depsMap.set(row.task_id, []);
      depsMap.get(row.task_id)!.push(row.depends_on_task_id);

      if (row.depends_on_status !== 'completed') {
        if (!blockedByMap.has(row.task_id)) blockedByMap.set(row.task_id, []);
        blockedByMap.get(row.task_id)!.push({
          id: row.depends_on_task_id,
          title: row.depends_on_title,
          status: row.depends_on_status as TaskStatus
        });
      }
    }

    return tasksRes.rows.map((row) => {
      const task = this.mapRowToTask(row);
      task.dependencies = depsMap.get(task.id) || [];
      const blockers = blockedByMap.get(task.id) || [];
      task.blockedBy = blockers;
      task.isBlocked = blockers.length > 0 && task.status !== 'completed' && task.status !== 'cancelled';
      if (task.isBlocked) {
        task.status = 'blocked';
      }
      return task;
    });
  }

  /**
   * Get all tasks that are currently blocked by incomplete dependencies
   */
  public async getBlockedTasks(projectId: string): Promise<Task[]> {
    const tasks = await this.getTasks(projectId);
    return tasks.filter((t) => t.isBlocked || t.status === 'blocked');
  }

  /**
   * Create a new task and record event atomically
   */
  public async createTask(data: {
    projectId: string;
    title: string;
    description?: string;
    priority?: TaskPriority;
    assignedAssistantId?: string | null;
    dueAt?: string | null;
    createdBy?: string;
  }): Promise<Task> {
    if (!data.title || data.title.trim().length === 0) {
      throw new Error('Task title cannot be empty.');
    }

    const id = `task-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    return await this.db.withTransaction(async (client?: any) => {
      const runner = client || this.db;
      const insertSql = `
        INSERT INTO tasks (
          id, project_id, title, description, priority, assigned_assistant_id, due_at, created_by, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        RETURNING *;
      `;
      const res = await runner.query(insertSql, [
        id,
        data.projectId,
        data.title.trim(),
        data.description || '',
        data.priority || 'medium',
        data.assignedAssistantId || null,
        data.dueAt || null,
        data.createdBy || 'user',
        now,
        now
      ]);

      const task = this.mapRowToTask(res.rows[0]);

      await this.eventService.recordEvent({
        projectId: data.projectId,
        eventType: 'task_created',
        actorType: 'user',
        actorCategory: 'user_action',
        taskId: task.id,
        assistantId: task.assignedAssistantId,
        summary: `Created task "${task.title}" with priority ${task.priority}`,
        details: { taskId: task.id, priority: task.priority, status: task.status }
      }, client);

      if (this.docService) {
        await this.docService.queueRevision(data.projectId);
      }

      return task;
    });
  }

  /**
   * Update task details or status and record status change event
   */
  public async updateTask(taskId: string, updates: Partial<{
    title: string;
    description: string;
    status: TaskStatus;
    priority: TaskPriority;
    assignedAssistantId: string | null;
    dueAt: string | null;
  }>): Promise<Task> {
    const now = new Date().toISOString();

    return await this.db.withTransaction(async (client?: any) => {
      const runner = client || this.db;
      const currentRes = await runner.query('SELECT * FROM tasks WHERE id = $1', [taskId]);
      if (currentRes.rows.length === 0) {
        throw new Error(`Task with id ${taskId} not found.`);
      }
      const current = currentRes.rows[0];

      const fields: string[] = [`updated_at = '${now}'`];
      const values: any[] = [taskId];
      let idx = 2;

      if (updates.title !== undefined) {
        fields.push(`title = $${idx++}`);
        values.push(updates.title.trim());
      }
      if (updates.description !== undefined) {
        fields.push(`description = $${idx++}`);
        values.push(updates.description);
      }
      if (updates.status !== undefined) {
        fields.push(`status = $${idx++}`);
        values.push(updates.status);

        if (updates.status === 'in_progress' && !current.started_at) {
          fields.push(`started_at = '${now}'`);
        } else if (updates.status === 'completed') {
          fields.push(`completed_at = '${now}'`);
        }
      }
      if (updates.priority !== undefined) {
        fields.push(`priority = $${idx++}`);
        values.push(updates.priority);
      }
      if (updates.assignedAssistantId !== undefined) {
        fields.push(`assigned_assistant_id = $${idx++}`);
        values.push(updates.assignedAssistantId);
      }
      if (updates.dueAt !== undefined) {
        fields.push(`due_at = $${idx++}`);
        values.push(updates.dueAt || null);
      }

      const updateSql = `
        UPDATE tasks SET ${fields.join(', ')} 
        WHERE id = $1 
        RETURNING *;
      `;
      const updateRes = await runner.query(updateSql, values);
      const updated = this.mapRowToTask(updateRes.rows[0]);

      if (updates.status !== undefined && updates.status !== current.status) {
        await this.eventService.recordEvent({
          projectId: updated.projectId,
          eventType: 'task_status_changed',
          actorType: 'user',
          actorCategory: updates.status === 'completed' ? 'verified_external_outcome' : 'user_action',
          taskId: updated.id,
          summary: `Updated task "${updated.title}" status to "${updated.status}"`,
          details: { fromStatus: current.status, toStatus: updated.status }
        }, client);
      }

      if (updates.assignedAssistantId !== undefined && updates.assignedAssistantId !== current.assigned_assistant_id) {
        await this.eventService.recordEvent({
          projectId: updated.projectId,
          eventType: 'task_assigned',
          actorType: 'user',
          actorCategory: 'user_action',
          taskId: updated.id,
          assistantId: updated.assignedAssistantId,
          summary: `Reassigned task "${updated.title}"`,
          details: { assignedAssistantId: updated.assignedAssistantId }
        }, client);
      }

      if (this.docService) {
        await this.docService.queueRevision(updated.projectId);
      }

      return updated;
    });
  }

  /**
   * Delete a task
   */
  public async deleteTask(taskId: string): Promise<boolean> {
    const res = await this.db.query('DELETE FROM tasks WHERE id = $1 RETURNING project_id, title;', [taskId]);
    if (res.rows.length > 0) {
      await this.eventService.recordEvent({
        projectId: res.rows[0].project_id,
        eventType: 'task_deleted',
        actorType: 'user',
        actorCategory: 'user_action',
        summary: `Deleted task "${res.rows[0].title}"`
      });

      if (this.docService) {
        await this.docService.queueRevision(res.rows[0].project_id);
      }
      return true;
    }
    return false;
  }

  /**
   * Add a dependency between tasks with strict validation:
   * 1. No self-dependencies
   * 2. Tasks must belong to the same project
   * 3. Cycle detection (BFS/DFS graph reachability)
   */
  public async addDependency(taskId: string, dependsOnTaskId: string): Promise<boolean> {
    if (taskId === dependsOnTaskId) {
      throw new Error('A task cannot depend on itself.');
    }

    // Verify both tasks exist and share the same project
    const tasksRes = await this.db.query(
      'SELECT id, project_id, title FROM tasks WHERE id IN ($1, $2)',
      [taskId, dependsOnTaskId]
    );

    if (tasksRes.rows.length < 2) {
      throw new Error('One or both tasks could not be found.');
    }

    const t1 = tasksRes.rows.find((r) => r.id === taskId);
    const t2 = tasksRes.rows.find((r) => r.id === dependsOnTaskId);

    if (t1.project_id !== t2.project_id) {
      throw new Error('Task dependencies cannot cross between different projects.');
    }

    const projectId = t1.project_id;

    // Cycle detection: check if dependsOnTaskId can already reach taskId
    const hasCycle = await this.detectCycle(projectId, dependsOnTaskId, taskId);
    if (hasCycle) {
      throw new Error(`Dependency cycle detected: task "${t2.title}" already depends on "${t1.title}".`);
    }

    const now = new Date().toISOString();
    await this.db.withTransaction(async (client?: any) => {
      const runner = client || this.db;
      await runner.query(`
        INSERT INTO task_dependencies (task_id, depends_on_task_id, created_at)
        VALUES ($1, $2, $3)
        ON CONFLICT (task_id, depends_on_task_id) DO NOTHING;
      `, [taskId, dependsOnTaskId, now]);

      await this.eventService.recordEvent({
        projectId,
        eventType: 'task_dependency_added',
        actorType: 'user',
        actorCategory: 'user_action',
        taskId,
        summary: `Added dependency: "${t1.title}" now depends on "${t2.title}"`,
        details: { taskId, dependsOnTaskId }
      }, client);

      if (this.docService) {
        await this.docService.queueRevision(projectId);
      }
    });

    return true;
  }

  /**
   * Remove a dependency
   */
  public async removeDependency(taskId: string, dependsOnTaskId: string): Promise<boolean> {
    const res = await this.db.query(
      'DELETE FROM task_dependencies WHERE task_id = $1 AND depends_on_task_id = $2 RETURNING task_id',
      [taskId, dependsOnTaskId]
    );
    return res.rows.length > 0;
  }

  /**
   * Cycle detection algorithm: Checks if targetTaskId is reachable from startTaskId
   */
  private async detectCycle(projectId: string, startTaskId: string, targetTaskId: string): Promise<boolean> {
    if (startTaskId === targetTaskId) return true;

    const allDepsRes = await this.db.query(`
      SELECT td.task_id, td.depends_on_task_id
      FROM task_dependencies td
      JOIN tasks t ON td.task_id = t.id
      WHERE t.project_id = $1;
    `, [projectId]);

    const adj = new Map<string, string[]>();
    for (const row of allDepsRes.rows) {
      if (!adj.has(row.task_id)) adj.set(row.task_id, []);
      adj.get(row.task_id)!.push(row.depends_on_task_id);
    }

    const visited = new Set<string>();
    const queue: string[] = [startTaskId];

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current === targetTaskId) return true;
      if (!visited.has(current)) {
        visited.add(current);
        const neighbors = adj.get(current) || [];
        for (const n of neighbors) {
          if (n === targetTaskId) return true;
          if (!visited.has(n)) queue.push(n);
        }
      }
    }

    return false;
  }

  private mapRowToTask(row: any): Task {
    return {
      id: row.id,
      projectId: row.project_id,
      title: row.title,
      description: row.description || '',
      status: row.status as TaskStatus,
      priority: row.priority as TaskPriority,
      assignedAssistantId: row.assigned_assistant_id,
      assignedAssistantName: row.assigned_assistant_name,
      createdBy: row.created_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      dueAt: row.due_at
    };
  }
}
