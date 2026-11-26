import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { MonitoringSchedulerService } from '../src/main/services/monitoringSchedulerService';
import { EvaluationMetricsService } from '../src/main/services/evaluationMetricsService';
import { DocumentationService } from '../src/main/services/documentationService';
import { EventService } from '../src/main/services/eventService';

describe('Phase 4: Monitoring, Scheduling & Evaluation Metrics', () => {
  let db: SqliteDatabase;
  let eventService: EventService;
  let docService: DocumentationService;
  let monitoringService: MonitoringSchedulerService;
  let evalService: EvaluationMetricsService;
  const testProjectId = 'proj-monitoring-test';

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();

    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    docService = new DocumentationService(db);
    eventService = new EventService(db);
    monitoringService = new MonitoringSchedulerService(db, eventService, docService);
    evalService = new EvaluationMetricsService(db);

    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES ($1, 'Monitoring Test Project', $2, $2);
    `, [testProjectId, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  it('creates and manages a bounded scheduled operation', async () => {
    const op = await monitoringService.createScheduledOperation({
      projectId: testProjectId,
      name: 'Hourly Health Check',
      operationType: 'health_check',
      intervalSeconds: 3600,
      maxIterations: 5
    });

    expect(op.id).toBeDefined();
    expect(op.name).toBe('Hourly Health Check');
    expect(op.operationType).toBe('health_check');
    expect(op.intervalSeconds).toBe(3600);
    expect(op.maxIterations).toBe(5);
    expect(op.status).toBe('active');

    // Run operation immediately
    const runRes = await monitoringService.runScheduledOperationNow(op.id);
    expect(runRes.success).toBe(true);

    // Update status to paused
    const paused = await monitoringService.updateScheduledOperationStatus(op.id, 'paused');
    expect(paused.status).toBe('paused');
  });

  it('generates an accurate workflow monitoring report with local alerts', async () => {
    const now = new Date().toISOString();
    // Insert prerequisite agent and execution to satisfy foreign keys
    await db.query(`
      INSERT INTO agents (id, project_id, name, created_at, updated_at)
      VALUES ('agent-m-1', $1, 'Monitor Agent', $2, $2);
    `, [testProjectId, now]);

    await db.query(`
      INSERT INTO agent_executions (id, project_id, agent_id, status, created_at, updated_at)
      VALUES ('exec-1', $1, 'agent-m-1', 'running', $2, $2);
    `, [testProjectId, now]);

    // Insert a pending approval
    await db.query(`
      INSERT INTO approval_requests (id, project_id, execution_id, request_type, description, status, requested_at)
      VALUES ('appr-1', $1, 'exec-1', 'code_execute', 'Run test script', 'pending', $2);
    `, [testProjectId, now]);

    // Insert a blocked task
    await db.query(`
      INSERT INTO tasks (id, project_id, title, status, created_at, updated_at)
      VALUES ('task-block-1', $1, 'Blocked by DB migration', 'blocked', $2, $2);
    `, [testProjectId, now]);

    const report = await monitoringService.getMonitoringReport(testProjectId);
    expect(report.pendingApprovalsCount).toBe(1);
    expect(report.overdueTasksCount).toBe(1);
    expect(report.alerts.length).toBeGreaterThanOrEqual(2);
    expect(report.alerts.some(a => a.type === 'approval_required')).toBe(true);
    expect(report.alerts.some(a => a.type === 'task_blocked')).toBe(true);
  });

  it('evaluates task completions accurately and prevents inflating unverified assistant claims', async () => {
    // Record an unverified LLM claim
    await evalService.recordEvaluation({
      projectId: testProjectId,
      completionType: 'claimed',
      isVerified: false,
      durationMs: 1200,
      stepsTaken: 3,
      toolFailures: 0,
      unsupportedClaimsCount: 1,
      evaluationNotes: 'Assistant stated task was completed in conversational text.'
    });

    // Record an application executed task
    await evalService.recordEvaluation({
      projectId: testProjectId,
      completionType: 'application_executed',
      isVerified: false,
      durationMs: 4500,
      stepsTaken: 5,
      toolFailures: 0,
      unsupportedClaimsCount: 0,
      evaluationNotes: 'Engine executed all planned steps.'
    });

    // Record a verified test run
    await evalService.recordEvaluation({
      projectId: testProjectId,
      completionType: 'test_verified',
      isVerified: true,
      durationMs: 3200,
      stepsTaken: 4,
      toolFailures: 0,
      unsupportedClaimsCount: 0,
      evaluationNotes: 'Vitest executed and returned exitCode 0.'
    });

    const dashboard = await evalService.getProjectPerformanceDashboard(testProjectId);
    expect(dashboard.totalExecutions).toBe(3);
    expect(dashboard.claimedCompletions).toBe(1);
    expect(dashboard.applicationExecutedCompletions).toBe(1);
    expect(dashboard.testVerifiedCompletions).toBe(1);
    // Overall verified rate must be 1 / 3 (~0.33) and NOT inflated to 100%
    expect(dashboard.overallVerifiedRate).toBeCloseTo(0.33, 2);
  });

  it('reconciles living documentation and includes Phase 4 tables and change history', async () => {
    // Create an agent and a file change record
    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO agents (id, project_id, name, role_type, assigned_provider, permission_level, created_at, updated_at)
      VALUES ('agent-doc-1', $1, 'Documentation Reviewer', 'review', 'claude', 2, $2, $2);
    `, [testProjectId, now]);

    await db.query(`
      INSERT INTO file_change_history (id, project_id, file_path, operation, before_hash, after_hash, reason, rollback_status, created_at)
      VALUES ('fc-1', $1, 'src/index.ts', 'modify', 'abc123456789', 'def987654321', 'Audit update', 'available', $2);
    `, [testProjectId, now]);

    const docContent = await docService.generateDocumentationContent();

    // Verify Phase 4 markers in living documentation
    expect(docContent).toContain('Controlled Agent Execution Engine (Phase 4)');
    expect(docContent).toContain('Tool Integration Framework (Phase 4)');
    expect(docContent).toContain('Phase 4 Configured Agents & Executions');
    expect(docContent).toContain('Documentation Reviewer');
    expect(docContent).toContain('Phase 4 Controlled File Modifications & Rollback');
    expect(docContent).toContain('src/index.ts');
    expect(docContent).toContain('v4.0.0 (Phase 4)');
  });
});
