import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { WorkflowService } from '../src/main/services/workflowService';
import { RetrievalService } from '../src/main/services/retrievalService';
import { WorkflowTemplateType } from '../src/shared/types';

describe('Multi-LLM Workflow Orchestration Test Suite', () => {
  let db: SqliteDatabase;
  let workflowService: WorkflowService;
  let retrievalService: RetrievalService;

  const PROJ_ID = 'proj-orchestration-test';
  const TASK_ID = 'task-benchmark-api';

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();
    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    retrievalService = new RetrievalService(db);
    workflowService = new WorkflowService(db, retrievalService);

    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, goal, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6);
    `, [PROJ_ID, 'Workflow Test Project', 'Coordinate multiple LLMs reliably', 'active', now, now]);

    await db.query(`
      INSERT INTO tasks (id, project_id, title, description, status, priority, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8);
    `, [TASK_ID, PROJ_ID, 'Design Resilient Caching Strategy', 'Evaluate Redis vs In-Memory LRU cache for desktop workloads', 'in_progress', 'high', now, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  it('instantiates all 6 supported initial workflow templates', async () => {
    const templates: WorkflowTemplateType[] = [
      'single_assistant',
      'independent_comparison',
      'draft_and_critique',
      'draft_critique_revision',
      'specialist_collaboration',
      'custom'
    ];

    for (const tmpl of templates) {
      const run = await workflowService.createRun({
        projectId: PROJ_ID,
        taskId: TASK_ID,
        templateType: tmpl,
        name: `Test Run for ${tmpl}`,
        assistantAssignments: {
          primary: 'chatgpt',
          reviewer: 'claude',
          specialist: 'gemini'
        }
      });

      expect(run).toBeDefined();
      expect(run.templateType).toBe(tmpl);
      expect(run.status).toBe('ready');

      const details = await workflowService.getRunDetails(run.id);
      expect(details).toBeDefined();
      expect(details!.steps.length).toBeGreaterThanOrEqual(1);

      // Verify template step counts
      if (tmpl === 'single_assistant') {
        expect(details!.steps.length).toBe(1);
      } else if (tmpl === 'independent_comparison') {
        expect(details!.steps.length).toBe(3);
      } else if (tmpl === 'draft_and_critique') {
        expect(details!.steps.length).toBe(2);
      } else if (tmpl === 'draft_critique_revision') {
        expect(details!.steps.length).toBe(3);
      }
    }
  });

  it('executes valid state machine transitions: ready -> running -> waiting_for_assistant', async () => {
    const run = await workflowService.createRun({
      projectId: PROJ_ID,
      taskId: TASK_ID,
      templateType: 'draft_and_critique',
      assistantAssignments: { primary: 'chatgpt', reviewer: 'claude' }
    });

    expect(run.status).toBe('ready');

    const startedRun = await workflowService.startRun(run.id);
    expect(startedRun.status).toBe('waiting_for_assistant');

    const details = await workflowService.getRunDetails(run.id);
    const firstStep = details!.steps[0];
    expect(firstStep.status).toBe('awaiting_input');
    expect(firstStep.promptPrepared.length).toBeGreaterThan(0);
  });

  it('rejects invalid state transitions safely without database corruption', async () => {
    const run = await workflowService.createRun({
      projectId: PROJ_ID,
      taskId: TASK_ID,
      templateType: 'single_assistant',
      assistantAssignments: { primary: 'chatgpt' }
    });

    // Cannot start an already running or completed run if invalid
    await workflowService.startRun(run.id);
    // Attempting to start an already running run throws an error
    await expect(workflowService.startRun(run.id)).rejects.toThrow();

    // Directly cancelling the run
    await workflowService.cancelRun(run.id, 'User test cancellation');
    const cancelled = await workflowService.getRunDetails(run.id);
    expect(cancelled!.run.status).toBe('cancelled');

    // Cannot start a cancelled run
    await expect(workflowService.startRun(run.id)).rejects.toThrow();
  });

  it('enforces step retry limits and stops after 3 failed attempts', async () => {
    const run = await workflowService.createRun({
      projectId: PROJ_ID,
      taskId: TASK_ID,
      templateType: 'single_assistant',
      assistantAssignments: { primary: 'chatgpt' }
    });
    await workflowService.startRun(run.id);

    const details = await workflowService.getRunDetails(run.id);
    const step = details!.steps[0];

    // Mark step failed 3 times
    await db.query(`UPDATE workflow_steps SET status = 'failed', attempt_count = 1 WHERE id = $1;`, [step.id]);
    const retry1 = await workflowService.retryStep(step.id);
    expect(retry1.attemptCount).toBe(2);

    await db.query(`UPDATE workflow_steps SET status = 'failed', attempt_count = 2 WHERE id = $1;`, [step.id]);
    const retry2 = await workflowService.retryStep(step.id);
    expect(retry2.attemptCount).toBe(3);

    // 4th retry exceeds maxAttempts (3) and must be rejected
    await db.query(`UPDATE workflow_steps SET status = 'failed', attempt_count = 3 WHERE id = $1;`, [step.id]);
    await expect(workflowService.retryStep(step.id)).rejects.toThrow(/Maximum retry limit/);
  });

  it('advances multi-step workflow sequentially and prepares subsequent prompts with prior outputs', async () => {
    const run = await workflowService.createRun({
      projectId: PROJ_ID,
      taskId: TASK_ID,
      templateType: 'draft_and_critique',
      assistantAssignments: { primary: 'chatgpt', reviewer: 'claude' }
    });
    await workflowService.startRun(run.id);

    let details = await workflowService.getRunDetails(run.id);
    const step1 = details!.steps[0];
    const step2 = details!.steps[1];

    expect(step1.status).toBe('awaiting_input');
    expect(step2.status).toBe('pending');

    // Simulate Step 1 Response
    await workflowService.advanceStepWithResponse(
      step1.id,
      'Proposed Draft: Use MemoryCache with sliding expiration of 10 minutes.'
    );

    details = await workflowService.getRunDetails(run.id);
    const updatedStep1 = details!.steps[0];
    const updatedStep2 = details!.steps[1];

    expect(updatedStep1.status).toBe('completed');
    expect(updatedStep2.status).toBe('awaiting_input');
    // Step 2 prompt should contain the draft output from Step 1
    expect(updatedStep2.promptPrepared).toContain('Use MemoryCache with sliding expiration');

    // Advance Step 2 Response
    await workflowService.advanceStepWithResponse(
      step2.id,
      'Critique: MemoryCache sliding expiration does not bound maximum memory usage. Recommend adding absolute eviction size limits.'
    );

    details = await workflowService.getRunDetails(run.id);
    expect(details!.run.status).toBe('completed');
  });

  it('persists workflow state across service restarts without losing progress', async () => {
    const run = await workflowService.createRun({
      projectId: PROJ_ID,
      taskId: TASK_ID,
      templateType: 'draft_critique_revision',
      assistantAssignments: { primary: 'chatgpt', reviewer: 'claude', specialist: 'gemini' }
    });
    await workflowService.startRun(run.id);

    const details = await workflowService.getRunDetails(run.id);
    const step1 = details!.steps[0];

    await workflowService.advanceStepWithResponse(step1.id, 'Draft initial caching implementation');

    // Simulate application restart: instantiate a new WorkflowService on the same SQLite DB
    const newService = new WorkflowService(db, retrievalService);
    const restoredDetails = await newService.getRunDetails(run.id);

    expect(restoredDetails).toBeDefined();
    expect(restoredDetails!.run.status).toBe('waiting_for_assistant');
    expect(restoredDetails!.steps[0].status).toBe('completed');
    expect(restoredDetails!.steps[1].status).toBe('awaiting_input');
  });
});
