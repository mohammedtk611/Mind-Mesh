import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { AddressInfo } from 'net';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { AppStore } from '../src/main/store';
import { EventService } from '../src/main/services/eventService';
import { ProjectService } from '../src/main/services/projectService';
import { FactService } from '../src/main/services/factService';
import { ContextService } from '../src/main/services/contextService';
import { RetrievalService } from '../src/main/services/retrievalService';
import { ExecutionDispatchService } from '../src/main/services/executionDispatchService';
import { ProviderInteractionService } from '../src/main/services/providerInteractionService';
import { ReviewService } from '../src/main/services/reviewService';
import { WorkflowService } from '../src/main/services/workflowService';
import { OllamaAdapter } from '../src/main/adapters/ollamaAdapter';
import { ProviderAdapterRegistry } from '../src/main/adapters/providerAdapter';

describe('Prompt 3 — Multi-AI Collaboration, Config Persistence & Cancel Controls', () => {
  let db: SqliteDatabase;
  let eventService: EventService;
  let projectService: ProjectService;
  let factService: FactService;
  let contextService: ContextService;
  let retrievalService: RetrievalService;
  let dispatchService: ExecutionDispatchService;
  let providerService: ProviderInteractionService;
  let reviewService: ReviewService;
  let workflowService: WorkflowService;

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
    dispatchService = new ExecutionDispatchService(db);
    providerService = new ProviderInteractionService(db, eventService);
    reviewService = new ReviewService(db, eventService);
    workflowService = new WorkflowService(
      db,
      eventService,
      undefined,
      retrievalService,
      contextService,
      dispatchService,
      providerService
    );
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  it('keeps independent_comparison branches isolated, honors UI provider keys, and preserves conflicts in synthesis', async () => {
    const project = await projectService.createProject({
      id: 'proj-comp',
      name: 'Comparison Project',
      goal: 'Evaluate caching strategies'
    });
    await factService.createFact({
      projectId: project.id,
      factType: 'constraint',
      content: 'Desktop app must run offline without Redis server.',
      sourceType: 'user'
    });

    // Uses exact keys sent by WorkflowWorkspace.tsx builder
    const run = await workflowService.createWorkflowRun({
      projectId: project.id,
      templateType: 'independent_comparison',
      name: 'Cache Comparison',
      assistantAssignments: {
        primary: 'ollama',
        reviewer: 'claude',
        specialist: 'gemini'
      }
    });

    const details0 = await workflowService.getWorkflowRunDetails(run.id);
    expect(details0!.steps[0].provider).toBe('ollama');
    expect(details0!.steps[1].provider).toBe('claude');
    expect(details0!.steps[2].provider).toBe('gemini');

    await workflowService.startWorkflowRun(run.id);
    const afterStart = await workflowService.getWorkflowRunDetails(run.id);
    // Both independent branches unlocked simultaneously
    expect(afterStart!.steps[0].status).toBe('awaiting_input');
    expect(afterStart!.steps[1].status).toBe('awaiting_input');
    expect(afterStart!.steps[2].status).toBe('pending');

    // Submit Step 0 response — Step 1 MUST NOT see Step 0's output, and Step 2 MUST NOT unlock early
    const r0 = await providerService.captureResponse({
      projectId: project.id,
      workflowRunId: run.id,
      workflowStepId: afterStart!.steps[0].id,
      provider: 'ollama',
      captureMethod: 'automated_api',
      rawContent: 'SECRET_BRANCH_A: Recommend LRU in-memory cache.'
    });
    await workflowService.advanceStepWithResponse({
      runId: run.id,
      stepId: afterStart!.steps[0].id,
      responseId: r0.id,
      responseContent: r0.rawContent
    });

    const step1Preview = await workflowService.getStepContextPreview(afterStart!.steps[1].id);
    expect(step1Preview.upstreamOutputs.length).toBe(0);
    expect(step1Preview.compiledPromptPreview).not.toContain('SECRET_BRANCH_A');

    const afterBranch0 = await workflowService.getWorkflowRunDetails(run.id);
    expect(afterBranch0!.run.status).not.toBe('completed');
    expect(afterBranch0!.steps[2].status).toBe('pending');

    // Submit Step 1 conflicting response — Step 2 (Synthesis) unlocks with BOTH attributed outputs & conflict rule
    const r1 = await providerService.captureResponse({
      projectId: project.id,
      workflowRunId: run.id,
      workflowStepId: afterStart!.steps[1].id,
      provider: 'claude',
      captureMethod: 'user_import',
      rawContent: 'CONFLICTING_BRANCH_B: Recommend SQLite-backed persistent cache table.'
    });
    await workflowService.advanceStepWithResponse({
      runId: run.id,
      stepId: afterStart!.steps[1].id,
      responseId: r1.id,
      responseContent: r1.rawContent
    });

    const afterBranch1 = await workflowService.getWorkflowRunDetails(run.id);
    const synthStep = afterBranch1!.steps[2];
    expect(synthStep.status).toBe('awaiting_input');
    expect(synthStep.promptPrepared).toContain('SECRET_BRANCH_A');
    expect(synthStep.promptPrepared).toContain('CONFLICTING_BRANCH_B');
    expect(synthStep.promptPrepared).toContain('Provider: ollama');
    expect(synthStep.promptPrepared).toContain('Provider: claude');
    expect(synthStep.promptPrepared).toMatch(/Preserve disagreements/i);
  });

  it('passes original draft and critique into draft_critique_revision final revision step', async () => {
    const project = await projectService.createProject({
      id: 'proj-dcr',
      name: 'Draft Critique Revision',
      goal: 'Ship secure IPC validation'
    });
    const run = await workflowService.createWorkflowRun({
      projectId: project.id,
      templateType: 'draft_critique_revision',
      assistantAssignments: { primary: 'chatgpt', reviewer: 'claude', specialist: 'chatgpt' }
    });
    await workflowService.startWorkflowRun(run.id);
    const s = (await workflowService.getWorkflowRunDetails(run.id))!.steps;

    const draftResp = await providerService.captureResponse({
      projectId: project.id,
      workflowRunId: run.id,
      workflowStepId: s[0].id,
      provider: 'chatgpt',
      captureMethod: 'user_import',
      rawContent: 'INITIAL_DRAFT_TOKEN: Validate payloads in preload.'
    });
    await workflowService.advanceStepWithResponse({
      runId: run.id,
      stepId: s[0].id,
      responseId: draftResp.id,
      responseContent: draftResp.rawContent
    });

    const critiqueResp = await providerService.captureResponse({
      projectId: project.id,
      workflowRunId: run.id,
      workflowStepId: s[1].id,
      provider: 'claude',
      captureMethod: 'user_import',
      rawContent: 'CRITIQUE_FINDING_TOKEN: Main process must also validate IPC inputs.'
    });
    await workflowService.advanceStepWithResponse({
      runId: run.id,
      stepId: s[1].id,
      responseId: critiqueResp.id,
      responseContent: critiqueResp.rawContent
    });

    const revisionStep = (await workflowService.getWorkflowRunDetails(run.id))!.steps[2];
    expect(revisionStep.status).toBe('awaiting_input');
    expect(revisionStep.promptPrepared).toContain('INITIAL_DRAFT_TOKEN');
    expect(revisionStep.promptPrepared).toContain('CRITIQUE_FINDING_TOKEN');
  });

  it('blocks authoritative step completion when a human review is rejected', async () => {
    const project = await projectService.createProject({
      id: 'proj-rej',
      name: 'Rejected Review Project',
      goal: 'Ensure rejected reviews block completion'
    });
    const run = await workflowService.createWorkflowRun({
      projectId: project.id,
      templateType: 'single_assistant',
      assistantAssignments: { primary: 'chatgpt' }
    });
    await workflowService.startWorkflowRun(run.id);
    const step = (await workflowService.getWorkflowRunDetails(run.id))!.steps[0];
    await workflowService.prepareStepDispatch(step.id);

    const resp = await providerService.captureResponse({
      projectId: project.id,
      workflowRunId: run.id,
      workflowStepId: step.id,
      provider: 'chatgpt',
      captureMethod: 'user_import',
      rawContent: 'Proposed unsafe plaintext credential config.'
    });
    await workflowService.advanceStepWithResponse({
      runId: run.id,
      stepId: step.id,
      responseId: resp.id,
      responseContent: resp.rawContent,
      autoComplete: false
    });

    const rev = await reviewService.createReview({
      projectId: project.id,
      workflowRunId: run.id,
      workflowStepId: step.id,
      responseId: resp.id,
      reviewerProvider: 'claude',
      rawCritique: 'Critical: plaintext credentials violate security policy.'
    });
    await reviewService.recordHumanDecision(rev.id, { status: 'rejected', notes: 'Unsafe' });

    await expect(workflowService.completeStep(step.id)).rejects.toThrow(/human review was rejected/i);
  });

  it('persists non-secret Ollama configuration in AppStore across restarts', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mindmesh-store-ollama-'));
    const storeFile = path.join(tmpDir, 'storage.json');
    try {
      const store1 = new AppStore(storeFile);
      store1.setOllamaConfig({
        baseUrl: 'http://127.0.0.1:11435',
        defaultTimeoutMs: 45_000,
        defaultModel: 'qwen2.5-coder:7b'
      });

      const store2 = new AppStore(storeFile);
      expect(store2.getOllamaConfig()).toEqual({
        baseUrl: 'http://127.0.0.1:11435',
        defaultTimeoutMs: 45_000,
        defaultModel: 'qwen2.5-coder:7b'
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('cancels an in-flight Ollama request and marks post-dispatch outcome uncertain', async () => {
    const server = http.createServer((req, res) => {
      if (req.url === '/api/generate') {
        // Hold open until client aborts
        const t = setTimeout(() => {
          if (!res.writableEnded) res.end();
        }, 10_000);
        req.on('close', () => clearTimeout(t));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      const registry = new ProviderAdapterRegistry();
      registry.register(new OllamaAdapter({ baseUrl: url }));
      const wf = new WorkflowService(
        db,
        eventService,
        undefined,
        retrievalService,
        contextService,
        dispatchService,
        providerService,
        registry
      );

      const project = await projectService.createProject({
        id: 'proj-cancel',
        name: 'Cancel Test',
        goal: 'Verify abort marks uncertain'
      });
      const run = await wf.createWorkflowRun({
        projectId: project.id,
        templateType: 'single_assistant',
        assistantAssignments: { primary: 'ollama' }
      });
      await wf.startWorkflowRun(run.id);
      const step = (await wf.getWorkflowRunDetails(run.id))!.steps[0];

      const execPromise = wf.executeStepWithOllama(step.id, { modelId: 'llama3.2:latest', timeoutMs: 10_000 });
      // Wait briefly until execution record is created and in flight
      let activeRecId: string | undefined;
      for (let i = 0; i < 20; i++) {
        await new Promise(r => setTimeout(r, 25));
        const active = await dispatchService.getActiveExecutionRecord(run.id, step.id);
        if (active && active.executionState === 'local_dispatching') {
          activeRecId = active.id;
          break;
        }
      }
      expect(activeRecId).toBeDefined();

      const cancelRes = wf.cancelOllamaExecution(activeRecId!);
      expect(cancelRes.cancelled).toBe(true);

      await expect(execPromise).rejects.toThrow(/cancelled|uncertain/i);

      const rec = await dispatchService.getExecutionRecordById(activeRecId!);
      expect(rec?.isOutcomeUncertain).toBe(true);
      expect(rec?.executionState).toBe('failed');
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});
