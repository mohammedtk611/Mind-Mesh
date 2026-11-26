import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';

describe('SQLite Migrations & Database Engine', () => {
  let db: SqliteDatabase;
  let migrator: SqliteMigrator;

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();
    migrator = new SqliteMigrator(db);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  it('initializes in-memory SQLite and runs migrations', async () => {
    const applied = await migrator.migrateUp();
    expect(applied.length).toBeGreaterThan(0);
    expect(applied[0]).toContain('001_initial_schema');

    const status = await migrator.getStatus();
    expect(status[0].applied).toBe(true);

    const health = await db.checkHealth();
    expect(health.connected).toBe(true);
    expect(health.tablesCount).toBeGreaterThanOrEqual(10);
  });

  it('enforces foreign key constraints and cascades', async () => {
    await migrator.migrateUp();

    // Insert project
    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES ($1, $2, $3, $4);
    `, ['proj-1', 'Test Project', now, now]);

    // Insert task
    await db.query(`
      INSERT INTO tasks (id, project_id, title, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5);
    `, ['task-1', 'proj-1', 'Initial Task', now, now]);

    // Foreign key violation when inserting task for non-existent project
    await expect(db.query(`
      INSERT INTO tasks (id, project_id, title, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5);
    `, ['task-2', 'non-existent-proj', 'Invalid Task', now, now])).rejects.toThrow();

    // Cascade delete on project deletion
    await db.query('DELETE FROM projects WHERE id = $1;', ['proj-1']);
    const tasksRes = await db.query('SELECT * FROM tasks WHERE id = $1;', ['task-1']);
    expect(tasksRes.rows.length).toBe(0);
  });

  it('supports atomic transactions and rollback on failure', async () => {
    await migrator.migrateUp();
    const now = new Date().toISOString();

    await db.query(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES ($1, $2, $3, $4);
    `, ['proj-tx', 'TX Project', now, now]);

    await expect(db.withTransaction(async () => {
      await db.query(`
        INSERT INTO tasks (id, project_id, title, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5);
      `, ['task-tx-1', 'proj-tx', 'Valid Task', now, now]);

      // Deliberately trigger foreign key error
      await db.query(`
        INSERT INTO tasks (id, project_id, title, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5);
      `, ['task-tx-2', 'wrong-project-id', 'Broken Task', now, now]);
    })).rejects.toThrow();

    // Verify task-tx-1 was rolled back
    const tasksRes = await db.query('SELECT * FROM tasks WHERE id = $1;', ['task-tx-1']);
    expect(tasksRes.rows.length).toBe(0);
  });

  it('applies migrations 001 through 013 cleanly and verifies idempotency', async () => {
    const applied = await migrator.migrateUp();
    expect(applied).toContain('010_prompt_driven_planning');
    expect(applied).toContain('011_snapshot_integrity_triggers');
    expect(applied).toContain('012_phase6_execution_orchestration');
    expect(applied).toContain('013_execution_dispatch_integrity_and_governance');

    // Repeated call should be idempotent (0 newly applied)
    const secondPass = await migrator.migrateUp();
    expect(secondPass.length).toBe(0);

    const status = await migrator.getStatus();
    expect(status.length).toBe(13);
    const m10 = status.find(s => s.version === '010');
    expect(m10).toBeDefined();
    expect(m10?.applied).toBe(true);
    const m11 = status.find(s => s.version === '011');
    expect(m11).toBeDefined();
    expect(m11?.applied).toBe(true);
    const m12 = status.find(s => s.version === '012');
    expect(m12).toBeDefined();
    expect(m12?.applied).toBe(true);
    const m13 = status.find(s => s.version === '013');
    expect(m13).toBeDefined();
    expect(m13?.applied).toBe(true);
  });

  it('verifies migration 012 execution orchestration schema additions', async () => {
    await migrator.migrateUp();

    // Verify tables exist
    const tablesRes = await db.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('workflow_step_dependencies', 'execution_approval_requests');"
    );
    const tableNames = tablesRes.rows.map(r => r.name);
    expect(tableNames).toContain('workflow_step_dependencies');
    expect(tableNames).toContain('execution_approval_requests');

    // Verify added columns on workflow_runs
    const wfRunCols = await db.query<{ name: string }>("PRAGMA table_info(workflow_runs);");
    const wfRunColNames = wfRunCols.rows.map(r => r.name);
    expect(wfRunColNames).toContain('execution_plan_id');
    expect(wfRunColNames).toContain('plan_snapshot_id');
    expect(wfRunColNames).toContain('max_parallel_steps');
    expect(wfRunColNames).toContain('execution_mode');

    // Verify added columns on workflow_steps
    const wfStepCols = await db.query<{ name: string }>("PRAGMA table_info(workflow_steps);");
    const wfStepColNames = wfStepCols.rows.map(r => r.name);
    expect(wfStepColNames).toContain('planned_task_id');
    expect(wfStepColNames).toContain('title');
    expect(wfStepColNames).toContain('description');
    expect(wfStepColNames).toContain('agent_role');
    expect(wfStepColNames).toContain('model_id');
    expect(wfStepColNames).toContain('permission_level');
    expect(wfStepColNames).toContain('execution_mode');
    expect(wfStepColNames).toContain('reviewer_required');
    expect(wfStepColNames).toContain('retry_count');
    expect(wfStepColNames).toContain('error_details');

    // Verify indexes exist
    const idxRes = await db.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='index' AND (name LIKE 'idx_wf_step_deps_%' OR name LIKE 'idx_exec_approvals_%' OR name = 'uq_workflow_runs_plan_snapshot');"
    );
    const idxNames = idxRes.rows.map(r => r.name);
    expect(idxNames).toContain('idx_wf_step_deps_lookup');
    expect(idxNames).toContain('idx_wf_step_deps_run');
    expect(idxNames).toContain('idx_exec_approvals_step');
    expect(idxNames).toContain('idx_exec_approvals_status');
    expect(idxNames).toContain('uq_workflow_runs_plan_snapshot');

    // Verify triggers exist
    const trgRes = await db.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'trg_wf_step_deps_%';"
    );
    const trgNames = trgRes.rows.map(r => r.name);
    expect(trgNames).toContain('trg_wf_step_deps_cross_run_insert');
    expect(trgNames).toContain('trg_wf_step_deps_cross_run_update');
  });

  it('enforces database-level DAG constraints and idempotency via Migration 012', async () => {
    await migrator.migrateUp();
    const now = new Date().toISOString();

    await db.query(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES ('proj-m12', 'M12 Project', $1, $1);
    `, [now]);

    await db.query(`
      INSERT INTO execution_plans (id, project_id, title, prompt, status, version, created_at, updated_at)
      VALUES ('plan-m12', 'proj-m12', 'M12 Plan', 'Prompt', 'approved', 1, $1, $1);
    `, [now]);

    await db.query(`
      INSERT INTO execution_plan_snapshots (id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, created_at)
      VALUES ('snap-unique-1', 'proj-m12', 'plan-m12', 1, '{}', 'auditor', $1, $1);
    `, [now]);

    await db.query(`
      INSERT INTO execution_plan_snapshots (id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, created_at)
      VALUES ('snap-unique-2', 'proj-m12', 'plan-m12', 2, '{}', 'auditor', $1, $1);
    `, [now]);

    await db.query(`
      INSERT INTO workflow_runs (id, project_id, name, template_type, status, plan_snapshot_id, created_at, updated_at)
      VALUES ('run-m12-1', 'proj-m12', 'Run 1', 'custom', 'ready', 'snap-unique-1', $1, $1);
    `, [now]);

    // 1. Unique constraint prevents duplicate workflow_runs with same plan_snapshot_id
    await expect(db.query(`
      INSERT INTO workflow_runs (id, project_id, name, template_type, status, plan_snapshot_id, created_at, updated_at)
      VALUES ('run-m12-2', 'proj-m12', 'Run 2', 'custom', 'ready', 'snap-unique-1', $1, $1);
    `, [now])).rejects.toThrow(/UNIQUE constraint failed: workflow_runs.plan_snapshot_id/i);

    // Insert steps for run-1
    await db.query(`
      INSERT INTO workflow_steps (id, workflow_run_id, step_index, name, step_type, status, created_at)
      VALUES ('step-1', 'run-m12-1', 0, 'Step 1', 'generation', 'ready', $1);
    `, [now]);
    await db.query(`
      INSERT INTO workflow_steps (id, workflow_run_id, step_index, name, step_type, status, created_at)
      VALUES ('step-2', 'run-m12-1', 1, 'Step 2', 'generation', 'pending', $1);
    `, [now]);

    // Insert separate workflow run-2 and step-3
    await db.query(`
      INSERT INTO workflow_runs (id, project_id, name, template_type, status, plan_snapshot_id, created_at, updated_at)
      VALUES ('run-m12-other', 'proj-m12', 'Run Other', 'custom', 'ready', 'snap-unique-2', $1, $1);
    `, [now]);
    await db.query(`
      INSERT INTO workflow_steps (id, workflow_run_id, step_index, name, step_type, status, created_at)
      VALUES ('step-3', 'run-m12-other', 0, 'Step 3', 'generation', 'ready', $1);
    `, [now]);

    // 2. CHECK constraint rejects self-dependency
    await expect(db.query(`
      INSERT INTO workflow_step_dependencies (id, workflow_run_id, step_id, depends_on_step_id, created_at)
      VALUES ('dep-self', 'run-m12-1', 'step-1', 'step-1', $1);
    `, [now])).rejects.toThrow(/CHECK constraint failed: step_id != depends_on_step_id/i);

    // 3. Trigger rejects cross-workflow dependency (step-3 belongs to run-other, but workflow_run_id is run-1)
    await expect(db.query(`
      INSERT INTO workflow_step_dependencies (id, workflow_run_id, step_id, depends_on_step_id, created_at)
      VALUES ('dep-cross', 'run-m12-1', 'step-3', 'step-1', $1);
    `, [now])).rejects.toThrow(/step_id does not belong to the specified workflow_run_id/i);

    // 4. Trigger rejects cross-workflow dependency where depends_on_step belongs to another run
    await expect(db.query(`
      INSERT INTO workflow_step_dependencies (id, workflow_run_id, step_id, depends_on_step_id, created_at)
      VALUES ('dep-cross-2', 'run-m12-1', 'step-2', 'step-3', $1);
    `, [now])).rejects.toThrow(/depends_on_step_id does not belong to the specified workflow_run_id/i);

    // 5. Valid dependency succeeds
    await db.query(`
      INSERT INTO workflow_step_dependencies (id, workflow_run_id, step_id, depends_on_step_id, created_at)
      VALUES ('dep-valid', 'run-m12-1', 'step-2', 'step-1', $1);
    `, [now]);

    // 6. Duplicate dependency rejected by UNIQUE(step_id, depends_on_step_id)
    await expect(db.query(`
      INSERT INTO workflow_step_dependencies (id, workflow_run_id, step_id, depends_on_step_id, created_at)
      VALUES ('dep-dup', 'run-m12-1', 'step-2', 'step-1', $1);
    `, [now])).rejects.toThrow(/UNIQUE constraint failed/i);

    // 7. Cascade deletion cleans up steps and dependencies
    await db.query('DELETE FROM workflow_runs WHERE id = $1;', ['run-m12-1']);
    const stepsCheck = await db.query('SELECT * FROM workflow_steps WHERE workflow_run_id = $1;', ['run-m12-1']);
    expect(stepsCheck.rows.length).toBe(0);
    const depsCheck = await db.query('SELECT * FROM workflow_step_dependencies WHERE workflow_run_id = $1;', ['run-m12-1']);
    expect(depsCheck.rows.length).toBe(0);
  });

  it('verifies execution_plans and execution_plan_snapshots tables and indexes exist', async () => {
    await migrator.migrateUp();

    const tablesRes = await db.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('execution_plans', 'execution_plan_snapshots');"
    );
    expect(tablesRes.rows.map(r => r.name)).toContain('execution_plans');
    expect(tablesRes.rows.map(r => r.name)).toContain('execution_plan_snapshots');

    const indexRes = await db.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_execution_%';"
    );
    const indexNames = indexRes.rows.map(r => r.name);
    expect(indexNames).toContain('idx_execution_plans_project');
    expect(indexNames).toContain('idx_execution_plans_status');
    expect(indexNames).toContain('idx_execution_plan_snapshots_plan_ver');
    expect(indexNames).toContain('idx_execution_plan_snapshots_project');
  });

  it('enforces status CHECK constraints on execution_plans', async () => {
    await migrator.migrateUp();
    const now = new Date().toISOString();

    await db.query(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES ('proj-plan-check', 'Plan Check Project', $1, $2);
    `, [now, now]);

    // Valid statuses must succeed
    const validStatuses = ['draft', 'validated', 'approved', 'executing', 'executed', 'cancelled', 'failed'];
    for (let i = 0; i < validStatuses.length; i++) {
      const status = validStatuses[i];
      await db.query(`
        INSERT INTO execution_plans (id, project_id, title, prompt, status, version, created_at, updated_at)
        VALUES ($1, 'proj-plan-check', 'Title', 'Prompt', $2, 1, $3, $4);
      `, [`plan-status-${i}`, status, now, now]);
    }

    // Invalid status must be rejected by SQLite CHECK constraint
    await expect(db.query(`
      INSERT INTO execution_plans (id, project_id, title, prompt, status, version, created_at, updated_at)
      VALUES ('plan-invalid-status', 'proj-plan-check', 'Title', 'Prompt', 'invalid_status_xyz', 1, $1, $2);
    `, [now, now])).rejects.toThrow();
  });

  it('enforces foreign key constraints and UNIQUE(plan_id, version) on execution_plan_snapshots', async () => {
    await migrator.migrateUp();
    const now = new Date().toISOString();

    await db.query(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES ('proj-plan-fk', 'Plan FK Project', $1, $2);
    `, [now, now]);

    // Foreign key violation for non-existent project on execution_plans
    await expect(db.query(`
      INSERT INTO execution_plans (id, project_id, title, prompt, status, version, created_at, updated_at)
      VALUES ('plan-fk-err', 'non-existent-proj', 'Title', 'Prompt', 'draft', 1, $1, $2);
    `, [now, now])).rejects.toThrow();

    // Insert valid execution plan
    await db.query(`
      INSERT INTO execution_plans (id, project_id, title, prompt, status, version, created_at, updated_at)
      VALUES ('plan-valid-1', 'proj-plan-fk', 'Plan 1', 'Build auth', 'draft', 1, $1, $2);
    `, [now, now]);

    // Foreign key violation for non-existent plan on execution_plan_snapshots
    await expect(db.query(`
      INSERT INTO execution_plan_snapshots (id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, created_at)
      VALUES ('snap-fk-err', 'proj-plan-fk', 'non-existent-plan', 1, '{}', 'user', $1, $2);
    `, [now, now])).rejects.toThrow();

    // Valid snapshot version 1 succeeds
    await db.query(`
      INSERT INTO execution_plan_snapshots (id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, created_at)
      VALUES ('snap-v1', 'proj-plan-fk', 'plan-valid-1', 1, '{"version": 1}', 'user_1', $1, $2);
    `, [now, now]);

    // Duplicate version 1 on same plan must be rejected by UNIQUE(plan_id, version) constraint
    await expect(db.query(`
      INSERT INTO execution_plan_snapshots (id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, created_at)
      VALUES ('snap-v1-dup', 'proj-plan-fk', 'plan-valid-1', 1, '{"version": 1, "dup": true}', 'user_1', $1, $2);
    `, [now, now])).rejects.toThrow();

    // Snapshot version 2 succeeds
    await db.query(`
      INSERT INTO execution_plan_snapshots (id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, created_at)
      VALUES ('snap-v2', 'proj-plan-fk', 'plan-valid-1', 2, '{"version": 2}', 'user_1', $1, $2);
    `, [now, now]);

    const snaps = await db.query('SELECT version FROM execution_plan_snapshots WHERE plan_id = $1 ORDER BY version ASC;', ['plan-valid-1']);
    expect(snaps.rows.length).toBe(2);
    expect(snaps.rows[0].version).toBe(1);
    expect(snaps.rows[1].version).toBe(2);
  });

  it('protects approved snapshots against accidental plan deletion while permitting project cascade', async () => {
    await migrator.migrateUp();
    const now = new Date().toISOString();

    await db.query(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES ('proj-prot', 'Protection Project', $1, $2);
    `, [now, now]);

    // Unapproved draft plan (no snapshots) can be deleted normally
    await db.query(`
      INSERT INTO execution_plans (id, project_id, title, prompt, status, version, created_at, updated_at)
      VALUES ('plan-draft-del', 'proj-prot', 'Draft Plan', 'Prompt', 'draft', 1, $1, $2);
    `, [now, now]);
    await db.query('DELETE FROM execution_plans WHERE id = $1;', ['plan-draft-del']);
    const draftRes = await db.query('SELECT * FROM execution_plans WHERE id = $1;', ['plan-draft-del']);
    expect(draftRes.rows.length).toBe(0);

    // Approved plan with snapshot cannot be deleted directly due to ON DELETE NO ACTION protection
    await db.query(`
      INSERT INTO execution_plans (id, project_id, title, prompt, status, version, created_at, updated_at)
      VALUES ('plan-approved-prot', 'proj-prot', 'Approved Plan', 'Prompt', 'approved', 1, $1, $2);
    `, [now, now]);
    await db.query(`
      INSERT INTO execution_plan_snapshots (id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, created_at)
      VALUES ('snap-prot-1', 'proj-prot', 'plan-approved-prot', 1, '{"approved": true}', 'auditor', $1, $2);
    `, [now, now]);

    // Deleting the approved plan directly is blocked
    await expect(db.query('DELETE FROM execution_plans WHERE id = $1;', ['plan-approved-prot'])).rejects.toThrow();

    // Verify snapshot and plan are both still intact
    const planStillThere = await db.query('SELECT * FROM execution_plans WHERE id = $1;', ['plan-approved-prot']);
    expect(planStillThere.rows.length).toBe(1);
    const snapStillThere = await db.query('SELECT * FROM execution_plan_snapshots WHERE id = $1;', ['snap-prot-1']);
    expect(snapStillThere.rows.length).toBe(1);

    // Migration 011 Database Protection Tests:
    // 1. Raw SQL UPDATE on snapshot is strictly blocked by trigger
    await expect(
      db.query("UPDATE execution_plan_snapshots SET change_summary = 'tampered' WHERE id = 'snap-prot-1';")
    ).rejects.toThrow(/immutable and cannot be updated/i);

    // 2. Direct raw SQL DELETE on snapshot while project exists is strictly blocked by trigger
    await expect(
      db.query("DELETE FROM execution_plan_snapshots WHERE id = 'snap-prot-1';")
    ).rejects.toThrow(/prohibited while project exists/i);

    // 3. Project archival preserves snapshot and parent plan intact
    await db.query("UPDATE projects SET status = 'archived' WHERE id = 'proj-prot';");
    const snapAfterArchive = await db.query('SELECT * FROM execution_plan_snapshots WHERE id = $1;', ['snap-prot-1']);
    expect(snapAfterArchive.rows.length).toBe(1);

    // 4. Full project hard-deletion cascades and cleans up all project records cleanly
    await db.query('DELETE FROM projects WHERE id = $1;', ['proj-prot']);
    const planAfterProj = await db.query('SELECT * FROM execution_plans WHERE id = $1;', ['plan-approved-prot']);
    expect(planAfterProj.rows.length).toBe(0);
    const snapAfterProj = await db.query('SELECT * FROM execution_plan_snapshots WHERE id = $1;', ['snap-prot-1']);
    expect(snapAfterProj.rows.length).toBe(0);
  });

  it('verifies migration 013 execution dispatch integrity and governance schema additions', async () => {
    await migrator.migrateUp();

    // Verify all 6 tables exist
    const tablesRes = await db.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN (" +
      "'project_purge_authorizations', 'system_audit_log', 'step_retry_authorizations', " +
      "'step_execution_records', 'execution_evidence_records', 'execution_artifacts');"
    );
    const tableNames = tablesRes.rows.map(r => r.name);
    expect(tableNames).toContain('project_purge_authorizations');
    expect(tableNames).toContain('system_audit_log');
    expect(tableNames).toContain('step_retry_authorizations');
    expect(tableNames).toContain('step_execution_records');
    expect(tableNames).toContain('execution_evidence_records');
    expect(tableNames).toContain('execution_artifacts');

    // Verify indexes exist
    const idxRes = await db.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='index' AND name IN (" +
      "'uq_workflow_steps_run_step', 'uq_active_step_execution', 'uq_step_execution_attempt', " +
      "'uq_retry_auth_prior_attempt', 'uq_step_exec_retry_auth', 'uq_exec_artifacts_binding');"
    );
    const idxNames = idxRes.rows.map(r => r.name);
    expect(idxNames).toContain('uq_workflow_steps_run_step');
    expect(idxNames).toContain('uq_active_step_execution');
    expect(idxNames).toContain('uq_step_execution_attempt');
    expect(idxNames).toContain('uq_retry_auth_prior_attempt');
    expect(idxNames).toContain('uq_step_exec_retry_auth');
    expect(idxNames).toContain('uq_exec_artifacts_binding');

    // Verify key triggers exist
    const trgRes = await db.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN (" +
      "'trg_step_exec_validate_contiguous_attempts', 'trg_step_exec_validate_state_transition', " +
      "'trg_step_exec_prevent_unauthorized_retry_after_uncertainty', 'trg_step_exec_prevent_terminal_mutation', " +
      "'trg_evidence_validate_hierarchy_insert', 'trg_prevent_snapshot_delete');"
    );
    const trgNames = trgRes.rows.map(r => r.name);
    expect(trgNames).toContain('trg_step_exec_validate_contiguous_attempts');
    expect(trgNames).toContain('trg_step_exec_validate_state_transition');
    expect(trgNames).toContain('trg_step_exec_prevent_unauthorized_retry_after_uncertainty');
    expect(trgNames).toContain('trg_step_exec_prevent_terminal_mutation');
    expect(trgNames).toContain('trg_evidence_validate_hierarchy_insert');
    expect(trgNames).toContain('trg_prevent_snapshot_delete');
  });
});
