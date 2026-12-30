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
import { ContextService } from './contextService';
import { ExecutionDispatchService } from './executionDispatchService';
import { WorkflowSchedulerService } from './workflowSchedulerService';
import { ProviderInteractionService } from './providerInteractionService';
import { ProviderAdapterError, ProviderAdapterRegistry } from '../adapters/providerAdapter';
import { OllamaAdapter } from '../adapters/ollamaAdapter';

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
  private contextService: ContextService;
  private dispatchService: ExecutionDispatchService;
  private providerService: ProviderInteractionService;
  private adapterRegistry: ProviderAdapterRegistry;
  private scheduler: WorkflowSchedulerService;
  private activeStepLocks = new Set<string>();
  private activeAbortControllers = new Map<string, AbortController>();

  constructor(
    db?: SqliteDatabase,
    eventServiceOrRetrieval?: EventService | RetrievalService,
    docService?: DocumentationService,
    retrievalService?: RetrievalService,
    contextService?: ContextService,
    dispatchService?: ExecutionDispatchService,
    providerService?: ProviderInteractionService,
    adapterRegistry?: ProviderAdapterRegistry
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
    this.contextService = contextService || new ContextService(this.db, this.eventService, this.docService || undefined);
    this.dispatchService = dispatchService || new ExecutionDispatchService(this.db);
    this.providerService = providerService || new ProviderInteractionService(this.db, this.eventService, this.docService || undefined);
    this.adapterRegistry = adapterRegistry || new ProviderAdapterRegistry();
    if (!this.adapterRegistry.get('ollama')) {
      this.adapterRegistry.register(new OllamaAdapter());
    }
    this.scheduler = new WorkflowSchedulerService(this.db, this.eventService);
  }

  public getAdapterRegistry(): ProviderAdapterRegistry {
    return this.adapterRegistry;
  }

  public getTemplates() {
    return WORKFLOW_TEMPLATES;
  }

  public getScheduler(): WorkflowSchedulerService {
    return this.scheduler;
  }

  public getDispatchService(): ExecutionDispatchService {
    return this.dispatchService;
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

    // Prepare context for root step(s) (legacy template workflows).
    // For independent comparison, unlock all dependency-free root steps simultaneously with identical isolated context.
    const stepsRes = await this.db.query('SELECT * FROM workflow_steps WHERE workflow_run_id = $1 ORDER BY step_index ASC;', [runId]);
    const steps = stepsRes.rows.map(r => this.mapRowToStep(r));
    const rootSteps =
      run.templateType === 'independent_comparison'
        ? steps.filter(s => (s.dependsOnStepIds || []).length === 0)
        : steps[0]
        ? [steps[0]]
        : [];

    if (rootSteps.length > 0) {
      const retrieval = await this.retrievalService.retrieveContext(run.projectId, run.taskId || undefined, 3000);
      const startedAt = new Date().toISOString();
      for (const rootStep of rootSteps) {
        await this.db.query(`
          UPDATE workflow_steps
          SET status = 'awaiting_input', prompt_prepared = $1, context_package = $2, started_at = $3
          WHERE id = $4;
        `, [retrieval.compiledPrompt, JSON.stringify(retrieval), startedAt, rootStep.id]);
      }
    }
    const firstStep = rootSteps[0];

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
   * Resolves transitive upstream dependency step IDs for a step within the SAME workflow run.
   * Ensures independent comparison branches NEVER leak outputs to one another while synthesis,
   * critique, revision, and specialist steps receive all required ancestor outputs.
   */
  private async getUpstreamAncestorStepIds(runId: string, step: WorkflowStep): Promise<string[]> {
    const allStepsRes = await this.db.query<any>(
      'SELECT id, depends_on_step_ids FROM workflow_steps WHERE workflow_run_id = $1;',
      [runId]
    );
    const depEdgesRes = await this.db.query<any>(
      'SELECT step_id, depends_on_step_id FROM workflow_step_dependencies WHERE workflow_run_id = $1;',
      [runId]
    );

    const depMap = new Map<string, Set<string>>();
    for (const row of allStepsRes.rows) {
      const rawDeps: string[] =
        typeof row.depends_on_step_ids === 'string'
          ? JSON.parse(row.depends_on_step_ids || '[]')
          : row.depends_on_step_ids || [];
      depMap.set(row.id, new Set(rawDeps));
    }
    for (const edge of depEdgesRes.rows) {
      if (!depMap.has(edge.step_id)) depMap.set(edge.step_id, new Set());
      depMap.get(edge.step_id)!.add(edge.depends_on_step_id);
    }

    const visited = new Set<string>();
    const queue: string[] = [...(depMap.get(step.id) || [])];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (curr === step.id || visited.has(curr)) continue;
      visited.add(curr);
      const parents = depMap.get(curr);
      if (parents) {
        for (const p of parents) {
          if (!visited.has(p)) queue.push(p);
        }
      }
    }
    return Array.from(visited);
  }

  /**
   * Builds a transparent preview of the exact project context and upstream step outputs
   * that will be (or were) supplied to a workflow step's prompt.
   */
  public async getStepContextPreview(stepId: string): Promise<import('../../shared/types').StepContextPreviewDto> {
    await this.db.initialize();

    const stepRes = await this.db.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [stepId]);
    if (stepRes.rows.length === 0) {
      throw new Error(`Workflow step "${stepId}" not found.`);
    }
    const step = this.mapRowToStep(stepRes.rows[0]);

    const runRes = await this.db.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [step.workflowRunId]);
    if (runRes.rows.length === 0) {
      throw new Error(`Workflow run "${step.workflowRunId}" not found.`);
    }
    const run = this.mapRowToRun(runRes.rows[0]);

    const retrieval = await this.retrievalService.retrieveContext(run.projectId, run.taskId || undefined, 3000);

    // Strictly restrict upstream outputs to transitive dependencies (never leak independent sibling branches!)
    const ancestorIds = await this.getUpstreamAncestorStepIds(run.id, step);
    let upstreamOutputs: import('../../shared/types').StepContextPreviewDto['upstreamOutputs'] = [];
    if (ancestorIds.length > 0) {
      const placeholders = ancestorIds.map((_, i) => `$${i + 3}`).join(', ');
      const upstreamRowsRes = await this.db.query<any>(
        `SELECT ar.workflow_step_id, ws.title, ws.name, ar.provider, ar.capture_method, ar.verification_status, ar.raw_content
         FROM assistant_responses ar
         JOIN workflow_steps ws ON ws.id = ar.workflow_step_id
         WHERE ar.workflow_run_id = $1
           AND ar.project_id = $2
           AND ar.workflow_step_id IN (${placeholders})
         ORDER BY ar.created_at ASC;`,
        [run.id, run.projectId, ...ancestorIds]
      );

      upstreamOutputs = upstreamRowsRes.rows.map((row: any) => ({
        stepId: row.workflow_step_id,
        title: row.title || row.name || row.workflow_step_id,
        provider: row.provider,
        captureMethod: row.capture_method,
        verificationStatus: row.verification_status,
        excerpt: String(row.raw_content || '').slice(0, 600)
      }));
    }

    const existingPkg = (step.contextPackage || {}) as Record<string, any>;
    const promptLines: string[] = [retrieval.compiledPrompt];
    if (upstreamOutputs.length > 0) {
      promptLines.push('', '## Upstream Workflow Step Outputs (Same Project):');
      for (const up of upstreamOutputs) {
        promptLines.push(`### ${up.title} (${up.provider}, ${up.verificationStatus})`);
        promptLines.push(up.excerpt);
      }
    }

    return {
      stepId: step.id,
      workflowRunId: run.id,
      projectId: run.projectId,
      contextSnapshotId: existingPkg.contextSnapshotId || run.contextSnapshotId || null,
      contextContentHash: existingPkg.contextContentHash || null,
      includedItems: retrieval.items,
      upstreamOutputs,
      totalTokenEstimate: retrieval.totalTokenEstimate,
      maxTokenBudget: retrieval.maxTokenBudget,
      excludedRecordsCount: retrieval.excludedRecordsCount,
      compiledPromptPreview: step.promptPrepared || promptLines.join('\n').trim()
    };
  }

  /**
   * Cancels an in-flight local Ollama execution request if one is active.
   */
  public cancelOllamaExecution(executionRecordId: string): { cancelled: boolean } {
    const controller = this.activeAbortControllers.get(executionRecordId);
    if (!controller) {
      return { cancelled: false };
    }
    controller.abort();
    return { cancelled: true };
  }

  /**
   * Executes a workflow step directly through the local Ollama HTTP adapter while enforcing
   * all E.3.1 dispatch identity, idempotency, retry authorization, evidence provenance,
   * and authoritative scheduler completion invariants.
   */
  public async executeStepWithOllama(
    stepId: string,
    options: {
      modelId: string;
      timeoutMs?: number;
      retryAuthorizationId?: string | null;
      autoComplete?: boolean;
      operator?: string;
    }
  ): Promise<{
    response: import('../../shared/types').AssistantResponse;
    run: WorkflowRun;
    step: WorkflowStep;
    executionRecord: import('../../shared/types').StepExecutionRecord;
    evidenceRecord: import('../../shared/types').ExecutionEvidenceRecord;
    validationPassed: boolean;
    awaitingReview: boolean;
    durationMs: number;
  }> {
    await this.db.initialize();

    const requestedModelId = (options.modelId || '').trim().normalize('NFC');
    if (!requestedModelId) {
      throw new Error('Select an installed Ollama model before executing this step.');
    }

    if (this.activeStepLocks.has(stepId)) {
      throw new Error(`DUPLICATE_EXECUTION_BLOCKED: Step "${stepId}" is already executing locally.`);
    }

    const adapter = this.adapterRegistry.get('ollama');
    if (!adapter || !adapter.supportsDirectExecution) {
      throw new Error('Ollama direct execution adapter is not registered.');
    }

    this.activeStepLocks.add(stepId);
    let executionRecord: import('../../shared/types').StepExecutionRecord | null = null;
    let stepRow: any = null;
    let run: WorkflowRun | null = null;

    try {
      const stepRes = await this.db.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [stepId]);
      if (stepRes.rows.length === 0) {
        throw new Error(`Workflow step "${stepId}" not found.`);
      }
      stepRow = stepRes.rows[0];
      const step = this.mapRowToStep(stepRow);

      const runRes = await this.db.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [step.workflowRunId]);
      if (runRes.rows.length === 0) {
        throw new Error(`Workflow run "${step.workflowRunId}" not found.`);
      }
      run = this.mapRowToRun(runRes.rows[0]);

      if (['completed', 'failed', 'cancelled'].includes(run.status)) {
        throw new Error(`Cannot execute step for workflow run in terminal status "${run.status}".`);
      }
      if (['completed', 'skipped', 'cancelled'].includes(step.status)) {
        throw new Error(`Cannot execute step "${stepId}" in terminal status "${step.status}".`);
      }

      const assignedProvider = String(step.provider || step.assignedAssistantId || '').trim().toLowerCase();
      if (assignedProvider && assignedProvider !== 'ollama') {
        throw new Error(
          `Step "${step.title || step.name}" is assigned to "${assignedProvider}", not "ollama". MindMesh will not silently switch providers.`
        );
      }

      // 1. Assemble project context & immutable snapshot (strict project isolation)
      const structuredContext = await this.contextService.assembleContextPackage(
        run.projectId,
        run.taskId || undefined
      );
      const snapshot = await this.contextService.createSnapshot(
        run.projectId,
        `Ollama dispatch snapshot for "${run.name}" step "${step.title || step.name}" (${requestedModelId})`,
        structuredContext
      );
      const contextContentHash = this.dispatchService.computeContentHash(structuredContext as unknown as Record<string, unknown>);

      // 2. Retrieve ranked project context + ONLY transitive dependency outputs (no sibling leakage!)
      const retrieval = await this.retrievalService.retrieveContext(run.projectId, run.taskId || undefined, 3000);
      const ancestorIds = await this.getUpstreamAncestorStepIds(run.id, step);
      let priorResponsesRows: any[] = [];
      if (ancestorIds.length > 0) {
        const placeholders = ancestorIds.map((_, i) => `$${i + 3}`).join(', ');
        const priorResponsesRes = await this.db.query<any>(
          `SELECT ar.workflow_step_id, ws.title, ws.name, ar.provider, ar.verification_status, ar.raw_content
           FROM assistant_responses ar
           JOIN workflow_steps ws ON ws.id = ar.workflow_step_id
           WHERE ar.workflow_run_id = $1
             AND ar.project_id = $2
             AND ar.workflow_step_id IN (${placeholders})
           ORDER BY ar.created_at ASC;`,
          [run.id, run.projectId, ...ancestorIds]
        );
        priorResponsesRows = priorResponsesRes.rows;
      }

      const taskProposal = (step.contextPackage as any)?.taskProposal;
      const promptLines: string[] = [
        retrieval.compiledPrompt,
        '',
        `## Current Workflow Step: ${step.title || step.name}`,
        `Role: ${step.agentRole || step.stepType || 'executor'}`
      ];
      if (step.description) promptLines.push(`Description: ${step.description}`);
      if (taskProposal?.expectedOutput) promptLines.push(`Expected Output: ${taskProposal.expectedOutput}`);
      if (Array.isArray(taskProposal?.acceptanceCriteria) && taskProposal.acceptanceCriteria.length > 0) {
        promptLines.push('', '### Acceptance Criteria:');
        for (const c of taskProposal.acceptanceCriteria) {
          promptLines.push(`- ${c}`);
        }
      }
      if (priorResponsesRows.length > 0) {
        promptLines.push('', '## Outputs from Required Upstream Steps (Unverified unless explicitly confirmed):');
        for (const pr of priorResponsesRows) {
          const label = pr.title || pr.name || pr.workflow_step_id;
          promptLines.push(`### ${label} (Provider: ${pr.provider}, Status: ${pr.verification_status})`);
          promptLines.push(String(pr.raw_content || '').slice(0, 4000));
          promptLines.push('');
        }
      }
      if (step.stepType === 'comparison' && priorResponsesRows.length >= 2) {
        promptLines.push(
          '',
          '## Synthesis & Conflict-Preservation Requirements:',
          '1. Explicitly attribute every claim to its originating provider.',
          '2. Preserve disagreements, trade-offs, and conflicting claims — do NOT silently erase conflicts.',
          '3. Highlight areas requiring human review before promoting facts or decisions to project memory.'
        );
      }
      if (step.stepType === 'critique') {
        promptLines.push(
          '',
          '## Review Requirements:',
          '1. Verify against all established project constraints and approved decisions.',
          '2. Identify any unsupported factual claims.',
          '3. Report risks or missing acceptance criteria.'
        );
      }

      const compiledPrompt = promptLines.join('\n').trim();
      const promptContentHash = this.dispatchService.computeContentHash(compiledPrompt);
      const consentPayload = JSON.stringify({
        project_id: run.projectId,
        workflow_run_id: run.id,
        workflow_step_id: step.id,
        provider: 'ollama',
        model_id: requestedModelId,
        execution_type: 'local_ollama',
        operator: options.operator || 'local_desktop_user',
        attempt_nonce: `${Date.now()}-${Math.random().toString(36).substring(2, 8)}`
      });
      const consentHash = this.dispatchService.computeContentHash(consentPayload);

      // 3. Create execution record via ExecutionDispatchService (enforces 10-field identity & uncertainty retry gating)
      executionRecord = await this.dispatchService.dispatchAttempt({
        projectId: run.projectId,
        workflowRunId: run.id,
        workflowStepId: step.id,
        executionType: 'local_ollama',
        provider: 'ollama',
        modelId: requestedModelId,
        contextSnapshotId: snapshot.id,
        contextContentHash,
        promptContentHash,
        consentHash,
        promptContent: compiledPrompt,
        retryAuthorizationId: options.retryAuthorizationId || null
      });

      // Transition prepared -> local_dispatching
      if (executionRecord.executionState === 'prepared') {
        executionRecord = await this.dispatchService.transitionExecutionState(executionRecord.id, 'local_dispatching');
      }

      const now = new Date().toISOString();
      const mergedPkg = {
        ...(step.contextPackage || {}),
        retrieval,
        contextSnapshotId: snapshot.id,
        contextContentHash,
        promptContentHash,
        executionRecordId: executionRecord.id
      };

      await this.db.query(
        `UPDATE workflow_steps
         SET prompt_prepared = $1,
             context_package = $2,
             model_id = $3,
             provider = 'ollama',
             status = 'in_progress',
             started_at = COALESCE(started_at, $4),
             error_message = NULL
         WHERE id = $5;`,
        [compiledPrompt, JSON.stringify(mergedPkg), requestedModelId, now, step.id]
      );

      if (run.status === 'ready' || run.status === 'draft') {
        await this.db.query(
          `UPDATE workflow_runs SET status = 'running', context_snapshot_id = COALESCE(context_snapshot_id, $1), updated_at = $2 WHERE id = $3;`,
          [snapshot.id, now, run.id]
        );
      }

      // 4. Execute real local HTTP call with AbortController cancellation support
      const abortController = new AbortController();
      this.activeAbortControllers.set(executionRecord.id, abortController);

      let result;
      try {
        result = await adapter.execute({
          prompt: compiledPrompt,
          modelId: requestedModelId,
          timeoutMs: options.timeoutMs,
          signal: abortController.signal,
          contextMetadata: {
            projectId: run.projectId,
            workflowRunId: run.id,
            workflowStepId: step.id,
            executionRecordId: executionRecord.id
          }
        });
      } finally {
        this.activeAbortControllers.delete(executionRecord.id);
      }

      // 5. Transition local_dispatching -> local_dispatched -> response_imported
      executionRecord = await this.dispatchService.transitionExecutionState(executionRecord.id, 'local_dispatched');
      executionRecord = await this.dispatchService.transitionExecutionState(executionRecord.id, 'response_imported');

      // 6. Persist REAL generated response linked to exact project/run/step/model
      const response = await this.providerService.captureResponse({
        projectId: run.projectId,
        taskId: run.taskId || undefined,
        workflowRunId: run.id,
        workflowStepId: step.id,
        provider: 'ollama',
        assistantId: result.modelId,
        captureMethod: 'automated_api',
        rawContent: result.content
      });

      // 7. Objective syntactic validation + honest 'application_executed' evidence provenance
      const validation = this.dispatchService.validateImportedResponse(result.content, {
        expectedOutput: taskProposal?.expectedOutput
      });
      const evidenceRecord = await this.dispatchService.recordEvidence({
        projectId: run.projectId,
        workflowRunId: run.id,
        workflowStepId: step.id,
        executionRecordId: executionRecord.id,
        responseId: response.id,
        evidenceTier: result.evidenceTier, // 'application_executed' (never user_reported!)
        provenanceSummary: `Direct local Ollama API response from model "${result.modelId}" (${result.durationMs} ms).`,
        rawPayload: result.content,
        validationPassed: validation.validationPassed,
        validationDetails: {
          ...validation.details,
          provider: 'ollama',
          modelId: result.modelId,
          durationMs: result.durationMs,
          doneReason: result.doneReason,
          rawMetadata: result.rawMetadata || {}
        }
      });

      if (!validation.validationPassed) {
        executionRecord = await this.dispatchService.transitionExecutionState(executionRecord.id, 'validation_failed', {
          reason: validation.details.issues.join('; ')
        });
        executionRecord = await this.dispatchService.transitionExecutionState(executionRecord.id, 'failed', {
          reason: `Validation failed: ${validation.details.issues.join('; ')}`,
          isOutcomeUncertain: false
        });
        await this.scheduler.failStep(step.id, `Validation failed: ${validation.details.issues.join('; ')}`, { autoRetry: false });
        const failedStepRes = await this.db.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [step.id]);
        const failedRunRes = await this.db.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [run.id]);
        return {
          response,
          run: this.mapRowToRun(failedRunRes.rows[0]),
          step: this.mapRowToStep(failedStepRes.rows[0]),
          executionRecord,
          evidenceRecord,
          validationPassed: false,
          awaitingReview: false,
          durationMs: result.durationMs
        };
      }

      // 8. Check reviewer gate before completing
      let needsReview = false;
      if (step.reviewerRequired) {
        const revCheck = await this.db.query<any>(
          `SELECT id FROM reviews WHERE workflow_run_id = $1 AND workflow_step_id = $2 AND human_approval_status = 'approved';`,
          [run.id, step.id]
        );
        const appCheck = await this.db.query<any>(
          `SELECT id FROM execution_approval_requests WHERE workflow_step_id = $1 AND status = 'approved';`,
          [step.id]
        );
        needsReview = revCheck.rows.length === 0 && appCheck.rows.length === 0;
      }

      const shouldComplete = options.autoComplete !== false && !needsReview;
      if (shouldComplete) {
        await this.scheduler.completeStep(step.id, {
          ...mergedPkg,
          responseContent: result.content,
          responseId: response.id
        });
        const refreshedExec = await this.dispatchService.getExecutionRecordById(executionRecord.id);
        if (refreshedExec) executionRecord = refreshedExec;
      }

      const finalStepRes = await this.db.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [step.id]);
      const finalRunRes = await this.db.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [run.id]);
      return {
        response,
        run: this.mapRowToRun(finalRunRes.rows[0]),
        step: this.mapRowToStep(finalStepRes.rows[0]),
        executionRecord,
        evidenceRecord,
        validationPassed: true,
        awaitingReview: needsReview || !shouldComplete,
        durationMs: result.durationMs
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      const isUncertain = err instanceof ProviderAdapterError ? err.isOutcomeUncertain : false;

      if (executionRecord && !['completed', 'failed', 'cancelled'].includes(executionRecord.executionState)) {
        try {
          if (isUncertain && executionRecord.executionState === 'local_dispatching') {
            executionRecord = await this.dispatchService.transitionExecutionState(
              executionRecord.id,
              'submission_outcome_uncertain',
              { reason: message }
            );
          }
          await this.dispatchService.transitionExecutionState(executionRecord.id, 'failed', {
            reason: message,
            isOutcomeUncertain: isUncertain
          });
        } catch {
          // Preserve original provider error without masking it
        }
      }

      if (stepRow && run) {
        try {
          await this.scheduler.failStep(stepRow.id, message, { autoRetry: false });
        } catch {
          // Best-effort status update
        }
      }

      throw err;
    } finally {
      this.activeStepLocks.delete(stepId);
    }
  }

  /**
   * Prepare project context, immutable context snapshot, 10-field dispatch identity,
   * and step execution record for a workflow step (manual handoff).
   * Never falsely marks a manual handoff as executed by an external provider.
   */
  public async prepareStepDispatch(
    stepId: string,
    options?: {
      operator?: string;
      retryAuthorizationId?: string | null;
      providerOverride?: ProviderId;
      modelIdOverride?: string;
    }
  ): Promise<{
    step: WorkflowStep;
    run: WorkflowRun;
    executionRecord: import('../../shared/types').StepExecutionRecord;
    contextSnapshotId: string;
    compiledPrompt: string;
  }> {
    await this.db.initialize();

    const stepRes = await this.db.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [stepId]);
    if (stepRes.rows.length === 0) {
      throw new Error(`Workflow step "${stepId}" not found.`);
    }
    const stepRow = stepRes.rows[0];
    const step = this.mapRowToStep(stepRow);

    const runRes = await this.db.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [step.workflowRunId]);
    if (runRes.rows.length === 0) {
      throw new Error(`Workflow run "${step.workflowRunId}" not found.`);
    }
    const run = this.mapRowToRun(runRes.rows[0]);

    if (['completed', 'failed', 'cancelled'].includes(run.status)) {
      throw new Error(`Cannot dispatch step for workflow run in terminal status "${run.status}".`);
    }
    if (['completed', 'skipped', 'cancelled'].includes(step.status)) {
      throw new Error(`Cannot dispatch step "${stepId}" in terminal status "${step.status}".`);
    }

    // Check if an active execution record already exists (idempotent resume of handoff)
    const existingActive = await this.dispatchService.getActiveExecutionRecord(run.id, step.id);
    if (existingActive) {
      let record = existingActive;
      if (record.executionState === 'prepared') {
        record = await this.dispatchService.transitionExecutionState(record.id, 'handoff_presented');
      }
      if (step.status === 'claimed') {
        await this.scheduler.startStepExecution(step.id);
      }
      const refreshedStepRes = await this.db.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [step.id]);
      const refreshedRunRes = await this.db.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [run.id]);
      return {
        step: this.mapRowToStep(refreshedStepRes.rows[0]),
        run: this.mapRowToRun(refreshedRunRes.rows[0]),
        executionRecord: record,
        contextSnapshotId: record.contextSnapshotId,
        compiledPrompt: record.promptContent
      };
    }

    // 1. Assemble structured context snapshot (project isolation enforced by ContextService)
    const structuredContext = await this.contextService.assembleContextPackage(
      run.projectId,
      run.taskId || undefined
    );
    const snapshot = await this.contextService.createSnapshot(
      run.projectId,
      `Dispatch snapshot for workflow "${run.name}" step "${step.title || step.name}"`,
      structuredContext
    );
    const contextContentHash = this.dispatchService.computeContentHash(structuredContext as unknown as Record<string, unknown>);

    // 2. Retrieve ranked context package for prompt compilation
    const retrieval = await this.retrievalService.retrieveContext(run.projectId, run.taskId || undefined, 3000);

    // Gather ONLY transitive upstream dependency outputs (no sibling leakage into independent comparison!)
    const ancestorIds = await this.getUpstreamAncestorStepIds(run.id, step);
    let priorResponsesRows: any[] = [];
    if (ancestorIds.length > 0) {
      const placeholders = ancestorIds.map((_, i) => `$${i + 3}`).join(', ');
      const priorResponsesRes = await this.db.query<any>(
        `SELECT ar.workflow_step_id, ws.title, ws.name, ar.provider, ar.verification_status, ar.raw_content
         FROM assistant_responses ar
         JOIN workflow_steps ws ON ws.id = ar.workflow_step_id
         WHERE ar.workflow_run_id = $1
           AND ar.project_id = $2
           AND ar.workflow_step_id IN (${placeholders})
         ORDER BY ar.created_at ASC;`,
        [run.id, run.projectId, ...ancestorIds]
      );
      priorResponsesRows = priorResponsesRes.rows;
    }

    const taskProposal = (step.contextPackage as any)?.taskProposal;
    const promptLines: string[] = [
      retrieval.compiledPrompt,
      '',
      `## Current Workflow Step: ${step.title || step.name}`,
      `Role: ${step.agentRole || step.stepType || 'executor'}`,
      `Provider: ${options?.providerOverride || step.provider || 'chatgpt'}`
    ];

    if (step.description) {
      promptLines.push(`Description: ${step.description}`);
    }
    if (taskProposal?.expectedOutput) {
      promptLines.push(`Expected Output: ${taskProposal.expectedOutput}`);
    }
    if (Array.isArray(taskProposal?.acceptanceCriteria) && taskProposal.acceptanceCriteria.length > 0) {
      promptLines.push('', '### Acceptance Criteria:');
      for (const c of taskProposal.acceptanceCriteria) {
        promptLines.push(`- ${c}`);
      }
    }
    if (priorResponsesRows.length > 0) {
      promptLines.push('', '## Outputs from Required Upstream Steps (Unverified unless explicitly confirmed):');
      for (const pr of priorResponsesRows) {
        const label = pr.title || pr.name || pr.workflow_step_id;
        promptLines.push(`### ${label} (Provider: ${pr.provider}, Status: ${pr.verification_status})`);
        promptLines.push(String(pr.raw_content || '').slice(0, 4000));
        promptLines.push('');
      }
    }
    if (step.stepType === 'comparison' && priorResponsesRows.length >= 2) {
      promptLines.push(
        '',
        '## Synthesis & Conflict-Preservation Requirements:',
        '1. Explicitly attribute every claim to its originating provider.',
        '2. Preserve disagreements, trade-offs, and conflicting claims — do NOT silently erase conflicts.',
        '3. Highlight areas requiring human review before promoting facts or decisions to project memory.'
      );
    }
    if (step.stepType === 'critique') {
      promptLines.push(
        '',
        '## Review Requirements:',
        '1. Verify against all established project constraints and approved decisions.',
        '2. Identify any unsupported factual claims.',
        '3. Report risks or missing acceptance criteria.'
      );
    }

    const compiledPrompt = promptLines.join('\n').trim();
    const promptContentHash = this.dispatchService.computeContentHash(compiledPrompt);

    // 3. Determine provider, model, and consent hash
    const provider = String(options?.providerOverride || step.provider || step.assignedAssistantId || 'chatgpt').trim().toLowerCase();
    const modelId = String(options?.modelIdOverride || step.modelId || `${provider}-default`).trim();
    const consentPayload = JSON.stringify({
      project_id: run.projectId,
      workflow_run_id: run.id,
      workflow_step_id: step.id,
      provider,
      model_id: modelId,
      execution_type: 'manual_handoff',
      operator: options?.operator || 'local_desktop_user',
      attempt_nonce: `${Date.now()}-${Math.random().toString(36).substring(2, 8)}`
    });
    const consentHash = this.dispatchService.computeContentHash(consentPayload);

    // 4. Create step_execution_records via ExecutionDispatchService (enforces 10-field identity & uncertainty gating)
    let executionRecord = await this.dispatchService.dispatchAttempt({
      projectId: run.projectId,
      workflowRunId: run.id,
      workflowStepId: step.id,
      executionType: 'manual_handoff',
      provider,
      modelId,
      contextSnapshotId: snapshot.id,
      contextContentHash,
      promptContentHash,
      consentHash,
      promptContent: compiledPrompt,
      retryAuthorizationId: options?.retryAuthorizationId || null
    });

    // Transition honestly to handoff_presented (never claim external provider executed it)
    if (executionRecord.executionState === 'prepared') {
      executionRecord = await this.dispatchService.transitionExecutionState(executionRecord.id, 'handoff_presented');
    }

    // 5. Persist prepared prompt & snapshot reference on workflow step and run
    const mergedPkg = {
      ...(step.contextPackage || {}),
      retrieval,
      contextSnapshotId: snapshot.id,
      contextContentHash,
      promptContentHash,
      executionRecordId: executionRecord.id
    };
    const now = new Date().toISOString();

    await this.db.query(
      `UPDATE workflow_steps
       SET prompt_prepared = $1,
           context_package = $2,
           started_at = COALESCE(started_at, $3),
           error_message = NULL
       WHERE id = $4;`,
      [compiledPrompt, JSON.stringify(mergedPkg), now, step.id]
    );

    if (!run.contextSnapshotId) {
      await this.db.query(
        'UPDATE workflow_runs SET context_snapshot_id = $1, updated_at = $2 WHERE id = $3;',
        [snapshot.id, now, run.id]
      );
    }

    // Move step into in_progress cleanly via scheduler where possible
    if (step.status === 'claimed') {
      await this.scheduler.startStepExecution(step.id);
    } else if (step.status === 'ready' || step.status === 'pending') {
      await this.db.query(
        `UPDATE workflow_steps SET status = 'in_progress', started_at = COALESCE(started_at, $1) WHERE id = $2;`,
        [now, step.id]
      );
    }

    // Ensure run is active
    if (run.status === 'ready' || run.status === 'draft') {
      await this.db.query(
        `UPDATE workflow_runs SET status = 'running', updated_at = $1 WHERE id = $2;`,
        [now, run.id]
      );
    }

    await this.eventService.recordEvent({
      projectId: run.projectId,
      eventType: 'step_handoff_prepared',
      actorType: 'user',
      actorCategory: 'application_action',
      taskId: run.taskId || undefined,
      summary: `Prepared manual handoff for step "${step.title || step.name}" (${provider}/${modelId}, attempt #${executionRecord.attemptNumber})`,
      details: {
        workflowRunId: run.id,
        workflowStepId: step.id,
        executionRecordId: executionRecord.id,
        contextSnapshotId: snapshot.id,
        provider,
        modelId
      }
    }).catch(() => {});

    const updatedStepRes = await this.db.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [step.id]);
    const updatedRunRes = await this.db.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [run.id]);
    return {
      step: this.mapRowToStep(updatedStepRes.rows[0]),
      run: this.mapRowToRun(updatedRunRes.rows[0]),
      executionRecord,
      contextSnapshotId: snapshot.id,
      compiledPrompt
    };
  }

  /**
   * Submit an assistant response for an active step and advance workflow state machine
   */
  public async advanceStepWithResponse(
    stepIdOrData:
      | string
      | {
          runId: string;
          stepId: string;
          responseId?: string;
          responseContent: string;
          executionRecordId?: string;
          captureMethod?: string;
          autoComplete?: boolean;
        },
    responseContentArg?: string,
    responseIdArg?: string
  ): Promise<{
    run: WorkflowRun;
    nextStep: WorkflowStep | null;
    awaitingReview?: boolean;
    executionRecord?: import('../../shared/types').StepExecutionRecord | null;
    evidenceRecord?: import('../../shared/types').ExecutionEvidenceRecord | null;
    validationPassed?: boolean;
  }> {
    let stepId: string;
    let runId: string;
    let responseContent: string;
    let responseId: string;
    let captureMethod = 'user_import';
    let autoComplete = true;

    if (typeof stepIdOrData === 'object') {
      stepId = stepIdOrData.stepId;
      runId = stepIdOrData.runId;
      responseContent = stepIdOrData.responseContent;
      responseId = stepIdOrData.responseId || `resp-${Date.now()}`;
      captureMethod = stepIdOrData.captureMethod || 'user_import';
      if (stepIdOrData.autoComplete === false) autoComplete = false;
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

    // Look up run & step metadata before transaction
    const preRunRes = await this.db.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [runId]);
    if (preRunRes.rows.length === 0) throw new Error(`Workflow run ${runId} not found.`);
    const preRun = this.mapRowToRun(preRunRes.rows[0]);

    const preStepRes = await this.db.query<any>('SELECT * FROM workflow_steps WHERE id = $1;', [stepId]);
    if (preStepRes.rows.length === 0) throw new Error(`Workflow step ${stepId} not found.`);
    const preStep = this.mapRowToStep(preStepRes.rows[0]);

    if (preStep.workflowRunId !== runId) {
      throw new Error(`Step "${stepId}" does not belong to workflow run "${runId}".`);
    }

    // Determine whether this is a DAG / compiled plan run
    const depsCountRes = await this.db.query<{ count: number }>(
      'SELECT COUNT(*) as count FROM workflow_step_dependencies WHERE workflow_run_id = $1;',
      [runId]
    );
    const isCompiledDagRun =
      Number(depsCountRes.rows[0]?.count || 0) > 0 ||
      Boolean(preRun.executionPlanId) ||
      Boolean(preRun.planSnapshotId);

    // If an active execution record exists, advance it legally through response_imported & record honest evidence
    let executionRecord = await this.dispatchService.getActiveExecutionRecord(runId, stepId);
    let evidenceRecord: import('../../shared/types').ExecutionEvidenceRecord | null = null;
    let validationPassed = true;

    if (executionRecord) {
      const state = executionRecord.executionState;
      // Walk legal manual handoff transitions to reach response_imported
      if (state === 'prepared') {
        executionRecord = await this.dispatchService.transitionExecutionState(executionRecord.id, 'handoff_presented');
      }
      if (executionRecord.executionState === 'handoff_presented') {
        executionRecord = await this.dispatchService.transitionExecutionState(executionRecord.id, 'clipboard_copied');
      }
      if (executionRecord.executionState === 'clipboard_copied') {
        executionRecord = await this.dispatchService.transitionExecutionState(executionRecord.id, 'user_submitted');
      }
      if (['user_submitted', 'local_dispatched', 'submission_outcome_uncertain'].includes(executionRecord.executionState)) {
        executionRecord = await this.dispatchService.transitionExecutionState(executionRecord.id, 'response_imported');
      }

      // Check whether responseId actually exists in assistant_responses (prevent FK failure on synthetic IDs)
      const respExistsRes = await this.db.query<{ id: string }>(
        'SELECT id FROM assistant_responses WHERE id = $1;',
        [responseId]
      );
      const validResponseId = respExistsRes.rows.length > 0 ? responseId : null;

      // Validate imported response objectively
      const taskProposal = (preStep.contextPackage as any)?.taskProposal;
      const validation = this.dispatchService.validateImportedResponse(responseContent, {
        expectedOutput: taskProposal?.expectedOutput
      });
      validationPassed = validation.validationPassed;

      // Honest provenance mapping (never claim manual paste is cryptographically verified!)
      const evidenceTier =
        captureMethod === 'file_upload'
          ? 'client_captured_text'
          : captureMethod === 'automated_api'
          ? 'application_executed'
          : 'user_reported';

      evidenceRecord = await this.dispatchService.recordEvidence({
        projectId: preRun.projectId,
        workflowRunId: runId,
        workflowStepId: stepId,
        executionRecordId: executionRecord.id,
        responseId: validResponseId,
        evidenceTier,
        provenanceSummary: `Imported assistant response via ${captureMethod} (not externally verified).`,
        rawPayload: responseContent,
        validationPassed: validation.validationPassed,
        validationDetails: validation.details
      });

      if (!validation.validationPassed) {
        executionRecord = await this.dispatchService.transitionExecutionState(executionRecord.id, 'validation_failed', {
          reason: validation.details.issues.join('; ')
        });
        await this.db.query(
          `UPDATE workflow_steps SET error_message = $1 WHERE id = $2;`,
          [`Response validation failed: ${validation.details.issues.join('; ')}`, stepId]
        );
        const failRunRes = await this.db.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [runId]);
        return {
          run: this.mapRowToRun(failRunRes.rows[0]),
          nextStep: null,
          awaitingReview: false,
          executionRecord,
          evidenceRecord,
          validationPassed: false
        };
      }
    }

    // Check reviewer approval gate before attempting completion
    let needsReview = false;
    if (preStep.reviewerRequired) {
      const reviewRes = await this.db.query<any>(
        `SELECT id FROM reviews
         WHERE workflow_run_id = $1 AND workflow_step_id = $2 AND human_approval_status = 'approved';`,
        [runId, stepId]
      );
      const approvalRes = await this.db.query<any>(
        `SELECT id FROM execution_approval_requests
         WHERE workflow_step_id = $1 AND status = 'approved';`,
        [stepId]
      );
      if (reviewRes.rows.length === 0 && approvalRes.rows.length === 0) {
        needsReview = true;
      }
    }

    if (!autoComplete || needsReview) {
      // Ensure step is in_progress (awaiting review / explicit completion)
      await this.db.query(
        `UPDATE workflow_steps SET status = 'in_progress' WHERE id = $1 AND status IN ('claimed', 'awaiting_input', 'ready');`,
        [stepId]
      );
      const updatedRunRes = await this.db.query<any>('SELECT * FROM workflow_runs WHERE id = $1;', [runId]);
      return {
        run: this.mapRowToRun(updatedRunRes.rows[0]),
        nextStep: null,
        awaitingReview: needsReview,
        executionRecord,
        evidenceRecord,
        validationPassed
      };
    }

    return await this.db.withTransaction(async (client) => {
      const runner: SqliteDatabase = client || this.db;
      const now = new Date().toISOString();

      // Ensure step is in_progress so scheduler can complete it (handles claimed, awaiting_input, ready)
      await runner.query(
        `UPDATE workflow_steps
         SET status = 'in_progress', started_at = COALESCE(started_at, $2)
         WHERE id = $1 AND status IN ('awaiting_input', 'claimed', 'ready');`,
        [stepId, now]
      );

      const mergedOutput = {
        ...(preStep.contextPackage || {}),
        responseContent,
        responseId
      };

      // Route completion through the authoritative scheduler and its validation checks
      const completeRes = await this.scheduler.completeStep(stepId, mergedOutput, client);

      // 2. Fetch all steps to determine next step
      const stepsRes = await runner.query('SELECT * FROM workflow_steps WHERE workflow_run_id = $1 ORDER BY step_index ASC;', [runId]);
      const steps: WorkflowStep[] = stepsRes.rows.map((r: any) => this.mapRowToStep(r));

      // For compiled DAG runs, keep scheduler semantics intact ('running' status, claimed/ready steps)
      if (isCompiledDagRun) {
        const nextCandidate =
          completeRes.claimedSteps[0] ||
          steps.find((s: WorkflowStep) => s.status === 'claimed' || s.status === 'ready') ||
          null;
        const updatedRunRes = await runner.query('SELECT * FROM workflow_runs WHERE id = $1;', [runId]);
        return {
          run: this.mapRowToRun(updatedRunRes.rows[0]),
          nextStep: nextCandidate,
          awaitingReview: false,
          executionRecord,
          evidenceRecord,
          validationPassed
        };
      }

      const stepStatusMap = new Map<string, WorkflowStepStatus>(steps.map(s => [s.id, s.status]));
      const activeOrWaitingSteps = steps.filter((s: WorkflowStep) => s.status === 'awaiting_input' || s.status === 'in_progress' || s.status === 'claimed');
      const eligiblePendingSteps = steps.filter(
        (s: WorkflowStep) =>
          (s.status === 'pending' || s.status === 'ready') &&
          (s.dependsOnStepIds || []).every(depId => stepStatusMap.get(depId) === 'completed')
      );

      if (eligiblePendingSteps.length === 0) {
        if (activeOrWaitingSteps.length === 0) {
          // All steps truly finished!
          await runner.query(`
            UPDATE workflow_runs
            SET status = 'completed', completed_at = $1, updated_at = $1
            WHERE id = $2;
          `, [now, runId]);
        }

        const finalRunRes = await runner.query('SELECT * FROM workflow_runs WHERE id = $1;', [runId]);
        return {
          run: this.mapRowToRun(finalRunRes.rows[0]),
          nextStep: activeOrWaitingSteps[0] || null,
          awaitingReview: false,
          executionRecord,
          evidenceRecord,
          validationPassed
        };
      }

      // Next dependency-satisfied step (legacy template runs)
      const nextStep = eligiblePendingSteps[0];

      // Prepare context for next step using transitive upstream outputs (never leak independent sibling branches!)
      const runRes = await runner.query('SELECT * FROM workflow_runs WHERE id = $1;', [runId]);
      const run = this.mapRowToRun(runRes.rows[0]);

      const retrieval = await this.retrievalService.retrieveContext(run.projectId, run.taskId || undefined, 3000);
      let stepPrompt = retrieval.compiledPrompt;

      // Resolve transitive ancestor IDs from in-memory steps
      const stepById = new Map<string, WorkflowStep>(steps.map(s => [s.id, s]));
      const ancestorIds: string[] = [];
      const visitedAncestors = new Set<string>();
      const queue = [...(nextStep.dependsOnStepIds || [])];
      while (queue.length > 0) {
        const currId = queue.shift()!;
        if (visitedAncestors.has(currId)) continue;
        visitedAncestors.add(currId);
        ancestorIds.push(currId);
        const parentStep = stepById.get(currId);
        if (parentStep?.dependsOnStepIds) {
          for (const gp of parentStep.dependsOnStepIds) {
            if (!visitedAncestors.has(gp)) queue.push(gp);
          }
        }
      }

      if (ancestorIds.length > 0) {
        const placeholders = ancestorIds.map((_, i) => `$${i + 3}`).join(', ');
        const upRespRes = await runner.query<any>(
          `SELECT ar.workflow_step_id, ar.provider, ar.verification_status, ar.raw_content
           FROM assistant_responses ar
           WHERE ar.workflow_run_id = $1 AND ar.project_id = $2 AND ar.workflow_step_id IN (${placeholders})
           ORDER BY ar.created_at ASC;`,
          [runId, run.projectId, ...ancestorIds]
        );
        const upstreamBlocks: string[] = [];
        const seenSteps = new Set<string>();
        for (const r of upRespRes.rows) {
          seenSteps.add(r.workflow_step_id);
          const sTitle = stepById.get(r.workflow_step_id)?.title || stepById.get(r.workflow_step_id)?.name || r.workflow_step_id;
          upstreamBlocks.push(`### ${sTitle} (Provider: ${r.provider}, Status: ${r.verification_status})\n\`\`\`\n${r.raw_content}\n\`\`\``);
        }
        // Fallback for direct advanceStepWithResponse calls without assistant_responses row
        for (const ancId of ancestorIds) {
          if (seenSteps.has(ancId)) continue;
          const ancStep = stepById.get(ancId);
          const ancContent = (ancStep?.contextPackage as any)?.responseContent;
          if (ancContent) {
            upstreamBlocks.push(`### ${ancStep?.title || ancStep?.name || ancId} (Provider: ${ancStep?.provider || 'assistant'})\n\`\`\`\n${ancContent}\n\`\`\``);
          }
        }

        if (nextStep.stepType === 'critique') {
          stepPrompt += `\n\n## Content Submitted for Critique & Review:\n${upstreamBlocks.join('\n\n') || `\`\`\`\n${responseContent}\n\`\`\``}\n\n## Review Requirements:\n1. Verify against all established constraints.\n2. Identify any unsupported factual claims.\n3. Report risks or missing requirements.`;
        } else if (nextStep.stepType === 'revision') {
          stepPrompt += `\n\n## Original Draft & Review Critique to Address:\n${upstreamBlocks.join('\n\n')}\n\n## Revision Requirements:\n1. Address each substantiated critique finding.\n2. Preserve verified constraints and project decisions.\n3. Clearly list remaining open questions or disagreements.`;
        } else if (nextStep.stepType === 'comparison' && upstreamBlocks.length >= 2) {
          stepPrompt += `\n\n## Independent Assistant Outputs to Synthesize:\n${upstreamBlocks.join('\n\n')}\n\n## Synthesis & Conflict-Preservation Requirements:\n1. Attribute every claim to its originating provider.\n2. Preserve disagreements and conflicting claims explicitly — do NOT silently merge them as verified.\n3. Recommend concrete next steps for human review.`;
        } else if (upstreamBlocks.length > 0) {
          stepPrompt += `\n\n## Required Upstream Outputs:\n${upstreamBlocks.join('\n\n')}`;
        }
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
      return {
        run: this.mapRowToRun(updatedRunRes.rows[0]),
        nextStep,
        awaitingReview: false,
        executionRecord,
        evidenceRecord,
        validationPassed
      };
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
    const responses = respRes.rows.map((row: any) => ({
      id: row.id,
      projectId: row.project_id,
      taskId: row.task_id,
      workflowRunId: row.workflow_run_id,
      workflowStepId: row.workflow_step_id,
      provider: row.provider as ProviderId,
      assistantId: row.assistant_id,
      captureMethod: row.capture_method,
      rawContent: row.raw_content,
      structuredOutput: typeof row.structured_output === 'string'
        ? JSON.parse(row.structured_output)
        : row.structured_output || {},
      verificationStatus: row.verification_status,
      reviewStatus: row.review_status,
      createdAt: row.created_at
    }));

    const revRes = await this.db.query('SELECT * FROM reviews WHERE workflow_run_id = $1 ORDER BY created_at ASC;', [runId]);
    const reviews = revRes.rows.map((row: any) => ({
      id: row.id,
      projectId: row.project_id,
      workflowRunId: row.workflow_run_id,
      workflowStepId: row.workflow_step_id,
      responseId: row.response_id,
      reviewerAssistantId: row.reviewer_assistant_id,
      reviewerProvider: row.reviewer_provider as ProviderId,
      criteriaVersion: row.criteria_version,
      status: row.status,
      findings: typeof row.findings === 'string' ? JSON.parse(row.findings) : row.findings || [],
      unsupportedClaims: typeof row.unsupported_claims === 'string' ? JSON.parse(row.unsupported_claims) : row.unsupported_claims || [],
      conflictIds: typeof row.conflict_ids === 'string' ? JSON.parse(row.conflict_ids) : row.conflict_ids || [],
      humanApprovalStatus: row.human_approval_status,
      humanNotes: row.human_notes,
      reviewedAt: row.reviewed_at,
      createdAt: row.created_at
    }));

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
    const p1 = (assignments['primary'] || assignments['Executor'] || assignments['Primary Assistant'] || assignments['Author'] || 'chatgpt') as ProviderId;
    const p2 = (assignments['reviewer'] || assignments['Comparative Assistant'] || assignments['Critique Reviewer'] || assignments['Architect'] || 'claude') as ProviderId;
    const p3 = (assignments['specialist'] || assignments['Synthesizer'] || assignments['Reviser'] || assignments['Quality Assurance'] || 'gemini') as ProviderId;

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
