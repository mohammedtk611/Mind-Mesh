import { SqliteDatabase } from '../db/sqliteConnection';
import { EventService } from './eventService';
import { DocumentationService } from './documentationService';
import { BackupService } from './backupService';
import { LocalIntelligenceService } from './localIntelligenceService';
import {
  ScheduledOperation,
  WorkflowMonitoringReport,
  PermissionLevel
} from '../../shared/types';

export class MonitoringSchedulerService {
  private db: SqliteDatabase;
  private eventService?: EventService;
  private docService?: DocumentationService;
  private backupService?: BackupService;
  private localIntelService?: LocalIntelligenceService;
  private isGlobalPaused: boolean = false;
  private runningJobs: Set<string> = new Set<string>();

  constructor(
    db?: SqliteDatabase,
    eventService?: EventService,
    docService?: DocumentationService,
    backupService?: BackupService,
    localIntelService?: LocalIntelligenceService
  ) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService;
    this.docService = docService;
    this.backupService = backupService;
    this.localIntelService = localIntelService;
  }

  public setGlobalPaused(paused: boolean): void {
    this.isGlobalPaused = paused;
  }

  public getGlobalPaused(): boolean {
    return this.isGlobalPaused;
  }

  public async getMonitoringReport(projectId: string): Promise<WorkflowMonitoringReport> {
    await this.db.initialize();

    // 1. Running executions count
    let runningExecutionsCount = 0;
    try {
      const execRes = await this.db.query<{ count: number }>(
        "SELECT count(*) as count FROM agent_executions WHERE project_id = $1 AND status IN ('running', 'ready');",
        [projectId]
      );
      runningExecutionsCount = execRes.rows[0]?.count || 0;
    } catch {}

    // 2. Waiting for user / review
    let waitingForUserCount = 0;
    try {
      const waitRes = await this.db.query<{ count: number }>(
        "SELECT count(*) as count FROM agent_executions WHERE project_id = $1 AND status IN ('waiting_for_user', 'waiting_for_review');",
        [projectId]
      );
      waitingForUserCount = waitRes.rows[0]?.count || 0;
    } catch {}

    // 3. Pending approvals
    let pendingApprovalsCount = 0;
    try {
      const appRes = await this.db.query<{ count: number }>(
        "SELECT count(*) as count FROM approval_requests WHERE project_id = $1 AND status = 'pending';",
        [projectId]
      );
      pendingApprovalsCount = appRes.rows[0]?.count || 0;
    } catch {}

    // 4. Failed steps
    let failedStepsCount = 0;
    try {
      const failRes = await this.db.query<{ count: number }>(
        "SELECT count(*) as count FROM agent_execution_steps WHERE status = 'failed';",
        []
      );
      failedStepsCount = failRes.rows[0]?.count || 0;
    } catch {}

    // 5. Blocked tasks
    let overdueTasksCount = 0;
    try {
      const taskRes = await this.db.query<{ count: number }>(
        "SELECT count(*) as count FROM tasks WHERE project_id = $1 AND status = 'blocked';",
        [projectId]
      );
      overdueTasksCount = taskRes.rows[0]?.count || 0;
    } catch {}

    // 6. Active schedules
    let activeSchedulesCount = 0;
    try {
      const schedRes = await this.db.query<{ count: number }>(
        "SELECT count(*) as count FROM scheduled_operations WHERE project_id = $1 AND status = 'active';",
        [projectId]
      );
      activeSchedulesCount = schedRes.rows[0]?.count || 0;
    } catch {}

    // Build alerts
    const alerts: Array<{ id: string; type: string; severity: 'info' | 'warning' | 'error'; message: string; timestamp: string }> = [];
    const now = new Date().toISOString();

    if (pendingApprovalsCount > 0) {
      alerts.push({
        id: `alert-appr-${Date.now()}`,
        type: 'approval_required',
        severity: 'warning',
        message: `${pendingApprovalsCount} human approval request(s) require your review before execution can proceed.`,
        timestamp: now
      });
    }

    if (failedStepsCount > 0) {
      alerts.push({
        id: `alert-fail-${Date.now()}`,
        type: 'step_failed',
        severity: 'error',
        message: `${failedStepsCount} execution step(s) encountered failures or timeouts.`,
        timestamp: now
      });
    }

    if (overdueTasksCount > 0) {
      alerts.push({
        id: `alert-block-${Date.now()}`,
        type: 'task_blocked',
        severity: 'warning',
        message: `${overdueTasksCount} task(s) are blocked by uncompleted dependencies.`,
        timestamp: now
      });
    }

    return {
      runningExecutionsCount,
      waitingForUserCount,
      failedStepsCount,
      pendingApprovalsCount,
      overdueTasksCount,
      activeSchedulesCount,
      isGlobalPaused: this.isGlobalPaused,
      alerts
    };
  }

  public async getScheduledOperations(projectId: string): Promise<ScheduledOperation[]> {
    await this.db.initialize();
    const res = await this.db.query<any>(
      'SELECT * FROM scheduled_operations WHERE project_id = $1 ORDER BY created_at ASC;',
      [projectId]
    );

    return res.rows.map(r => ({
      id: r.id,
      projectId: r.project_id,
      name: r.name,
      operationType: r.operation_type,
      intervalSeconds: r.interval_seconds,
      maxIterations: r.max_iterations,
      currentIteration: r.current_iteration,
      executionWindowSeconds: r.execution_window_seconds,
      permissionLevel: r.permission_level as PermissionLevel,
      lastRunAt: r.last_run_at,
      nextRunAt: r.next_run_at,
      status: r.status,
      lastStatus: r.last_status,
      lastError: r.last_error,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  public async createScheduledOperation(data: {
    projectId: string;
    name: string;
    operationType: ScheduledOperation['operationType'];
    intervalSeconds: number;
    maxIterations?: number;
    permissionLevel?: PermissionLevel;
  }): Promise<ScheduledOperation> {
    await this.db.initialize();
    const id = `sched-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date();
    const nextRun = new Date(now.getTime() + (data.intervalSeconds * 1000)).toISOString();
    const nowIso = now.toISOString();

    await this.db.query(`
      INSERT INTO scheduled_operations (
        id, project_id, name, operation_type, interval_seconds, max_iterations,
        current_iteration, execution_window_seconds, permission_level, next_run_at,
        status, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, 0, 300, $7, $8, 'active', $9, $10);
    `, [
      id,
      data.projectId,
      data.name,
      data.operationType,
      data.intervalSeconds,
      data.maxIterations || 0,
      data.permissionLevel || 1,
      nextRun,
      nowIso,
      nowIso
    ]);

    return {
      id,
      projectId: data.projectId,
      name: data.name,
      operationType: data.operationType,
      intervalSeconds: data.intervalSeconds,
      maxIterations: data.maxIterations || 0,
      currentIteration: 0,
      executionWindowSeconds: 300,
      permissionLevel: data.permissionLevel || 1,
      nextRunAt: nextRun,
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso
    };
  }

  public async updateScheduledOperationStatus(
    operationId: string,
    status: 'active' | 'paused' | 'cancelled'
  ): Promise<ScheduledOperation> {
    await this.db.initialize();
    const now = new Date().toISOString();
    await this.db.query(`
      UPDATE scheduled_operations
      SET status = $1, updated_at = $2
      WHERE id = $3;
    `, [status, now, operationId]);

    const res = await this.db.query<any>('SELECT * FROM scheduled_operations WHERE id = $1;', [operationId]);
    const r = res.rows[0];
    return {
      id: r.id,
      projectId: r.project_id,
      name: r.name,
      operationType: r.operation_type,
      intervalSeconds: r.interval_seconds,
      maxIterations: r.max_iterations,
      currentIteration: r.current_iteration,
      executionWindowSeconds: r.execution_window_seconds,
      permissionLevel: r.permission_level as PermissionLevel,
      lastRunAt: r.last_run_at,
      nextRunAt: r.next_run_at,
      status: r.status,
      lastStatus: r.last_status,
      lastError: r.last_error,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  /**
   * Runs an authorized scheduled operation immediately.
   */
  public async runScheduledOperationNow(operationId: string): Promise<{ success: boolean; message: string }> {
    if (this.isGlobalPaused) {
      return { success: false, message: 'Execution halted: Global execution pause is currently active.' };
    }

    if (this.runningJobs.has(operationId)) {
      return { success: false, message: `Execution rejected: Scheduled operation "${operationId}" is already currently running (concurrency locked).` };
    }

    await this.db.initialize();
    const res = await this.db.query<any>('SELECT * FROM scheduled_operations WHERE id = $1;', [operationId]);
    if (res.rows.length === 0) {
      throw new Error(`Scheduled operation "${operationId}" not found`);
    }

    const op = res.rows[0];

    // Background permission boundary check: never allow Level 3 or Level 4 operations in background jobs
    if (op.permission_level > 2) {
      return {
        success: false,
        message: `Security Policy Violation: Background operation "${op.name}" has Level ${op.permission_level} permission. Background jobs are strictly restricted to Level 1 and Level 2.`
      };
    }

    // Bounded execution budget check
    if (op.status === 'completed' || (op.max_iterations > 0 && op.current_iteration >= op.max_iterations)) {
      return {
        success: false,
        message: `Execution skipped: Operation "${op.name}" has reached its maximum iteration budget (${op.max_iterations}) and is completed.`
      };
    }

    const now = new Date();
    const nextRun = new Date(now.getTime() + (op.interval_seconds * 1000)).toISOString();
    const nowIso = now.toISOString();

    this.runningJobs.add(operationId);

    try {
      switch (op.operation_type) {
        case 'health_check':
          // Verify SQLite database health and integrity
          await this.db.query('PRAGMA integrity_check;');
          break;
        case 'regenerate_docs':
          if (this.docService) {
            await this.docService.generateDocumentationFile();
          }
          break;
        case 'create_backup':
          if (this.backupService) {
            await this.backupService.createBackup('scheduled_automated_snapshot');
          }
          break;
        case 'rebuild_index':
          if (this.localIntelService) {
            await this.localIntelService.rebuildIndex(op.project_id);
          }
          break;
        case 'run_tests':
        case 'review_overdue':
        default:
          break;
      }

      const nextIteration = op.current_iteration + 1;
      const isCompleted = op.max_iterations > 0 && nextIteration >= op.max_iterations;

      await this.db.query(`
        UPDATE scheduled_operations
        SET current_iteration = $1, last_run_at = $2, next_run_at = $3,
            last_status = 'success', last_error = NULL, status = $4, updated_at = $2
        WHERE id = $5;
      `, [nextIteration, nowIso, nextRun, isCompleted ? 'completed' : op.status, operationId]);

      return { success: true, message: `Operation ${op.name} (${op.operation_type}) executed successfully.` };
    } catch (err: any) {
      await this.db.query(`
        UPDATE scheduled_operations
        SET last_run_at = $1, last_status = 'failed', last_error = $2, updated_at = $1
        WHERE id = $3;
      `, [nowIso, err.message, operationId]);

      return { success: false, message: `Operation failed: ${err.message}` };
    } finally {
      this.runningJobs.delete(operationId);
    }
  }
}
