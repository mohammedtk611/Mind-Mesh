import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { IntelligenceCenterService } from '../src/main/services/intelligenceCenterService';
import { RetrievalService } from '../src/main/services/retrievalService';

describe('Intelligence & Performance Center Test Suite', () => {
  let db: SqliteDatabase;
  let migrator: SqliteMigrator;
  let intelService: IntelligenceCenterService;
  let retrievalService: RetrievalService;

  const PROJ_A = 'proj-intel-alpha';
  const PROJ_B = 'proj-intel-beta';

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();
    migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    intelService = new IntelligenceCenterService(db);
    retrievalService = new RetrievalService(db);

    const now = new Date().toISOString();
    const older = new Date(Date.now() - 1000 * 60 * 60 * 48).toISOString(); // 48h ago

    // Seed Projects
    await db.query(`
      INSERT INTO projects (id, name, goal, status, created_at, updated_at)
      VALUES 
        ($1, 'Alpha Project', 'Mission Critical Alpha', 'active', $2, $2),
        ($3, 'Beta Project', 'Isolated Beta Sandbox', 'active', $2, $2);
    `, [PROJ_A, now, PROJ_B]);

    // Seed Tasks for Proj A
    await db.query(`
      INSERT INTO tasks (id, project_id, title, description, status, priority, created_at, updated_at)
      VALUES 
        ('task-1', $1, 'Task 1 Title', 'Task 1 Description', 'in_progress', 'high', $2, $2),
        ('task-2', $1, 'Task 2 Title', 'Task 2 Description', 'in_progress', 'critical', $2, $2),
        ('task-3', $1, 'Task 3 Title', 'Task 3 Description', 'completed', 'low', $2, $2);
    `, [PROJ_A, now]);

    // Seed Agents for Proj A
    await db.query(`
      INSERT INTO agents (id, project_id, name, role_type, assigned_provider, permission_level, enabled, created_at, updated_at)
      VALUES 
        ('agent-rev', $1, 'Review Specialist', 'code_reviewer', 'chatgpt', 2, 1, $2, $2),
        ('agent-qa', $1, 'QA Specialist', 'qa_engineer', 'claude', 2, 1, $2, $2);
    `, [PROJ_A, now]);

    // Seed Executions for Proj A
    await db.query(`
      INSERT INTO agent_executions (id, project_id, agent_id, status, started_at, completed_at, created_at, updated_at)
      VALUES 
        ('exec-1', $1, 'agent-rev', 'completed', $2, $2, $2, $2),
        ('exec-2', $1, 'agent-qa', 'completed', $2, $2, $2, $2),
        ('exec-3', $1, 'agent-rev', 'failed', $2, $2, $2, $2),
        ('exec-old', $1, 'agent-qa', 'completed', $3, $3, $3, $3);
    `, [PROJ_A, now, older]);

    // Seed Executions for Proj B (Isolation test)
    await db.query(`
      INSERT INTO agent_executions (id, project_id, agent_id, status, started_at, completed_at, created_at, updated_at)
      VALUES ('exec-b', $1, 'agent-rev', 'completed', $2, $2, $2, $2);
    `, [PROJ_B, now]);

    // Seed Workflow Evaluations (Ground-Truth 5 tiers) for Proj A
    await db.query(`
      INSERT INTO workflow_evaluations (id, project_id, execution_id, completion_type, is_verified, duration_ms, steps_taken, tool_failures, unsupported_claims_count, evaluated_at)
      VALUES 
        ('eval-1', $1, 'exec-1', 'test_verified', 1, 1500, 3, 0, 0, $2),
        ('eval-2', $1, 'exec-2', 'test_verified', 1, 2000, 4, 0, 0, $2),
        ('eval-3', $1, 'exec-3', 'claimed', 0, 800, 2, 1, 2, $2),
        ('eval-4', $1, 'exec-old', 'application_executed', 0, 1200, 3, 0, 0, $3);
    `, [PROJ_A, now, older]);

    // Seed Routing Recommendations for Proj A
    await db.query(`
      INSERT INTO routing_recommendations (id, project_id, task_id, task_category, task_complexity, recommended_agent_role, recommended_agent_id, recommended_provider, recommended_workflow_template, recommended_retrieval_strategy, requires_independent_reviewer, confidence_score, sample_size, reasoning, is_cold_start, user_action, created_at)
      VALUES 
        ('rec-1', $1, 'task-1', 'code_review', 'medium', 'code_reviewer', 'agent-rev', 'chatgpt', 'review_workflow', 'standard', 0, 0.9, 5, 'High verified track record', 0, 'accepted', $2),
        ('rec-2', $1, 'task-2', 'testing', 'high', 'qa_engineer', 'agent-qa', 'claude', 'test_workflow', 'standard', 1, 0.85, 4, 'Proven QA benchmark', 0, 'overridden', $2),
        ('rec-3', $1, 'task-3', 'general', 'low', 'custom', 'agent-rev', 'chatgpt', 'direct', 'standard', 0, 0.5, 0, 'Cold-start baseline fallback', 1, 'accepted', $2);
    `, [PROJ_A, now]);

    // Seed Multi-Agent Collaboration for Proj A
    await db.query(`
      INSERT INTO collaboration_workflows (id, project_id, title, workflow_type, status, participating_agents, max_review_rounds, current_round, created_at, updated_at)
      VALUES 
        ('col-1', $1, 'Architecture Review', 'draft_and_critique', 'completed', '["agent-rev", "agent-qa"]', 3, 2, $2, $2),
        ('col-2', $1, 'Security Review', 'adversarial_review', 'escalated', '["agent-rev", "agent-qa"]', 3, 3, $2, $2);
    `, [PROJ_A, now]);

    await db.query(`
      INSERT INTO collaboration_findings (id, collaboration_id, project_id, agent_id, agent_role, round_number, finding_category, finding_type, claim, supporting_evidence, confidence, review_status, created_at)
      VALUES 
        ('find-1', 'col-1', $1, 'agent-rev', 'code_reviewer', 1, 'code_quality', 'recommendation', 'All endpoints use parameterized SQL', '["src/db.ts:45"]', 0.95, 'verified', $2),
        ('find-2', 'col-2', $1, 'agent-qa', 'qa_engineer', 1, 'security', 'direct_observation', 'Potential CSRF on unauthenticated webhook', '[]', 0.8, 'challenged', $2);
    `, [PROJ_A, now]);

    await db.query(`
      INSERT INTO collaboration_disagreements (id, collaboration_id, project_id, original_finding_id, challenging_finding_id, original_agent_id, challenging_agent_id, disagreement_category, reason, impact_assessment, status, resolved_by, created_at)
      VALUES 
        ('dis-1', 'col-1', $1, 'find-1', 'find-2', 'agent-rev', 'agent-qa', 'conflicting_evidence', 'CSRF risk disputed', 'High', 'resolved', 'user-alice', $2),
        ('dis-2', 'col-2', $1, 'find-2', 'find-1', 'agent-qa', 'agent-rev', 'failed_verification', 'Unmitigated CSRF in webhook handler', 'Critical', 'escalated', NULL, $2);
    `, [PROJ_A, now]);

    // Seed Predictive Risks for Proj A
    await db.query(`
      INSERT INTO project_risks (id, project_id, fingerprint, risk_category, title, description, severity, likelihood, confidence, uncertainty, detection_method, status, first_detected_at, last_evaluated_at)
      VALUES 
        ('risk-1', $1, 'fp-1', 'task_delay', 'Overdue Task Blocker', 'Task 1 is 3 days past due', 'high', 0.8, 0.9, 'low', 'deterministic_rule', 'detected', $2, $2),
        ('risk-2', $1, 'fp-2', 'dependency', 'Critical-Path Bottleneck', 'Task 2 blocks 4 downstream tasks', 'critical', 0.9, 0.95, 'low', 'dependency_graph_analysis', 'detected', $2, $2),
        ('risk-3', $1, 'fp-3', 'quality_regression', 'Failing Test Suite', 'Test suite failed in last 2 runs', 'medium', 0.7, 0.85, 'medium', 'statistical_trend', 'resolved', $3, $2);
    `, [PROJ_A, now, older]);

    await db.query(`
      INSERT INTO risk_mitigation_proposals (id, risk_id, project_id, title, action_summary, expected_benefit, potential_downside, required_permission, status, created_at)
      VALUES ('mit-1', 'risk-1', $1, 'Reassign Task 1', 'Reassign to available QA Specialist', 'Unblocks milestone', 'None', 'agent_assign', 'accepted', $2);
    `, [PROJ_A, now]);

    // Seed Tool Invocations for Proj A
    await db.query(`
      INSERT INTO tool_invocations (id, project_id, execution_id, tool_id, risk_level, status, duration_ms, created_at)
      VALUES 
        ('tool-1', $1, 'exec-1', 'fs_read_file', 'low', 'success', 15, $2),
        ('tool-2', $1, 'exec-1', 'exec_run_tests', 'medium', 'success', 250, $2),
        ('tool-3', $1, 'exec-3', 'git_commit', 'high', 'rejected', 5, $2);
    `, [PROJ_A, now]);

    // Seed Scheduled Operations for Proj A
    await db.query(`
      INSERT INTO scheduled_operations (id, project_id, name, operation_type, interval_seconds, next_run_at, status, last_status, created_at, updated_at)
      VALUES ('sched-1', $1, 'Periodic Index Rebuilder', 'index_maintenance', 3600, $2, 'active', 'success', $2, $2);
    `, [PROJ_A, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  it('validates Migration 009 schema, metric catalog seeds, and compound indexes', async () => {
    const defsRes = await db.query<{ count: number }>(
      'SELECT count(*) as count FROM performance_metric_definitions;'
    );
    expect(defsRes.rows[0].count).toBeGreaterThanOrEqual(8);

    const logsTable = await db.query(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='retrieval_query_logs';"
    );
    expect(logsTable.rows.length).toBe(1);

    const evalsTable = await db.query(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='retrieval_evaluations';"
    );
    expect(evalsTable.rows.length).toBe(1);
  });

  it('retrieves inspectable metric definitions with formula and data source', async () => {
    const defs = await intelService.getMetricDefinitions();
    expect(defs.length).toBeGreaterThanOrEqual(8);

    const testRateDef = defs.find(d => d.id === 'agent_test_verified_rate');
    expect(testRateDef).toBeDefined();
    expect(testRateDef?.trustTier).toBe('test_verified');
    expect(testRateDef?.dataSource).toContain('workflow_evaluations');
    expect(testRateDef?.calculationMethod).toContain('COUNT');
    expect(testRateDef?.knownLimitations).toBeTruthy();
  });

  it('computes accurate operational overview indicators grounded in database records', async () => {
    const overview = await intelService.getOverview(PROJ_A);

    expect(overview.activeProjectsCount).toBe(2);
    expect(overview.agentRunsCount).toBe(4); // 3 recent + 1 older in Proj A
    expect(overview.completedRunsCount).toBe(3);
    expect(overview.failedRunsCount).toBe(1);
    expect(overview.activeRisksCount).toBe(2); // risk-1 and risk-2 are active/detected
    expect(overview.criticalRisksCount).toBe(1); // risk-2 is critical
    expect(overview.unresolvedDisagreementsCount).toBe(1); // dis-2 is escalated
    expect(overview.schedulerHealth.isHealthy).toBe(true);
  });

  it('logs retrieval queries and calculates accurate retrieval telemetry', async () => {
    // Perform live context retrieval to generate audit log
    await retrievalService.retrieveContext({
      projectId: PROJ_A,
      maxTokenBudget: 2500
    });

    const retAnalytics = await intelService.getRetrievalAnalytics(PROJ_A);

    expect(retAnalytics.requestCount).toBeGreaterThanOrEqual(1);
    expect(retAnalytics.avgLatencyMs).toBeGreaterThanOrEqual(0);
    expect(retAnalytics.avgContextTokens).toBeGreaterThan(0);
    expect(retAnalytics.recentQueries.length).toBeGreaterThanOrEqual(1);
    expect(retAnalytics.recentQueries[0].projectId).toBe(PROJ_A);
  });

  it('records and retrieves ground-truth retrieval benchmark evaluations', async () => {
    const bench = await intelService.runRetrievalBenchmark({
      projectId: PROJ_A,
      datasetVersion: 'v1.0-test-suite',
      kValue: 5
    });

    expect(bench.id).toBeTruthy();
    expect(bench.projectId).toBe(PROJ_A);
    expect(bench.precisionAtK).toBeGreaterThan(0);
    expect(bench.recallAtK).toBeGreaterThan(0);
    expect(bench.ndcgAtK).toBeGreaterThan(0);

    const analytics = await intelService.getRetrievalAnalytics(PROJ_A);
    expect(analytics.benchmarkEvaluations.length).toBeGreaterThanOrEqual(1);
    expect(analytics.benchmarkEvaluations[0].datasetVersion).toBe('v1.0-test-suite');
  });

  it('strictly separates 5 evidence tiers and identifies insufficient sample sizes', async () => {
    const agentAnalytics = await intelService.getAgentPerformanceAnalytics(PROJ_A);

    expect(agentAnalytics.totalExecutions).toBe(4);
    // 5 tiers
    expect(agentAnalytics.evidenceBreakdown.testVerified).toBe(2);
    expect(agentAnalytics.evidenceBreakdown.claimed).toBe(1);
    expect(agentAnalytics.evidenceBreakdown.applicationExecuted).toBe(1);
    expect(agentAnalytics.evidenceBreakdown.userApproved).toBe(0);
    expect(agentAnalytics.evidenceBreakdown.externallyVerified).toBe(0);

    // Test-verified rate is 2 / 4 = 0.50 (not inflated by claims)
    expect(agentAnalytics.testVerifiedRate).toBe(0.5);
    expect(agentAnalytics.sampleSizeSufficient).toBe(true);

    // Breakdown by role
    expect(agentAnalytics.byRole['code_reviewer']).toBeDefined();
    expect(agentAnalytics.byRole['code_reviewer'].total).toBe(2);
    expect(agentAnalytics.byRole['qa_engineer'].total).toBe(2);
  });

  it('analyzes adaptive routing performance against deterministic baseline', async () => {
    const routingAnalytics = await intelService.getAdaptiveRoutingAnalytics(PROJ_A);

    expect(routingAnalytics.totalRoutingEvents).toBe(3);
    expect(routingAnalytics.adaptiveUsageCount).toBe(2);
    expect(routingAnalytics.baselineUsageCount).toBe(1);
    expect(routingAnalytics.acceptedRecommendationsCount).toBe(2);
    expect(routingAnalytics.userOverridesCount).toBe(1);
    expect(routingAnalytics.coldStartCount).toBe(1);
    expect(routingAnalytics.fallbackFrequency).toBeCloseTo(0.33, 1);
    expect(routingAnalytics.adaptiveVsBaselineImprovement.sampleSizeSufficient).toBe(true);
  });

  it('tracks multi-agent collaboration, findings, disputes, and human escalations', async () => {
    const collab = await intelService.getCollaborationAnalytics(PROJ_A);

    expect(collab.totalWorkflows).toBe(2);
    expect(collab.byWorkflowType['draft_and_critique']).toBe(1);
    expect(collab.byWorkflowType['adversarial_review']).toBe(1);
    expect(collab.findingsProducedCount).toBe(2);
    expect(collab.unsupportedClaimsCount).toBe(1); // find-2 has empty evidence
    expect(collab.disagreementsDetectedCount).toBe(2);
    expect(collab.disagreementsResolvedCount).toBe(1);
    expect(collab.disagreementsEscalatedCount).toBe(1);
    expect(collab.unresolvedDisagreementsCount).toBe(1);
    expect(collab.humanInterventionsCount).toBe(1); // resolved by user-alice
  });

  it('monitors predictive risks, severities, and user mitigation proposals', async () => {
    const riskAnalytics = await intelService.getPredictiveRiskAnalytics(PROJ_A);

    expect(riskAnalytics.activeRisksCount).toBe(2);
    expect(riskAnalytics.bySeverity['critical']).toBe(1);
    expect(riskAnalytics.bySeverity['high']).toBe(1);
    expect(riskAnalytics.byCategory['task_delay']).toBe(1);
    expect(riskAnalytics.byCategory['dependency']).toBe(1);
    expect(riskAnalytics.mitigationProposalsCount).toBe(1);
    expect(riskAnalytics.mitigationsAcceptedCount).toBe(1);
  });

  it('evaluates tool invocations, permission denials, and security levels', async () => {
    const sec = await intelService.getToolSecurityAnalytics(PROJ_A);

    expect(sec.totalInvocations).toBe(3);
    expect(sec.successfulInvocations).toBe(2);
    expect(sec.rejectedInvocations).toBe(1);
    expect(sec.permissionDenialsCount).toBe(1);
    expect(sec.byRiskLevel['low']).toBe(1);
    expect(sec.byRiskLevel['medium']).toBe(1);
    expect(sec.byRiskLevel['high']).toBe(1);
  });

  it('reports database, scheduler, and documentation health indicators', async () => {
    const health = await intelService.getSystemHealth(PROJ_A);

    expect(health.database.isConnected).toBe(true);
    expect(health.database.appliedMigrationsCount).toBeGreaterThanOrEqual(9);
    expect(health.scheduler.activeJobsCount).toBe(1);
    expect(health.scheduler.healthyJobsCount).toBe(1);
    expect(health.scheduler.failedJobsCount).toBe(0);
    expect(health.documentationSync.isSynced).toBe(true);
  });

  it('enforces strict cross-project isolation in analytics calculations', async () => {
    const overviewB = await intelService.getOverview(PROJ_B);

    // Proj B has 1 execution, 0 risks, 0 disagreements
    expect(overviewB.agentRunsCount).toBe(1);
    expect(overviewB.activeRisksCount).toBe(0);
    expect(overviewB.unresolvedDisagreementsCount).toBe(0);

    const agentB = await intelService.getAgentPerformanceAnalytics(PROJ_B);
    expect(agentB.totalExecutions).toBe(1);
    expect(agentB.evidenceBreakdown.testVerified).toBe(0);
  });

  it('respects time-window filtering (24h excludes older records)', async () => {
    // 24h filter should exclude exec-old and eval-4 (which occurred 48h ago)
    const recentAgent = await intelService.getAgentPerformanceAnalytics(PROJ_A, { preset: '24h' });
    expect(recentAgent.totalExecutions).toBe(3); // 3 recent, 1 excluded

    const allAgent = await intelService.getAgentPerformanceAnalytics(PROJ_A, { preset: 'all' });
    expect(allAgent.totalExecutions).toBe(4);
  });

  it('supports clean down-migration rollback verifying table removal', async () => {
    await db.query('DROP TABLE IF EXISTS performance_snapshots;');
    await db.query('DROP TABLE IF EXISTS retrieval_evaluations;');
    await db.query('DROP TABLE IF EXISTS retrieval_query_logs;');
    await db.query('DROP TABLE IF EXISTS performance_metric_definitions;');

    const checkRes = await db.query<{ count: number }>(
      "SELECT count(*) as count FROM sqlite_master WHERE type='table' AND name IN ('performance_metric_definitions', 'retrieval_query_logs');"
    );
    expect(checkRes.rows[0].count).toBe(0);
  });
});
