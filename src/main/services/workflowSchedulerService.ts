import { SqliteDatabase } from '../db/sqliteConnection';
import {
  WorkflowRun,
  WorkflowStep,
  WorkflowStepDependency,
  WorkflowRunStatus,
  WorkflowStepStatus,
  WorkflowExecutionGraph,
  ACTIVE_CONCURRENCY_STATUSES,
  UNSTARTED_STEP_STATUSES,
  EXECUTING_STEP_STATUSES,
  TERMINAL_STEP_STATUSES,
  RETRIABLE_STEP_STATUSES,
  RESERVED_FUTURE_STEP_STATUSES
} from '../../shared/types';
import { EventService } from './eventService';

export interface ResolveReadinessResult {
  newlyReadyStepIds: string[];
  skippedStepIds: string[];
  cycleDetected: boolean;
}

export interface ClaimReadyStepsResult {
  claimedSteps: WorkflowStep[];
  availableCapacity: number;
}

export interface StartWorkflowResult {
  run: WorkflowRun;
  claimedSteps: WorkflowStep[];
  readiness: ResolveReadinessResult;
}

export interface ResumeWorkflowResult {
  run: WorkflowRun;
  claimedSteps: WorkflowStep[];
}

export interface CompleteStepResult {
  step: WorkflowStep;
  newlyReadyStepIds: string[];
  claimedSteps: WorkflowStep[];
  workflowStatus: WorkflowRunStatus;
}

export interface FailStepResult {
  step: WorkflowStep;
  retried: boolean;
  cascadedSkippedStepIds: string[];
  workflowStatus: WorkflowRunStatus;
}

export class WorkflowSchedulerService {
  private db: SqliteDatabase;
  private eventService: EventService;
  // Per-workflow run in-memory dispatch lock to serialize concurrent scheduler ticks
  private runLocks = new Map<string, Promise<unknown>>();

  constructor(db?: SqliteDatabase, eventService?: EventService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService || new EventService(this.db);
  }

  /**
   * Serializes async operations on a per-workflow-run basis.
   */
  private async withRunLock<T>(runId: string, fn: () => Promise<T>): Promise<T> {
    const prevLock = this.runLocks.get(runId) || Promise.resolve();
    let resolveLock: () => void;
    const nextLock = new Promise<void>((resolve) => {
      resolveLock = resolve;
    });
    this.runLocks.set(runId, nextLock);

    try {
      await prevLock;
      return await fn();
    } finally {
      resolveLock!();
      if (this.runLocks.get(runId) === nextLock) {
        this.runLocks.delete(runId);
      }
    }
  }

  /**
   * Deterministically evaluates DAG dependencies for a workflow run.
   * Rules:
   * 1. A step is eligible ('ready') only when ALL of its dependencies are 'completed'.
   * 2. A step with 0 dependencies is eligible immediately if in 'pending'.
   * 3. A step with unfinished dependencies remains 'pending'.
   * 4. A step whose prerequisite failed, cancelled, or skipped cascades to 'skipped'.
   * 5. Cycles or corrupted dependencies are detected and fail safely without infinite loops.
   */
  public async resolveStepReadiness(workflowRunId: string, client?: SqliteDatabase): Promise<ResolveReadinessResult> {
    const runner = client || this.db;
    const now = new Date().toISOString();

    // 1. Fetch all steps for this run, ordered deterministically
    const stepsRes = await runner.query<any>(
      'SELECT * FROM workflow_steps WHERE workflow_run_id = $1 ORDER BY step_index ASC, id ASC;',
      [workflowRunId]
    );
    const steps: WorkflowStep[] = stepsRes.rows.map((r: any) => this.mapRowToStep(r));

    if (steps.length === 0) {
      return { newlyReadyStepIds: [], skippedStepIds: [], cycleDetected: false };
    }

    const stepMap = new Map<string, WorkflowStep>();
    for (const step of steps) {
      stepMap.set(step.id, step);
    }

    // 2. Fetch all dependency edges for this run
    const depsRes = await runner.query<any>(
      'SELECT * FROM workflow_step_dependencies WHERE workflow_run_id = $1;',
      [workflowRunId]
    );

    // Build dependency map: stepId -> Array of dependsOnStepIds
    const stepDependencies = new Map<string, string[]>();
    for (const step of steps) {
      stepDependencies.set(step.id, []);
    }

    // Prefer dedicated workflow_step_dependencies table; fallback to step.dependsOnStepIds
    if (depsRes.rows.length > 0) {
      for (const row of depsRes.rows) {
        if (stepDependencies.has(row.step_id)) {
          stepDependencies.get(row.step_id)!.push(row.depends_on_step_id);
        }
      }
    } else {
      for (const step of steps) {
        if (step.dependsOnStepIds && step.dependsOnStepIds.length > 0) {
          stepDependencies.set(step.id, [...step.dependsOnStepIds]);
        }
      }
    }

    // 3. Cycle Detection among non-terminal steps
    const nonTerminalSteps = steps.filter(
      (s) => !['completed', 'skipped', 'failed', 'cancelled'].includes(s.status)
    );
    const nonTerminalIds = new Set(nonTerminalSteps.map((s) => s.id));

    const inDegree = new Map<string, number>();
    const dependents = new Map<string, string[]>();
    for (const s of nonTerminalSteps) {
      inDegree.set(s.id, 0);
      dependents.set(s.id, []);
    }

    for (const s of nonTerminalSteps) {
      const prereqs = stepDependencies.get(s.id) || [];
      for (const pId of prereqs) {
        if (nonTerminalIds.has(pId)) {
          inDegree.set(s.id, (inDegree.get(s.id) || 0) + 1);
          dependents.get(pId)!.push(s.id);
        }
      }
    }

    const queue: string[] = [];
    for (const [id, deg] of inDegree.entries()) {
      if (deg === 0) queue.push(id);
    }

    let processedCount = 0;
    while (queue.length > 0) {
      const current = queue.shift()!;
      processedCount++;
      for (const depId of dependents.get(current) || []) {
        const newDeg = (inDegree.get(depId) || 0) - 1;
        inDegree.set(depId, newDeg);
        if (newDeg === 0) {
          queue.push(depId);
        }
      }
    }

    let cycleDetected = false;
    if (processedCount < nonTerminalSteps.length) {
      cycleDetected = true;
      // Mark cyclic pending steps as failed safely
      for (const s of nonTerminalSteps) {
        if ((inDegree.get(s.id) || 0) > 0 && s.status === 'pending') {
          await runner.query(
            `UPDATE workflow_steps 
             SET status = 'failed', error_message = 'Dependency cycle detected in workflow DAG.',
                 error_details = 'CIRCULAR_DEPENDENCY: Step is involved in a cycle and cannot be scheduled.'
             WHERE id = $1;`,
            [s.id]
          );
          s.status = 'failed';
        }
      }

      await runner.query(
        `UPDATE workflow_runs 
         SET status = 'failed', error_message = 'Dependency cycle detected in workflow DAG.', updated_at = $1
         WHERE id = $2;`,
        [now, workflowRunId]
      );
    }

    // 4. Resolve readiness and cascading failure/cancellation
    const newlyReadyStepIds: string[] = [];
    const skippedStepIds: string[] = [];

    // Iterative resolution to handle cascading skips in a single pass
    let changed = true;
    while (changed) {
      changed = false;
      for (const step of steps) {
        if (step.status !== 'pending') continue;

        const prereqIds = stepDependencies.get(step.id) || [];

        if (prereqIds.length === 0) {
          // No dependencies -> directly ready!
          await runner.query(
            `UPDATE workflow_steps SET status = 'ready' WHERE id = $1 AND status = 'pending';`,
            [step.id]
          );
          step.status = 'ready';
          newlyReadyStepIds.push(step.id);
          changed = true;
          continue;
        }

        // Check prerequisite statuses
        let allCompleted = true;
        let anyFailedOrSkipped = false;
        let blockingStatus = '';
        let blockingStepId = '';

        for (const pId of prereqIds) {
          const prereqStep = stepMap.get(pId);
          if (!prereqStep) {
            anyFailedOrSkipped = true;
            blockingStatus = 'missing';
            blockingStepId = pId;
            break;
          }

          if (prereqStep.status === 'failed' || prereqStep.status === 'cancelled' || prereqStep.status === 'skipped') {
            anyFailedOrSkipped = true;
            blockingStatus = prereqStep.status;
            blockingStepId = pId;
            break;
          }

          if (prereqStep.status !== 'completed') {
            allCompleted = false;
          }
        }

        if (anyFailedOrSkipped) {
          // Cascade skip to this step
          const errorMsg = `Prerequisite step "${blockingStepId}" is in terminal state "${blockingStatus}".`;
          await runner.query(
            `UPDATE workflow_steps 
             SET status = 'skipped', completed_at = $1, error_message = $2, error_details = $3
             WHERE id = $4 AND status = 'pending';`,
            [now, errorMsg, `CASCADE_SKIP: Prerequisite step ${blockingStepId} entered ${blockingStatus}`, step.id]
          );
          step.status = 'skipped';
          skippedStepIds.push(step.id);
          changed = true;
        } else if (allCompleted) {
          // All prerequisites completed successfully -> mark ready!
          await runner.query(
            `UPDATE workflow_steps SET status = 'ready' WHERE id = $1 AND status = 'pending';`,
            [step.id]
          );
          step.status = 'ready';
          newlyReadyStepIds.push(step.id);
          changed = true;
        }
      }
    }

    return { newlyReadyStepIds, skippedStepIds, cycleDetected };
  }

  /**
   * Concurrency Management & Persistent Step Claiming.
   * Atomically claims eligible ready steps up to the workflow's max_parallel_steps limit.
   */
  public async claimReadySteps(
    workflowRunId: string,
    limit?: number,
    client?: SqliteDatabase
  ): Promise<ClaimReadyStepsResult> {
    return await this.db.withTransaction(async (txClient) => {
      const runner: SqliteDatabase = txClient || client || this.db;
      const now = new Date().toISOString();

      // 1. Fetch workflow run and verify it is running
      const runRes = await runner.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [workflowRunId]);
      if (runRes.rows.length === 0) {
        throw new Error(`Workflow run "${workflowRunId}" not found.`);
      }
      const runRow = runRes.rows[0];

      // Only active 'running' workflows can claim steps
      if (runRow.status !== 'running') {
        return { claimedSteps: [], availableCapacity: 0 };
      }

      const maxParallel = runRow.max_parallel_steps ?? 2;

      // 2. Count active claimed / executing steps in this run
      const activeRes = await runner.query<any>(
        `SELECT COUNT(*) AS active_count FROM workflow_steps
         WHERE workflow_run_id = $1 AND status IN ('claimed', 'in_progress', 'awaiting_input');`,
        [workflowRunId]
      );
      const activeCount = Number(activeRes.rows[0]?.active_count || 0);
      const availableCapacity = Math.max(0, maxParallel - activeCount);

      if (availableCapacity <= 0) {
        return { claimedSteps: [], availableCapacity: 0 };
      }

      const claimCount = limit !== undefined ? Math.min(limit, availableCapacity) : availableCapacity;
      if (claimCount <= 0) {
        return { claimedSteps: [], availableCapacity };
      }

      // 3. Find candidates in deterministic order: step_index ASC, id ASC
      const candidatesRes = await runner.query<any>(
        `SELECT * FROM workflow_steps
         WHERE workflow_run_id = $1 AND status = 'ready'
         ORDER BY step_index ASC, id ASC
         LIMIT $2;`,
        [workflowRunId, claimCount]
      );

      const claimedSteps: WorkflowStep[] = [];

      // 4. Atomically claim each candidate using conditional update with RETURNING *, workflow status check, and active count subquery
      for (const cand of candidatesRes.rows) {
        const updateRes = await runner.query<any>(
          `UPDATE workflow_steps
           SET status = 'claimed', started_at = $1
           WHERE id = $2 AND status = 'ready' AND workflow_run_id = $3
             AND (
               SELECT status FROM workflow_runs WHERE id = $3
             ) = 'running'
             AND (
               SELECT COUNT(*) FROM workflow_steps
               WHERE workflow_run_id = $3 AND status IN ('claimed', 'in_progress', 'awaiting_input')
             ) < (
               SELECT max_parallel_steps FROM workflow_runs WHERE id = $3
             )
           RETURNING *;`,
          [now, cand.id, workflowRunId]
        );

        if (updateRes.rows.length === 1) {
          const claimed = this.mapRowToStep(updateRes.rows[0]);
          claimedSteps.push(claimed);

          // Record audit event for step claimed (reservation, not execution)
          await this.eventService.recordEvent(
            {
              projectId: runRow.project_id,
              eventType: 'step_claimed',
              actorType: 'system',
              actorCategory: 'workflow_execution',
              summary: `Claimed step "${claimed.title || claimed.name}" (${claimed.id}) for execution reservation.`,
              details: {
                workflowRunId,
                stepId: claimed.id,
                stepIndex: claimed.stepIndex,
                activeConcurrency: activeCount + claimedSteps.length,
                maxParallel
              }
            },
            runner
          ).catch(() => {});
        }
      }

      return {
        claimedSteps,
        availableCapacity: availableCapacity - claimedSteps.length
      };
    });
  }

  /**
   * Explicitly transitions a claimed step to in_progress execution.
   * Enforces strict separation between scheduler claim reservation and actual execution.
   */
  public async startStepExecution(stepId: string, client?: SqliteDatabase): Promise<WorkflowStep> {
    const runner = client || this.db;
    const now = new Date().toISOString();

    const stepRes = await runner.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [stepId]);
    if (stepRes.rows.length === 0) {
      throw new Error(`Workflow step "${stepId}" not found.`);
    }
    const stepRow = stepRes.rows[0];

    if (stepRow.status === 'in_progress') {
      // Idempotent: already executing, return without error or duplicate audit event
      return this.mapRowToStep(stepRow);
    }

    if (stepRow.status !== 'claimed') {
      throw new Error(`Cannot start execution for step "${stepId}" in status "${stepRow.status}". Step must be in "claimed" status.`);
    }

    await runner.query(
      `UPDATE workflow_steps
       SET status = 'in_progress', started_at = COALESCE(started_at, $1)
       WHERE id = $2;`,
      [now, stepId]
    );

    const runRes = await runner.query<any>('SELECT project_id FROM workflow_runs WHERE id = $1;', [stepRow.workflow_run_id]);
    const projectId = runRes.rows[0]?.project_id || '';

    await this.eventService.recordEvent(
      {
        projectId,
        eventType: 'step_execution_started',
        actorType: 'system',
        actorCategory: 'workflow_execution',
        summary: `Started execution of workflow step "${stepRow.title || stepRow.name}" (${stepId}).`,
        details: { workflowRunId: stepRow.workflow_run_id, stepId, stepIndex: stepRow.step_index }
      },
      client
    ).catch(() => {});

    const updatedRes = await runner.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [stepId]);
    return this.mapRowToStep(updatedRes.rows[0]);
  }

  /**
   * Starts a workflow run: validates preconditions, transitions status to 'running',
   * resolves DAG dependencies, and claims initial eligible steps.
   */
  public async startWorkflow(workflowRunId: string, client?: SqliteDatabase): Promise<StartWorkflowResult> {
    return await this.withRunLock(workflowRunId, async () => {
      const runner = client || this.db;
      const now = new Date().toISOString();

      const runRes = await runner.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [workflowRunId]);
      if (runRes.rows.length === 0) {
        throw new Error(`Workflow run "${workflowRunId}" not found.`);
      }
      const runRow = runRes.rows[0];

      // Validate source state
      if (runRow.status === 'completed' || runRow.status === 'failed' || runRow.status === 'cancelled') {
        throw new Error(`Cannot start workflow run "${workflowRunId}" in terminal status "${runRow.status}".`);
      }
      if (runRow.status === 'paused') {
        throw new Error(`Workflow run "${workflowRunId}" is paused. Call resumeWorkflow to resume.`);
      }

      // If already running, idempotently re-evaluate readiness and claims
      if (runRow.status !== 'running') {
        await runner.query(
          `UPDATE workflow_runs SET status = 'running', updated_at = $1 WHERE id = $2;`,
          [now, workflowRunId]
        );

        await this.eventService.recordEvent(
          {
            projectId: runRow.project_id,
            eventType: 'workflow_started',
            actorType: 'system',
            actorCategory: 'workflow_execution',
            summary: `Started workflow run "${runRow.name}" (${workflowRunId}).`,
            details: { workflowRunId, previousStatus: runRow.status }
          },
          client
        ).catch(() => {});
      }

      // Resolve step readiness
      const readiness = await this.resolveStepReadiness(workflowRunId, client);

      // Claim ready steps up to concurrency limit
      const { claimedSteps } = await this.claimReadySteps(workflowRunId, undefined, client);

      const updatedRunRes = await runner.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [workflowRunId]);
      return {
        run: this.mapRowToRun(updatedRunRes.rows[0]),
        claimedSteps,
        readiness
      };
    });
  }

  /**
   * Pauses an active workflow run: blocks new step claims immediately.
   * Any already in_progress steps continue their current work, but no new steps will be claimed.
   */
  public async pauseWorkflow(workflowRunId: string, reason?: string, client?: SqliteDatabase): Promise<WorkflowRun> {
    return await this.withRunLock(workflowRunId, async () => {
      const runner = client || this.db;
      const now = new Date().toISOString();

      const runRes = await runner.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [workflowRunId]);
      if (runRes.rows.length === 0) {
        throw new Error(`Workflow run "${workflowRunId}" not found.`);
      }
      const runRow = runRes.rows[0];

      if (runRow.status === 'paused') {
        return this.mapRowToRun(runRow);
      }

      if (runRow.status !== 'running' && runRow.status !== 'waiting_for_assistant' && runRow.status !== 'waiting_for_user') {
        throw new Error(`Cannot pause workflow run "${workflowRunId}" in status "${runRow.status}". Workflow must be running.`);
      }

      await runner.query(
        `UPDATE workflow_runs SET status = 'paused', updated_at = $1 WHERE id = $2;`,
        [now, workflowRunId]
      );

      await this.eventService.recordEvent(
        {
          projectId: runRow.project_id,
          eventType: 'workflow_paused',
          actorType: 'system',
          actorCategory: 'workflow_execution',
          summary: `Paused workflow run "${runRow.name}" (${workflowRunId}). Reason: ${reason || 'User requested pause'}`,
          details: { workflowRunId, reason }
        },
        client
      ).catch(() => {});

      const updatedRes = await runner.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [workflowRunId]);
      return this.mapRowToRun(updatedRes.rows[0]);
    });
  }

  /**
   * Resumes a paused workflow run: transitions to 'running', reconciles DAG dependencies,
   * and claims available capacity up to max_parallel_steps.
   */
  public async resumeWorkflow(workflowRunId: string, client?: SqliteDatabase): Promise<ResumeWorkflowResult> {
    return await this.withRunLock(workflowRunId, async () => {
      const runner = client || this.db;
      const now = new Date().toISOString();

      const runRes = await runner.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [workflowRunId]);
      if (runRes.rows.length === 0) {
        throw new Error(`Workflow run "${workflowRunId}" not found.`);
      }
      const runRow = runRes.rows[0];

      if (runRow.status !== 'paused' && runRow.status !== 'waiting_for_user') {
        throw new Error(`Cannot resume workflow run "${workflowRunId}" in status "${runRow.status}". Workflow must be paused.`);
      }

      await runner.query(
        `UPDATE workflow_runs SET status = 'running', updated_at = $1 WHERE id = $2;`,
        [now, workflowRunId]
      );

      await this.eventService.recordEvent(
        {
          projectId: runRow.project_id,
          eventType: 'workflow_resumed',
          actorType: 'system',
          actorCategory: 'workflow_execution',
          summary: `Resumed workflow run "${runRow.name}" (${workflowRunId}).`,
          details: { workflowRunId }
        },
        client
      ).catch(() => {});

      // Reconcile dependencies
      await this.resolveStepReadiness(workflowRunId, client);

      // Claim eligible steps
      const { claimedSteps } = await this.claimReadySteps(workflowRunId, undefined, client);

      const updatedRes = await runner.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [workflowRunId]);
      return {
        run: this.mapRowToRun(updatedRes.rows[0]),
        claimedSteps
      };
    });
  }

  /**
   * Cancels a workflow run: marks pending, ready, and claimed steps as 'cancelled',
   * and records truthful cancellation state for active steps without falsely claiming provider confirmation.
   */
  public async cancelWorkflow(workflowRunId: string, reason?: string, client?: SqliteDatabase): Promise<WorkflowRun> {
    return await this.withRunLock(workflowRunId, async () => {
      const runner = client || this.db;
      const now = new Date().toISOString();

      const runRes = await runner.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [workflowRunId]);
      if (runRes.rows.length === 0) {
        throw new Error(`Workflow run "${workflowRunId}" not found.`);
      }
      const runRow = runRes.rows[0];

      if (runRow.status === 'cancelled') {
        return this.mapRowToRun(runRow);
      }
      if (runRow.status === 'completed') {
        throw new Error(`Cannot cancel workflow run "${workflowRunId}" because it is already completed.`);
      }

      const cancellationReason = reason || 'Workflow cancelled by user.';

      // 1. Cancel unstarted steps (pending, ready, claimed)
      await runner.query(
        `UPDATE workflow_steps
         SET status = 'cancelled', completed_at = $1, error_message = 'Cancelled before execution started'
         WHERE workflow_run_id = $2 AND status IN ('pending', 'ready', 'claimed');`,
        [now, workflowRunId]
      );

      // 2. Active in-progress steps: record unconfirmed cancellation intent
      const activeStepsRes = await runner.query<any>(
        `SELECT id, name, title, status FROM workflow_steps
         WHERE workflow_run_id = $1 AND status IN ('in_progress', 'awaiting_input');`,
        [workflowRunId]
      );

      for (const activeStep of activeStepsRes.rows) {
        await this.eventService.recordEvent(
          {
            projectId: runRow.project_id,
            eventType: 'step_cancellation_requested',
            actorType: 'system',
            actorCategory: 'workflow_execution',
            summary: `Cancellation requested for active step "${activeStep.title || activeStep.name}" (${activeStep.id}). Outcome unconfirmed.`,
            details: { workflowRunId, stepId: activeStep.id, previousStatus: activeStep.status }
          },
          runner
        ).catch(() => {});
      }

      await runner.query(
        `UPDATE workflow_steps
         SET status = 'cancelled', completed_at = $1,
             error_message = CASE
               WHEN status = 'awaiting_input' THEN 'Cancelled while awaiting input.'
               ELSE 'Cancelled while execution was active.'
             END,
             error_details = CASE
               WHEN status = 'awaiting_input' THEN 'CANCELLATION_UNCONFIRMED: Step was awaiting input when cancellation was requested; external outcome unconfirmed.'
               ELSE 'CANCELLATION_UNCONFIRMED: Execution was active when cancellation was requested; external outcome unconfirmed.'
             END
         WHERE workflow_run_id = $2 AND status IN ('in_progress', 'awaiting_input');`,
        [now, workflowRunId]
      );

      await runner.query(
        `UPDATE workflow_runs
         SET status = 'cancelled', error_message = $1, updated_at = $2
         WHERE id = $3;`,
        [cancellationReason, now, workflowRunId]
      );

      await this.eventService.recordEvent(
        {
          projectId: runRow.project_id,
          eventType: 'workflow_cancelled',
          actorType: 'system',
          actorCategory: 'workflow_execution',
          summary: `Cancelled workflow run "${runRow.name}" (${workflowRunId}). Reason: ${cancellationReason}`,
          details: {
            workflowRunId,
            reason: cancellationReason,
            unconfirmedActiveStepIds: activeStepsRes.rows.map((s: any) => s.id)
          }
        },
        runner
      ).catch(() => {});

      const updatedRes = await runner.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [workflowRunId]);
      return this.mapRowToRun(updatedRes.rows[0]);
    });
  }

  /**
   * Completes a workflow step, unblocks downstream dependencies, claims new ready steps,
   * and reconciles terminal workflow status when all steps finish.
   */
  public async completeStep(
    stepId: string,
    output?: Record<string, unknown>,
    client?: SqliteDatabase
  ): Promise<CompleteStepResult> {
    const runner = client || this.db;
    const now = new Date().toISOString();

    const stepRes = await runner.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [stepId]);
    if (stepRes.rows.length === 0) {
      throw new Error(`Workflow step "${stepId}" not found.`);
    }
    const stepRow = stepRes.rows[0];
    const workflowRunId = stepRow.workflow_run_id;

    const runRes = await runner.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [workflowRunId]);
    const runRow = runRes.rows[0];
    const projectId = runRow?.project_id || '';

    if (stepRow.status !== 'in_progress') {
      throw new Error(`Cannot complete step "${stepId}" in status "${stepRow.status}". Step must be in_progress.`);
    }

    // Execution Integrity Invariants (Stage E.3.1):
    // Check if execution attempts exist for this step
    const execRes = await runner.query<any>(
      `SELECT * FROM step_execution_records
       WHERE workflow_run_id = $1 AND workflow_step_id = $2
       ORDER BY attempt_number DESC LIMIT 1;`,
      [workflowRunId, stepId]
    );

    const latestExec = execRes.rows.length > 0 ? execRes.rows[0] : null;

    if (latestExec) {
      // 1. Outcome must not be unresolved
      if (latestExec.is_outcome_uncertain === 1 || latestExec.execution_state === 'submission_outcome_uncertain') {
        throw new Error(
          `Cannot complete step "${stepId}": latest execution attempt has unresolved outcome uncertainty.`
        );
      }

      // 2. Attempt must have reached response_imported (or already completed)
      if (!['response_imported', 'completed'].includes(latestExec.execution_state)) {
        throw new Error(
          `Cannot complete step "${stepId}": execution attempt ${latestExec.attempt_number} is in state "${latestExec.execution_state}". Expected "response_imported".`
        );
      }

      // 3. Required evidence must exist and belong to this exact execution attempt
      const evidenceRes = await runner.query<any>(
        `SELECT * FROM execution_evidence_records
         WHERE execution_record_id = $1 AND workflow_run_id = $2 AND workflow_step_id = $3;`,
        [latestExec.id, workflowRunId, stepId]
      );

      if (evidenceRes.rows.length === 0) {
        throw new Error(
          `Cannot complete step "${stepId}": required execution evidence missing for attempt ${latestExec.attempt_number}.`
        );
      }

      // 4. Required validation must have passed
      const hasFailedValidation = evidenceRes.rows.some((e: any) => e.validation_passed === 0);
      if (hasFailedValidation) {
        throw new Error(
          `Cannot complete step "${stepId}": execution evidence validation failed.`
        );
      }
    }

    // 5. Rejected human reviews always block completion; required reviewer approval must be satisfied
    const rejectedReviewRes = await runner.query<any>(
      `SELECT id FROM reviews
       WHERE workflow_run_id = $1 AND workflow_step_id = $2
         AND human_approval_status = 'rejected'
       ORDER BY created_at DESC LIMIT 1;`,
      [workflowRunId, stepId]
    );
    const approvedReviewRes = await runner.query<any>(
      `SELECT id, created_at FROM reviews
       WHERE workflow_run_id = $1 AND workflow_step_id = $2
         AND human_approval_status = 'approved'
       ORDER BY created_at DESC LIMIT 1;`,
      [workflowRunId, stepId]
    );

    if (rejectedReviewRes.rows.length > 0 && approvedReviewRes.rows.length === 0) {
      throw new Error(
        `Cannot complete step "${stepId}": human review was rejected. Revise or re-review before completion.`
      );
    }

    if (stepRow.reviewer_required === 1) {
      const approvalRes = await runner.query<any>(
        `SELECT * FROM execution_approval_requests
         WHERE workflow_step_id = $1 AND status = 'approved';`,
        [stepId]
      );
      if (approvedReviewRes.rows.length === 0 && approvalRes.rows.length === 0) {
        throw new Error(
          `Cannot complete step "${stepId}": reviewer approval is required but not satisfied.`
        );
      }
    }

    // 6. Any pending consequential human approval must be resolved
    const pendingApprovalRes = await runner.query<any>(
      `SELECT count(*) as count FROM execution_approval_requests
       WHERE workflow_step_id = $1 AND status = 'pending';`,
      [stepId]
    );
    if (Number(pendingApprovalRes.rows[0]?.count || 0) > 0) {
      throw new Error(
        `Cannot complete step "${stepId}": pending execution approval requests must be decided before completion.`
      );
    }

    return await this.withRunLock(workflowRunId, async () => {
      // 1. Mark step completed and transition execution record atomically
      if (latestExec && latestExec.execution_state !== 'completed') {
        await runner.query(
          `UPDATE step_execution_records
           SET execution_state = 'completed', completed_at = $1, updated_at = $1
           WHERE id = $2;`,
          [now, latestExec.id]
        );
      }

      const contextPackageStr = output ? JSON.stringify(output) : stepRow.context_package;
      await runner.query(
        `UPDATE workflow_steps
         SET status = 'completed', completed_at = $1, context_package = $2, error_message = NULL
         WHERE id = $3;`,
        [now, contextPackageStr, stepId]
      );

      // Audit event
      await this.eventService.recordEvent(
        {
          projectId,
          eventType: 'step_completed',
          actorType: 'system',
          actorCategory: 'workflow_execution',
          summary: `Completed workflow step "${stepRow.title || stepRow.name}" (${stepId}).`,
          details: { workflowRunId, stepId, stepIndex: stepRow.step_index }
        },
        client
      ).catch(() => {});

      // 2. Reconcile DAG readiness
      const { newlyReadyStepIds } = await this.resolveStepReadiness(workflowRunId, client);

      // 3. Claim ready steps if workflow is running
      const { claimedSteps } = await this.claimReadySteps(workflowRunId, undefined, client);

      // 4. Check if workflow is finished
      const allStepsRes = await runner.query<any>(
        'SELECT status FROM workflow_steps WHERE workflow_run_id = $1;',
        [workflowRunId]
      );
      const allStatuses = allStepsRes.rows.map((r: any) => r.status);

      const uncompletedCount = allStatuses.filter(
        (s: string) => !TERMINAL_STEP_STATUSES.includes(s as any)
      ).length;

      let workflowStatus: WorkflowRunStatus = 'running';

      if (uncompletedCount === 0) {
        // All steps have reached terminal status
        const hasFailures = allStatuses.some((s: string) => s === 'failed');
        workflowStatus = hasFailures ? 'failed' : 'completed';

        await runner.query(
          `UPDATE workflow_runs
           SET status = $1, completed_at = $2, updated_at = $2
           WHERE id = $3;`,
          [workflowStatus, now, workflowRunId]
        );

        await this.eventService.recordEvent(
          {
            projectId,
            eventType: workflowStatus === 'completed' ? 'workflow_completed' : 'workflow_failed',
            actorType: 'system',
            actorCategory: 'workflow_execution',
            summary: `Workflow run "${workflowRunId}" finished with status "${workflowStatus}".`,
            details: { workflowRunId, finalStatus: workflowStatus }
          },
          client
        ).catch(() => {});
      }

      const updatedStepRes = await runner.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [stepId]);
      return {
        step: this.mapRowToStep(updatedStepRes.rows[0]),
        newlyReadyStepIds,
        claimedSteps,
        workflowStatus
      };
    });
  }

  /**
   * Fails a workflow step: enforces bounded retries, cascades skips to downstream dependents,
   * and updates overall workflow status when all unblocked work finishes.
   */
  public async failStep(
    stepId: string,
    errorMessage: string,
    options?: { autoRetry?: boolean },
    client?: SqliteDatabase
  ): Promise<FailStepResult> {
    const runner = client || this.db;
    const now = new Date().toISOString();

    const stepRes = await runner.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [stepId]);
    if (stepRes.rows.length === 0) {
      throw new Error(`Workflow step "${stepId}" not found.`);
    }
    const stepRow = stepRes.rows[0];
    const workflowRunId = stepRow.workflow_run_id;

    const runRes = await runner.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [workflowRunId]);
    const runRow = runRes.rows[0];
    const projectId = runRow?.project_id || '';

    return await this.withRunLock(workflowRunId, async () => {
      const maxAttempts = stepRow.max_attempts || 3;
      const currentRetryCount = Math.max(stepRow.retry_count || 0, stepRow.attempt_count || 0);

      // Check auto-retry eligibility
      if (options?.autoRetry && currentRetryCount + 1 < maxAttempts) {
        const nextRetry = currentRetryCount + 1;
        await runner.query(
          `UPDATE workflow_steps
           SET status = 'ready', started_at = NULL, retry_count = $1, attempt_count = $1, error_message = $2, error_details = $2
           WHERE id = $3;`,
          [nextRetry, errorMessage, stepId]
        );

        await this.eventService.recordEvent(
          {
            projectId,
            eventType: 'step_retry_scheduled',
            actorType: 'system',
            actorCategory: 'workflow_execution',
            summary: `Scheduled retry (${nextRetry}/${maxAttempts}) for step "${stepRow.title || stepRow.name}" (${stepId}). Error: ${errorMessage}`,
            details: { workflowRunId, stepId, retryCount: nextRetry, maxAttempts, error: errorMessage }
          },
          client
        ).catch(() => {});

        const updatedStepRes = await runner.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [stepId]);
        return {
          step: this.mapRowToStep(updatedStepRes.rows[0]),
          retried: true,
          cascadedSkippedStepIds: [],
          workflowStatus: 'running'
        };
      }

      // No retries remaining or autoRetry not enabled -> Step fails permanently
      await runner.query(
        `UPDATE workflow_steps
         SET status = 'failed', completed_at = $1, error_message = $2, error_details = $2
         WHERE id = $3;`,
        [now, errorMessage, stepId]
      );

      await this.eventService.recordEvent(
        {
          projectId,
          eventType: 'step_failed',
          actorType: 'system',
          actorCategory: 'workflow_execution',
          summary: `Workflow step "${stepRow.title || stepRow.name}" (${stepId}) failed. Error: ${errorMessage}`,
          details: { workflowRunId, stepId, error: errorMessage }
        },
        client
      ).catch(() => {});

      // Cascade skips to downstream dependent steps
      const { skippedStepIds } = await this.resolveStepReadiness(workflowRunId, client);

      // Check if any other steps in the workflow can proceed
      const allStepsRes = await runner.query<any>(
        'SELECT status FROM workflow_steps WHERE workflow_run_id = $1;',
        [workflowRunId]
      );
      const allStatuses = allStepsRes.rows.map((r: any) => r.status);

      const uncompletedCount = allStatuses.filter(
        (s: string) => !TERMINAL_STEP_STATUSES.includes(s as any)
      ).length;

      let workflowStatus: WorkflowRunStatus = 'running';

      if (uncompletedCount === 0) {
        workflowStatus = 'failed';
        await runner.query(
          `UPDATE workflow_runs
           SET status = 'failed', error_message = $1, completed_at = $2, updated_at = $2
           WHERE id = $3;`,
          [`Step "${stepRow.title || stepRow.name}" failed: ${errorMessage}`, now, workflowRunId]
        );

        await this.eventService.recordEvent(
          {
            projectId,
            eventType: 'workflow_failed',
            actorType: 'system',
            actorCategory: 'workflow_execution',
            summary: `Workflow run "${workflowRunId}" failed due to step failure in "${stepRow.title || stepRow.name}".`,
            details: { workflowRunId, failedStepId: stepId, error: errorMessage }
          },
          client
        ).catch(() => {});
      }

      const updatedStepRes = await runner.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [stepId]);
      return {
        step: this.mapRowToStep(updatedStepRes.rows[0]),
        retried: false,
        cascadedSkippedStepIds: skippedStepIds,
        workflowStatus
      };
    });
  }

  /**
   * Manual user retry for a failed or cancelled step.
   * Enforces max_attempts, resets status to 'ready' (if prerequisites met), un-skips downstream dependents,
   * and revives failed workflows back to 'running'.
   */
  public async retryStep(stepId: string, client?: SqliteDatabase): Promise<WorkflowStep> {
    const runner = client || this.db;
    const now = new Date().toISOString();

    const stepRes = await runner.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [stepId]);
    if (stepRes.rows.length === 0) {
      throw new Error(`Workflow step "${stepId}" not found.`);
    }
    const stepRow = stepRes.rows[0];
    const workflowRunId = stepRow.workflow_run_id;

    if (!RETRIABLE_STEP_STATUSES.includes(stepRow.status as any)) {
      throw new Error(`Cannot retry step "${stepId}" in status "${stepRow.status}". Only failed or cancelled steps can be retried.`);
    }

    const maxAttempts = stepRow.max_attempts || 3;
    const currentRetryCount = Math.max(stepRow.retry_count || 0, stepRow.attempt_count || 0);

    if (currentRetryCount >= maxAttempts) {
      throw new Error(`Maximum retry limit (${maxAttempts}) exceeded for step ${stepRow.title || stepRow.name || stepId}`);
    }

    // Execution Uncertainty Check (Stage E.3.1):
    // If the prior execution attempt failed with unresolved uncertainty, explicit retry authorization is required.
    const latestExecRes = await runner.query<any>(
      `SELECT * FROM step_execution_records
       WHERE workflow_run_id = $1 AND workflow_step_id = $2
       ORDER BY attempt_number DESC LIMIT 1;`,
      [workflowRunId, stepId]
    );

    if (latestExecRes.rows.length > 0) {
      const latestExec = latestExecRes.rows[0];
      if (latestExec.is_outcome_uncertain === 1 || latestExec.execution_state === 'submission_outcome_uncertain') {
        const authRes = await runner.query<any>(
          `SELECT * FROM step_retry_authorizations
           WHERE prior_execution_record_id = $1 AND state IN ('authorized', 'consumed')
           ORDER BY created_at DESC LIMIT 1;`,
          [latestExec.id]
        );
        if (authRes.rows.length === 0) {
          throw new Error(
            `UNCERTAIN_RETRY_BLOCKED: Step "${stepId}" attempt ${latestExec.attempt_number} failed under unresolved outcome uncertainty. Explicit retry authorization is required.`
          );
        }
        const auth = authRes.rows[0];
        if (new Date(auth.expires_at).getTime() <= new Date().getTime()) {
          throw new Error(
            `RETRY_AUTHORIZATION_EXPIRED: Retry authorization for step "${stepId}" has expired.`
          );
        }
      }
    }

    return await this.withRunLock(workflowRunId, async () => {
      return await this.db.withTransaction(async (txClient) => {
        const txRunner: SqliteDatabase = client || txClient;
        const nextRetryCount = currentRetryCount + 1;

        // 1. Check if prerequisites of this step are completed
        const depsRes = await txRunner.query<any>(
          'SELECT depends_on_step_id FROM workflow_step_dependencies WHERE workflow_run_id = $1 AND step_id = $2;',
          [workflowRunId, stepId]
        );
        const prereqIds = depsRes.rows.map((r: any) => r.depends_on_step_id);

        let allPrereqsCompleted = true;
        if (prereqIds.length > 0) {
          const prereqStepsRes = await txRunner.query<any>(
            `SELECT status FROM workflow_steps WHERE id IN (${prereqIds.map((_: any, i: number) => `$${i + 1}`).join(',')});`,
            prereqIds
          );
          allPrereqsCompleted = prereqStepsRes.rows.every((r: any) => r.status === 'completed');
        }

        const newStepStatus: WorkflowStepStatus = allPrereqsCompleted ? 'ready' : 'pending';

        // 2. Reset step status and increment retry_count & attempt_count
        await txRunner.query(
          `UPDATE workflow_steps
           SET status = $1, started_at = NULL, completed_at = NULL, error_message = NULL, error_details = NULL,
               retry_count = $2, attempt_count = $2
           WHERE id = $3;`,
          [newStepStatus, nextRetryCount, stepId]
        );

        // 3. Multi-hop traversal to un-skip downstream steps that were cascaded to 'skipped'
        const allDescendantSkippedIds: string[] = [];
        const queue = [stepId];
        const visited = new Set<string>();

        while (queue.length > 0) {
          const curr = queue.shift()!;
          if (visited.has(curr)) continue;
          visited.add(curr);

          const childDepsRes = await txRunner.query<any>(
            'SELECT step_id FROM workflow_step_dependencies WHERE workflow_run_id = $1 AND depends_on_step_id = $2;',
            [workflowRunId, curr]
          );
          for (const row of childDepsRes.rows) {
            queue.push(row.step_id);
            const childStatusRes = await txRunner.query<any>(
              'SELECT status FROM workflow_steps WHERE id = $1;',
              [row.step_id]
            );
            if (childStatusRes.rows[0]?.status === 'skipped') {
              allDescendantSkippedIds.push(row.step_id);
            }
          }
        }

        for (const skippedId of allDescendantSkippedIds) {
          await txRunner.query(
            `UPDATE workflow_steps
             SET status = 'pending', completed_at = NULL, error_message = NULL, error_details = NULL
             WHERE id = $1 AND status = 'skipped';`,
            [skippedId]
          );
        }

        // 4. Revive workflow run if it was failed
        const runRes = await txRunner.query<any>('SELECT project_id, status FROM workflow_runs WHERE id = $1;', [workflowRunId]);
        const projectId = runRes.rows[0]?.project_id || '';
        if (runRes.rows[0]?.status === 'failed') {
          await txRunner.query(
            `UPDATE workflow_runs
             SET status = 'running', completed_at = NULL, error_message = NULL, updated_at = $1
             WHERE id = $2;`,
            [now, workflowRunId]
          );
        }

        // Record audit event
        await this.eventService.recordEvent(
          {
            projectId,
            eventType: 'step_retried',
            actorType: 'user',
            actorCategory: 'user_action',
            summary: `Retried workflow step "${stepRow.title || stepRow.name}" (${stepId}). Attempt: ${nextRetryCount}/${maxAttempts}`,
            details: { workflowRunId, stepId, retryCount: nextRetryCount, maxAttempts, newStatus: newStepStatus }
          },
          txRunner
        ).catch(() => {});

        // 5. Reconcile DAG readiness and claim ready steps if running
        await this.resolveStepReadiness(workflowRunId, txRunner);
        await this.claimReadySteps(workflowRunId, undefined, txRunner);

        const updatedRes = await txRunner.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [stepId]);
        return this.mapRowToStep(updatedRes.rows[0]);
      });
    });
  }

  /**
   * Startup Crash Recovery.
   * Reconciles persisted state after an unexpected application crash or restart:
   * - Finds active workflow runs ('running', 'waiting_for_assistant').
   * - Safely marks interrupted 'claimed' and 'in_progress' steps as 'failed' with distinct audit notes.
   *   (Never blindly redispatches unverified work).
   * - Pauses the workflow run so the user can inspect and choose how to proceed.
   */
  public async reconcileOrphanedRuns(): Promise<{ recoveredRuns: string[]; recoveredSteps: string[] }> {
    const now = new Date().toISOString();
    const recoveredRuns: string[] = [];
    const recoveredSteps: string[] = [];

    const activeRunsRes = await this.db.query<any>(
      `SELECT id, project_id, name, status FROM workflow_runs
       WHERE status IN ('running', 'waiting_for_assistant');`
    );

    for (const run of activeRunsRes.rows) {
      // 1. Interrupted claimed steps (claimed reservation, unexecuted before crash)
      const claimedStepsRes = await this.db.query<any>(
        `SELECT id, name, title FROM workflow_steps
         WHERE workflow_run_id = $1 AND status = 'claimed';`,
        [run.id]
      );

      for (const step of claimedStepsRes.rows) {
        await this.db.query(
          `UPDATE workflow_steps
           SET status = 'failed', completed_at = $1,
               error_message = 'Interrupted while claimed before execution.',
               error_details = 'CRASH_RECOVERY_CLAIM: Step was claimed but unexecuted when process terminated.'
           WHERE id = $2;`,
          [now, step.id]
        );
        recoveredSteps.push(step.id);
      }

      // 2. Interrupted active steps (active execution when process crashed)
      const inProgressStepsRes = await this.db.query<any>(
        `SELECT id, name, title, status FROM workflow_steps
         WHERE workflow_run_id = $1 AND status IN ('in_progress', 'awaiting_input');`,
        [run.id]
      );

      for (const step of inProgressStepsRes.rows) {
        const isAwaitingInput = step.status === 'awaiting_input';
        await this.db.query(
          `UPDATE workflow_steps
           SET status = 'failed', completed_at = $1,
               error_message = $2,
               error_details = $3
           WHERE id = $4;`,
          [
            now,
            isAwaitingInput ? 'Interrupted while awaiting input.' : 'Interrupted by application restart/crash.',
            isAwaitingInput
              ? 'CRASH_RECOVERY_AWAITING_INPUT: Process terminated while step was awaiting user input.'
              : 'CRASH_RECOVERY_EXECUTION: Process terminated while step was in progress. Unconfirmed provider outcome.',
            step.id
          ]
        );
        recoveredSteps.push(step.id);
      }

      // Transition run to paused so user can review interrupted work safely
      await this.db.query(
        `UPDATE workflow_runs
         SET status = 'paused', error_message = 'Workflow paused after application crash recovery. Inspect interrupted steps.', updated_at = $1
         WHERE id = $2;`,
        [now, run.id]
      );
      recoveredRuns.push(run.id);

      await this.eventService.recordEvent({
        projectId: run.project_id || '',
        eventType: 'workflow_recovered_from_crash',
        actorType: 'system',
        actorCategory: 'workflow_execution',
        summary: `Recovered workflow run "${run.name}" (${run.id}) after application restart. Paused with ${claimedStepsRes.rows.length + inProgressStepsRes.rows.length} interrupted steps.`,
        details: {
          workflowRunId: run.id,
          interruptedClaimedStepIds: claimedStepsRes.rows.map((s: any) => s.id),
          interruptedExecutionStepIds: inProgressStepsRes.rows.map((s: any) => s.id)
        }
      }).catch(() => {});
    }

    return { recoveredRuns, recoveredSteps };
  }

  /**
   * Retrieves full DAG execution graph metadata for inspection and UI display.
   */
  public async getExecutionGraph(workflowRunId: string): Promise<WorkflowExecutionGraph | null> {
    const runRes = await this.db.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [workflowRunId]);
    if (runRes.rows.length === 0) return null;

    const run = this.mapRowToRun(runRes.rows[0]);

    const stepsRes = await this.db.query<any>(
      'SELECT * FROM workflow_steps WHERE workflow_run_id = $1 ORDER BY step_index ASC, id ASC;',
      [workflowRunId]
    );
    const steps = stepsRes.rows.map((r: any) => this.mapRowToStep(r));

    const depsRes = await this.db.query<any>(
      'SELECT * FROM workflow_step_dependencies WHERE workflow_run_id = $1;',
      [workflowRunId]
    );
    const dependencies: WorkflowStepDependency[] = depsRes.rows.map((r: any) => ({
      id: r.id,
      workflowRunId: r.workflow_run_id,
      stepId: r.step_id,
      dependsOnStepId: r.depends_on_step_id,
      createdAt: r.created_at
    }));

    const maxParallel = run.maxParallelSteps ?? 2;
    const activeCount = steps.filter((s) =>
      ACTIVE_CONCURRENCY_STATUSES.includes(s.status as any) ||
      RESERVED_FUTURE_STEP_STATUSES.includes(s.status as any)
    ).length;
    const availableSlots = Math.max(0, maxParallel - activeCount);
    const readyStepIds = steps.filter((s) => s.status === 'ready').map((s) => s.id);

    const stepDepMap = new Map<string, string[]>();
    for (const step of steps) {
      stepDepMap.set(step.id, []);
    }
    for (const dep of dependencies) {
      if (stepDepMap.has(dep.stepId)) {
        stepDepMap.get(dep.stepId)!.push(dep.dependsOnStepId);
      }
    }

    const stepStatusMap = new Map<string, WorkflowStepStatus>();
    for (const step of steps) {
      stepStatusMap.set(step.id, step.status);
    }

    const blockedSteps: Array<{ stepId: string; blockedByStepIds: string[] }> = [];
    for (const step of steps) {
      if (step.status === 'pending') {
        const prereqs = stepDepMap.get(step.id) || [];
        const uncompletedPrereqs = prereqs.filter((pId) => stepStatusMap.get(pId) !== 'completed');
        if (uncompletedPrereqs.length > 0) {
          blockedSteps.push({
            stepId: step.id,
            blockedByStepIds: uncompletedPrereqs
          });
        }
      }
    }

    return {
      run,
      steps,
      dependencies,
      concurrency: {
        maxParallel,
        activeCount,
        availableSlots
      },
      readyStepIds,
      blockedSteps
    };
  }

  private mapRowToRun(row: any): WorkflowRun {
    return {
      id: row.id,
      projectId: row.project_id,
      taskId: row.task_id,
      workflowDefinitionId: row.workflow_definition_id,
      name: row.name,
      templateType: row.template_type,
      status: row.status as WorkflowRunStatus,
      currentStepIndex: row.current_step_index,
      contextSnapshotId: row.context_snapshot_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      completedAt: row.completed_at,
      errorMessage: row.error_message,
      executionPlanId: row.execution_plan_id || null,
      planSnapshotId: row.plan_snapshot_id || null,
      maxParallelSteps: row.max_parallel_steps || 2,
      executionMode: row.execution_mode || 'semi_automatic'
    };
  }

  private mapRowToStep(row: any): WorkflowStep {
    return {
      id: row.id,
      workflowRunId: row.workflow_run_id,
      stepIndex: row.step_index,
      name: row.name,
      stepType: row.step_type,
      assignedAssistantId: row.assigned_assistant_id,
      provider: row.provider,
      status: row.status as WorkflowStepStatus,
      dependsOnStepIds: typeof row.depends_on_step_ids === 'string'
        ? JSON.parse(row.depends_on_step_ids)
        : (row.depends_on_step_ids || []),
      promptPrepared: row.prompt_prepared,
      contextPackage: typeof row.context_package === 'string'
        ? JSON.parse(row.context_package)
        : (row.context_package || {}),
      attemptCount: row.attempt_count,
      maxAttempts: row.max_attempts,
      createdAt: row.created_at,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      errorMessage: row.error_message,
      plannedTaskId: row.planned_task_id || null,
      title: row.title || row.name,
      description: row.description || null,
      agentRole: row.agent_role || null,
      modelId: row.model_id || null,
      permissionLevel: row.permission_level || 1,
      executionMode: row.execution_mode || 'semi_automatic',
      reviewerRequired: Boolean(row.reviewer_required),
      retryCount: row.retry_count || 0,
      errorDetails: row.error_details || null
    };
  }
}
