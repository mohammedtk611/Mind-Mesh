import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { EventService } from '../src/main/services/eventService';
import { ProjectService } from '../src/main/services/projectService';
import { FactService } from '../src/main/services/factService';
import { ContextService } from '../src/main/services/contextService';
import { RetrievalService } from '../src/main/services/retrievalService';
import { PromptPlanningService } from '../src/main/services/promptPlanningService';
import { ExecutionCompilationService } from '../src/main/services/executionCompilationService';
import { ExecutionDispatchService } from '../src/main/services/executionDispatchService';
import { WorkflowService } from '../src/main/services/workflowService';
import { ProviderInteractionService } from '../src/main/services/providerInteractionService';
import { ReviewService } from '../src/main/services/reviewService';
import { ConflictService } from '../src/main/services/conflictService';
import { ProjectPurgeService } from '../src/main/services/projectPurgeService';

describe('Prompt 1 — End-to-End Core Execution Pipeline Integration', () => {
  let db: SqliteDatabase;
  let eventService: EventService;
  let projectService: ProjectService;
  let factService: FactService;
  let contextService: ContextService;
  let retrievalService: RetrievalService;
  let planningService: PromptPlanningService;
  let compilationService: ExecutionCompilationService;
  let dispatchService: ExecutionDispatchService;
  let workflowService: WorkflowService;
  let providerService: ProviderInteractionService;
  let reviewService: ReviewService;
  let conflictService: ConflictService;
  let purgeService: ProjectPurgeService;

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();
    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    eventService = new EventService(db);
    projectService = new ProjectService(db, eventService);
    factService = new FactService(db, eventService);
    contextService = new ContextService(db, eventService);
    retrievalService = new RetrievalService(db);
    planningService = new PromptPlanningService(db, retrievalService, contextService, undefined, eventService);
    compilationService = new ExecutionCompilationService(db, eventService);
    dispatchService = new ExecutionDispatchService(db);
    workflowService = new WorkflowService(db, eventService, undefined, retrievalService, contextService, dispatchService);
    providerService = new ProviderInteractionService(db, eventService);
    reviewService = new ReviewService(db, eventService);
    conflictService = new ConflictService(db, eventService);
    purgeService = new ProjectPurgeService(db);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  it('executes full project -> plan -> approve -> compile -> handoff -> import -> review -> complete -> memory -> purge journey', async () => {
    // 1. Create two isolated projects (verify shared IDs and isolation)
    const project = await projectService.createProject({
      id: 'proj-e2e-alpha',
      name: 'Alpha Desktop Pipeline',
      description: 'End-to-end pipeline verification project',
      goal: 'Build local-first SQLite task sync with zero cloud dependency',
      selectedProviders: ['chatgpt', 'claude']
    });
    const otherProject = await projectService.createProject({
      id: 'proj-e2e-beta',
      name: 'Beta Isolated Project',
      goal: 'Unrelated project goal',
      selectedProviders: ['gemini']
    });

    await factService.createFact({
      projectId: project.id,
      factType: 'constraint',
      content: 'Must use local SQLite storage with no mandatory PostgreSQL server.',
      sourceType: 'user'
    });

    // 2. Verify ContextService.prepareHandoff SQL column alignment fix
    const handoff = await contextService.prepareHandoff({
      projectId: project.id,
      targetAssistantId: 'asst-proj-e2e-alpha-chatgpt',
      purpose: 'Architecture check'
    });
    expect(handoff.status).toBe('ready');
    expect(handoff.targetAssistantId).toBe('asst-proj-e2e-alpha-chatgpt');
    expect(handoff.preparedPrompt).toContain('Alpha Desktop Pipeline');

    // 3. Submit project objective -> generate plan draft -> confirm listPlans returns it
    const proposal = await planningService.generatePlan(
      project.id,
      'Implement local SQLite authentication and session validation with unit tests and security review',
      { preferredProvider: 'chatgpt', preferredExecutionMode: 'sequential', maxTasks: 3, mandateReviewer: true }
    );
    const savedDraft = await planningService.savePlanDraft(proposal);
    const listedPlans = await planningService.listPlans(project.id);
    expect(listedPlans.some(p => p.id === savedDraft.id)).toBe(true);
    const otherPlans = await planningService.listPlans(otherProject.id);
    expect(otherPlans.length).toBe(0);

    // 4. Approve plan -> immutable snapshot
    const snapshot = await planningService.approvePlan(
      savedDraft.id,
      project.id,
      savedDraft.version,
      'local_desktop_user',
      'Approved for execution'
    );
    expect(snapshot.version).toBe(savedDraft.version);

    // 5. Compile approved plan into executable DAG workflow run
    const compiled = await compilationService.compileApprovedPlan(savedDraft.id, project.id);
    expect(compiled.stepCount).toBeGreaterThanOrEqual(2);

    // 6. Start workflow run (scheduler claims root step)
    const startedRun = await workflowService.startWorkflowRun(compiled.workflowRunId);
    expect(startedRun.status).toBe('running');

    const initialDetails = await workflowService.getWorkflowRunDetails(compiled.workflowRunId);
    expect(initialDetails).not.toBeNull();
    const step1 = initialDetails!.steps[0];
    expect(step1.status).toBe('claimed');
    expect(step1.reviewerRequired).toBe(true);

    // 7. Prepare context snapshot, 10-field dispatch identity, and manual handoff (idempotent!)
    const prep1 = await workflowService.prepareStepDispatch(step1.id, { operator: 'local_desktop_user' });
    expect(prep1.executionRecord.executionState).toBe('handoff_presented');
    expect(prep1.executionRecord.executionType).toBe('manual_handoff');
    expect(prep1.compiledPrompt).toContain('Alpha Desktop Pipeline');
    expect(prep1.compiledPrompt).toContain('SQLite');

    // Repeated prepare returns the exact same active execution record (no duplicate attempt)
    const prep2 = await workflowService.prepareStepDispatch(step1.id, { operator: 'local_desktop_user' });
    expect(prep2.executionRecord.id).toBe(prep1.executionRecord.id);
    const allStep1Records = await dispatchService.getExecutionRecordsForStep(compiled.workflowRunId, step1.id);
    expect(allStep1Records.length).toBe(1);

    // 8. Capture manual assistant response & advance step -> MUST hold at awaitingReview because reviewerRequired = true
    const resp1 = await providerService.captureResponse({
      projectId: project.id,
      workflowRunId: compiled.workflowRunId,
      workflowStepId: step1.id,
      provider: (step1.provider || 'chatgpt') as any,
      captureMethod: 'user_import',
      rawContent: '## Summary\nProposed local SQLite auth module.\n\n## Proposed Result\nUse salted scrypt hashing and SQLite sessions table.\n\n## Assumptions & Evidence\n- Runs entirely offline on local SQLite.'
    });

    const adv1 = await workflowService.advanceStepWithResponse({
      runId: compiled.workflowRunId,
      stepId: step1.id,
      responseId: resp1.id,
      responseContent: resp1.rawContent,
      captureMethod: 'user_import'
    });
    expect(adv1.awaitingReview).toBe(true);
    expect(adv1.evidenceRecord?.evidenceTier).toBe('user_reported');
    expect(adv1.evidenceRecord?.validationPassed).toBe(true);

    // Verify getWorkflowRunDetails returns camelCase responses (UI contract fix)
    const midDetails = await workflowService.getWorkflowRunDetails(compiled.workflowRunId);
    expect(midDetails!.responses[0].workflowStepId).toBe(step1.id);
    expect(midDetails!.responses[0].rawContent).toContain('salted scrypt');

    // Attempting completion BEFORE human review approval must be rejected by scheduler
    await expect(workflowService.completeStep(step1.id)).rejects.toThrow(/reviewer approval is required/);

    // 9. Create review & record explicit human approval -> authoritative completion now succeeds!
    const review = await reviewService.createReview({
      projectId: project.id,
      workflowRunId: compiled.workflowRunId,
      workflowStepId: step1.id,
      responseId: resp1.id,
      reviewerProvider: 'claude',
      rawCritique: 'Looks solid and adheres to local SQLite constraint.'
    });
    await reviewService.recordHumanDecision(review.id, { status: 'approved', notes: 'Approved by user' });

    const complete1 = await workflowService.completeStep(step1.id);
    expect(complete1.step.status).toBe('completed');

    // Verify Step 1 execution record transitioned cleanly to terminal 'completed'
    const execAfterComplete = await dispatchService.getExecutionRecordById(prep1.executionRecord.id);
    expect(execAfterComplete?.executionState).toBe('completed');

    // 10. Commit vetted result to project memory (isolated to project alpha)
    const commitRes = await conflictService.commitResponseToMemory({
      projectId: project.id,
      responseId: resp1.id,
      approvedFacts: [{ content: 'Auth uses salted scrypt hashing on SQLite.', factType: 'fact' }],
      approvedDecisions: [{ title: 'Local Auth Hashing', description: 'Use Node crypto.scrypt with random salt.', rationale: 'Zero native dependency risk.' }],
      createArtifact: { name: 'Auth Spec v1', contentText: resp1.rawContent, artifactType: 'document' }
    });
    expect(commitRes.factsCreated).toBe(1);
    expect(commitRes.decisionsCreated).toBe(1);
    expect(commitRes.artifactId).toBeDefined();

    // Downstream step receives prior step's response output when prepared
    const afterStep1Details = await workflowService.getWorkflowRunDetails(compiled.workflowRunId);
    const step2 = afterStep1Details!.steps[1];
    expect(['claimed', 'ready']).toContain(step2.status);
    const step2Prep = await workflowService.prepareStepDispatch(step2.id);
    expect(step2Prep.compiledPrompt).toContain('salted scrypt');

    // 11. Verify ordinary project delete is BLOCKED while authorized purge succeeds cleanly
    await expect(projectService.deleteProject(project.id)).rejects.toThrow(/PURGE_AUTHORIZATION_REQUIRED/);

    const purgeReq = await purgeService.requestPurgeAuthorization({
      projectId: project.id,
      requestedBy: 'local_desktop_user',
      reason: 'E2E test cleanup'
    });
    const purgeRes = await purgeService.executePurge(project.id, purgeReq.rawToken, 'local_desktop_user');
    expect(purgeRes.success).toBe(true);

    // Other isolated project remains untouched
    const betaStillExists = await projectService.getProjectById(otherProject.id);
    expect(betaStillExists).not.toBeNull();
  });

  it('rejects empty/malformed JSON responses during step import and records validation failure', async () => {
    const project = await projectService.createProject({
      id: 'proj-val-fail',
      name: 'Validation Failure Project',
      goal: 'Verify invalid response blocks completion'
    });

    const run = await workflowService.createWorkflowRun({
      projectId: project.id,
      templateType: 'single_assistant',
      assistantAssignments: { Executor: 'chatgpt' }
    });
    await workflowService.startWorkflowRun(run.id);
    const details = await workflowService.getWorkflowRunDetails(run.id);
    const step = details!.steps[0];

    const prep = await workflowService.prepareStepDispatch(step.id);
    const badContent = 'Here is output:\n```json\n{ invalid json }\n```';
    const resp = await providerService.captureResponse({
      projectId: project.id,
      workflowRunId: run.id,
      workflowStepId: step.id,
      provider: 'chatgpt',
      captureMethod: 'user_import',
      rawContent: badContent
    });

    const adv = await workflowService.advanceStepWithResponse({
      runId: run.id,
      stepId: step.id,
      responseId: resp.id,
      responseContent: badContent,
      captureMethod: 'user_import'
    });

    expect(adv.validationPassed).toBe(false);
    expect(adv.executionRecord?.executionState).toBe('validation_failed');
    expect(adv.evidenceRecord?.validationPassed).toBe(false);

    // Step cannot be completed after failed validation
    await expect(workflowService.completeStep(step.id)).rejects.toThrow();

    // Execution record did not reach completed
    const rec = await dispatchService.getExecutionRecordById(prep.executionRecord.id);
    expect(rec?.executionState).toBe('validation_failed');
  });
});
