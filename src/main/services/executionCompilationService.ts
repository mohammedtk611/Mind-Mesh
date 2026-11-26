import crypto from 'crypto';
import { SqliteDatabase } from '../db/sqliteConnection';
import {
  WorkflowRun,
  WorkflowStep,
  WorkflowStepDependency,
  PlanCompilationOptions,
  PlanCompilationResult,
  ExecutionPlanProposal,
  PlannedTaskProposal,
  ProviderId,
  AgentRoleType,
  PermissionLevel,
  WorkflowTemplateType,
  WorkflowRunStatus,
  WorkflowStepStatus
} from '../../shared/types';
import { EventService } from './eventService';

export class ExecutionCompilationService {
  private db: SqliteDatabase;
  private eventService: EventService | null;
  private static activeCompilations = new Map<string, Promise<PlanCompilationResult>>();

  constructor(db?: SqliteDatabase, eventService?: EventService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService || null;
  }

  /**
   * Compiles an explicitly identified approved execution plan snapshot into an executable
   * workflow run with database-enforced DAG dependencies and idempotency.
   */
  public async compileApprovedPlan(
    planId: string,
    projectId: string,
    options?: PlanCompilationOptions
  ): Promise<PlanCompilationResult> {
    await this.db.initialize();

    if (!planId || typeof planId !== 'string' || !planId.trim()) {
      throw new Error('planId must be a non-empty string.');
    }
    if (!projectId || typeof projectId !== 'string' || !projectId.trim()) {
      throw new Error('projectId must be a non-empty string.');
    }

    if (options?.version !== undefined) {
      if (typeof options.version !== 'number' || !Number.isInteger(options.version) || options.version < 1) {
        throw new Error('options.version must be a positive integer.');
      }
    }
    if (options?.snapshotId !== undefined) {
      if (typeof options.snapshotId !== 'string' || !options.snapshotId.trim()) {
        throw new Error('options.snapshotId must be a non-empty string.');
      }
    }

    // 1. Verify project exists
    const projRes = await this.db.query('SELECT id FROM projects WHERE id = $1;', [projectId]);
    if (projRes.rows.length === 0) {
      throw new Error(`Project "${projectId}" not found.`);
    }

    // 2. Fetch plan record and verify project ownership
    const planRes = await this.db.query<any>('SELECT * FROM execution_plans WHERE id = $1;', [planId]);
    if (planRes.rows.length === 0) {
      throw new Error(`Plan "${planId}" not found.`);
    }

    const planRow = planRes.rows[0];

    // Verify project isolation
    if (planRow.project_id !== projectId) {
      throw new Error(`Plan "${planId}" does not belong to project "${projectId}". Access denied.`);
    }

    // Verify plan approval status
    // A plan must be approved to be compiled. Unapproved drafts cannot be compiled.
    if (planRow.status !== 'approved') {
      throw new Error(`Cannot compile plan "${planId}": plan must be in "approved" status before compilation (current status: "${planRow.status}").`);
    }

    // 3. Resolve exact snapshot provenance
    let snapRow: any = null;

    if (options?.snapshotId) {
      const snapRes = await this.db.query<any>(
        'SELECT * FROM execution_plan_snapshots WHERE id = $1 AND plan_id = $2;',
        [options.snapshotId.trim(), planId]
      );
      if (snapRes.rows.length === 0) {
        throw new Error(`Snapshot "${options.snapshotId}" not found for plan "${planId}".`);
      }
      snapRow = snapRes.rows[0];
    } else if (options?.version !== undefined) {
      const snapRes = await this.db.query<any>(
        'SELECT * FROM execution_plan_snapshots WHERE plan_id = $1 AND version = $2;',
        [planId, options.version]
      );
      if (snapRes.rows.length === 0) {
        throw new Error(`Snapshot version ${options.version} not found for plan "${planId}".`);
      }
      snapRow = snapRes.rows[0];
    } else {
      // Use exact recorded approved_version on the plan record (never an arbitrary open LIMIT 1)
      if (planRow.approved_version === null || planRow.approved_version === undefined) {
        throw new Error(`Plan "${planId}" has no recorded approved_version. Cannot compile unapproved plan.`);
      }
      const snapRes = await this.db.query<any>(
        'SELECT * FROM execution_plan_snapshots WHERE plan_id = $1 AND version = $2;',
        [planId, planRow.approved_version]
      );
      if (snapRes.rows.length === 0) {
        throw new Error(`No approved snapshot found for plan "${planId}" version ${planRow.approved_version}.`);
      }
      snapRow = snapRes.rows[0];
    }

    // Verify snapshot project ownership
    if (snapRow.project_id !== projectId) {
      throw new Error(`Snapshot "${snapRow.id}" does not belong to project "${projectId}". Access denied.`);
    }

    // Deduplicate in-flight concurrent compilations for the same snapshot
    const inFlight = ExecutionCompilationService.activeCompilations.get(snapRow.id);
    if (inFlight) {
      return await inFlight;
    }

    const compileTask = this.executeCompilation(planId, projectId, planRow, snapRow, options);
    ExecutionCompilationService.activeCompilations.set(snapRow.id, compileTask);

    try {
      return await compileTask;
    } finally {
      ExecutionCompilationService.activeCompilations.delete(snapRow.id);
    }
  }

  /**
   * Internal execution of plan compilation logic once snapshot provenance is verified.
   */
  private async executeCompilation(
    planId: string,
    projectId: string,
    planRow: any,
    snapRow: any,
    options?: PlanCompilationOptions
  ): Promise<PlanCompilationResult> {
    // 4. Idempotency Check: Return existing compilation result if this snapshot was already compiled
    const existingRunRes = await this.db.query<any>(
      'SELECT * FROM workflow_runs WHERE plan_snapshot_id = $1;',
      [snapRow.id]
    );

    if (existingRunRes.rows.length > 0) {
      const existingRun = existingRunRes.rows[0];
      return await this.buildCompilationResultFromExisting(existingRun, snapRow, planId);
    }

    // 5. Extract and validate snapshot data
    let snapshotData: ExecutionPlanProposal;
    try {
      snapshotData = JSON.parse(snapRow.snapshot_data);
    } catch {
      throw new Error(`Corrupted snapshot data in snapshot "${snapRow.id}".`);
    }

    const tasks: PlannedTaskProposal[] = snapshotData.tasks || [];
    if (!Array.isArray(tasks) || tasks.length === 0) {
      throw new Error(`Cannot compile plan "${planId}": approved snapshot contains no tasks.`);
    }

    // 6. Validate DAG structure and compute topological sort
    const taskMap = new Map<string, PlannedTaskProposal>();
    for (const t of tasks) {
      if (taskMap.has(t.id)) {
        throw new Error(`Duplicate task id "${t.id}" found in snapshot data.`);
      }
      taskMap.set(t.id, t);
    }

    // Check all dependency references exist
    for (const t of tasks) {
      for (const depId of t.dependencies || []) {
        if (!taskMap.has(depId)) {
          throw new Error(`Task "${t.id}" depends on unknown task "${depId}".`);
        }
        if (depId === t.id) {
          throw new Error(`Task "${t.id}" has a self-dependency.`);
        }
      }
    }

    // Topological sort (Kahn's algorithm)
    const inDegree = new Map<string, number>();
    const dependentsMap = new Map<string, string[]>();
    for (const t of tasks) {
      inDegree.set(t.id, (t.dependencies || []).length);
      dependentsMap.set(t.id, []);
    }

    for (const t of tasks) {
      for (const depId of t.dependencies || []) {
        dependentsMap.get(depId)!.push(t.id);
      }
    }

    const queue: string[] = [];
    for (const [taskId, deg] of inDegree.entries()) {
      if (deg === 0) queue.push(taskId);
    }

    const orderedTaskIds: string[] = [];
    while (queue.length > 0) {
      const current = queue.shift()!;
      orderedTaskIds.push(current);

      for (const dependentId of dependentsMap.get(current)!) {
        const newDeg = inDegree.get(dependentId)! - 1;
        inDegree.set(dependentId, newDeg);
        if (newDeg === 0) {
          queue.push(dependentId);
        }
      }
    }

    if (orderedTaskIds.length !== tasks.length) {
      throw new Error(`Cannot compile plan "${planId}": circular dependency cycle detected in plan tasks.`);
    }

    // 7. Generate workflow run and step mappings
    const workflowRunId = `wf-run-${Date.now()}-${crypto.randomUUID().substring(0, 8)}`;
    const now = new Date().toISOString();
    const runName = options?.runName || `Execution: ${planRow.title} (v${snapRow.version})`;
    const maxParallel = options?.maxParallelSteps ?? 2;
    const executionMode = options?.executionMode ?? 'semi_automatic';

    const stepIdMap = new Map<string, string>();
    orderedTaskIds.forEach((taskId, idx) => {
      stepIdMap.set(taskId, `wf-step-${workflowRunId}-${idx + 1}`);
    });

    const compiledSteps: PlanCompilationResult['steps'] = [];
    let totalDependencyCount = 0;

    // 8. Transactional persistence with concurrent race condition safety
    try {
      await this.db.withTransaction(async (client) => {
        const runner = client || this.db;

        // 8a. If an older workflow run exists for this plan and is still unstarted ('ready'),
        // mark it as superseded so only the latest compiled snapshot is active.
        if (planRow.workflow_run_id) {
          await runner.query(`
            UPDATE workflow_runs
            SET status = 'cancelled',
                error_message = 'Superseded by compilation of snapshot version ' || $1,
                updated_at = $2
            WHERE id = $3 AND status = 'ready';
          `, [snapRow.version, now, planRow.workflow_run_id]);
        }

        // 8b. Insert workflow run (enforces UNIQUE(plan_snapshot_id) at DB level)
        await runner.query(`
          INSERT INTO workflow_runs (
            id, project_id, task_id, name, template_type, status, current_step_index,
            execution_plan_id, plan_snapshot_id, max_parallel_steps, execution_mode,
            created_at, updated_at
          ) VALUES ($1, $2, NULL, $3, 'custom', 'ready', 0, $4, $5, $6, $7, $8, $8);
        `, [
          workflowRunId,
          projectId,
          runName,
          planId,
          snapRow.id,
          maxParallel,
          executionMode,
          now
        ]);

        // 8c. Insert workflow steps
        for (let i = 0; i < orderedTaskIds.length; i++) {
          const taskId = orderedTaskIds[i];
          const task = taskMap.get(taskId)!;
          const stepId = stepIdMap.get(taskId)!;
          const mappedDepStepIds = (task.dependencies || []).map(d => stepIdMap.get(d)!);

          // In-degree 0 tasks are initially 'ready'; dependent tasks are 'pending'
          const initialStatus: WorkflowStepStatus = (task.dependencies || []).length === 0 ? 'ready' : 'pending';

          await runner.query(`
            INSERT INTO workflow_steps (
              id, workflow_run_id, step_index, name, step_type, assigned_assistant_id, provider,
              status, depends_on_step_ids, prompt_prepared, context_package, attempt_count, max_attempts,
              planned_task_id, title, description, agent_role, model_id, permission_level, execution_mode,
              reviewer_required, retry_count, created_at
            ) VALUES (
              $1, $2, $3, $4, 'generation', NULL, $5,
              $6, $7, '', $8, 0, 3,
              $9, $10, $11, $12, $13, $14, $15,
              $16, 0, $17
            );
          `, [
            stepId,
            workflowRunId,
            i,
            task.title,
            task.recommendedProvider || 'chatgpt',
            initialStatus,
            JSON.stringify(mappedDepStepIds),
            JSON.stringify({ taskProposal: task }),
            task.id,
            task.title,
            task.description || '',
            task.suggestedAgentRole || 'coding',
            task.recommendedModel || '',
            task.permissionLevel || 1,
            task.executionMode || 'semi_automatic',
            task.reviewerRequired ? 1 : 0,
            now
          ]);

          // 8d. Insert dedicated DAG dependency edges (enforces cross-workflow check via triggers)
          for (const depTaskId of task.dependencies || []) {
            const depStepId = stepIdMap.get(depTaskId)!;
            const depRecordId = `wf-dep-${crypto.randomUUID()}`;

            await runner.query(`
              INSERT INTO workflow_step_dependencies (
                id, workflow_run_id, step_id, depends_on_step_id, created_at
              ) VALUES ($1, $2, $3, $4, $5);
            `, [
              depRecordId,
              workflowRunId,
              stepId,
              depStepId,
              now
            ]);
            totalDependencyCount++;
          }

          compiledSteps.push({
            stepId,
            plannedTaskId: task.id,
            stepIndex: i,
            title: task.title,
            provider: task.recommendedProvider,
            modelId: task.recommendedModel,
            dependencies: task.dependencies || []
          });
        }

        // 8e. Update execution_plans with workflow run linkage (status remains 'approved', NOT 'executing')
        await runner.query(`
          UPDATE execution_plans
          SET workflow_run_id = $1, updated_at = $2
          WHERE id = $3;
        `, [workflowRunId, now, planId]);

        // 8f. Audit event log
        if (this.eventService) {
          await this.eventService.recordEvent({
            projectId,
            eventType: 'workflow_created',
            actorType: 'system',
            actorCategory: 'workflow_execution',
            summary: `Compiled approved plan "${planRow.title}" (v${snapRow.version}) into workflow run "${workflowRunId}" with ${tasks.length} steps.`,
            details: {
              planId,
              snapshotId: snapRow.id,
              version: snapRow.version,
              workflowRunId,
              stepCount: tasks.length,
              dependencyCount: totalDependencyCount
            }
          }, client).catch(() => {});
        }
      });
    } catch (err: any) {
      // Concurrent race condition handling:
      // If another transaction inserted this snapshot concurrently, SQLite throws unique constraint on plan_snapshot_id
      if (err?.message?.includes('UNIQUE constraint failed') && err?.message?.includes('plan_snapshot_id')) {
        const recheckRun = await this.db.query<any>(
          'SELECT * FROM workflow_runs WHERE plan_snapshot_id = $1;',
          [snapRow.id]
        );
        if (recheckRun.rows.length > 0) {
          return await this.buildCompilationResultFromExisting(recheckRun.rows[0], snapRow, planId);
        }
      }
      throw err;
    }

    return {
      workflowRunId,
      planId,
      snapshotId: snapRow.id,
      version: snapRow.version,
      stepCount: tasks.length,
      dependencyCount: totalDependencyCount,
      steps: compiledSteps
    };
  }

  /**
   * Helper to build PlanCompilationResult from an existing workflow run.
   */
  private async buildCompilationResultFromExisting(
    runRow: any,
    snapRow: any,
    planId: string
  ): Promise<PlanCompilationResult> {
    const stepsRes = await this.db.query<any>(
      'SELECT * FROM workflow_steps WHERE workflow_run_id = $1 ORDER BY step_index ASC;',
      [runRow.id]
    );
    const depsRes = await this.db.query<any>(
      'SELECT * FROM workflow_step_dependencies WHERE workflow_run_id = $1;',
      [runRow.id]
    );

    return {
      workflowRunId: runRow.id,
      planId,
      snapshotId: snapRow.id,
      version: snapRow.version,
      stepCount: stepsRes.rows.length,
      dependencyCount: depsRes.rows.length,
      steps: stepsRes.rows.map(s => ({
        stepId: s.id,
        plannedTaskId: s.planned_task_id || s.name,
        stepIndex: s.step_index,
        title: s.title || s.name,
        provider: s.provider,
        modelId: s.model_id || '',
        dependencies: typeof s.depends_on_step_ids === 'string'
          ? JSON.parse(s.depends_on_step_ids)
          : (s.depends_on_step_ids || [])
      }))
    };
  }

  /**
   * Retrieves compiled workflow details including steps and DAG dependency edges.
   */
  public async getCompiledWorkflowDetails(
    workflowRunId: string,
    projectId: string
  ): Promise<{
    run: WorkflowRun;
    steps: WorkflowStep[];
    dependencies: WorkflowStepDependency[];
  } | null> {
    await this.db.initialize();

    const runRes = await this.db.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [workflowRunId]);
    if (runRes.rows.length === 0) return null;

    const runRow = runRes.rows[0];
    if (runRow.project_id !== projectId) {
      throw new Error(`Workflow run "${workflowRunId}" does not belong to project "${projectId}". Access denied.`);
    }

    const stepsRes = await this.db.query<any>(
      'SELECT * FROM workflow_steps WHERE workflow_run_id = $1 ORDER BY step_index ASC;',
      [workflowRunId]
    );

    const depsRes = await this.db.query<any>(
      'SELECT * FROM workflow_step_dependencies WHERE workflow_run_id = $1;',
      [workflowRunId]
    );

    const run: WorkflowRun = {
      id: runRow.id,
      projectId: runRow.project_id,
      taskId: runRow.task_id,
      workflowDefinitionId: runRow.workflow_definition_id,
      name: runRow.name,
      templateType: runRow.template_type as WorkflowTemplateType,
      status: runRow.status as WorkflowRunStatus,
      currentStepIndex: runRow.current_step_index,
      contextSnapshotId: runRow.context_snapshot_id,
      createdAt: runRow.created_at,
      updatedAt: runRow.updated_at,
      completedAt: runRow.completed_at,
      errorMessage: runRow.error_message,
      executionPlanId: runRow.execution_plan_id || null,
      planSnapshotId: runRow.plan_snapshot_id || null,
      maxParallelSteps: runRow.max_parallel_steps || 2,
      executionMode: runRow.execution_mode || 'semi_automatic'
    };

    const steps: WorkflowStep[] = stepsRes.rows.map(r => ({
      id: r.id,
      workflowRunId: r.workflow_run_id,
      stepIndex: r.step_index,
      name: r.name,
      stepType: r.step_type,
      assignedAssistantId: r.assigned_assistant_id,
      provider: r.provider as ProviderId,
      status: r.status as WorkflowStepStatus,
      dependsOnStepIds: typeof r.depends_on_step_ids === 'string'
        ? JSON.parse(r.depends_on_step_ids)
        : r.depends_on_step_ids || [],
      promptPrepared: r.prompt_prepared,
      contextPackage: typeof r.context_package === 'string'
        ? JSON.parse(r.context_package)
        : r.context_package || {},
      attemptCount: r.attempt_count,
      maxAttempts: r.max_attempts,
      createdAt: r.created_at,
      startedAt: r.started_at,
      completedAt: r.completed_at,
      errorMessage: r.error_message,
      plannedTaskId: r.planned_task_id || null,
      title: r.title || r.name,
      description: r.description || null,
      agentRole: r.agent_role || null,
      modelId: r.model_id || null,
      permissionLevel: r.permission_level || 1,
      executionMode: r.execution_mode || 'semi_automatic',
      reviewerRequired: Boolean(r.reviewer_required),
      retryCount: r.retry_count || 0,
      errorDetails: r.error_details || null
    }));

    const dependencies: WorkflowStepDependency[] = depsRes.rows.map(r => ({
      id: r.id,
      workflowRunId: r.workflow_run_id,
      stepId: r.step_id,
      dependsOnStepId: r.depends_on_step_id,
      createdAt: r.created_at
    }));

    return { run, steps, dependencies };
  }
}
