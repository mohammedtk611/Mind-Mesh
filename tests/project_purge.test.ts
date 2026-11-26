import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import crypto from 'crypto';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { ProjectPurgeService } from '../src/main/services/projectPurgeService';
import { ProjectService } from '../src/main/services/projectService';
import { ExecutionDispatchService } from '../src/main/services/executionDispatchService';

describe('Stage E.3.1 — Authorized Project Purge & Governance Test Suite', () => {
  let db: SqliteDatabase;
  let migrator: SqliteMigrator;
  let purgeService: ProjectPurgeService;
  let projectService: ProjectService;
  let dispatchService: ExecutionDispatchService;

  const PROJ_ID = 'proj-purge-test';
  const RUN_ID = 'run-purge-test';
  const STEP_1 = 'step-purge-1';
  const SNAP_ID = 'snap-purge-1';

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();
    migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    purgeService = new ProjectPurgeService(db);
    projectService = new ProjectService(db);
    dispatchService = new ExecutionDispatchService(db);

    const now = new Date().toISOString();

    // Seed test project, snapshot, workflow run, and steps
    await db.query(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES ($1, 'Purge Test Project', $2, $2);
    `, [PROJ_ID, now]);

    await db.query(`
      INSERT INTO context_snapshots (id, project_id, version, summary_text, structured_context, created_at)
      VALUES ($1, $2, 1, 'Summary', '{}', $3);
    `, [SNAP_ID, PROJ_ID, now]);

    await db.query(`
      INSERT INTO workflow_runs (id, project_id, name, template_type, status, created_at, updated_at)
      VALUES ($1, $2, 'Purge Test Run', 'custom', 'running', $3, $3);
    `, [RUN_ID, PROJ_ID, now]);

    await db.query(`
      INSERT INTO workflow_steps (id, workflow_run_id, step_index, name, step_type, status, created_at)
      VALUES ($1, $2, 0, 'Step 1', 'generation', 'in_progress', $3);
    `, [STEP_1, RUN_ID, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  it('generates secure purge authorization and returns raw token matching hash', async () => {
    const { authorization, rawToken } = await purgeService.requestPurgeAuthorization({
      projectId: PROJ_ID,
      requestedBy: 'compliance-officer',
      reason: 'GDPR Article 17 Right to Erasure'
    });

    expect(authorization.id).toBeDefined();
    expect(authorization.projectId).toBe(PROJ_ID);
    expect(authorization.state).toBe('authorized');
    expect(authorization.consumed).toBe(false);
    expect(rawToken).toHaveLength(64);

    const expectedHash = crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
    expect(authorization.tokenHash).toBe(expectedHash);
  });

  it('blocks direct deleteProject when project contains protected execution records', async () => {
    // Dispatch an execution attempt to place execution records in project
    await dispatchService.dispatchAttempt({
      projectId: PROJ_ID,
      workflowRunId: RUN_ID,
      workflowStepId: STEP_1,
      executionType: 'local_ollama',
      provider: 'ollama',
      modelId: 'llama3:8b',
      contextSnapshotId: SNAP_ID,
      contextContentHash: 'a'.repeat(64),
      promptContentHash: 'b'.repeat(64),
      consentHash: 'c'.repeat(64),
      promptContent: 'Prompt'
    });

    // deleteProject without token must be blocked
    await expect(
      projectService.deleteProject(PROJ_ID)
    ).rejects.toThrow(/PURGE_AUTHORIZATION_REQUIRED/);

    // Direct raw SQL DELETE on projects must be blocked by RESTRICT trigger
    await expect(
      db.query('DELETE FROM projects WHERE id = $1;', [PROJ_ID])
    ).rejects.toThrow(/FOREIGN KEY constraint failed|forbidden/i);
  });

  it('rejects invalid, revoked, and expired purge authorization tokens', async () => {
    const { authorization, rawToken } = await purgeService.requestPurgeAuthorization({
      projectId: PROJ_ID,
      requestedBy: 'admin',
      reason: 'Testing rejection'
    });

    // 1. Invalid raw token
    await expect(
      purgeService.executePurge(PROJ_ID, 'invalid-token-xyz')
    ).rejects.toThrow(/INVALID_PURGE_TOKEN/);

    // 2. Revoked token
    await purgeService.revokePurgeAuthorization(authorization.id, 'admin');
    await expect(
      purgeService.executePurge(PROJ_ID, rawToken)
    ).rejects.toThrow(/PURGE_AUTHORIZATION_REVOKED/);

    // 3. Expired token (create one with -1s expiry)
    const { rawToken: expiredToken } = await purgeService.requestPurgeAuthorization({
      projectId: PROJ_ID,
      requestedBy: 'admin',
      reason: 'Testing expiry',
      expiresInMs: -1000
    });

    await expect(
      purgeService.executePurge(PROJ_ID, expiredToken)
    ).rejects.toThrow(/PURGE_AUTHORIZATION_EXPIRED/);
  });

  it('successfully executes 14-tier reverse-topological purge, cleans hierarchy, and preserves immutable audit log', async () => {
    const now = new Date().toISOString();

    // 1. Build complex multi-tier hierarchy:
    // Artifact
    await db.query(`
      INSERT INTO artifacts (id, project_id, name, artifact_type, content_text, metadata, created_at)
      VALUES ('art-1', $1, 'deliverable.txt', 'document', 'Code output', '{}', $2);
    `, [PROJ_ID, now]);

    // Assistant response & review
    await db.query(`
      INSERT INTO assistant_responses (id, project_id, workflow_run_id, workflow_step_id, provider, raw_content, created_at)
      VALUES ('resp-1', $1, $2, $3, 'ollama', 'Response text', $4);
    `, [PROJ_ID, RUN_ID, STEP_1, now]);

    await db.query(`
      INSERT INTO reviews (id, project_id, workflow_run_id, workflow_step_id, response_id, reviewer_assistant_id, reviewer_provider, status, findings, created_at)
      VALUES ('rev-1', $1, $2, $3, 'resp-1', 'asst-rev', 'claude', 'approved', '[]', $4);
    `, [PROJ_ID, RUN_ID, STEP_1, now]);

    // Execution record, evidence, artifact binding
    const attempt = await dispatchService.dispatchAttempt({
      projectId: PROJ_ID,
      workflowRunId: RUN_ID,
      workflowStepId: STEP_1,
      executionType: 'local_ollama',
      provider: 'ollama',
      modelId: 'llama3:8b',
      contextSnapshotId: SNAP_ID,
      contextContentHash: 'a'.repeat(64),
      promptContentHash: 'b'.repeat(64),
      consentHash: 'c'.repeat(64),
      promptContent: 'Prompt'
    });

    await dispatchService.recordEvidence({
      projectId: PROJ_ID,
      workflowRunId: RUN_ID,
      workflowStepId: STEP_1,
      executionRecordId: attempt.id,
      responseId: 'resp-1',
      evidenceTier: 'application_executed',
      provenanceSummary: 'Executed locally',
      rawPayload: 'Output',
      validationPassed: true
    });

    await dispatchService.bindArtifact({
      projectId: PROJ_ID,
      workflowRunId: RUN_ID,
      workflowStepId: STEP_1,
      executionRecordId: attempt.id,
      artifactId: 'art-1'
    });

    // 2. Request authorized purge token
    const { rawToken, authorization } = await purgeService.requestPurgeAuthorization({
      projectId: PROJ_ID,
      requestedBy: 'data-protection-officer',
      reason: 'Project decommission & user deletion'
    });

    // 3. Execute authorized purge
    const result = await projectService.deleteProject(PROJ_ID, {
      purgeToken: rawToken,
      operator: 'dpo-agent'
    });
    expect(result).toBe(true);

    // 4. Verify project and all related entities are deleted
    const projCheck = await db.query('SELECT * FROM projects WHERE id = $1;', [PROJ_ID]);
    expect(projCheck.rows.length).toBe(0);

    const execCheck = await db.query('SELECT * FROM step_execution_records WHERE project_id = $1;', [PROJ_ID]);
    expect(execCheck.rows.length).toBe(0);

    const evidenceCheck = await db.query('SELECT * FROM execution_evidence_records WHERE project_id = $1;', [PROJ_ID]);
    expect(evidenceCheck.rows.length).toBe(0);

    const runCheck = await db.query('SELECT * FROM workflow_runs WHERE project_id = $1;', [PROJ_ID]);
    expect(runCheck.rows.length).toBe(0);

    // 5. Verify purge authorization survives and is completed
    const authCheck = await db.query<any>('SELECT * FROM project_purge_authorizations WHERE id = $1;', [authorization.id]);
    expect(authCheck.rows.length).toBe(1);
    expect(authCheck.rows[0].state).toBe('completed');
    expect(authCheck.rows[0].consumed).toBe(1);

    // 6. Verify immutable system audit log entry
    const auditRes = await db.query<any>('SELECT * FROM system_audit_log WHERE project_id = $1;', [PROJ_ID]);
    expect(auditRes.rows.length).toBe(1);
    expect(auditRes.rows[0].event_type).toBe('PROJECT_PURGED');
    expect(auditRes.rows[0].actor).toBe('dpo-agent');

    // 7. Verify system audit log is strictly immutable
    await expect(
      db.query("UPDATE system_audit_log SET actor = 'tampered' WHERE id = $1;", [auditRes.rows[0].id])
    ).rejects.toThrow(/system_audit_log is append-only and strictly immutable: UPDATE forbidden/);

    await expect(
      db.query('DELETE FROM system_audit_log WHERE id = $1;', [auditRes.rows[0].id])
    ).rejects.toThrow(/system_audit_log is append-only and strictly immutable: DELETE forbidden/);
  });

  it('rolls back on purge failure and writes durable failure audit in independent transaction', async () => {
    const now = new Date().toISOString();

    // Create execution attempt
    await dispatchService.dispatchAttempt({
      projectId: PROJ_ID,
      workflowRunId: RUN_ID,
      workflowStepId: STEP_1,
      executionType: 'local_ollama',
      provider: 'ollama',
      modelId: 'llama3:8b',
      contextSnapshotId: SNAP_ID,
      contextContentHash: 'a'.repeat(64),
      promptContentHash: 'b'.repeat(64),
      consentHash: 'c'.repeat(64),
      promptContent: 'Prompt'
    });

    const { rawToken, authorization } = await purgeService.requestPurgeAuthorization({
      projectId: PROJ_ID,
      requestedBy: 'test-admin',
      reason: 'Testing rollback'
    });

    // Temporarily inject a failing trigger to simulate an unexpected constraint failure during purge
    await db.query(`
      CREATE TRIGGER trg_test_fail_purge
      BEFORE DELETE ON workflow_runs
      BEGIN
        SELECT RAISE(ABORT, 'Simulated mid-purge disk or constraint failure');
      END;
    `);

    // Execute purge: must fail and rollback!
    await expect(
      purgeService.executePurge(PROJ_ID, rawToken, 'operator-1')
    ).rejects.toThrow(/Simulated mid-purge disk or constraint failure/);

    // Clean up test trigger
    await db.query('DROP TRIGGER IF EXISTS trg_test_fail_purge;');

    // 1. Verify project and execution records were rolled back and still exist intact!
    const projCheck = await db.query('SELECT * FROM projects WHERE id = $1;', [PROJ_ID]);
    expect(projCheck.rows.length).toBe(1);

    const execCheck = await db.query('SELECT * FROM step_execution_records WHERE project_id = $1;', [PROJ_ID]);
    expect(execCheck.rows.length).toBe(1);

    // 2. Verify durable failure audit was persisted outside the rolled-back transaction
    const authCheck = await db.query<any>('SELECT * FROM project_purge_authorizations WHERE id = $1;', [authorization.id]);
    expect(authCheck.rows[0].state).toBe('failed');
    expect(authCheck.rows[0].failure_reason).toContain('Simulated mid-purge');

    const auditRes = await db.query<any>('SELECT * FROM system_audit_log WHERE project_id = $1;', [PROJ_ID]);
    expect(auditRes.rows.length).toBe(1);
    expect(auditRes.rows[0].event_type).toBe('PROJECT_PURGE_FAILED');
  });
});
