import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { PromptPlanningService } from '../src/main/services/promptPlanningService';
import { ExecutionCompilationService } from '../src/main/services/executionCompilationService';
import { EventService } from '../src/main/services/eventService';
import { registerPlanningIpcHandlers, IpcRegistrar, PlanningIpcListener } from '../src/main/ipc/planningIpcHandlers';
import { PlannedTaskProposal, PlanningIpcResult, PlanCompilationResult } from '../src/shared/types';

describe('Stage E.1.1 — Plan-to-Workflow Compilation Integrity & Hardening', () => {
  let db: SqliteDatabase;
  let eventService: EventService;
  let planningService: PromptPlanningService;
  let compilationService: ExecutionCompilationService;

  const PROJ_ID = 'proj-compile-test';
  const NOW = new Date().toISOString();

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();
    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    eventService = new EventService(db);
    planningService = new PromptPlanningService(db, undefined, undefined, undefined, eventService);
    compilationService = new ExecutionCompilationService(db, eventService);

    // Insert test project
    await db.query(`
      INSERT INTO projects (id, name, goal, status, created_at, updated_at)
      VALUES ($1, 'Execution Compilation Project', 'Compile approved plans to DAG workflows', 'active', $2, $2);
    `, [PROJ_ID, NOW]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  // Helper to insert an execution plan and optionally approve snapshots
  async function createPlan(
    planId: string,
    tasks: PlannedTaskProposal[],
    options: { approved?: boolean; status?: string; version?: number } = {}
  ) {
    const version = options.version || 1;
    const status = options.approved ? 'approved' : (options.status || 'draft');
    await db.query(`
      INSERT INTO execution_plans (
        id, project_id, title, prompt, analysis_json, tasks_json, validation_json,
        status, version, approved_version, approved_by, approved_at, created_at, updated_at
      ) VALUES ($1, $2, 'Test Plan', 'Test prompt for compilation', '{}', $3, '{}', $4, $5, $6, $7, $8, $9, $9);
    `, [
      planId,
      PROJ_ID,
      JSON.stringify(tasks),
      status,
      version,
      options.approved ? version : null,
      options.approved ? 'auditor' : null,
      options.approved ? NOW : null,
      NOW
    ]);

    if (options.approved) {
      const snapId = `snap_${planId}_v${version}`;
      const snapData = {
        id: planId,
        projectId: PROJ_ID,
        title: 'Test Plan',
        prompt: 'Test prompt for compilation',
        analysis: { objective: 'Test', taskType: 'feature_implementation', deliverables: [], constraints: [], assumptions: [], risks: [], clarificationNeeded: false },
        tasks,
        validation: { isValid: true, errors: [], warnings: [], hasCycles: false, missingDependencies: [], invalidAssignments: [], permissionViolations: [] },
        status: 'approved',
        version,
        approvedVersion: version,
        approvedBy: 'auditor',
        approvedAt: NOW,
        createdAt: NOW,
        updatedAt: NOW
      };

      await db.query(`
        INSERT INTO execution_plan_snapshots (
          id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, created_at
        ) VALUES ($1, $2, $3, $4, $5, 'auditor', $6, $6);
      `, [snapId, PROJ_ID, planId, version, JSON.stringify(snapData), NOW]);
    }
  }

  // =========================================================================
  // WORKSTREAM 1: COMPILATION IDEMPOTENCY & RECOVERY
  // =========================================================================
  describe('Workstream 1: Compilation Idempotency', () => {
    it('repeated compilation requests for the same snapshot return the identical workflow run', async () => {
      const task: PlannedTaskProposal = {
        id: 'task_idem_1',
        title: 'Idempotency Task',
        description: 'Verify idempotency',
        expectedOutput: 'Output',
        acceptanceCriteria: ['Done'],
        dependencies: [],
        requiredCapabilities: ['coding'],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'claude',
        recommendedModel: 'claude-3-7-sonnet',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      };

      await createPlan('plan_idem_1', [task], { approved: true });

      // First compilation
      const firstResult = await compilationService.compileApprovedPlan('plan_idem_1', PROJ_ID);
      expect(firstResult.workflowRunId).toBeDefined();

      // Second compilation (repeated request, e.g. after network glitch or retry)
      const secondResult = await compilationService.compileApprovedPlan('plan_idem_1', PROJ_ID);
      expect(secondResult.workflowRunId).toBe(firstResult.workflowRunId);
      expect(secondResult.snapshotId).toBe(firstResult.snapshotId);
      expect(secondResult.stepCount).toBe(firstResult.stepCount);

      // Verify database contains EXACTLY 1 workflow run and 1 workflow step
      const runsCount = await db.query<any>('SELECT COUNT(*) as cnt FROM workflow_runs WHERE plan_snapshot_id = $1;', [firstResult.snapshotId]);
      expect(runsCount.rows[0].cnt).toBe(1);

      const stepsCount = await db.query<any>('SELECT COUNT(*) as cnt FROM workflow_steps WHERE workflow_run_id = $1;', [firstResult.workflowRunId]);
      expect(stepsCount.rows[0].cnt).toBe(1);
    });

    it('concurrent compilation requests resolve safely to a single workflow run without duplicating rows', async () => {
      const task: PlannedTaskProposal = {
        id: 'task_concurrent_1',
        title: 'Concurrent Task',
        description: 'Verify concurrency safety',
        expectedOutput: 'Output',
        acceptanceCriteria: ['Done'],
        dependencies: [],
        requiredCapabilities: ['coding'],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'chatgpt',
        recommendedModel: 'gpt-4o',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      };

      await createPlan('plan_concurrent_1', [task], { approved: true });

      // Fire 5 compilation requests concurrently
      const promises = Array.from({ length: 5 }, () =>
        compilationService.compileApprovedPlan('plan_concurrent_1', PROJ_ID)
      );

      const results = await Promise.all(promises);

      // All 5 requests must resolve to the identical workflowRunId
      const targetRunId = results[0].workflowRunId;
      for (const res of results) {
        expect(res.workflowRunId).toBe(targetRunId);
      }

      // Exactly 1 workflow run in database
      const runs = await db.query<any>('SELECT id FROM workflow_runs WHERE execution_plan_id = $1;', ['plan_concurrent_1']);
      expect(runs.rows.length).toBe(1);
      expect(runs.rows[0].id).toBe(targetRunId);
    });

    it('database-enforced UNIQUE constraint on plan_snapshot_id rejects raw duplicate insertion', async () => {
      await db.query(`
        INSERT INTO execution_plans (id, project_id, title, prompt, status, version, created_at, updated_at)
        VALUES ('plan-raw-dup', $1, 'Plan Raw', 'Prompt', 'approved', 1, $2, $2);
      `, [PROJ_ID, NOW]);

      await db.query(`
        INSERT INTO execution_plan_snapshots (id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, created_at)
        VALUES ('snap-dup-db', $1, 'plan-raw-dup', 1, '{}', 'auditor', $2, $2);
      `, [PROJ_ID, NOW]);

      await db.query(`
        INSERT INTO workflow_runs (id, project_id, name, template_type, status, plan_snapshot_id, created_at, updated_at)
        VALUES ('run-raw-1', $1, 'Run 1', 'custom', 'ready', 'snap-dup-db', $2, $2);
      `, [PROJ_ID, NOW]);

      await expect(db.query(`
        INSERT INTO workflow_runs (id, project_id, name, template_type, status, plan_snapshot_id, created_at, updated_at)
        VALUES ('run-raw-2', $1, 'Run 2', 'custom', 'ready', 'snap-dup-db', $2, $2);
      `, [PROJ_ID, NOW])).rejects.toThrow(/UNIQUE constraint failed: workflow_runs.plan_snapshot_id/i);
    });
  });

  // =========================================================================
  // WORKSTREAM 2: EXACT SNAPSHOT PROVENANCE
  // =========================================================================
  describe('Workstream 2: Exact Snapshot Provenance', () => {
    it('compiles exact requested snapshot version when options.version is provided', async () => {
      const taskV1: PlannedTaskProposal = {
        id: 'task_v1',
        title: 'Task V1',
        description: 'V1',
        expectedOutput: 'Out',
        acceptanceCriteria: ['Done'],
        dependencies: [],
        requiredCapabilities: [],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'claude',
        recommendedModel: 'claude-3-7-sonnet',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      };

      const taskV2: PlannedTaskProposal = {
        id: 'task_v2',
        title: 'Task V2 Extended',
        description: 'V2',
        expectedOutput: 'Out',
        acceptanceCriteria: ['Done'],
        dependencies: [],
        requiredCapabilities: [],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'chatgpt',
        recommendedModel: 'gpt-4o',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      };

      // Create plan approved at version 1
      await createPlan('plan_multi_v', [taskV1], { approved: true, version: 1 });

      // Add snapshot for version 2
      const snapDataV2 = {
        id: 'plan_multi_v',
        projectId: PROJ_ID,
        title: 'Test Plan V2',
        prompt: 'Prompt',
        analysis: { objective: 'Test', taskType: 'feature_implementation', deliverables: [], constraints: [], assumptions: [], risks: [], clarificationNeeded: false },
        tasks: [taskV2],
        validation: { isValid: true, errors: [], warnings: [], hasCycles: false, missingDependencies: [], invalidAssignments: [], permissionViolations: [] },
        status: 'approved',
        version: 2,
        approvedVersion: 2,
        approvedBy: 'auditor',
        approvedAt: NOW,
        createdAt: NOW,
        updatedAt: NOW
      };
      await db.query(`
        INSERT INTO execution_plan_snapshots (id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, created_at)
        VALUES ('snap_plan_multi_v_v2', $1, 'plan_multi_v', 2, $2, 'auditor', $3, $3);
      `, [PROJ_ID, JSON.stringify(snapDataV2), NOW]);

      // Compile version 1 explicitly
      const resV1 = await compilationService.compileApprovedPlan('plan_multi_v', PROJ_ID, { version: 1 });
      expect(resV1.version).toBe(1);
      expect(resV1.steps[0].plannedTaskId).toBe('task_v1');

      // Compile version 2 explicitly
      const resV2 = await compilationService.compileApprovedPlan('plan_multi_v', PROJ_ID, { version: 2 });
      expect(resV2.version).toBe(2);
      expect(resV2.steps[0].plannedTaskId).toBe('task_v2');
      expect(resV2.workflowRunId).not.toBe(resV1.workflowRunId);

      // Recompiling version 1 still returns version 1 idempotently
      const resV1Again = await compilationService.compileApprovedPlan('plan_multi_v', PROJ_ID, { version: 1 });
      expect(resV1Again.workflowRunId).toBe(resV1.workflowRunId);
    });

    it('rejects compilation when requested snapshot version or snapshotId does not exist', async () => {
      const task: PlannedTaskProposal = {
        id: 'task_001',
        title: 'Task 1',
        description: 'Desc',
        expectedOutput: 'Out',
        acceptanceCriteria: ['Done'],
        dependencies: [],
        requiredCapabilities: [],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'chatgpt',
        recommendedModel: 'gpt-4o',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      };

      await createPlan('plan_prov_err', [task], { approved: true, version: 1 });

      await expect(
        compilationService.compileApprovedPlan('plan_prov_err', PROJ_ID, { version: 99 })
      ).rejects.toThrow(/Snapshot version 99 not found/i);

      await expect(
        compilationService.compileApprovedPlan('plan_prov_err', PROJ_ID, { snapshotId: 'snap_non_existent' })
      ).rejects.toThrow(/Snapshot "snap_non_existent" not found/i);
    });

    it('rejects compilation if snapshot belongs to a different project', async () => {
      const task: PlannedTaskProposal = {
        id: 'task_iso',
        title: 'Task Iso',
        description: 'Desc',
        expectedOutput: 'Out',
        acceptanceCriteria: ['Done'],
        dependencies: [],
        requiredCapabilities: [],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'chatgpt',
        recommendedModel: 'gpt-4o',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      };

      await db.query(`
        INSERT INTO projects (id, name, goal, status, created_at, updated_at)
        VALUES ('other-proj', 'Other Proj', 'Goal', 'active', $1, $1);
      `, [NOW]);

      // Create plan and snapshot in other-proj
      await db.query(`
        INSERT INTO execution_plans (
          id, project_id, title, prompt, analysis_json, tasks_json, validation_json,
          status, version, approved_version, approved_by, approved_at, created_at, updated_at
        ) VALUES ('plan_other_proj', 'other-proj', 'Other Plan', 'Prompt', '{}', $1, '{}', 'approved', 1, 1, 'auditor', $2, $2, $2);
      `, [JSON.stringify([task]), NOW]);

      await db.query(`
        INSERT INTO execution_plan_snapshots (
          id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, created_at
        ) VALUES ('snap_other_proj_v1', 'other-proj', 'plan_other_proj', 1, $1, 'auditor', $2, $2);
      `, [JSON.stringify({ tasks: [task], status: 'approved' }), NOW]);

      // Attempting to compile plan_other_proj under PROJ_ID is rejected
      await expect(
        compilationService.compileApprovedPlan('plan_other_proj', PROJ_ID, { version: 1 })
      ).rejects.toThrow(/Access denied/i);
    });
  });

  // =========================================================================
  // WORKSTREAM 3: WORKFLOW LIFECYCLE SEMANTICS
  // =========================================================================
  describe('Workstream 3: Workflow Lifecycle Semantics', () => {
    it('guarantees execution plan status remains "approved" (NOT "executing") after compilation', async () => {
      const task: PlannedTaskProposal = {
        id: 'task_lifecycle_1',
        title: 'Lifecycle Verification Task',
        description: 'Verify status semantics',
        expectedOutput: 'Output',
        acceptanceCriteria: ['Done'],
        dependencies: [],
        requiredCapabilities: [],
        suggestedAgentRole: 'planning',
        recommendedProvider: 'claude',
        recommendedModel: 'claude-3-7-sonnet',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      };

      await createPlan('plan_lifecycle_1', [task], { approved: true, version: 1 });

      const result = await compilationService.compileApprovedPlan('plan_lifecycle_1', PROJ_ID);

      // Verify execution_plans:
      // Status must remain 'approved' (compilation is not execution dispatch)
      const planRes = await db.query<any>('SELECT * FROM execution_plans WHERE id = $1;', ['plan_lifecycle_1']);
      expect(planRes.rows[0].status).toBe('approved');
      expect(planRes.rows[0].workflow_run_id).toBe(result.workflowRunId);

      // Verify workflow_runs:
      // Status is 'ready' (ready for scheduling/execution), NOT 'running'
      const runRes = await db.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [result.workflowRunId]);
      expect(runRes.rows[0].status).toBe('ready');

      // Verify steps:
      // Root task is 'ready', NOT 'in_progress'
      const stepsRes = await db.query<any>('SELECT * FROM workflow_steps WHERE workflow_run_id = $1;', [result.workflowRunId]);
      expect(stepsRes.rows[0].status).toBe('ready');
    });

    it('supersedes older unstarted workflow run when newer snapshot version is compiled', async () => {
      const taskV1: PlannedTaskProposal = {
        id: 'task_v1',
        title: 'Task V1',
        description: 'V1',
        expectedOutput: 'Out',
        acceptanceCriteria: ['Done'],
        dependencies: [],
        requiredCapabilities: [],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'claude',
        recommendedModel: 'claude-3-7-sonnet',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      };

      const taskV2: PlannedTaskProposal = {
        id: 'task_v2',
        title: 'Task V2',
        description: 'V2',
        expectedOutput: 'Out',
        acceptanceCriteria: ['Done'],
        dependencies: [],
        requiredCapabilities: [],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'claude',
        recommendedModel: 'claude-3-7-sonnet',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      };

      await createPlan('plan_supersede', [taskV1], { approved: true, version: 1 });
      const runV1 = await compilationService.compileApprovedPlan('plan_supersede', PROJ_ID, { version: 1 });

      // Add snapshot version 2 and update plan approved_version
      const snapDataV2 = {
        id: 'plan_supersede',
        projectId: PROJ_ID,
        title: 'Test Plan V2',
        prompt: 'Prompt',
        analysis: { objective: 'Test', taskType: 'feature_implementation', deliverables: [], constraints: [], assumptions: [], risks: [], clarificationNeeded: false },
        tasks: [taskV2],
        validation: { isValid: true, errors: [], warnings: [], hasCycles: false, missingDependencies: [], invalidAssignments: [], permissionViolations: [] },
        status: 'approved',
        version: 2,
        approvedVersion: 2,
        approvedBy: 'auditor',
        approvedAt: NOW,
        createdAt: NOW,
        updatedAt: NOW
      };
      await db.query(`
        INSERT INTO execution_plan_snapshots (id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, created_at)
        VALUES ('snap_supersede_v2', $1, 'plan_supersede', 2, $2, 'auditor', $3, $3);
      `, [PROJ_ID, JSON.stringify(snapDataV2), NOW]);

      await db.query("UPDATE execution_plans SET approved_version = 2, version = 2 WHERE id = 'plan_supersede';");

      // Compile version 2
      const runV2 = await compilationService.compileApprovedPlan('plan_supersede', PROJ_ID, { version: 2 });
      expect(runV2.workflowRunId).not.toBe(runV1.workflowRunId);

      // Verify unstarted runV1 was marked as cancelled/superseded
      const runV1Check = await db.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [runV1.workflowRunId]);
      expect(runV1Check.rows[0].status).toBe('cancelled');
      expect(runV1Check.rows[0].error_message).toContain('Superseded by compilation of snapshot version 2');

      // Verify runV2 is active in ready status
      const runV2Check = await db.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [runV2.workflowRunId]);
      expect(runV2Check.rows[0].status).toBe('ready');
    });
  });

  // =========================================================================
  // WORKSTREAM 4: DATABASE DAG INTEGRITY
  // =========================================================================
  describe('Workstream 4: Database DAG Integrity', () => {
    it('database CHECK constraint rejects self-dependency in workflow_step_dependencies', async () => {
      await db.query(`
        INSERT INTO workflow_runs (id, project_id, name, template_type, status, created_at, updated_at)
        VALUES ('run-dag-self', $1, 'DAG Run', 'custom', 'ready', $2, $2);
      `, [PROJ_ID, NOW]);

      await db.query(`
        INSERT INTO workflow_steps (id, workflow_run_id, step_index, name, step_type, status, created_at)
        VALUES ('step-self-1', 'run-dag-self', 0, 'Step 1', 'generation', 'ready', $1);
      `, [NOW]);

      await expect(db.query(`
        INSERT INTO workflow_step_dependencies (id, workflow_run_id, step_id, depends_on_step_id, created_at)
        VALUES ('dep-self-err', 'run-dag-self', 'step-self-1', 'step-self-1', $1);
      `, [NOW])).rejects.toThrow(/CHECK constraint failed: step_id != depends_on_step_id/i);
    });

    it('database trigger rejects cross-workflow step dependency insertion', async () => {
      // Create Workflow Run 1 with step 1
      await db.query(`
        INSERT INTO workflow_runs (id, project_id, name, template_type, status, created_at, updated_at)
        VALUES ('run-cross-1', $1, 'Run 1', 'custom', 'ready', $2, $2);
      `, [PROJ_ID, NOW]);
      await db.query(`
        INSERT INTO workflow_steps (id, workflow_run_id, step_index, name, step_type, status, created_at)
        VALUES ('step-r1-1', 'run-cross-1', 0, 'Step R1', 'generation', 'ready', $1);
      `, [NOW]);

      // Create Workflow Run 2 with step 2
      await db.query(`
        INSERT INTO workflow_runs (id, project_id, name, template_type, status, created_at, updated_at)
        VALUES ('run-cross-2', $1, 'Run 2', 'custom', 'ready', $2, $2);
      `, [PROJ_ID, NOW]);
      await db.query(`
        INSERT INTO workflow_steps (id, workflow_run_id, step_index, name, step_type, status, created_at)
        VALUES ('step-r2-1', 'run-cross-2', 0, 'Step R2', 'generation', 'ready', $1);
      `, [NOW]);

      // Attempt to link step-r2-1 as dependent of step-r1-1 under run-cross-1
      await expect(db.query(`
        INSERT INTO workflow_step_dependencies (id, workflow_run_id, step_id, depends_on_step_id, created_at)
        VALUES ('dep-invalid-cross', 'run-cross-1', 'step-r2-1', 'step-r1-1', $1);
      `, [NOW])).rejects.toThrow(/step_id does not belong to the specified workflow_run_id/i);

      // Attempt to link step-r1-1 depending on step-r2-1 under run-cross-1
      await expect(db.query(`
        INSERT INTO workflow_step_dependencies (id, workflow_run_id, step_id, depends_on_step_id, created_at)
        VALUES ('dep-invalid-cross-2', 'run-cross-1', 'step-r1-1', 'step-r2-1', $1);
      `, [NOW])).rejects.toThrow(/depends_on_step_id does not belong to the specified workflow_run_id/i);
    });

    it('cascades deletion cleanly when workflow run is deleted', async () => {
      const taskA: PlannedTaskProposal = {
        id: 'task_A',
        title: 'Task A',
        description: 'A',
        expectedOutput: 'Out',
        acceptanceCriteria: ['Done'],
        dependencies: [],
        requiredCapabilities: [],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'claude',
        recommendedModel: 'claude-3-7-sonnet',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      };
      const taskB: PlannedTaskProposal = {
        id: 'task_B',
        title: 'Task B',
        description: 'B',
        expectedOutput: 'Out',
        acceptanceCriteria: ['Done'],
        dependencies: ['task_A'],
        requiredCapabilities: [],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'claude',
        recommendedModel: 'claude-3-7-sonnet',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      };

      await createPlan('plan_cascade_del', [taskA, taskB], { approved: true });
      const compiled = await compilationService.compileApprovedPlan('plan_cascade_del', PROJ_ID);

      const runId = compiled.workflowRunId;
      const stepsBefore = await db.query('SELECT * FROM workflow_steps WHERE workflow_run_id = $1;', [runId]);
      expect(stepsBefore.rows.length).toBe(2);
      const depsBefore = await db.query('SELECT * FROM workflow_step_dependencies WHERE workflow_run_id = $1;', [runId]);
      expect(depsBefore.rows.length).toBe(1);

      // Delete the workflow run
      await db.query('DELETE FROM workflow_runs WHERE id = $1;', [runId]);

      // Steps and dependencies must cascade delete
      const stepsAfter = await db.query('SELECT * FROM workflow_steps WHERE workflow_run_id = $1;', [runId]);
      expect(stepsAfter.rows.length).toBe(0);
      const depsAfter = await db.query('SELECT * FROM workflow_step_dependencies WHERE workflow_run_id = $1;', [runId]);
      expect(depsAfter.rows.length).toBe(0);
    });
  });

  // =========================================================================
  // WORKSTREAM 5: IPC CHANNEL INTEGRATION
  // =========================================================================
  describe('Workstream 5: IPC Channel Integration', () => {
    let handlers: Map<string, PlanningIpcListener<any>>;
    let mockIpc: IpcRegistrar;

    beforeEach(() => {
      handlers = new Map();
      mockIpc = {
        handle<T = unknown>(channel: string, listener: PlanningIpcListener<T>) {
          handlers.set(channel, listener);
        }
      };

      registerPlanningIpcHandlers(mockIpc, db, planningService, compilationService);
    });

    it('successfully compiles approved plan via IPC handler and returns identical result on repeated calls', async () => {
      const task: PlannedTaskProposal = {
        id: 'task_ipc_001',
        title: 'IPC Compiled Task',
        description: 'Test compilation over IPC',
        expectedOutput: 'Compiled workflow',
        acceptanceCriteria: ['Done'],
        dependencies: [],
        requiredCapabilities: ['coding'],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'claude',
        recommendedModel: 'claude-3-7-sonnet',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      };

      await createPlan('plan_ipc_approved', [task], { approved: true });

      const handler = handlers.get('planning:compileApprovedPlan')!;
      const result1 = (await handler({} as any, 'plan_ipc_approved', PROJ_ID, {
        maxParallelSteps: 2
      })) as PlanningIpcResult<PlanCompilationResult>;

      expect(result1.ok).toBe(true);
      if (result1.ok) {
        expect(result1.data.workflowRunId).toBeDefined();
        expect(result1.data.planId).toBe('plan_ipc_approved');
        expect(result1.data.stepCount).toBe(1);
      }

      // Repeated IPC call returns exact same workflow run (idempotency over IPC)
      const result2 = (await handler({} as any, 'plan_ipc_approved', PROJ_ID)) as PlanningIpcResult<PlanCompilationResult>;
      expect(result2.ok).toBe(true);
      if (result1.ok && result2.ok) {
        expect(result2.data.workflowRunId).toBe(result1.data.workflowRunId);
      }
    });

    it('returns PLAN_NOT_APPROVED error code when attempting to compile unapproved draft via IPC', async () => {
      const task: PlannedTaskProposal = {
        id: 'task_ipc_draft',
        title: 'Unapproved Draft Task',
        description: 'Draft',
        expectedOutput: 'Out',
        acceptanceCriteria: ['Done'],
        dependencies: [],
        requiredCapabilities: [],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'chatgpt',
        recommendedModel: 'gpt-4o',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      };

      await createPlan('plan_ipc_draft', [task], { approved: false, status: 'draft' });

      const handler = handlers.get('planning:compileApprovedPlan')!;
      const result = (await handler({} as any, 'plan_ipc_draft', PROJ_ID)) as PlanningIpcResult<PlanCompilationResult>;

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('PLAN_NOT_APPROVED');
        expect(result.error.message).toContain('must be in "approved" status');
      }
    });

    it('returns SNAPSHOT_NOT_FOUND error code when requested version does not exist', async () => {
      const task: PlannedTaskProposal = {
        id: 'task_ipc_snap',
        title: 'Task Snap',
        description: 'Desc',
        expectedOutput: 'Out',
        acceptanceCriteria: ['Done'],
        dependencies: [],
        requiredCapabilities: [],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'chatgpt',
        recommendedModel: 'gpt-4o',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      };

      await createPlan('plan_ipc_snap', [task], { approved: true, version: 1 });

      const handler = handlers.get('planning:compileApprovedPlan')!;
      const result = (await handler({} as any, 'plan_ipc_snap', PROJ_ID, { version: 42 })) as PlanningIpcResult<PlanCompilationResult>;

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('SNAPSHOT_NOT_FOUND');
        expect(result.error.message).toContain('Snapshot version 42 not found');
      }
    });

    it('validates IPC input parameters strictly', async () => {
      const handler = handlers.get('planning:compileApprovedPlan')!;

      // Invalid planId
      const res1 = (await handler({} as any, '', PROJ_ID)) as PlanningIpcResult<any>;
      expect(res1.ok).toBe(false);
      if (!res1.ok) {
        expect(res1.error.code).toBe('INVALID_PAYLOAD');
        expect(res1.error.field).toBe('planId');
      }

      // Invalid projectId
      const res2 = (await handler({} as any, 'plan_123', null)) as PlanningIpcResult<any>;
      expect(res2.ok).toBe(false);
      if (!res2.ok) {
        expect(res2.error.code).toBe('INVALID_PAYLOAD');
        expect(res2.error.field).toBe('projectId');
      }

      // Invalid options format
      const res3 = (await handler({} as any, 'plan_123', PROJ_ID, 'invalid_options_string')) as PlanningIpcResult<any>;
      expect(res3.ok).toBe(false);
      if (!res3.ok) {
        expect(res3.error.code).toBe('INVALID_PAYLOAD');
        expect(res3.error.field).toBe('options');
      }

      // Invalid version option
      const res4 = (await handler({} as any, 'plan_123', PROJ_ID, { version: -1 })) as PlanningIpcResult<any>;
      expect(res4.ok).toBe(false);
      if (!res4.ok) {
        expect(res4.error.code).toBe('INVALID_PAYLOAD');
        expect(res4.error.field).toBe('options.version');
      }

      // Invalid snapshotId option
      const res5 = (await handler({} as any, 'plan_123', PROJ_ID, { snapshotId: '   ' })) as PlanningIpcResult<any>;
      expect(res5.ok).toBe(false);
      if (!res5.ok) {
        expect(res5.error.code).toBe('INVALID_PAYLOAD');
        expect(res5.error.field).toBe('options.snapshotId');
      }
    });
  });
});
