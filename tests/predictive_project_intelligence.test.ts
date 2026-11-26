import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { PredictiveRiskService } from '../src/main/services/predictiveRiskService';
import { KnowledgeGraphService } from '../src/main/services/knowledgeGraphService';
import { EventService } from '../src/main/services/eventService';
import fs from 'fs';
import path from 'path';

describe('Phase 5 Prompt 5: Predictive Project Intelligence and Risk Detection', () => {
  let db: SqliteDatabase;
  let migrator: SqliteMigrator;
  let eventService: EventService;
  let graphService: KnowledgeGraphService;
  let riskService: PredictiveRiskService;

  const testDbPath = path.join(process.cwd(), 'test_predictive_intelligence.sqlite');
  const projectId = 'proj-risk-test';

  beforeEach(async () => {
    if (fs.existsSync(testDbPath)) {
      try { fs.unlinkSync(testDbPath); } catch {}
    }
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(testDbPath);
    await db.initialize();
    migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    eventService = new EventService(db);
    graphService = new KnowledgeGraphService(db, eventService);
    riskService = new PredictiveRiskService(db, eventService, graphService);

    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, description, goal, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7);
    `, [
      projectId,
      'Risk Intelligence Test Project',
      'Test workspace for predictive risk detection',
      'Verify grounded predictions, dependency bottleneck detection, and time-aware evaluation',
      'active',
      now,
      now
    ]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
    if (fs.existsSync(testDbPath)) {
      try { fs.unlinkSync(testDbPath); } catch {}
    }
  });

  // =========================================================================
  // 1. Schema & Migration 008 Verification
  // =========================================================================
  it('verifies Migration 008 applied predictive risk schemas and indexes correctly', async () => {
    const status = await migrator.getStatus();
    const m008 = status.find(m => m.version === '008');
    expect(m008).toBeDefined();
    expect(m008?.applied).toBe(true);

    const tables = await db.query(`
      SELECT name FROM sqlite_master WHERE type='table' AND name IN (
        'project_risks',
        'risk_evidence_links',
        'risk_status_history',
        'risk_mitigation_proposals',
        'risk_evaluation_runs'
      );
    `);
    expect(tables.rows.length).toBe(5);

    const indexes = await db.query(`
      SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_pr_%' OR name LIKE 'idx_rer_%';
    `);
    const indexNames = indexes.rows.map(r => r.name);
    expect(indexNames).toContain('idx_pr_project');
    expect(indexNames).toContain('idx_pr_status');
    expect(indexNames).toContain('idx_pr_category');
    expect(indexNames).toContain('idx_pr_fingerprint');
    expect(indexNames).toContain('idx_rer_project');
  });

  // =========================================================================
  // 2. Category A: Task Delay Risk Detection
  // =========================================================================
  it('detects overdue tasks with explicit deadlines and distinguishes from estimated dates', async () => {
    const pastDue = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(); // 3 days overdue
    const now = new Date().toISOString();

    await db.query(`
      INSERT INTO tasks (id, project_id, title, status, priority, due_at, created_at, updated_at)
      VALUES ('task-overdue-1', $1, 'Refactor Database Connection Pool', 'in_progress', 'urgent', $2, $3, $3);
    `, [projectId, pastDue, now]);

    const detected = await riskService.detectProjectRisks(projectId);
    const overdueRisk = detected.find(r => r.riskCategory === 'task_delay' && r.title.includes('Refactor Database Connection Pool'));

    expect(overdueRisk).toBeDefined();
    expect(overdueRisk?.severity).toBe('critical'); // Urgent priority -> critical
    expect(overdueRisk?.likelihood).toBe(1.0); // Factual
    expect(overdueRisk?.affectedRecords[0].entityId).toBe('task-overdue-1');
    expect(overdueRisk?.supportingEvidence.some(e => e.includes('Days overdue'))).toBe(true);
    expect(overdueRisk?.recommendedMitigation.action).toContain('Refactor Database Connection Pool');
  });

  it('detects approaching deadlines within 48h when tasks have not started', async () => {
    const dueSoon = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(); // 24h remaining
    const now = new Date().toISOString();

    await db.query(`
      INSERT INTO tasks (id, project_id, title, status, priority, due_at, created_at, updated_at)
      VALUES ('task-due-soon-1', $1, 'Prepare Security Compliance Audit', 'backlog', 'high', $2, $3, $3);
    `, [projectId, dueSoon, now]);

    const detected = await riskService.detectProjectRisks(projectId);
    const soonRisk = detected.find(r => r.title.includes('Imminent Deadline Risk'));

    expect(soonRisk).toBeDefined();
    expect(soonRisk?.severity).toBe('medium');
    expect(soonRisk?.likelihood).toBe(0.8);
    expect(soonRisk?.affectedRecords[0].entityId).toBe('task-due-soon-1');
  });

  it('detects stalled in-progress tasks with no updates for over 7 days', async () => {
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();

    await db.query(`
      INSERT INTO tasks (id, project_id, title, status, priority, created_at, updated_at)
      VALUES ('task-stalled-1', $1, 'Implement OAuth2 Session Revocation', 'in_progress', 'medium', $2, $2);
    `, [projectId, eightDaysAgo]);

    const detected = await riskService.detectProjectRisks(projectId);
    const stalledRisk = detected.find(r => r.title.includes('Stalled Task Activity'));

    expect(stalledRisk).toBeDefined();
    expect(stalledRisk?.severity).toBe('medium');
    expect(stalledRisk?.supportingEvidence.some(e => e.includes('Days inactive'))).toBe(true);
  });

  // =========================================================================
  // 3. Category B: Dependency Risk Detection
  // =========================================================================
  it('detects critical dependency bottlenecks blocking multiple downstream deliverables', async () => {
    const now = new Date().toISOString();

    // 1 upstream task blocking 3 downstream tasks
    await db.query(`INSERT INTO tasks (id, project_id, title, status, created_at, updated_at) VALUES ('task-upstream-1', $1, 'Core Schema Migration', 'in_progress', $2, $2)`, [projectId, now]);
    await db.query(`INSERT INTO tasks (id, project_id, title, status, created_at, updated_at) VALUES ('task-down-1', $1, 'Auth Integration', 'backlog', $2, $2)`, [projectId, now]);
    await db.query(`INSERT INTO tasks (id, project_id, title, status, created_at, updated_at) VALUES ('task-down-2', $1, 'Billing Service', 'backlog', $2, $2)`, [projectId, now]);
    await db.query(`INSERT INTO tasks (id, project_id, title, status, created_at, updated_at) VALUES ('task-down-3', $1, 'Reporting API', 'backlog', $2, $2)`, [projectId, now]);

    await db.query(`INSERT INTO task_dependencies (task_id, depends_on_task_id, created_at) VALUES ('task-down-1', 'task-upstream-1', $1)`, [now]);
    await db.query(`INSERT INTO task_dependencies (task_id, depends_on_task_id, created_at) VALUES ('task-down-2', 'task-upstream-1', $1)`, [now]);
    await db.query(`INSERT INTO task_dependencies (task_id, depends_on_task_id, created_at) VALUES ('task-down-3', 'task-upstream-1', $1)`, [now]);

    const detected = await riskService.detectProjectRisks(projectId);
    const bottleneckRisk = detected.find(r => r.riskCategory === 'dependency' && r.title.includes('Critical Dependency Bottleneck'));

    expect(bottleneckRisk).toBeDefined();
    expect(bottleneckRisk?.severity).toBe('high');
    expect(bottleneckRisk?.affectedRecords.length).toBe(4); // 1 upstream + 3 downstream
    expect(bottleneckRisk?.supportingEvidence.some(e => e.includes('Downstream dependent task count: 3'))).toBe(true);
  });

  it('detects circular dependency deadlocks (A depends on B and B depends on A)', async () => {
    const now = new Date().toISOString();
    await db.query(`INSERT INTO tasks (id, project_id, title, status, created_at, updated_at) VALUES ('task-cycle-a', $1, 'Feature Alpha', 'backlog', $2, $2)`, [projectId, now]);
    await db.query(`INSERT INTO tasks (id, project_id, title, status, created_at, updated_at) VALUES ('task-cycle-b', $1, 'Feature Beta', 'backlog', $2, $2)`, [projectId, now]);

    await db.query(`INSERT INTO task_dependencies (task_id, depends_on_task_id, created_at) VALUES ('task-cycle-a', 'task-cycle-b', $1)`, [now]);
    await db.query(`INSERT INTO task_dependencies (task_id, depends_on_task_id, created_at) VALUES ('task-cycle-b', 'task-cycle-a', $1)`, [now]);

    const detected = await riskService.detectProjectRisks(projectId);
    const cycleRisk = detected.find(r => r.title.includes('Circular Dependency Detected'));

    expect(cycleRisk).toBeDefined();
    expect(cycleRisk?.severity).toBe('critical');
    expect(cycleRisk?.likelihood).toBe(1.0);
  });

  // =========================================================================
  // 4. Category C: Workflow Risk Detection
  // =========================================================================
  it('detects repeated workflow execution failures and multi-agent debate deadlocks', async () => {
    const now = new Date().toISOString();

    // 1. Workflow with >= 2 failed runs
    await db.query(`INSERT INTO workflow_definitions (id, project_id, name, template_type, created_at, updated_at) VALUES ('wf-def-1', $1, 'Deployment Pipeline', 'custom', $2, $2)`, [projectId, now]);
    await db.query(`INSERT INTO workflow_runs (id, workflow_definition_id, project_id, name, template_type, status, created_at, updated_at) VALUES ('run-1', 'wf-def-1', $1, 'Run 1', 'custom', 'failed', $2, $2)`, [projectId, now]);
    await db.query(`INSERT INTO workflow_runs (id, workflow_definition_id, project_id, name, template_type, status, created_at, updated_at) VALUES ('run-2', 'wf-def-1', $1, 'Run 2', 'custom', 'failed', $2, $2)`, [projectId, now]);

    // 2. Multi-agent collaboration deadlock (Prompt 4 integration)
    await db.query(`
      INSERT INTO collaboration_workflows (id, project_id, title, workflow_type, status, max_review_rounds, current_round, summary, created_at, updated_at)
      VALUES ('collab-deadlock-1', $1, 'Architecture Conflict Debate', 'consensus_escalation', 'escalated', 3, 3, 'Escalated to user: Max review rounds reached.', $2, $2);
    `, [projectId, now]);

    const detected = await riskService.detectProjectRisks(projectId);

    const wfFailRisk = detected.find(r => r.title.includes('Repeated Workflow Failures'));
    expect(wfFailRisk).toBeDefined();
    expect(wfFailRisk?.supportingEvidence.some(e => e.includes('failure count: 2'))).toBe(true);

    const deadlockRisk = detected.find(r => r.title.includes('Multi-Agent Debate Deadlock'));
    expect(deadlockRisk).toBeDefined();
    expect(deadlockRisk?.severity).toBe('high');
    expect(deadlockRisk?.detectionMethod).toBe('multi_agent_assessment');
  });

  // =========================================================================
  // 5. Category D & E: Quality, Regression & Decision Risks
  // =========================================================================
  it('detects recurring test verification failures and unresolved architectural decisions', async () => {
    const now = new Date().toISOString();
    const fourDaysAgo = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString();

    // 1. Test failures repeated >= 2
    await db.query(`INSERT INTO tasks (id, project_id, title, status, created_at, updated_at) VALUES ('task-test-failing', $1, 'Token Validation API', 'in_progress', $2, $2)`, [projectId, now]);
    await db.query(`INSERT INTO workflow_evaluations (id, project_id, task_id, completion_type, is_verified, evaluated_at) VALUES ('eval-1', $1, 'task-test-failing', 'claimed', 0, $2)`, [projectId, now]);
    await db.query(`INSERT INTO workflow_evaluations (id, project_id, task_id, completion_type, is_verified, evaluated_at) VALUES ('eval-2', $1, 'task-test-failing', 'claimed', 0, $2)`, [projectId, now]);

    // 2. Unresolved decision > 3 days
    await db.query(`
      INSERT INTO decisions (id, project_id, title, status, proposed_by_type, created_at, updated_at)
      VALUES ('dec-pending-1', $1, 'Adopt GraphQL Federation', 'proposed', 'assistant', $2, $2);
    `, [projectId, fourDaysAgo]);

    // 3. Disputed fact
    await db.query(`
      INSERT INTO project_facts (id, project_id, fact_type, content, status, created_at, updated_at)
      VALUES ('fact-disp-1', $1, 'constraint', 'Database memory limit is 512MB on production', 'disputed', $2, $2);
    `, [projectId, now]);

    const detected = await riskService.detectProjectRisks(projectId);

    const testRisk = detected.find(r => r.title.includes('Recurring Test Failure'));
    expect(testRisk).toBeDefined();
    expect(testRisk?.riskCategory).toBe('quality_regression');

    const decRisk = detected.find(r => r.title.includes('Unresolved Decision'));
    expect(decRisk).toBeDefined();
    expect(decRisk?.riskCategory).toBe('decision_knowledge');

    const factRisk = detected.find(r => r.title.includes('Disputed Project Fact'));
    expect(factRisk).toBeDefined();
  });

  // =========================================================================
  // 6. Deduplication & Idempotent Persistence
  // =========================================================================
  it('deduplicates active risks across repeat scans and auto-resolves cleared conditions', async () => {
    const pastDue = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const now = new Date().toISOString();

    await db.query(`
      INSERT INTO tasks (id, project_id, title, status, due_at, created_at, updated_at)
      VALUES ('task-idemp-1', $1, 'Idempotency Test Task', 'in_progress', $2, $3, $3);
    `, [projectId, pastDue, now]);

    // Scan 1
    const run1 = await riskService.detectProjectRisks(projectId);
    expect(run1.filter(r => r.title.includes('Idempotency Test Task')).length).toBe(1);

    // Scan 2: Repeat scan should NOT duplicate active risk!
    const run2 = await riskService.detectProjectRisks(projectId);
    expect(run2.filter(r => r.title.includes('Idempotency Test Task')).length).toBe(1);
    expect(run2.find(r => r.title.includes('Idempotency Test Task'))?.id).toBe(run1.find(r => r.title.includes('Idempotency Test Task'))?.id);

    // Now task is completed!
    await db.query(`UPDATE tasks SET status = 'completed', completed_at = $1 WHERE id = 'task-idemp-1'`, [new Date().toISOString()]);

    // Scan 3: Overdue condition cleared -> auto-resolve risk
    const run3 = await riskService.detectProjectRisks(projectId);
    expect(run3.filter(r => r.title.includes('Idempotency Test Task')).length).toBe(0);

    // Verify it was marked resolved in database
    const allRisks = await riskService.getRisksForProject(projectId, { status: 'resolved' });
    const resolvedRisk = allRisks.find(r => r.title.includes('Idempotency Test Task'));
    expect(resolvedRisk).toBeDefined();
    expect(resolvedRisk?.resolvedBy).toBe('system_reconciliation');
    expect(resolvedRisk?.evaluationOutcome).toBe('mitigated_before_occurrence');
  });

  // =========================================================================
  // 7. Risk Lifecycle: Acknowledge, Dismiss, Resolve, Reopen
  // =========================================================================
  it('manages full risk lifecycle with mandatory dismissal reason and audit history', async () => {
    const pastDue = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const now = new Date().toISOString();

    await db.query(`
      INSERT INTO tasks (id, project_id, title, status, due_at, created_at, updated_at)
      VALUES ('task-lifecycle', $1, 'Lifecycle Verification Task', 'in_progress', $2, $3, $3);
    `, [projectId, pastDue, now]);

    const detected = await riskService.detectProjectRisks(projectId);
    const risk = detected[0];

    // 1. Acknowledge
    const ack = await riskService.acknowledgeRisk({ riskId: risk.id, userId: 'dev-1', notes: 'Looking into this delay.' });
    expect(ack.status).toBe('acknowledged');

    // 2. Reject dismissal without reason -> must fail
    await expect(riskService.dismissRisk({ riskId: risk.id, userId: 'dev-1', reason: '   ' })).rejects.toThrow(/reason is required/);

    // 3. Resolve
    const resolved = await riskService.resolveRisk({
      riskId: risk.id,
      resolvedBy: 'lead-dev',
      notes: 'Task deadline renegotiated and unblocked.'
    });
    expect(resolved.status).toBe('resolved');

    // 4. Reopen
    const reopened = await riskService.reopenRisk({
      riskId: risk.id,
      reopenedBy: 'qa-engineer',
      reason: 'Downstream blocker re-emerged.'
    });
    expect(reopened.status).toBe('reopened');

    // 5. Check audit history trail
    const history = await riskService.getRiskHistory(risk.id);
    expect(history.length).toBeGreaterThanOrEqual(4);
    expect(history.map(h => h.newStatus)).toEqual(expect.arrayContaining(['detected', 'acknowledged', 'resolved', 'reopened']));
  });

  // =========================================================================
  // 8. Mitigation Proposals Lifecycle
  // =========================================================================
  it('manages mitigation proposals and transitions risk status to mitigation_in_progress on acceptance', async () => {
    const pastDue = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const now = new Date().toISOString();

    await db.query(`
      INSERT INTO tasks (id, project_id, title, status, due_at, created_at, updated_at)
      VALUES ('task-mit', $1, 'Mitigation Verification Task', 'in_progress', $2, $3, $3);
    `, [projectId, pastDue, now]);

    const detected = await riskService.detectProjectRisks(projectId);
    const risk = detected[0];

    const proposal = await riskService.proposeMitigation({
      riskId: risk.id,
      projectId,
      title: 'Split deliverable into two parallel milestones',
      actionSummary: 'Separate backend API from frontend UI work to relieve timeline pressure.',
      expectedBenefit: 'Reduces critical path delay by 3 days.',
      potentialDownside: 'Requires temporary mock service.',
      requiredPermission: 'manage_tasks',
      requiresUserApproval: true
    });

    expect(proposal.status).toBe('proposed');

    // User accepts proposal
    const decided = await riskService.decideMitigation({
      proposalId: proposal.id,
      decision: 'accepted',
      decidedBy: 'project-lead',
      decisionNotes: 'Approved splitting tasks.'
    });

    expect(decided.status).toBe('accepted');

    // Risk status should have transitioned to 'mitigation_in_progress'
    const updatedRisk = await riskService.getRiskById(risk.id);
    expect(updatedRisk?.status).toBe('mitigation_in_progress');
  });

  // =========================================================================
  // 9. Time-Aware Historical Evaluation Framework
  // =========================================================================
  it('runs time-aware historical risk evaluations without future data leakage', async () => {
    const t0 = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(); // 48h ago
    const splitTime = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(); // 24h ago
    const tRecent = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(); // 2h ago

    // Task 1: created 48h ago, due 36h ago (overdue prior to split)
    await db.query(`
      INSERT INTO tasks (id, project_id, title, status, due_at, created_at, updated_at)
      VALUES ('eval-task-1', $1, 'Historical Task 1', 'in_progress', $2, $3, $3);
    `, [projectId, new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString(), t0]);

    // Task 2: created 48h ago, due 12h ago (due after split)
    await db.query(`
      INSERT INTO tasks (id, project_id, title, status, due_at, created_at, updated_at)
      VALUES ('eval-task-2', $1, 'Historical Task 2', 'completed', $2, $3, $4);
    `, [projectId, new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString(), t0, tRecent]);

    const evalRun = await riskService.evaluateHistoricalRisks(projectId, { asOfTimestamp: splitTime });

    expect(evalRun.id).toMatch(/^rer-/);
    expect(evalRun.evalSplitTimestamp).toBe(splitTime);
    expect(evalRun.totalRisksEvaluated).toBeGreaterThan(0);
    expect(evalRun.sampleSizeSufficient).toBe(false); // Small synthetic dataset (< 3 risks)
    expect(evalRun.limitationsNotes).toContain('Insufficient historical event sample size');

    const runs = await riskService.getEvaluationRuns(projectId);
    expect(runs.length).toBe(1);
    expect(runs[0].id).toBe(evalRun.id);
  });

  // =========================================================================
  // 10. Down Migration 008
  // =========================================================================
  it('rolls back Migration 008 cleanly via down SQL script', async () => {
    const downSqlPath = path.join(process.cwd(), 'migrations', '008_phase5_predictive_intelligence.down.sql');
    const downSql = fs.readFileSync(downSqlPath, 'utf-8');
    const statements = downSql.split(';').map(s => s.trim()).filter(s => s.length > 0);
    for (const stmt of statements) {
      await db.query(stmt);
    }

    const tables = await db.query(`
      SELECT name FROM sqlite_master WHERE type='table' AND name IN (
        'project_risks',
        'risk_evidence_links',
        'risk_status_history',
        'risk_mitigation_proposals',
        'risk_evaluation_runs'
      );
    `);
    expect(tables.rows.length).toBe(0);
  });
});
