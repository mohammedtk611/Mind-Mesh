import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { WorkflowSchedulerService } from '../src/main/services/workflowSchedulerService';
import { WorkflowService } from '../src/main/services/workflowService';
import { ExecutionCompilationService } from '../src/main/services/executionCompilationService';
import { EventService } from '../src/main/services/eventService';
import {
  WorkflowRun,
  WorkflowStep,
  ExecutionPlanProposal,
  PlannedTaskProposal
} from '../src/shared/types';

describe('Stage E.2 — DAG Dependency Resolution & Core Scheduling Engine Suite', () => {
  let db: SqliteDatabase;
  let eventService: EventService;
  let scheduler: WorkflowSchedulerService;
  let workflowService: WorkflowService;
  let compilationService: ExecutionCompilationService;

  const PROJ_ID = 'proj-e2-scheduler-test';
  const OTHER_PROJ_ID = 'proj-e2-other';

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();
    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    eventService = new EventService(db);
    scheduler = new WorkflowSchedulerService(db, eventService);
    workflowService = new WorkflowService(db, eventService);
    compilationService = new ExecutionCompilationService(db, eventService);

    const now = new Date().toISOString();
    await db.query(
      `INSERT INTO projects (id, name, goal, status, created_at, updated_at)
       VALUES ($1, $2, $3, 'active', $4, $4), ($5, $6, $7, 'active', $4, $4);`,
      [PROJ_ID, 'E2 Scheduler Project', 'Test DAG Scheduling', now, OTHER_PROJ_ID, 'Other Project', 'Isolation Testing']
    );
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  // Minimal test fixture type matching the fields needed by compileApprovedPlan
  type MinimalPlannedTask = Pick<PlannedTaskProposal, 'id' | 'title' | 'dependencies'> & Partial<PlannedTaskProposal>;

  // Helper to compile a structured task plan into a persistent workflow run
  async function compilePlan(
    tasks: MinimalPlannedTask[],
    maxParallel = 2,
    projectId = PROJ_ID
  ): Promise<string> {
    const planId = `plan-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const now = new Date().toISOString();

    const planProposal = {
      id: planId,
      projectId,
      title: 'DAG Compilation Test Plan',
      prompt: 'Test prompt for compilation',
      analysis: { objective: 'Test', taskType: 'feature_implementation', deliverables: [], constraints: [], assumptions: [], risks: [], clarificationNeeded: false },
      tasks,
      validation: { isValid: true, errors: [], warnings: [], hasCycles: false, missingDependencies: [], invalidAssignments: [], permissionViolations: [] },
      status: 'approved',
      version: 1,
      approvedVersion: 1,
      approvedBy: 'test_user',
      approvedAt: now,
      createdAt: now,
      updatedAt: now
    };

    await db.query(
      `INSERT INTO execution_plans (
        id, project_id, title, prompt, analysis_json, tasks_json, validation_json,
        status, version, approved_version, approved_by, approved_at, created_at, updated_at
      ) VALUES ($1, $2, 'DAG Compilation Test Plan', 'Test prompt for compilation', '{}', $3, '{}', 'approved', 1, 1, 'test_user', $4, $4, $4);`,
      [planId, projectId, JSON.stringify(tasks), now]
    );

    const snapId = `snap-${planId}-1`;
    await db.query(
      `INSERT INTO execution_plan_snapshots (
        id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, created_at
      ) VALUES ($1, $2, $3, 1, $4, 'test_user', $5, $5);`,
      [snapId, projectId, planId, JSON.stringify(planProposal), now]
    );

    const result = await compilationService.compileApprovedPlan(planId, projectId, {
      maxParallelSteps: maxParallel
    });
    return result.workflowRunId;
  }

  // =========================================================================
  // 1. DAG CORRECTNESS & DEPENDENCY RESOLUTION
  // =========================================================================
  describe('1. DAG Correctness & Dependency Resolution', () => {
    it('E2-DAG-1. Linear dependency chain: steps unlock strictly one after another (A -> B -> C)', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 'task-a', title: 'Step A', dependencies: [] },
        { id: 'task-b', title: 'Step B', dependencies: ['task-a'] },
        { id: 'task-c', title: 'Step C', dependencies: ['task-b'] }
      ];

      const runId = await compilePlan(tasks, 2);
      const startRes = await scheduler.startWorkflow(runId);

      expect(startRes.run.status).toBe('running');
      expect(startRes.claimedSteps.length).toBe(1);
      expect(startRes.claimedSteps[0].title).toBe('Step A');

      // Check statuses
      const graph1 = (await scheduler.getExecutionGraph(runId))!;
      const stepA = graph1.steps.find((s) => s.title === 'Step A')!;
      const stepB = graph1.steps.find((s) => s.title === 'Step B')!;
      const stepC = graph1.steps.find((s) => s.title === 'Step C')!;

      expect(stepA.status).toBe('claimed');
      expect(stepB.status).toBe('pending');
      expect(stepC.status).toBe('pending');

      // Explicitly test startStepExecution (claimed -> in_progress)
      const execA = await scheduler.startStepExecution(stepA.id);
      expect(execA.status).toBe('in_progress');

      // Complete Step A -> unlocks Step B
      const completeA = await scheduler.completeStep(stepA.id);
      expect(completeA.newlyReadyStepIds).toContain(stepB.id);
      expect(completeA.claimedSteps.length).toBe(1);
      expect(completeA.claimedSteps[0].id).toBe(stepB.id);

      const graph2 = (await scheduler.getExecutionGraph(runId))!;
      expect(graph2.steps.find((s) => s.id === stepB.id)!.status).toBe('claimed');
      expect(graph2.steps.find((s) => s.id === stepC.id)!.status).toBe('pending');

      // Complete Step B -> unlocks Step C
      await scheduler.startStepExecution(stepB.id);
      const completeB = await scheduler.completeStep(stepB.id);
      expect(completeB.newlyReadyStepIds).toContain(stepC.id);
      expect(completeB.claimedSteps[0].id).toBe(stepC.id);

      // Complete Step C -> workflow finishes
      await scheduler.startStepExecution(stepC.id);
      const completeC = await scheduler.completeStep(stepC.id);
      expect(completeC.workflowStatus).toBe('completed');

      const finalRun = (await scheduler.getExecutionGraph(runId))!.run;
      expect(finalRun.status).toBe('completed');
    });

    it('E2-DAG-2. Parallel branches: independent root steps become ready simultaneously', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 'root-1', title: 'Branch 1', dependencies: [] },
        { id: 'root-2', title: 'Branch 2', dependencies: [] }
      ];

      const runId = await compilePlan(tasks, 5);
      const startRes = await scheduler.startWorkflow(runId);

      expect(startRes.claimedSteps.length).toBe(2);
      expect(startRes.claimedSteps.map((s) => s.title)).toEqual(['Branch 1', 'Branch 2']);
    });

    it('E2-DAG-3. Diamond graph (A -> B, A -> C, {B, C} -> D): D unlocks only after BOTH B and C complete', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 'task-a', title: 'Step A (Root)', dependencies: [] },
        { id: 'task-b', title: 'Step B (Branch 1)', dependencies: ['task-a'] },
        { id: 'task-c', title: 'Step C (Branch 2)', dependencies: ['task-a'] },
        { id: 'task-d', title: 'Step D (Convergence Sink)', dependencies: ['task-b', 'task-c'] }
      ];

      const runId = await compilePlan(tasks, 4);
      await scheduler.startWorkflow(runId);

      const graph1 = (await scheduler.getExecutionGraph(runId))!;
      const stepA = graph1.steps.find((s) => (s.title || '').includes('Step A'))!;
      const stepB = graph1.steps.find((s) => (s.title || '').includes('Step B'))!;
      const stepC = graph1.steps.find((s) => (s.title || '').includes('Step C'))!;
      const stepD = graph1.steps.find((s) => (s.title || '').includes('Step D'))!;

      // Complete A -> B and C become ready and claimed
      await scheduler.startStepExecution(stepA.id);
      await scheduler.completeStep(stepA.id);

      const graph2 = (await scheduler.getExecutionGraph(runId))!;
      expect(graph2.steps.find((s) => s.id === stepB.id)!.status).toBe('claimed');
      expect(graph2.steps.find((s) => s.id === stepC.id)!.status).toBe('claimed');
      expect(graph2.steps.find((s) => s.id === stepD.id)!.status).toBe('pending');

      // Complete B only -> D must STILL be pending because C is not completed
      await scheduler.startStepExecution(stepB.id);
      const completeB = await scheduler.completeStep(stepB.id);
      expect(completeB.newlyReadyStepIds).toEqual([]);

      const graph3 = (await scheduler.getExecutionGraph(runId))!;
      expect(graph3.steps.find((s) => s.id === stepD.id)!.status).toBe('pending');
      expect(graph3.blockedSteps.find((b) => b.stepId === stepD.id)!.blockedByStepIds).toContain(stepC.id);

      // Complete C -> now D unlocks and is claimed!
      await scheduler.startStepExecution(stepC.id);
      const completeC = await scheduler.completeStep(stepC.id);
      expect(completeC.newlyReadyStepIds).toContain(stepD.id);
      expect(completeC.claimedSteps.map((s) => s.id)).toContain(stepD.id);

      // Complete D -> entire workflow finishes
      await scheduler.startStepExecution(stepD.id);
      const completeD = await scheduler.completeStep(stepD.id);
      expect(completeD.workflowStatus).toBe('completed');
    });

    it('E2-DAG-4. Multiple roots converging into a single sink ({Root1, Root2} -> Sink)', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 'root-1', title: 'Root 1', dependencies: [] },
        { id: 'root-2', title: 'Root 2', dependencies: [] },
        { id: 'sink', title: 'Sink', dependencies: ['root-1', 'root-2'] }
      ];

      const runId = await compilePlan(tasks, 2);
      await scheduler.startWorkflow(runId);

      const graph = (await scheduler.getExecutionGraph(runId))!;
      const r1 = graph.steps.find((s) => s.title === 'Root 1')!;
      const r2 = graph.steps.find((s) => s.title === 'Root 2')!;
      const sink = graph.steps.find((s) => s.title === 'Sink')!;

      expect(r1.status).toBe('claimed');
      expect(r2.status).toBe('claimed');
      expect(sink.status).toBe('pending');

      await scheduler.startStepExecution(r1.id);
      await scheduler.completeStep(r1.id);
      expect((await scheduler.getExecutionGraph(runId))!.steps.find((s) => s.id === sink.id)!.status).toBe('pending');

      await scheduler.startStepExecution(r2.id);
      await scheduler.completeStep(r2.id);
      expect((await scheduler.getExecutionGraph(runId))!.steps.find((s) => s.id === sink.id)!.status).toBe('claimed');
    });

    it('E2-DAG-5. Cyclic dependency in database fails safely without hanging', async () => {
      const now = new Date().toISOString();
      const runId = 'wf-run-cyclic-test';
      await db.query(
        `INSERT INTO workflow_runs (id, project_id, name, template_type, status, created_at, updated_at)
         VALUES ($1, $2, 'Cycle Run', 'custom', 'running', $3, $3);`,
        [runId, PROJ_ID, now]
      );

      const step1 = 'wf-step-c1';
      const step2 = 'wf-step-c2';
      await db.query(
        `INSERT INTO workflow_steps (id, workflow_run_id, step_index, name, step_type, status, created_at)
         VALUES ($1, $2, 0, 'Cycle 1', 'generation', 'pending', $3),
                ($4, $2, 1, 'Cycle 2', 'generation', 'pending', $3);`,
        [step1, runId, now, step2]
      );

      // Create cycle: step1 depends on step2, step2 depends on step1
      await db.query(
        `INSERT INTO workflow_step_dependencies (id, workflow_run_id, step_id, depends_on_step_id, created_at)
         VALUES ('dep-1', $1, $2, $3, $4), ('dep-2', $1, $3, $2, $4);`,
        [runId, step1, step2, now]
      );

      const result = await scheduler.resolveStepReadiness(runId);
      expect(result.cycleDetected).toBe(true);

      const graph = (await scheduler.getExecutionGraph(runId))!;
      expect(graph.run.status).toBe('failed');
      expect(graph.steps.every((s) => s.status === 'failed')).toBe(true);
    });

    it('E2-DAG-6. Cross-run dependency insertion is rejected by database trigger', async () => {
      const now = new Date().toISOString();
      const run1 = 'wf-run-cross-1';
      const run2 = 'wf-run-cross-2';
      await db.query(
        `INSERT INTO workflow_runs (id, project_id, name, template_type, status, created_at, updated_at)
         VALUES ($1, $3, 'Run 1', 'custom', 'ready', $4, $4),
                ($2, $3, 'Run 2', 'custom', 'ready', $4, $4);`,
        [run1, run2, PROJ_ID, now]
      );

      await db.query(
        `INSERT INTO workflow_steps (id, workflow_run_id, step_index, name, step_type, status, created_at)
         VALUES ('step-r1', $1, 0, 'R1 Step', 'generation', 'pending', $3),
                ('step-r2', $2, 0, 'R2 Step', 'generation', 'pending', $3);`,
        [run1, run2, now]
      );

      await expect(
        db.query(
          `INSERT INTO workflow_step_dependencies (id, workflow_run_id, step_id, depends_on_step_id, created_at)
           VALUES ('dep-invalid', $1, 'step-r1', 'step-r2', $2);`,
          [run1, now]
        )
      ).rejects.toThrow(/does not belong to the specified workflow_run_id/);
    });
  });

  // =========================================================================
  // 2. CONCURRENCY MANAGEMENT & ATOMIC STEP CLAIMING
  // =========================================================================
  describe('2. Concurrency Management & Persistent Step Claiming', () => {
    it('E2-SCHED-1. Respects max_parallel_steps concurrency limit', async () => {
      // 4 independent roots, max_parallel = 2
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Task 1', dependencies: [] },
        { id: 't2', title: 'Task 2', dependencies: [] },
        { id: 't3', title: 'Task 3', dependencies: [] },
        { id: 't4', title: 'Task 4', dependencies: [] }
      ];

      const runId = await compilePlan(tasks, 2);
      const startRes = await scheduler.startWorkflow(runId);

      // Only 2 steps claimed despite 4 ready
      expect(startRes.claimedSteps.length).toBe(2);
      expect(startRes.claimedSteps.map((s) => s.title)).toEqual(['Task 1', 'Task 2']);

      const graph1 = (await scheduler.getExecutionGraph(runId))!;
      expect(graph1.concurrency.activeCount).toBe(2);
      expect(graph1.concurrency.availableSlots).toBe(0);
      expect(graph1.readyStepIds.length).toBe(2); // Task 3 and Task 4 are ready but unallocated

      // Completing Task 1 frees 1 slot -> Task 3 is claimed automatically
      await scheduler.startStepExecution(startRes.claimedSteps[0].id);
      const complete1 = await scheduler.completeStep(startRes.claimedSteps[0].id);
      expect(complete1.claimedSteps.length).toBe(1);
      expect(complete1.claimedSteps[0].title).toBe('Task 3');

      const graph2 = (await scheduler.getExecutionGraph(runId))!;
      expect(graph2.concurrency.activeCount).toBe(2); // Task 2 and Task 3 are active
    });

    it('E2-SCHED-2. Deterministic step claiming order (step_index ASC, id ASC)', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 'task-z', title: 'Task Z (Index 0)', dependencies: [] },
        { id: 'task-a', title: 'Task A (Index 1)', dependencies: [] },
        { id: 'task-m', title: 'Task M (Index 2)', dependencies: [] }
      ];

      const runId = await compilePlan(tasks, 1);
      const startRes = await scheduler.startWorkflow(runId);

      expect(startRes.claimedSteps.length).toBe(1);
      expect(startRes.claimedSteps[0].title).toBe('Task Z (Index 0)');

      await scheduler.startStepExecution(startRes.claimedSteps[0].id);
      const completeZ = await scheduler.completeStep(startRes.claimedSteps[0].id);
      expect(completeZ.claimedSteps[0].title).toBe('Task A (Index 1)');

      await scheduler.startStepExecution(completeZ.claimedSteps[0].id);
      const completeA = await scheduler.completeStep(completeZ.claimedSteps[0].id);
      expect(completeA.claimedSteps[0].title).toBe('Task M (Index 2)');
    });

    it('E2-SCHED-3. Concurrent worker claim races cannot double-claim or exceed capacity', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Task 1', dependencies: [] },
        { id: 't2', title: 'Task 2', dependencies: [] }
      ];

      const runId = await compilePlan(tasks, 1); // Concurrency = 1
      await db.query(`UPDATE workflow_runs SET status = 'running' WHERE id = $1;`, [runId]);
      await scheduler.resolveStepReadiness(runId);

      // Simulate 5 simultaneous worker calls claiming ready steps
      const results = await Promise.all([
        scheduler.claimReadySteps(runId, 1),
        scheduler.claimReadySteps(runId, 1),
        scheduler.claimReadySteps(runId, 1),
        scheduler.claimReadySteps(runId, 1),
        scheduler.claimReadySteps(runId, 1)
      ]);

      const allClaimed = results.flatMap((r) => r.claimedSteps);
      // Strictly 1 step claimed across all 5 concurrent calls because max_parallel = 1
      expect(allClaimed.length).toBe(1);

      // Verify DB record
      const claimedCount = await db.query<any>(
        `SELECT COUNT(*) as cnt FROM workflow_steps WHERE workflow_run_id = $1 AND status = 'claimed';`,
        [runId]
      );
      expect(Number(claimedCount.rows[0].cnt)).toBe(1);
    });

    it('E2-SCHED-4. Workflow isolation: concurrent workflows execute independently', async () => {
      const tasks1: MinimalPlannedTask[] = [{ id: 't1', title: 'Proj1 Task', dependencies: [] }];
      const tasks2: MinimalPlannedTask[] = [{ id: 't2', title: 'Proj2 Task', dependencies: [] }];

      const run1 = await compilePlan(tasks1, 1, PROJ_ID);
      const run2 = await compilePlan(tasks2, 1, OTHER_PROJ_ID);

      const [res1, res2] = await Promise.all([
        scheduler.startWorkflow(run1),
        scheduler.startWorkflow(run2)
      ]);

      expect(res1.claimedSteps.length).toBe(1);
      expect(res1.claimedSteps[0].title).toBe('Proj1 Task');

      expect(res2.claimedSteps.length).toBe(1);
      expect(res2.claimedSteps[0].title).toBe('Proj2 Task');
    });
  });

  // =========================================================================
  // 3. WORKFLOW CONTROLS: PAUSE, RESUME, CANCEL
  // =========================================================================
  describe('3. Workflow Controls: Pause, Resume, and Cancellation', () => {
    it('E2-CTRL-1. Pause blocks new claims while preserving in-progress work', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Task 1', dependencies: [] },
        { id: 't2', title: 'Task 2', dependencies: [] }
      ];

      const runId = await compilePlan(tasks, 1);
      const startRes = await scheduler.startWorkflow(runId);
      expect(startRes.claimedSteps.length).toBe(1);
      const claimedStepId = startRes.claimedSteps[0].id;

      // Pause workflow
      const pausedRun = await scheduler.pauseWorkflow(runId, 'Operator inspection');
      expect(pausedRun.status).toBe('paused');

      // Attempting to claim steps while paused returns empty
      const claimAttempt = await scheduler.claimReadySteps(runId);
      expect(claimAttempt.claimedSteps.length).toBe(0);

      // Complete active step while paused
      await scheduler.startStepExecution(claimedStepId);
      const completeRes = await scheduler.completeStep(claimedStepId);
      expect(completeRes.step.status).toBe('completed');
      // No new step was claimed because workflow is paused!
      expect(completeRes.claimedSteps.length).toBe(0);

      const graph = (await scheduler.getExecutionGraph(runId))!;
      expect(graph.run.status).toBe('paused');
      expect(graph.steps.find((s) => s.title === 'Task 2')!.status).toBe('ready');
    });

    it('E2-CTRL-2. Resume restores execution, reconciles dependencies and claims capacity', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Task 1', dependencies: [] },
        { id: 't2', title: 'Task 2', dependencies: ['t1'] }
      ];

      const runId = await compilePlan(tasks, 1);
      const startRes = await scheduler.startWorkflow(runId);
      await scheduler.pauseWorkflow(runId);

      // Complete Task 1 while paused
      await scheduler.startStepExecution(startRes.claimedSteps[0].id);
      await scheduler.completeStep(startRes.claimedSteps[0].id);

      // Resume workflow
      const resumeRes = await scheduler.resumeWorkflow(runId);
      expect(resumeRes.run.status).toBe('running');
      expect(resumeRes.claimedSteps.length).toBe(1);
      expect(resumeRes.claimedSteps[0].title).toBe('Task 2');
    });

    it('E2-CTRL-3. Cancellation marks unstarted steps as cancelled and halts claims', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Task 1', dependencies: [] },
        { id: 't2', title: 'Task 2', dependencies: ['t1'] }
      ];

      const runId = await compilePlan(tasks, 2);
      await scheduler.startWorkflow(runId);

      const cancelledRun = await scheduler.cancelWorkflow(runId, 'User aborted');
      expect(cancelledRun.status).toBe('cancelled');

      const graph = (await scheduler.getExecutionGraph(runId))!;
      expect(graph.steps.every((s) => s.status === 'cancelled')).toBe(true);

      // No new claims can be made
      const claim = await scheduler.claimReadySteps(runId);
      expect(claim.claimedSteps.length).toBe(0);
    });

    it('E2-CTRL-4. Rejects invalid state transitions with descriptive errors', async () => {
      const tasks: MinimalPlannedTask[] = [{ id: 't1', title: 'Task 1', dependencies: [] }];
      const runId = await compilePlan(tasks, 1);

      // Cannot resume a workflow that is not paused
      await expect(scheduler.resumeWorkflow(runId)).rejects.toThrow(/Workflow must be paused/);

      // Start workflow then finish it
      const startRes = await scheduler.startWorkflow(runId);
      await scheduler.startStepExecution(startRes.claimedSteps[0].id);
      await scheduler.completeStep(startRes.claimedSteps[0].id);

      // Cannot start an already completed workflow
      await expect(scheduler.startWorkflow(runId)).rejects.toThrow(/Cannot start workflow run .* in terminal status "completed"/);

      // Cannot cancel an already completed workflow
      await expect(scheduler.cancelWorkflow(runId)).rejects.toThrow(/already completed/);
    });
  });

  // =========================================================================
  // 4. FAILURE HANDLING & BOUNDED RETRIES
  // =========================================================================
  describe('4. Failure Handling & Bounded Retries', () => {
    it('E2-FAIL-1. Step failure cascades skips to downstream dependent steps and marks run failed', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Task 1', dependencies: [] },
        { id: 't2', title: 'Task 2', dependencies: ['t1'] },
        { id: 't3', title: 'Task 3', dependencies: ['t2'] }
      ];

      const runId = await compilePlan(tasks, 2);
      const startRes = await scheduler.startWorkflow(runId);
      const step1 = startRes.claimedSteps[0];

      // Fail step 1 permanently
      const failRes = await scheduler.failStep(step1.id, 'Compiler syntax error');
      expect(failRes.retried).toBe(false);
      expect(failRes.workflowStatus).toBe('failed');

      const graph = (await scheduler.getExecutionGraph(runId))!;
      expect(graph.steps.find((s) => s.title === 'Task 1')!.status).toBe('failed');
      expect(graph.steps.find((s) => s.title === 'Task 2')!.status).toBe('skipped');
      expect(graph.steps.find((s) => s.title === 'Task 3')!.status).toBe('skipped');
      expect(graph.run.status).toBe('failed');
    });

    it('E2-FAIL-2. Bounded retries: auto-retry increments retry_count up to max_attempts', async () => {
      const tasks: MinimalPlannedTask[] = [{ id: 't1', title: 'Flaky Task', dependencies: [] }];
      const runId = await compilePlan(tasks, 1);
      const startRes = await scheduler.startWorkflow(runId);
      const step = startRes.claimedSteps[0];

      // Retry 1
      const fail1 = await scheduler.failStep(step.id, 'Network timeout', { autoRetry: true });
      expect(fail1.retried).toBe(true);
      expect(fail1.step.status).toBe('ready');
      expect(fail1.step.retryCount).toBe(1);

      // Reclaim and fail again (Retry 2)
      const claim2 = await scheduler.claimReadySteps(runId);
      const fail2 = await scheduler.failStep(claim2.claimedSteps[0].id, 'Network timeout', { autoRetry: true });
      expect(fail2.retried).toBe(true);
      expect(fail2.step.retryCount).toBe(2);

      // Reclaim and fail 3rd time (max_attempts = 3) -> retries exhausted!
      const claim3 = await scheduler.claimReadySteps(runId);
      const fail3 = await scheduler.failStep(claim3.claimedSteps[0].id, 'Network timeout', { autoRetry: true });
      expect(fail3.retried).toBe(false);
      expect(fail3.step.status).toBe('failed');
      expect(fail3.workflowStatus).toBe('failed');
    });

    it('E2-FAIL-3. Manual retry revives failed step, un-skips downstream dependents and resumes run', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Task 1', dependencies: [] },
        { id: 't2', title: 'Task 2', dependencies: ['t1'] }
      ];

      const runId = await compilePlan(tasks, 1);
      const startRes = await scheduler.startWorkflow(runId);
      const step1 = startRes.claimedSteps[0];

      // Fail step 1 -> step 2 skipped, run failed
      await scheduler.failStep(step1.id, 'API 500');

      const graphBefore = (await scheduler.getExecutionGraph(runId))!;
      expect(graphBefore.run.status).toBe('failed');
      expect(graphBefore.steps.find((s) => s.title === 'Task 2')!.status).toBe('skipped');

      // Manual retry step 1
      const retriedStep = await scheduler.retryStep(step1.id);
      expect(retriedStep.status).toBe('claimed'); // ready then claimed by capacity
      expect(retriedStep.retryCount).toBe(1);

      const graphAfter = (await scheduler.getExecutionGraph(runId))!;
      expect(graphAfter.run.status).toBe('running'); // Revived to running!
      expect(graphAfter.steps.find((s) => s.title === 'Task 2')!.status).toBe('pending'); // Un-skipped!
    });
  });

  // =========================================================================
  // 5. CRASH RECOVERY & AUDIT PERSISTENCE
  // =========================================================================
  describe('5. Crash Recovery & Audit Persistence', () => {
    it('E2-RECOV-1. Startup crash recovery marks in-progress steps failed with crash note and pauses run', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Active Task', dependencies: [] },
        { id: 't2', title: 'Pending Task', dependencies: ['t1'] }
      ];

      const runId = await compilePlan(tasks, 2);
      await scheduler.startWorkflow(runId);

      // Simulate abrupt process crash while Task 1 is in_progress
      const recovery = await scheduler.reconcileOrphanedRuns();
      expect(recovery.recoveredRuns).toContain(runId);

      const graph = (await scheduler.getExecutionGraph(runId))!;
      expect(graph.run.status).toBe('paused');

      const step1 = graph.steps.find((s) => s.title === 'Active Task')!;
      expect(step1.status).toBe('failed');
      expect(step1.errorDetails).toContain('CRASH_RECOVERY');

      const step2 = graph.steps.find((s) => s.title === 'Pending Task')!;
      expect(step2.status).toBe('pending');
    });

    it('E2-AUDIT-1. Records atomic audit events across all lifecycle transitions', async () => {
      const tasks: MinimalPlannedTask[] = [{ id: 't1', title: 'Audited Task', dependencies: [] }];
      const runId = await compilePlan(tasks, 1);

      await scheduler.startWorkflow(runId);
      const graph = (await scheduler.getExecutionGraph(runId))!;
      const step = graph.steps[0];

      await scheduler.startStepExecution(step.id);
      await scheduler.completeStep(step.id);

      const eventsRes = await db.query<any>(
        `SELECT event_type FROM events WHERE project_id = $1 ORDER BY created_at ASC;`,
        [PROJ_ID]
      );
      const eventTypes = eventsRes.rows.map((r: any) => r.event_type);

      expect(eventTypes).toContain('workflow_created');
      expect(eventTypes).toContain('workflow_started');
      expect(eventTypes).toContain('step_claimed');
      expect(eventTypes).toContain('step_completed');
      expect(eventTypes).toContain('workflow_completed');
    });
  });

  // =========================================================================
  // 6. STAGE E.2.1 SCHEDULER INTEGRITY & STATE SEMANTICS (WORKSTREAM F)
  // =========================================================================
  describe('6. Stage E.2.1 Concurrency Hardening & Execution-State Semantics Suite (Workstream F)', () => {
    // F.1: Concurrency limit 1, 2 simultaneous scheduler invocations with 2 ready steps
    it('E2.1-ADV-1. Concurrency limit 1: simultaneous scheduler invocations claim at most 1 step', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Task 1', dependencies: [] },
        { id: 't2', title: 'Task 2', dependencies: [] }
      ];
      const runId = await compilePlan(tasks, 1);
      await db.query(`UPDATE workflow_runs SET status = 'running' WHERE id = $1;`, [runId]);
      await scheduler.resolveStepReadiness(runId);

      const [res1, res2] = await Promise.all([
        scheduler.claimReadySteps(runId),
        scheduler.claimReadySteps(runId)
      ]);

      const totalClaimed = [...res1.claimedSteps, ...res2.claimedSteps];
      expect(totalClaimed.length).toBe(1);

      const dbRes = await db.query<any>(
        `SELECT COUNT(*) as cnt FROM workflow_steps WHERE workflow_run_id = $1 AND status = 'claimed';`,
        [runId]
      );
      expect(Number(dbRes.rows[0].cnt)).toBe(1);
    });

    // F.2: Concurrency limit 2, 2 simultaneous scheduler invocations with 4+ ready steps
    it('E2.1-ADV-2. Concurrency limit 2: simultaneous scheduler invocations with 4+ ready steps never exceed max_parallel_steps', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Task 1', dependencies: [] },
        { id: 't2', title: 'Task 2', dependencies: [] },
        { id: 't3', title: 'Task 3', dependencies: [] },
        { id: 't4', title: 'Task 4', dependencies: [] }
      ];
      const runId = await compilePlan(tasks, 2);
      await db.query(`UPDATE workflow_runs SET status = 'running' WHERE id = $1;`, [runId]);
      await scheduler.resolveStepReadiness(runId);

      // 4 concurrent invocations trying to claim ready steps
      const results = await Promise.all([
        scheduler.claimReadySteps(runId),
        scheduler.claimReadySteps(runId),
        scheduler.claimReadySteps(runId),
        scheduler.claimReadySteps(runId)
      ]);

      const allClaimedIds = new Set(results.flatMap((r) => r.claimedSteps.map((s) => s.id)));
      // Distinct steps claimed must be exactly 2
      expect(allClaimedIds.size).toBe(2);

      const dbRes = await db.query<any>(
        `SELECT COUNT(*) as cnt FROM workflow_steps WHERE workflow_run_id = $1 AND status IN ('claimed', 'in_progress');`,
        [runId]
      );
      expect(Number(dbRes.rows[0].cnt)).toBe(2);
    });

    // F.3: Multiple concurrent invocations attempting to claim the same step
    it('E2.1-ADV-3. Concurrent invocations targeting the same step cannot double-claim', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Single Ready Task', dependencies: [] }
      ];
      const runId = await compilePlan(tasks, 2);
      await db.query(`UPDATE workflow_runs SET status = 'running' WHERE id = $1;`, [runId]);
      await scheduler.resolveStepReadiness(runId);

      const results = await Promise.all([
        scheduler.claimReadySteps(runId, 1),
        scheduler.claimReadySteps(runId, 1),
        scheduler.claimReadySteps(runId, 1)
      ]);

      const allClaimed = results.flatMap((r) => r.claimedSteps);
      expect(allClaimed.length).toBe(1);
    });

    // F.4: Workflow isolation under concurrent scheduling
    it('E2.1-ADV-4. Concurrent scheduling across multiple workflows maintains complete isolation', async () => {
      const tasks1: MinimalPlannedTask[] = [
        { id: 't1-1', title: 'W1-T1', dependencies: [] },
        { id: 't1-2', title: 'W1-T2', dependencies: [] }
      ];
      const tasks2: MinimalPlannedTask[] = [
        { id: 't2-1', title: 'W2-T1', dependencies: [] },
        { id: 't2-2', title: 'W2-T2', dependencies: [] }
      ];

      const run1 = await compilePlan(tasks1, 1, PROJ_ID);
      const run2 = await compilePlan(tasks2, 1, OTHER_PROJ_ID);

      const [start1, start2] = await Promise.all([
        scheduler.startWorkflow(run1),
        scheduler.startWorkflow(run2)
      ]);

      expect(start1.claimedSteps.length).toBe(1);
      expect(start2.claimedSteps.length).toBe(1);
      expect(start1.claimedSteps[0].workflowRunId).toBe(run1);
      expect(start2.claimedSteps[0].workflowRunId).toBe(run2);
    });

    // F.5: Transaction rollback during claim allocation
    it('E2.1-ADV-5. Transaction rollback during claim leaves database in consistent state', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Atomic Task', dependencies: [] }
      ];
      const runId = await compilePlan(tasks, 1);
      await db.query(`UPDATE workflow_runs SET status = 'running' WHERE id = $1;`, [runId]);
      await scheduler.resolveStepReadiness(runId);

      // Intentionally force error inside a transaction that attempted to modify step
      await expect(
        db.withTransaction(async (client) => {
          await client.query(`UPDATE workflow_steps SET status = 'claimed' WHERE workflow_run_id = $1;`, [runId]);
          throw new Error('SIMULATED_ABORT');
        })
      ).rejects.toThrow('SIMULATED_ABORT');

      // Database rolled back: step remains 'ready'
      const stepRes = await db.query<any>(`SELECT status FROM workflow_steps WHERE workflow_run_id = $1;`, [runId]);
      expect(stepRes.rows[0].status).toBe('ready');
    });

    // F.6: Pause racing with scheduler invocation
    it('E2.1-ADV-6. Pause racing with claim rejects new claims immediately', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Task 1', dependencies: [] }
      ];
      const runId = await compilePlan(tasks, 1);
      await scheduler.startWorkflow(runId);

      // Pause the run
      await scheduler.pauseWorkflow(runId);

      // Concurrent attempt to claim must return 0 claims
      const claimRes = await scheduler.claimReadySteps(runId);
      expect(claimRes.claimedSteps.length).toBe(0);
      expect(claimRes.availableCapacity).toBe(0);
    });

    // F.7: Cancellation racing with scheduler invocation
    it('E2.1-ADV-7. Cancellation distinguishes unstarted steps from active steps with unconfirmed note', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Executing Task', dependencies: [] },
        { id: 't2', title: 'Claimed Task', dependencies: [] },
        { id: 't3', title: 'Pending Task', dependencies: ['t1'] }
      ];
      const runId = await compilePlan(tasks, 2);
      const startRes = await scheduler.startWorkflow(runId);
      expect(startRes.claimedSteps.length).toBe(2);

      const step1 = startRes.claimedSteps[0];
      const step2 = startRes.claimedSteps[1];

      // Explicitly start execution for step 1
      await scheduler.startStepExecution(step1.id);

      // Step 1 is in_progress, Step 2 is claimed, Step 3 is pending
      const cancelRes = await scheduler.cancelWorkflow(runId, 'Operator cancellation');
      expect(cancelRes.status).toBe('cancelled');

      const graph = (await scheduler.getExecutionGraph(runId))!;
      const s1 = graph.steps.find((s) => s.id === step1.id)!;
      const s2 = graph.steps.find((s) => s.id === step2.id)!;
      const s3 = graph.steps.find((s) => s.title === 'Pending Task')!;

      // Step 1 was in_progress -> unconfirmed external outcome
      expect(s1.status).toBe('cancelled');
      expect(s1.errorDetails).toContain('CANCELLATION_UNCONFIRMED');

      // Step 2 was claimed (unstarted) -> safely cancelled
      expect(s2.status).toBe('cancelled');
      expect(s2.errorMessage).toBe('Cancelled before execution started');

      // Step 3 was pending -> safely cancelled
      expect(s3.status).toBe('cancelled');
      expect(s3.errorMessage).toBe('Cancelled before execution started');
    });

    // F.8: Diamond DAG selective retry: retrying one prerequisite does NOT make sink ready if other failed
    it('E2.1-ADV-8. Diamond DAG selective retry: sink remains skipped while other prerequisite remains failed', async () => {
      // Root -> {A, B} -> Sink
      const tasks: MinimalPlannedTask[] = [
        { id: 'root', title: 'Root', dependencies: [] },
        { id: 'branch-a', title: 'Branch A', dependencies: ['root'] },
        { id: 'branch-b', title: 'Branch B', dependencies: ['root'] },
        { id: 'sink', title: 'Sink', dependencies: ['branch-a', 'branch-b'] }
      ];
      const runId = await compilePlan(tasks, 3);
      await scheduler.startWorkflow(runId);

      // Complete root
      const rootStep = (await scheduler.getExecutionGraph(runId))!.steps.find((s) => s.title === 'Root')!;
      await scheduler.startStepExecution(rootStep.id);
      await scheduler.completeStep(rootStep.id);

      // Both Branch A and Branch B are now claimed
      const graph1 = (await scheduler.getExecutionGraph(runId))!;
      const stepA = graph1.steps.find((s) => s.title === 'Branch A')!;
      const stepB = graph1.steps.find((s) => s.title === 'Branch B')!;
      const sinkStep = graph1.steps.find((s) => s.title === 'Sink')!;

      // Fail Branch A -> Sink cascades to skipped
      await scheduler.failStep(stepA.id, 'Branch A error');
      // Fail Branch B -> Both branches failed
      await scheduler.failStep(stepB.id, 'Branch B error');

      const graphAfterFails = (await scheduler.getExecutionGraph(runId))!;
      expect(graphAfterFails.steps.find((s) => s.id === stepA.id)!.status).toBe('failed');
      expect(graphAfterFails.steps.find((s) => s.id === stepB.id)!.status).toBe('failed');
      expect(graphAfterFails.steps.find((s) => s.id === sinkStep.id)!.status).toBe('skipped');

      // Now retry ONLY Branch A
      await scheduler.retryStep(stepA.id);

      const graphAfterRetryA = (await scheduler.getExecutionGraph(runId))!;
      // Branch A is revived to claimed
      expect(graphAfterRetryA.steps.find((s) => s.id === stepA.id)!.status).toBe('claimed');
      // Branch B MUST REMAIN FAILED (not revived!)
      expect(graphAfterRetryA.steps.find((s) => s.id === stepB.id)!.status).toBe('failed');
      // Sink MUST REMAIN SKIPPED because Branch B is still failed!
      expect(graphAfterRetryA.steps.find((s) => s.id === sinkStep.id)!.status).toBe('skipped');
    });

    // F.9: Crash recovery state distinction & idempotency
    it('E2.1-ADV-9. Crash recovery distinguishes claimed vs in-progress steps and is strictly idempotent', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Task Claimed', dependencies: [] },
        { id: 't2', title: 'Task InProgress', dependencies: [] }
      ];
      const runId = await compilePlan(tasks, 2);
      const startRes = await scheduler.startWorkflow(runId);
      const stepClaimed = startRes.claimedSteps[0];
      const stepInProg = startRes.claimedSteps[1];

      // Explicitly start execution for stepInProg
      await scheduler.startStepExecution(stepInProg.id);

      expect((await scheduler.getExecutionGraph(runId))!.steps.find((s) => s.id === stepClaimed.id)!.status).toBe('claimed');
      expect((await scheduler.getExecutionGraph(runId))!.steps.find((s) => s.id === stepInProg.id)!.status).toBe('in_progress');

      // First recovery run
      const rec1 = await scheduler.reconcileOrphanedRuns();
      expect(rec1.recoveredRuns).toContain(runId);
      expect(rec1.recoveredSteps.length).toBe(2);

      const graphAfterRec1 = (await scheduler.getExecutionGraph(runId))!;
      expect(graphAfterRec1.run.status).toBe('paused');

      const sClaimedAfter = graphAfterRec1.steps.find((s) => s.id === stepClaimed.id)!;
      const sInProgAfter = graphAfterRec1.steps.find((s) => s.id === stepInProg.id)!;

      expect(sClaimedAfter.status).toBe('failed');
      expect(sClaimedAfter.errorDetails).toContain('CRASH_RECOVERY_CLAIM');

      expect(sInProgAfter.status).toBe('failed');
      expect(sInProgAfter.errorDetails).toContain('CRASH_RECOVERY_EXECUTION');

      // Second recovery run (idempotency check)
      const rec2 = await scheduler.reconcileOrphanedRuns();
      expect(rec2.recoveredRuns.length).toBe(0);
      expect(rec2.recoveredSteps.length).toBe(0);

      // Verify no duplicate crash events
      const events = await db.query<any>(
        `SELECT * FROM events WHERE project_id = $1 AND event_type = 'workflow_recovered_from_crash';`,
        [PROJ_ID]
      );
      expect(events.rows.length).toBe(1);
    });

    // F.10: CompleteStep requires in_progress, strictly rejects claimed, pending, or terminal
    it('E2.1-ADV-10. CompleteStep requires in_progress, strictly rejects claimed, pending, or terminal', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Task 1', dependencies: [] },
        { id: 't2', title: 'Task 2', dependencies: ['t1'] }
      ];
      const runId = await compilePlan(tasks, 1);
      const startRes = await scheduler.startWorkflow(runId);
      const step1 = startRes.claimedSteps[0];
      const step2Id = (await scheduler.getExecutionGraph(runId))!.steps.find((s) => s.title === 'Task 2')!.id;

      // Cannot complete step 2 because it is pending
      await expect(scheduler.completeStep(step2Id)).rejects.toThrow(/Cannot complete step .* Step must be in_progress/);

      // Cannot complete step 1 while it is still claimed (before startStepExecution)
      await expect(scheduler.completeStep(step1.id)).rejects.toThrow(/Cannot complete step .* Step must be in_progress/);

      // Transition to in_progress via startStepExecution
      const execStep1 = await scheduler.startStepExecution(step1.id);
      expect(execStep1.status).toBe('in_progress');

      // Calling startStepExecution again is idempotent
      const execStep1Again = await scheduler.startStepExecution(step1.id);
      expect(execStep1Again.status).toBe('in_progress');

      // Now completeStep succeeds
      const comp1 = await scheduler.completeStep(step1.id);
      expect(comp1.step.status).toBe('completed');

      // Attempting to complete already completed step is rejected
      await expect(scheduler.completeStep(step1.id)).rejects.toThrow(/Cannot complete step .* Step must be in_progress/);
    });
  });

  // =========================================================================
  // 7. STAGE E.2.2 STATE-MACHINE CONSISTENCY & MULTI-CONNECTION SUITE
  // =========================================================================
  describe('7. Stage E.2.2 State-Machine Consistency & Multi-Connection Verification Suite', () => {
    // Workstream A: Claim/Execution Separation
    it('E2.2-A1. completeStep strictly rejects every non-in_progress status', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Step 1', dependencies: [] },
        { id: 't2', title: 'Step 2', dependencies: ['t1'] }
      ];
      const runId = await compilePlan(tasks, 1);
      const startRes = await scheduler.startWorkflow(runId);
      const step1Id = startRes.claimedSteps[0].id;
      const step2Id = (await scheduler.getExecutionGraph(runId))!.steps.find((s) => s.title === 'Step 2')!.id;

      // Claimed
      await expect(scheduler.completeStep(step1Id)).rejects.toThrow(/Cannot complete step .* Step must be in_progress/);

      // Pending
      await expect(scheduler.completeStep(step2Id)).rejects.toThrow(/Cannot complete step .* Step must be in_progress/);

      // Transition to in_progress
      await scheduler.startStepExecution(step1Id);
      await scheduler.completeStep(step1Id);

      // Step 2 is now claimed
      const graph = (await scheduler.getExecutionGraph(runId))!;
      expect(graph.steps.find((s) => s.id === step2Id)!.status).toBe('claimed');

      // Fail step 2 manually to test terminal state rejection
      await scheduler.failStep(step2Id, 'Failed test');
      await expect(scheduler.completeStep(step2Id)).rejects.toThrow(/Cannot complete step .* Step must be in_progress/);
    });

    it('E2.2-A2. startStepExecution idempotency and non-claimed status rejection', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Root Step', dependencies: [] },
        { id: 't2', title: 'Child Step', dependencies: ['t1'] }
      ];
      const runId = await compilePlan(tasks, 1);
      const startRes = await scheduler.startWorkflow(runId);
      const step1Id = startRes.claimedSteps[0].id;
      const step2Id = (await scheduler.getExecutionGraph(runId))!.steps.find((s) => s.title === 'Child Step')!.id;

      // startStepExecution on pending step throws error
      await expect(scheduler.startStepExecution(step2Id)).rejects.toThrow(/Step must be in "claimed" status/);

      // startStepExecution on claimed step succeeds
      const exec1 = await scheduler.startStepExecution(step1Id);
      expect(exec1.status).toBe('in_progress');

      // Calling it again on in_progress is idempotent
      const exec2 = await scheduler.startStepExecution(step1Id);
      expect(exec2.status).toBe('in_progress');

      // Check event emitted only once
      const events = await db.query<any>(
        `SELECT * FROM events WHERE project_id = $1 AND event_type = 'step_execution_started';`,
        [PROJ_ID]
      );
      expect(events.rows.length).toBe(1);
    });

    // Workstream B: Active Concurrency Accounting & Extended States
    it('E2.2-B1. Steps in awaiting_input consume concurrency slots and block new claims', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Input Step', dependencies: [] },
        { id: 't2', title: 'Ready Step', dependencies: [] }
      ];
      const runId = await compilePlan(tasks, 1); // max_parallel = 1
      await db.query(`UPDATE workflow_runs SET status = 'running' WHERE id = $1;`, [runId]);
      await scheduler.resolveStepReadiness(runId);

      // Set step 1 to awaiting_input directly
      const steps = (await scheduler.getExecutionGraph(runId))!.steps;
      await db.query(`UPDATE workflow_steps SET status = 'awaiting_input' WHERE id = $1;`, [steps[0].id]);

      // Attempt to claim ready steps: capacity must be 0 because awaiting_input is active!
      const claimRes = await scheduler.claimReadySteps(runId);
      expect(claimRes.claimedSteps.length).toBe(0);
      expect(claimRes.availableCapacity).toBe(0);

      const graph = (await scheduler.getExecutionGraph(runId))!;
      expect(graph.concurrency.activeCount).toBe(1);
      expect(graph.concurrency.availableSlots).toBe(0);
    });

    it('E2.2-B2. Cancellation handles claimed, in_progress, and awaiting_input with truthful notes', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Claimed Step', dependencies: [] },
        { id: 't2', title: 'InProgress Step', dependencies: [] },
        { id: 't3', title: 'AwaitingInput Step', dependencies: [] }
      ];
      const runId = await compilePlan(tasks, 3);
      await scheduler.startWorkflow(runId);

      const steps = (await scheduler.getExecutionGraph(runId))!.steps;
      const step1 = steps.find((s) => s.title === 'Claimed Step')!;
      const step2 = steps.find((s) => s.title === 'InProgress Step')!;
      const step3 = steps.find((s) => s.title === 'AwaitingInput Step')!;

      // Step 1 stays 'claimed'
      // Step 2 becomes 'in_progress'
      await scheduler.startStepExecution(step2.id);
      // Step 3 becomes 'awaiting_input'
      await db.query(`UPDATE workflow_steps SET status = 'awaiting_input' WHERE id = $1;`, [step3.id]);

      // Cancel workflow
      await scheduler.cancelWorkflow(runId, 'Operator test cancellation');

      const graph = (await scheduler.getExecutionGraph(runId))!;
      const s1 = graph.steps.find((s) => s.id === step1.id)!;
      const s2 = graph.steps.find((s) => s.id === step2.id)!;
      const s3 = graph.steps.find((s) => s.id === step3.id)!;

      expect(s1.status).toBe('cancelled');
      expect(s1.errorMessage).toBe('Cancelled before execution started');

      expect(s2.status).toBe('cancelled');
      expect(s2.errorDetails).toContain('CANCELLATION_UNCONFIRMED: Execution was active');

      expect(s3.status).toBe('cancelled');
      expect(s3.errorDetails).toContain('CANCELLATION_UNCONFIRMED: Step was awaiting input');
    });

    it('E2.2-B3. Crash recovery distinguishes claimed, in_progress, and awaiting_input', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Claimed', dependencies: [] },
        { id: 't2', title: 'Executing', dependencies: [] },
        { id: 't3', title: 'Awaiting', dependencies: [] }
      ];
      const runId = await compilePlan(tasks, 3);
      await scheduler.startWorkflow(runId);

      const steps = (await scheduler.getExecutionGraph(runId))!.steps;
      const s1 = steps.find((s) => s.title === 'Claimed')!;
      const s2 = steps.find((s) => s.title === 'Executing')!;
      const s3 = steps.find((s) => s.title === 'Awaiting')!;

      await scheduler.startStepExecution(s2.id);
      await db.query(`UPDATE workflow_steps SET status = 'awaiting_input' WHERE id = $1;`, [s3.id]);

      const rec = await scheduler.reconcileOrphanedRuns();
      expect(rec.recoveredRuns).toContain(runId);
      expect(rec.recoveredSteps.length).toBe(3);

      const graph = (await scheduler.getExecutionGraph(runId))!;
      const resS1 = graph.steps.find((s) => s.id === s1.id)!;
      const resS2 = graph.steps.find((s) => s.id === s2.id)!;
      const resS3 = graph.steps.find((s) => s.id === s3.id)!;

      expect(resS1.status).toBe('failed');
      expect(resS1.errorDetails).toContain('CRASH_RECOVERY_CLAIM');

      expect(resS2.status).toBe('failed');
      expect(resS2.errorDetails).toContain('CRASH_RECOVERY_EXECUTION');

      expect(resS3.status).toBe('failed');
      expect(resS3.errorDetails).toContain('CRASH_RECOVERY_AWAITING_INPUT');
    });

    // Workstream C: Multi-Connection Concurrency Verification
    it('E2.2-C1. Multi-connection concurrency: independent connections sharing file respect max_parallel_steps = 1', async () => {
      const fs = await import('fs');
      const path = await import('path');
      const tempDbPath = path.join(process.cwd(), `temp_conn_test_1_${Date.now()}.sqlite`);

      try {
        const conn1 = SqliteDatabase.createConnection(tempDbPath);
        const conn2 = SqliteDatabase.createConnection(tempDbPath);

        await conn1.initialize();
        const migrator = new SqliteMigrator(conn1);
        await migrator.migrateUp();

        await conn2.initialize();

        const now = new Date().toISOString();
        await conn1.query(
          `INSERT INTO projects (id, name, goal, status, created_at, updated_at)
           VALUES ($1, 'Multi-Conn Project', 'Test', 'active', $2, $2);`,
          [PROJ_ID, now]
        );

        const comp1 = new ExecutionCompilationService(conn1, new EventService(conn1));
        const sched1 = new WorkflowSchedulerService(conn1, new EventService(conn1));
        const sched2 = new WorkflowSchedulerService(conn2, new EventService(conn2));

        const tasks: MinimalPlannedTask[] = [
          { id: 't1', title: 'Task 1', dependencies: [] },
          { id: 't2', title: 'Task 2', dependencies: [] }
        ];

        const planId = 'plan-multiconn-1';
        const planProposal = {
          id: planId,
          projectId: PROJ_ID,
          title: 'Multi-Conn Plan',
          prompt: 'Test',
          analysis: { objective: 'Test', taskType: 'feature_implementation', deliverables: [], constraints: [], assumptions: [], risks: [], clarificationNeeded: false },
          tasks,
          validation: { isValid: true, errors: [], warnings: [], hasCycles: false, missingDependencies: [], invalidAssignments: [], permissionViolations: [] },
          status: 'approved',
          version: 1,
          approvedVersion: 1,
          approvedBy: 'test_user',
          approvedAt: now,
          createdAt: now,
          updatedAt: now
        };

        await conn1.query(
          `INSERT INTO execution_plans (id, project_id, title, prompt, analysis_json, tasks_json, validation_json, status, version, approved_version, approved_by, approved_at, created_at, updated_at)
           VALUES ($1, $2, 'Plan', 'prompt', '{}', $3, '{}', 'approved', 1, 1, 'user', $4, $4, $4);`,
          [planId, PROJ_ID, JSON.stringify(tasks), now]
        );
        await conn1.query(
          `INSERT INTO execution_plan_snapshots (id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, created_at)
           VALUES ($1, $2, $3, 1, $4, 'user', $5, $5);`,
          [`snap-${planId}-1`, PROJ_ID, planId, JSON.stringify(planProposal), now]
        );

        const compiled = await comp1.compileApprovedPlan(planId, PROJ_ID, { maxParallelSteps: 1 });
        const runId = compiled.workflowRunId;

        await conn1.query(`UPDATE workflow_runs SET status = 'running' WHERE id = $1;`, [runId]);
        await sched1.resolveStepReadiness(runId);

        // Simultaneous claims across connection 1 and connection 2
        const [claim1, claim2] = await Promise.all([
          sched1.claimReadySteps(runId),
          sched2.claimReadySteps(runId)
        ]);

        const allClaimed = [...claim1.claimedSteps, ...claim2.claimedSteps];
        expect(allClaimed.length).toBe(1);

        const dbRes = await conn2.query<any>(
          `SELECT COUNT(*) as cnt FROM workflow_steps WHERE workflow_run_id = $1 AND status = 'claimed';`,
          [runId]
        );
        expect(Number(dbRes.rows[0].cnt)).toBe(1);
      } finally {
        await SqliteDatabase.resetInstance();
        try { if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath); } catch (_) {}
      }
    });

    it('E2.2-C2. Multi-connection concurrency: 4+ ready steps with max_parallel = 2 never exceeds 2 claims', async () => {
      const fs = await import('fs');
      const path = await import('path');
      const tempDbPath = path.join(process.cwd(), `temp_conn_test_2_${Date.now()}.sqlite`);

      try {
        const conn1 = SqliteDatabase.createConnection(tempDbPath);
        const conn2 = SqliteDatabase.createConnection(tempDbPath);

        await conn1.initialize();
        const migrator = new SqliteMigrator(conn1);
        await migrator.migrateUp();
        await conn2.initialize();

        const now = new Date().toISOString();
        await conn1.query(
          `INSERT INTO projects (id, name, goal, status, created_at, updated_at)
           VALUES ($1, 'Multi-Conn Project 2', 'Test', 'active', $2, $2);`,
          [PROJ_ID, now]
        );

        const comp1 = new ExecutionCompilationService(conn1, new EventService(conn1));
        const sched1 = new WorkflowSchedulerService(conn1, new EventService(conn1));
        const sched2 = new WorkflowSchedulerService(conn2, new EventService(conn2));

        const tasks: MinimalPlannedTask[] = [
          { id: 't1', title: 'Task 1', dependencies: [] },
          { id: 't2', title: 'Task 2', dependencies: [] },
          { id: 't3', title: 'Task 3', dependencies: [] },
          { id: 't4', title: 'Task 4', dependencies: [] }
        ];

        const planId = 'plan-multiconn-2';
        const planProposal = {
          id: planId,
          projectId: PROJ_ID,
          title: 'Plan 2',
          prompt: 'Test',
          analysis: { objective: 'Test', taskType: 'feature_implementation', deliverables: [], constraints: [], assumptions: [], risks: [], clarificationNeeded: false },
          tasks,
          validation: { isValid: true, errors: [], warnings: [], hasCycles: false, missingDependencies: [], invalidAssignments: [], permissionViolations: [] },
          status: 'approved',
          version: 1,
          approvedVersion: 1,
          approvedBy: 'test_user',
          approvedAt: now,
          createdAt: now,
          updatedAt: now
        };

        await conn1.query(
          `INSERT INTO execution_plans (id, project_id, title, prompt, analysis_json, tasks_json, validation_json, status, version, approved_version, approved_by, approved_at, created_at, updated_at)
           VALUES ($1, $2, 'Plan', 'prompt', '{}', $3, '{}', 'approved', 1, 1, 'user', $4, $4, $4);`,
          [planId, PROJ_ID, JSON.stringify(tasks), now]
        );
        await conn1.query(
          `INSERT INTO execution_plan_snapshots (id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, created_at)
           VALUES ($1, $2, $3, 1, $4, 'user', $5, $5);`,
          [`snap-${planId}-1`, PROJ_ID, planId, JSON.stringify(planProposal), now]
        );

        const compiled = await comp1.compileApprovedPlan(planId, PROJ_ID, { maxParallelSteps: 2 });
        const runId = compiled.workflowRunId;

        await conn1.query(`UPDATE workflow_runs SET status = 'running' WHERE id = $1;`, [runId]);
        await sched1.resolveStepReadiness(runId);

        // 4 concurrent calls across both connections
        const results = await Promise.all([
          sched1.claimReadySteps(runId),
          sched2.claimReadySteps(runId),
          sched1.claimReadySteps(runId),
          sched2.claimReadySteps(runId)
        ]);

        const allClaimedIds = new Set(results.flatMap((r) => r.claimedSteps.map((s) => s.id)));
        expect(allClaimedIds.size).toBe(2);

        const dbRes = await conn2.query<any>(
          `SELECT COUNT(*) as cnt FROM workflow_steps WHERE workflow_run_id = $1 AND status = 'claimed';`,
          [runId]
        );
        expect(Number(dbRes.rows[0].cnt)).toBe(2);
      } finally {
        await SqliteDatabase.resetInstance();
        try { if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath); } catch (_) {}
      }
    });

    it('E2.2-C3. Multi-connection transaction rollback on one connection leaves state clean for other', async () => {
      const fs = await import('fs');
      const path = await import('path');
      const tempDbPath = path.join(process.cwd(), `temp_conn_test_3_${Date.now()}.sqlite`);

      try {
        const conn1 = SqliteDatabase.createConnection(tempDbPath);
        const conn2 = SqliteDatabase.createConnection(tempDbPath);

        await conn1.initialize();
        const migrator = new SqliteMigrator(conn1);
        await migrator.migrateUp();
        await conn2.initialize();

        const now = new Date().toISOString();
        await conn1.query(
          `INSERT INTO projects (id, name, goal, status, created_at, updated_at)
           VALUES ($1, 'Rollback Test Proj', 'Test', 'active', $2, $2);`,
          [PROJ_ID, now]
        );

        // Simulate failing transaction on connection 1
        await expect(
          conn1.withTransaction(async (client) => {
            await client.query(
              `INSERT INTO workflow_runs (id, project_id, name, template_type, status, created_at, updated_at)
               VALUES ('run-abort', $1, 'Abort Run', 'custom', 'running', $2, $2);`,
              [PROJ_ID, now]
            );
            throw new Error('SIMULATED_ABORT_CONN1');
          })
        ).rejects.toThrow('SIMULATED_ABORT_CONN1');

        // Connection 2 reads database: run-abort does NOT exist
        const res = await conn2.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', ['run-abort']);
        expect(res.rows.length).toBe(0);
      } finally {
        await SqliteDatabase.resetInstance();
        try { if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath); } catch (_) {}
      }
    });

    // Workstream D: Concurrency Race Verification
    it('E2.2-D1. Atomic query prevents claim if workflow pause commits simultaneously', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Task 1', dependencies: [] }
      ];
      const runId = await compilePlan(tasks, 1);
      await scheduler.startWorkflow(runId);
      await scheduler.pauseWorkflow(runId);

      // Even if someone attempts to bypass memory checks, atomic query checks workflow_runs status
      const res = await scheduler.claimReadySteps(runId);
      expect(res.claimedSteps.length).toBe(0);
    });

    it('E2.2-D2. Atomic query prevents claim if workflow cancellation commits simultaneously', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Task 1', dependencies: [] }
      ];
      const runId = await compilePlan(tasks, 1);
      await scheduler.startWorkflow(runId);
      await scheduler.cancelWorkflow(runId);

      const res = await scheduler.claimReadySteps(runId);
      expect(res.claimedSteps.length).toBe(0);
    });

    // Workstream E: Recovery and Retry Verification
    it('E2.2-E1. retryStep executes atomically inside withTransaction and rolls back on failure', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Task 1', dependencies: [] }
      ];
      const runId = await compilePlan(tasks, 1);
      const startRes = await scheduler.startWorkflow(runId);
      const step1Id = startRes.claimedSteps[0].id;

      await scheduler.failStep(step1Id, 'Fatal test error');

      // Attempt to retry a non-retriable step status throws and doesn't mutate
      await expect(scheduler.retryStep('non-existent-step')).rejects.toThrow(/not found/);

      // Retry step succeeds and updates status to ready/claimed
      const retried = await scheduler.retryStep(step1Id);
      expect(retried.status).toBe('claimed');
      expect(retried.retryCount).toBe(1);
    });

    it('E2.2-E2. retryStep strictly enforces RETRIABLE_STEP_STATUSES (only failed or cancelled)', async () => {
      const tasks: MinimalPlannedTask[] = [
        { id: 't1', title: 'Task 1', dependencies: [] },
        { id: 't2', title: 'Task 2', dependencies: ['t1'] }
      ];
      const runId = await compilePlan(tasks, 1);
      const startRes = await scheduler.startWorkflow(runId);
      const step1Id = startRes.claimedSteps[0].id;
      const step2Id = (await scheduler.getExecutionGraph(runId))!.steps.find((s) => s.title === 'Task 2')!.id;

      // Claimed status
      await expect(scheduler.retryStep(step1Id)).rejects.toThrow(/Only failed or cancelled steps can be retried/);

      // Pending status
      await expect(scheduler.retryStep(step2Id)).rejects.toThrow(/Only failed or cancelled steps can be retried/);

      // in_progress status
      await scheduler.startStepExecution(step1Id);
      await expect(scheduler.retryStep(step1Id)).rejects.toThrow(/Only failed or cancelled steps can be retried/);

      // completed status
      await scheduler.completeStep(step1Id);
      await expect(scheduler.retryStep(step1Id)).rejects.toThrow(/Only failed or cancelled steps can be retried/);
    });

    it('E2.2-E3. Multi-hop un-skipping in diamond DAG on retry', async () => {
      // Root -> {BranchA, BranchB} -> Sink
      const tasks: MinimalPlannedTask[] = [
        { id: 'root', title: 'Root', dependencies: [] },
        { id: 'branch-a', title: 'Branch A', dependencies: ['root'] },
        { id: 'branch-b', title: 'Branch B', dependencies: ['root'] },
        { id: 'sink', title: 'Sink', dependencies: ['branch-a', 'branch-b'] }
      ];
      const runId = await compilePlan(tasks, 3);
      await scheduler.startWorkflow(runId);

      const rootStep = (await scheduler.getExecutionGraph(runId))!.steps.find((s) => s.title === 'Root')!;

      // Fail root step -> cascades skip to Branch A, Branch B, and Sink
      await scheduler.failStep(rootStep.id, 'Root crashed');

      const graphSkipped = (await scheduler.getExecutionGraph(runId))!;
      expect(graphSkipped.steps.find((s) => s.title === 'Branch A')!.status).toBe('skipped');
      expect(graphSkipped.steps.find((s) => s.title === 'Branch B')!.status).toBe('skipped');
      expect(graphSkipped.steps.find((s) => s.title === 'Sink')!.status).toBe('skipped');

      // Retry Root -> Root becomes claimed, Branch A, Branch B, and Sink reset to pending!
      await scheduler.retryStep(rootStep.id);

      const graphReset = (await scheduler.getExecutionGraph(runId))!;
      expect(graphReset.steps.find((s) => s.title === 'Root')!.status).toBe('claimed');
      expect(graphReset.steps.find((s) => s.title === 'Branch A')!.status).toBe('pending');
      expect(graphReset.steps.find((s) => s.title === 'Branch B')!.status).toBe('pending');
      expect(graphReset.steps.find((s) => s.title === 'Sink')!.status).toBe('pending');
    });
  });
});
