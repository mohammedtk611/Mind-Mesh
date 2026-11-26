import { SqliteDatabase } from '../db/sqliteConnection';
import {
  WorkflowDefinition,
  WorkflowRun,
  WorkflowStep,
  WorkflowTemplateType,
  WorkflowRunStatus,
  WorkflowStepStatus,
  WorkflowExecutionGraph,
  ProviderId,
  RETRIABLE_STEP_STATUSES
} from '../../shared/types';
import { EventService } from './eventService';
import { DocumentationService } from './documentationService';
import { RetrievalService } from './retrievalService';
import { WorkflowSchedulerService } from './workflowSchedulerService';

export const WORKFLOW_TEMPLATES: Array<{
  id: WorkflowTemplateType;
  name: string;
  description: string;
  stepsCount: number;
  roles: string[];
}> = [
  {
    id: 'single_assistant',
    name: 'Single Assistant Task',
    description: 'One assistant receives task, context, and requirements to generate deliverable.',
    stepsCount: 1,
    roles: ['Executor']
  },
  {
    id: 'independent_comparison',
    name: 'Independent Multi-Assistant Comparison',
    description: 'Two or more assistants receive identical instructions; outputs collected for side-by-side comparison.',
    stepsCount: 3,
    roles: ['Primary Assistant', 'Comparative Assistant', 'Synthesizer']
  },
  {
    id: 'draft_and_critique',
    name: 'Draft and Critique',
    description: 'First assistant generates initial draft; second assistant critiques against acceptance criteria.',
    stepsCount: 2,
    roles: ['Author', 'Critique Reviewer']
  },
  {
    id: 'draft_critique_revision',
    name: 'Draft, Critique, and Revision',
    description: 'First assistant drafts, second critiques, and primary assistant refines based on review findings.',
    stepsCount: 3,
    roles: ['Author', 'Critique Reviewer', 'Reviser']
  },
  {
    id: 'specialist_collaboration',
    name: 'Specialist Collaboration',
    description: 'Multi-stage workflow with research, architecture planning, and verification gates.',
    stepsCount: 3,
    roles: ['Researcher', 'Architect', 'Quality Assurance']
  },
  {
    id: 'custom',
    name: 'User-Defined Workflow',
    description: 'Custom sequenced assistant steps, review gates, and acceptance conditions.',
    stepsCount: 2,
    roles: ['Step 1', 'Step 2']
  }
];

export class WorkflowService {
  private db: SqliteDatabase;
  private eventService: EventService;
  private docService: DocumentationService | null;
  private retrievalService: RetrievalService;
  private scheduler: WorkflowSchedulerService;

  constructor(
    db?: SqliteDatabase,
    eventServiceOrRetrieval?: EventService | RetrievalService,
    docService?: DocumentationService,
    retrievalService?: RetrievalService
  ) {
    this.db = db || SqliteDatabase.getInstance();

    if (eventServiceOrRetrieval && (eventServiceOrRetrieval as any).retrieveContext) {
      this.retrievalService = eventServiceOrRetrieval as RetrievalService;
      this.eventService = new EventService(this.db);
    } else {
      this.eventService = (eventServiceOrRetrieval as EventService) || new EventService(this.db);
      this.retrievalService = retrievalService || new RetrievalService(this.db);
    }
    this.docService = docService || null;
    this.scheduler = new WorkflowSchedulerService(this.db, this.eventService);
  }

  public getTemplates() {
    return WORKFLOW_TEMPLATES;
  }

  public getScheduler(): WorkflowSchedulerService {
    return this.scheduler;
  }

  public createRun = (data: Parameters<WorkflowService['createWorkflowRun']>[0]) => this.createWorkflowRun(data);
  public startRun = (runId: string) => this.startWorkflowRun(runId);
  public pauseRun = (runId: string, reason?: string) => this.pauseWorkflowRun(runId, reason);
  public resumeRun = (runId: string) => this.resumeWorkflowRun(runId);
  public cancelRun = (runId: string, reason?: string) => this.cancelWorkflowRun(runId, reason);
  public retryWorkflowStep = (stepId: string) => this.retryStep(stepId);
  public getRunDetails = (runId: string) => this.getWorkflowRunDetails(runId);
  public getExecutionGraph = (runId: string) => this.scheduler.getExecutionGraph(runId);
  public pauseWorkflowRun = (runId: string, reason?: string) => this.scheduler.pauseWorkflow(runId, reason);
  public resumeWorkflowRun = (runId: string) => this.scheduler.resumeWorkflow(runId);
  public claimReadySteps = (runId: string, limit?: number) => this.scheduler.claimReadySteps(runId, limit);
  public startStepExecution = (stepId: string) => this.scheduler.startStepExecution(stepId);
  public completeStep = (stepId: string, output?: Record<string, unknown>) => this.scheduler.completeStep(stepId, output);
  public failStep = (stepId: string, errorMessage: string, options?: { autoRetry?: boolean }) => this.scheduler.failStep(stepId, errorMessage, options);
  public reconcileOrphanedRuns = () => this.scheduler.reconcileOrphanedRuns();

  /**
   * Create a new workflow run from a template or custom configuration
   */
  public async createWorkflowRun(data: {
    projectId: string;
    taskId?: string;
    templateType: WorkflowTemplateType;
    name?: string;
    assistantAssignments: Record<string, string>; // role/step -> provider or assistantId
    customConfig?: Record<string, unknown>;
  }): Promise<WorkflowRun> {
    const runId = `wf-run-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const template = WORKFLOW_TEMPLATES.find((t) => t.id === data.templateType) || WORKFLOW_TEMPLATES[0];
    const runName = data.name || `${template.name} (${new Date().toLocaleTimeString()})`;

    return await this.db.withTransaction(async (client) => {
      const runner = client || this.db;

      // 1. Insert workflow run
      await runner.query(`
        INSERT INTO workflow_runs (
          id, project_id, task_id, name, template_type, status, current_step_index, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, 'ready', 0, $6, $7);
      `, [runId, data.projectId, data.taskId || null, runName, data.templateType, now, now]);

      // 2. Generate workflow steps based on template
      const stepDefs = this.generateStepDefinitions(data.templateType, data.assistantAssignments, runId);
      for (const step of stepDefs) {
        await runner.query(`
          INSERT INTO workflow_steps (
            id, workflow_run_id, step_index, name, step_type, assigned_assistant_id, provider,
            status, depends_on_step_ids, prompt_prepared, context_package, attempt_count, max_attempts, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0, 3, $12);
        `, [
          step.id,
          runId,
          step.stepIndex,
          step.name,
          step.stepType,
          step.assignedAssistantId || null,
          step.provider || null,
          step.status,
          JSON.stringify(step.dependsOnStepIds),
          step.promptPrepared || '',
          JSON.stringify(step.contextPackage || {}),
          now
        ]);
      }

      await this.eventService.recordEvent({
        projectId: data.projectId,
        eventType: 'workflow_created',
        actorType: 'user',
        actorCategory: 'user_action',
        taskId: data.taskId,
        summary: `Created workflow "${runName}" (${data.templateType})`,
        details: { runId, templateType: data.templateType, stepCount: stepDefs.length }
      }, client);

      if (this.docService) {
        await this.docService.queueRevision(data.projectId);
      }

      const res = await runner.query('SELECT * FROM workflow_runs WHERE id = $1;', [runId]);
      return this.mapRowToRun(res.rows[0]);
    });
  }

  /**
   * Start a workflow run: prepares context for initial step(s) and advances state to running
   */
  public async startWorkflowRun(runId: string): Promise<WorkflowRun> {
    const runRes = await this.db.query('SELECT * FROM workflow_runs WHERE id = $1;', [runId]);
    if (runRes.rows.length === 0) throw new Error(`Workflow run ${runId} not found.`);
    const run = this.mapRowToRun(runRes.rows[0]);

    if (run.status !== 'draft' && run.status !== 'ready') {
      throw new Error(`Cannot start workflow run in status ${run.status}`);
    }

    // Check if this run is a compiled execution plan DAG run or has explicit dependencies
    const depsRes = await this.db.query<any>(
      'SELECT COUNT(*) as count FROM workflow_step_dependencies WHERE workflow_run_id = $1;',
      [runId]
    );
    const depCount = Number(depsRes.rows[0]?.count || 0);

    if (depCount > 0 || run.executionPlanId || run.planSnapshotId) {
      const startResult = await this.scheduler.startWorkflow(runId);
      return startResult.run;
    }

    // Prepare context for first step (legacy template workflows)
    const stepsRes = await this.db.query('SELECT * FROM workflow_steps WHERE workflow_run_id = $1 ORDER BY step_index ASC;', [runId]);
    const steps = stepsRes.rows.map(r => this.mapRowToStep(r));
    const firstStep = steps[0];

    let promptText = '';
    let pkgJson: Record<string, unknown> = {};

    if (firstStep) {
      const retrieval = await this.retrievalService.retrieveContext(run.projectId, run.taskId || undefined, 3000);
      promptText = retrieval.compiledPrompt;
      pkgJson = retrieval as unknown as Record<string, unknown>;

      await this.db.query(`
        UPDATE workflow_steps
        SET status = 'awaiting_input', prompt_prepared = $1, context_package = $2, started_at = $3
        WHERE id = $4;
      `, [promptText, JSON.stringify(pkgJson), new Date().toISOString(), firstStep.id]);
    }

    const now = new Date().toISOString();
    await this.db.query(`
      UPDATE workflow_runs
      SET status = 'waiting_for_assistant', updated_at = $1
      WHERE id = $2;
    `, [now, runId]);

    await this.eventService.recordEvent({
      projectId: run.projectId,
      eventType: 'workflow_started',
      actorType: 'user',
      actorCategory: 'user_action',
      taskId: run.taskId || undefined,
      summary: `Started workflow run "${run.name}"`,
      details: { runId, currentStepId: firstStep?.id }
    });

    const updated = await this.db.query('SELECT * FROM workflow_runs WHERE id = $1;', [runId]);
    return this.mapRowToRun(updated.rows[0]);
  }

  /**
   * Submit an assistant response for an active step and advance workflow state machine
   */
  public async advanceStepWithResponse(
    stepIdOrData: string | { runId: string; stepId: string; responseId?: string; responseContent: string },
    responseContentArg?: string,
    responseIdArg?: string
  ): Promise<{ run: WorkflowRun; nextStep: WorkflowStep | null }> {
    let stepId: string;
    let runId: string;
    let responseContent: string;
    let responseId: string;

    if (typeof stepIdOrData === 'object') {
      stepId = stepIdOrData.stepId;
      runId = stepIdOrData.runId;
      responseContent = stepIdOrData.responseContent;
      responseId = stepIdOrData.responseId || `resp-${Date.now()}`;
    } else {
      stepId = stepIdOrData;
      responseContent = responseContentArg || '';
      responseId = responseIdArg || `resp-${Date.now()}`;

      const stepRow = await this.db.query<{ workflow_run_id: string }>(
        'SELECT workflow_run_id FROM workflow_steps WHERE id = $1;',
        [stepId]
      );
      if (stepRow.rows.length === 0) throw new Error(`Workflow step ${stepId} not found.`);
      runId = stepRow.rows[0].workflow_run_id;
    }

    return await this.db.withTransaction(async (client) => {
      const runner = client || this.db;
      const now = new Date().toISOString();

      // Ensure step is in_progress so scheduler can complete it
      await runner.query(
        "UPDATE workflow_steps SET status = 'in_progress' WHERE id = $1 AND status = 'awaiting_input';",
        [stepId]
      );

      // Route completion through the authoritative scheduler and its validation checks
      await this.scheduler.completeStep(stepId, { responseContent, responseId }, client);

      // 2. Fetch all steps to determine next step
      const stepsRes = await runner.query('SELECT * FROM workflow_steps WHERE workflow_run_id = $1 ORDER BY step_index ASC;', [runId]);
      const steps: WorkflowStep[] = stepsRes.rows.map((r: any) => this.mapRowToStep(r));

      const pendingSteps = steps.filter((s: WorkflowStep) => s.status === 'pending' || s.status === 'ready');

      if (pendingSteps.length === 0) {
        // All steps completed!
        await runner.query(`
          UPDATE workflow_runs
          SET status = 'completed', completed_at = $1, updated_at = $1
          WHERE id = $2;
        `, [now, runId]);

        const finalRunRes = await runner.query('SELECT * FROM workflow_runs WHERE id = $1;', [runId]);
        return { run: this.mapRowToRun(finalRunRes.rows[0]), nextStep: null };
      }

      // Next step
      const nextStep = pendingSteps[0];

      // Prepare context for next step including prior response
      const runRes = await runner.query('SELECT * FROM workflow_runs WHERE id = $1;', [runId]);
      const run = this.mapRowToRun(runRes.rows[0]);

      const retrieval = await this.retrievalService.retrieveContext(run.projectId, run.taskId || undefined, 3000);
      let stepPrompt = retrieval.compiledPrompt;

      // If next step is critique, inject prior output into prompt explicitly
      if (nextStep.stepType === 'critique') {
        stepPrompt += `\n\n## Content Submitted for Critique & Review:\n\`\`\`\n${responseContent}\n\`\`\`\n\n## Review Requirements:\n1. Verify against all established constraints.\n2. Identify any unsupported factual claims.\n3. Report risks or missing requirements.`;
      }

      await runner.query(`
        UPDATE workflow_steps
        SET status = 'awaiting_input', prompt_prepared = $1, context_package = $2, started_at = $3
        WHERE id = $4;
      `, [stepPrompt, JSON.stringify(retrieval), now, nextStep.id]);

      await runner.query(`
        UPDATE workflow_runs
        SET current_step_index = $1, status = 'waiting_for_assistant', updated_at = $2
        WHERE id = $3;
      `, [nextStep.stepIndex, now, runId]);

      const updatedRunRes = await runner.query('SELECT * FROM workflow_runs WHERE id = $1;', [runId]);
      return { run: this.mapRowToRun(updatedRunRes.rows[0]), nextStep };
    });
  }

  /**
   * Cancel an active workflow run
   */
  public async cancelWorkflowRun(runId: string, reason?: string): Promise<WorkflowRun> {
    return await this.scheduler.cancelWorkflow(runId, reason);
  }

  /**
   * Retry a failed workflow step up to max attempts via authoritative scheduler
   */
  public async retryStep(stepId: string): Promise<WorkflowStep> {
    return await this.scheduler.retryStep(stepId);
  }

  public async getWorkflowRuns(projectId: string): Promise<WorkflowRun[]> {
    const res = await this.db.query(`
      SELECT * FROM workflow_runs
      WHERE project_id = $1
      ORDER BY created_at DESC;
    `, [projectId]);
    return res.rows.map(r => this.mapRowToRun(r));
  }

  public async getWorkflowRunDetails(runId: string): Promise<{
    run: WorkflowRun;
    steps: WorkflowStep[];
    responses: any[];
    reviews: any[];
  } | null> {
    const runRes = await this.db.query('SELECT * FROM workflow_runs WHERE id = $1;', [runId]);
    if (runRes.rows.length === 0) return null;
    const run = this.mapRowToRun(runRes.rows[0]);

    const stepsRes = await this.db.query('SELECT * FROM workflow_steps WHERE workflow_run_id = $1 ORDER BY step_index ASC;', [runId]);
    const steps = stepsRes.rows.map(r => this.mapRowToStep(r));

    const respRes = await this.db.query('SELECT * FROM assistant_responses WHERE workflow_run_id = $1 ORDER BY created_at ASC;', [runId]);
    const responses = respRes.rows;

    const revRes = await this.db.query('SELECT * FROM reviews WHERE workflow_run_id = $1 ORDER BY created_at ASC;', [runId]);
    const reviews = revRes.rows;

    return { run, steps, responses, reviews };
  }

  /**
   * Helper generating concrete step definitions from template type
   */
  private generateStepDefinitions(
    templateType: WorkflowTemplateType,
    assignments: Record<string, string>,
    runId: string
  ): Array<{
    id: string;
    stepIndex: number;
    name: string;
    stepType: any;
    assignedAssistantId?: string;
    provider?: ProviderId;
    status: WorkflowStepStatus;
    dependsOnStepIds: string[];
    promptPrepared?: string;
    contextPackage?: Record<string, unknown>;
  }> {
    const p1 = (assignments['Executor'] || assignments['Primary Assistant'] || assignments['Author'] || 'chatgpt') as ProviderId;
    const p2 = (assignments['Comparative Assistant'] || assignments['Critique Reviewer'] || assignments['Architect'] || 'claude') as ProviderId;
    const p3 = (assignments['Synthesizer'] || assignments['Reviser'] || assignments['Quality Assurance'] || 'gemini') as ProviderId;

    switch (templateType) {
      case 'single_assistant':
        return [
          {
            id: `step-${runId}-0`,
            stepIndex: 0,
            name: 'Task Execution & Deliverable',
            stepType: 'generation',
            provider: p1,
            status: 'pending',
            dependsOnStepIds: []
          }
        ];

      case 'independent_comparison':
        return [
          {
            id: `step-${runId}-0`,
            stepIndex: 0,
            name: `Initial Solution (${p1})`,
            stepType: 'generation',
            provider: p1,
            status: 'pending',
            dependsOnStepIds: []
          },
          {
            id: `step-${runId}-1`,
            stepIndex: 1,
            name: `Independent Alternative (${p2})`,
            stepType: 'comparison',
            provider: p2,
            status: 'pending',
            dependsOnStepIds: []
          },
          {
            id: `step-${runId}-2`,
            stepIndex: 2,
            name: `Synthesis & Recommendation (${p3})`,
            stepType: 'comparison',
            provider: p3,
            status: 'pending',
            dependsOnStepIds: [`step-${runId}-0`, `step-${runId}-1`]
          }
        ];

      case 'draft_and_critique':
        return [
          {
            id: `step-${runId}-0`,
            stepIndex: 0,
            name: `Author Initial Draft (${p1})`,
            stepType: 'generation',
            provider: p1,
            status: 'pending',
            dependsOnStepIds: []
          },
          {
            id: `step-${runId}-1`,
            stepIndex: 1,
            name: `Critical Review & Gap Analysis (${p2})`,
            stepType: 'critique',
            provider: p2,
            status: 'pending',
            dependsOnStepIds: [`step-${runId}-0`]
          }
        ];

      case 'draft_critique_revision':
        return [
          {
            id: `step-${runId}-0`,
            stepIndex: 0,
            name: `Author Initial Draft (${p1})`,
            stepType: 'generation',
            provider: p1,
            status: 'pending',
            dependsOnStepIds: []
          },
          {
            id: `step-${runId}-1`,
            stepIndex: 1,
            name: `Independent Critique (${p2})`,
            stepType: 'critique',
            provider: p2,
            status: 'pending',
            dependsOnStepIds: [`step-${runId}-0`]
          },
          {
            id: `step-${runId}-2`,
            stepIndex: 2,
            name: `Final Revision Addressing Feedback (${p1})`,
            stepType: 'revision',
            provider: p1,
            status: 'pending',
            dependsOnStepIds: [`step-${runId}-1`]
          }
        ];

      case 'specialist_collaboration':
      default:
        return [
          {
            id: `step-${runId}-0`,
            stepIndex: 0,
            name: `Discovery & Research (${p1})`,
            stepType: 'generation',
            provider: p1,
            status: 'pending',
            dependsOnStepIds: []
          },
          {
            id: `step-${runId}-1`,
            stepIndex: 1,
            name: `Implementation Plan (${p2})`,
            stepType: 'generation',
            provider: p2,
            status: 'pending',
            dependsOnStepIds: [`step-${runId}-0`]
          },
          {
            id: `step-${runId}-2`,
            stepIndex: 2,
            name: `Verification & Quality Review (${p3})`,
            stepType: 'critique',
            provider: p3,
            status: 'pending',
            dependsOnStepIds: [`step-${runId}-1`]
          }
        ];
    }
  }

  private mapRowToRun(row: any): WorkflowRun {
    return {
      id: row.id,
      projectId: row.project_id,
      taskId: row.task_id,
      workflowDefinitionId: row.workflow_definition_id,
      name: row.name,
      templateType: row.template_type as WorkflowTemplateType,
      status: row.status as WorkflowRunStatus,
      currentStepIndex: row.current_step_index,
      contextSnapshotId: row.context_snapshot_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      completedAt: row.completed_at,
      errorMessage: row.error_message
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
      provider: row.provider as ProviderId,
      status: row.status as WorkflowStepStatus,
      dependsOnStepIds: typeof row.depends_on_step_ids === 'string'
        ? JSON.parse(row.depends_on_step_ids)
        : row.depends_on_step_ids || [],
      promptPrepared: row.prompt_prepared,
      contextPackage: typeof row.context_package === 'string'
        ? JSON.parse(row.context_package)
        : row.context_package || {},
      attemptCount: row.attempt_count,
      maxAttempts: row.max_attempts,
      createdAt: row.created_at,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      errorMessage: row.error_message
    };
  }
}
