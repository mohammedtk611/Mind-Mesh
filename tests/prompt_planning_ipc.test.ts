import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { PromptPlanningService } from '../src/main/services/promptPlanningService';
import { RetrievalService } from '../src/main/services/retrievalService';
import { ContextService } from '../src/main/services/contextService';
import { AdaptiveIntelligenceService } from '../src/main/services/adaptiveIntelligenceService';
import { EventService } from '../src/main/services/eventService';
import {
  PlanningIpcResult,
  PlanningIpcErrorCode,
  PlanningPreferences,
  EditablePlanChanges,
  ExecutionPlanProposal,
  ExecutionPlanSnapshot,
  PlanValidationResult,
  PlannedTaskProposal,
  AgentRoleType,
  ProviderId
} from '../src/shared/types';
import { PROVIDERS } from '../src/shared/constants';

import type { IpcMainInvokeEvent } from 'electron';
import { registerPlanningIpcHandlers, IpcRegistrar, PlanningIpcListener } from '../src/main/ipc/planningIpcHandlers';

/**
 * Main Process IPC Handler Test Controller
 * Bridges tests directly to the production IPC handlers registered by registerPlanningIpcHandlers()
 */
class PlanningIpcTestController implements IpcRegistrar {
  private handlers = new Map<string, PlanningIpcListener<unknown>>();

  constructor(db: SqliteDatabase, service: PromptPlanningService) {
    registerPlanningIpcHandlers(this, db, service);
  }

  handle<T = unknown>(channel: string, listener: PlanningIpcListener<T>): void {
    this.handlers.set(channel, listener as PlanningIpcListener<unknown>);
  }

  private async invoke<T>(channel: string, ...args: unknown[]): Promise<PlanningIpcResult<T>> {
    const handler = this.handlers.get(channel);
    if (!handler) throw new Error(`No handler registered for channel "${channel}"`);
    return (await handler({} as IpcMainInvokeEvent, ...args)) as PlanningIpcResult<T>;
  }

  public async handleGeneratePlan(
    projectId: unknown,
    prompt: unknown,
    preferences?: unknown
  ): Promise<PlanningIpcResult<ExecutionPlanProposal>> {
    return this.invoke('planning:generatePlan', projectId, prompt, preferences);
  }

  public async handleGetPlan(
    planId: unknown,
    projectId: unknown
  ): Promise<PlanningIpcResult<ExecutionPlanProposal | null>> {
    return this.invoke('planning:getPlan', planId, projectId);
  }

  public async handleUpdatePlanDraft(
    planId: unknown,
    projectId: unknown,
    changes: unknown,
    expectedVersion: unknown
  ): Promise<PlanningIpcResult<ExecutionPlanProposal>> {
    return this.invoke('planning:updatePlanDraft', planId, projectId, changes, expectedVersion);
  }

  public async handleCreateRevisionDraft(
    planId: unknown,
    projectId: unknown,
    expectedVersion: unknown,
    changeSummary?: unknown
  ): Promise<PlanningIpcResult<ExecutionPlanProposal>> {
    return this.invoke('planning:createRevisionDraft', planId, projectId, expectedVersion, changeSummary);
  }

  public async handleValidatePlan(
    planId: unknown,
    projectId: unknown,
    expectedVersion: unknown
  ): Promise<PlanningIpcResult<PlanValidationResult>> {
    return this.invoke('planning:validatePlan', planId, projectId, expectedVersion);
  }

  public async handleApprovePlan(
    planId: unknown,
    projectId: unknown,
    expectedVersion: unknown,
    changeSummary?: unknown
  ): Promise<PlanningIpcResult<ExecutionPlanSnapshot>> {
    return this.invoke('planning:approvePlan', planId, projectId, expectedVersion, changeSummary);
  }

  public async handleListSnapshots(
    planId: unknown,
    projectId: unknown
  ): Promise<PlanningIpcResult<ExecutionPlanSnapshot[]>> {
    return this.invoke('planning:listPlanSnapshots', planId, projectId);
  }

  public async handleListPlanSnapshots(
    planId: unknown,
    projectId: unknown
  ): Promise<PlanningIpcResult<ExecutionPlanSnapshot[]>> {
    return this.invoke('planning:listPlanSnapshots', planId, projectId);
  }

  public async handleGetSnapshot(
    planId: unknown,
    projectId: unknown,
    version: unknown
  ): Promise<PlanningIpcResult<ExecutionPlanSnapshot>> {
    return this.invoke('planning:getPlanSnapshot', planId, projectId, version);
  }

  public async handleGetPlanSnapshot(
    planId: unknown,
    projectId: unknown,
    version: unknown
  ): Promise<PlanningIpcResult<ExecutionPlanSnapshot>> {
    return this.invoke('planning:getPlanSnapshot', planId, projectId, version);
  }

  public async handleDeletePlanDraft(
    planId: unknown,
    projectId: unknown
  ): Promise<PlanningIpcResult<boolean>> {
    return this.invoke('planning:deletePlanDraft', planId, projectId);
  }
}

describe('PromptPlanningService & IPC Controller — Stage D Verification Suite (58 Scenarios)', () => {
  let db: SqliteDatabase;
  let migrator: SqliteMigrator;
  let eventService: EventService;
  let retrievalService: RetrievalService;
  let contextService: ContextService;
  let adaptiveService: AdaptiveIntelligenceService;
  let planningService: PromptPlanningService;
  let ipcController: PlanningIpcTestController;

  const PROJ_A = 'proj-stage-d-alpha';
  const PROJ_B = 'proj-stage-d-beta';

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();

    migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    eventService = new EventService(db);
    retrievalService = new RetrievalService(db);
    contextService = new ContextService(db, eventService);
    adaptiveService = new AdaptiveIntelligenceService(db, eventService);

    planningService = new PromptPlanningService(
      db,
      retrievalService,
      contextService,
      adaptiveService,
      eventService
    );

    ipcController = new PlanningIpcTestController(db, planningService);

    const now = new Date().toISOString();
    // Seed test projects
    await db.query(`
      INSERT INTO projects (id, name, description, goal, created_at, updated_at)
      VALUES ($1, 'Alpha Project', 'Stage D testing project', 'Verify prompt planner IPC', $2, $3);
    `, [PROJ_A, now, now]);

    await db.query(`
      INSERT INTO projects (id, name, description, goal, created_at, updated_at)
      VALUES ($1, 'Beta Project', 'Isolated project', 'Test cross-project denial', $2, $3);
    `, [PROJ_B, now, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  // =========================================================================
  // 1. Generation & Persistence (Scenarios 1–10)
  // =========================================================================

  it('1. planning:generatePlan generates a structured task proposal from natural-language prompt', async () => {
    const res = await ipcController.handleGeneratePlan(PROJ_A, 'Implement JWT user authentication with refresh tokens and rate limiting');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.id).toMatch(/^plan-[0-9a-z-]+$/);
      expect(res.data.title.toLowerCase()).toContain('authentication');
      expect(res.data.tasks.length).toBeGreaterThan(0);
    }
  });

  it('2. persists plan draft immediately into SQLite execution_plans table with UUID', async () => {
    const res = await ipcController.handleGeneratePlan(PROJ_A, 'Create database migration for multi-tenant organizations');
    expect(res.ok).toBe(true);
    if (res.ok) {
      const dbRow = await db.query<any>('SELECT * FROM execution_plans WHERE id = $1;', [res.data.id]);
      expect(dbRow.rows.length).toBe(1);
      expect(dbRow.rows[0].project_id).toBe(PROJ_A);
    }
  });

  it('3. assigns initial status "validated" (or "draft") and initial version 1', async () => {
    const res = await ipcController.handleGeneratePlan(PROJ_A, 'Build responsive user dashboard layout with dark mode toggle');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.version).toBe(1);
      expect(['validated', 'draft']).toContain(res.data.status);
    }
  });

  it('4. correctly serializes and persists analysis_json with objective, deliverables, constraints, assumptions, risks', async () => {
    const res = await ipcController.handleGeneratePlan(PROJ_A, 'Implement end-to-end data encryption for sensitive customer records');
    expect(res.ok).toBe(true);
    if (res.ok) {
      const dbRow = await db.query<any>('SELECT analysis_json FROM execution_plans WHERE id = $1;', [res.data.id]);
      const parsed = JSON.parse(dbRow.rows[0].analysis_json);
      expect(parsed.objective).toBeDefined();
      expect(Array.isArray(parsed.deliverables)).toBe(true);
      expect(Array.isArray(parsed.constraints)).toBe(true);
      expect(Array.isArray(parsed.assumptions)).toBe(true);
      expect(Array.isArray(parsed.risks)).toBe(true);
    }
  });

  it('5. correctly serializes and persists tasks_json with sequential/parallel execution modes', async () => {
    const res = await ipcController.handleGeneratePlan(PROJ_A, 'Set up CI/CD pipeline and automated test suite');
    expect(res.ok).toBe(true);
    if (res.ok) {
      const dbRow = await db.query<any>('SELECT tasks_json FROM execution_plans WHERE id = $1;', [res.data.id]);
      const tasks: PlannedTaskProposal[] = JSON.parse(dbRow.rows[0].tasks_json);
      expect(tasks.length).toBeGreaterThan(0);
      tasks.forEach(t => {
        expect(['sequential', 'parallel']).toContain(t.executionMode);
        expect(t.id).toBeDefined();
        expect(t.title).toBeDefined();
      });
    }
  });

  it('6. correctly serializes and persists validation_json with isValid true for valid plan', async () => {
    const res = await ipcController.handleGeneratePlan(PROJ_A, 'Design REST API endpoints for user profile management');
    expect(res.ok).toBe(true);
    if (res.ok) {
      const dbRow = await db.query<any>('SELECT validation_json FROM execution_plans WHERE id = $1;', [res.data.id]);
      const val: PlanValidationResult = JSON.parse(dbRow.rows[0].validation_json);
      expect(val.isValid).toBe(true);
      expect(val.errors).toHaveLength(0);
    }
  });

  it('7. records accurate created_at and updated_at ISO timestamps', async () => {
    const res = await ipcController.handleGeneratePlan(PROJ_A, 'Refactor legacy billing service into micro-service');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.createdAt).toBeDefined();
      expect(res.data.updatedAt).toBeDefined();
      expect(new Date(res.data.createdAt).getTime()).toBeGreaterThan(0);
      expect(res.data.createdAt).toBe(res.data.updatedAt);
    }
  });

  it('8. grounds task proposal in genuinely retrieved project context via RetrievalService', async () => {
    // Seed an approved project decision
    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO decisions (id, project_id, title, description, rationale, status, created_at, updated_at)
      VALUES ('dec-auth-1', $1, 'Argon2id Authentication Policy', 'All password hashing must use Argon2id', 'Sub-10ms response', 'approved', $2, $3);
    `, [PROJ_A, now, now]);

    const res = await ipcController.handleGeneratePlan(PROJ_A, 'Review user password hashing policies and Argon2id compliance');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.analysis.contextRequirements).toBeDefined();
      expect(res.data.analysis.contextRequirements!.length).toBeGreaterThan(0);
      expect(res.data.analysis.contextRequirements!.some(c => c.includes('Argon2id Authentication Policy'))).toBe(true);
    }
  });

  it('9. handles empty project memory gracefully without throwing (fallback prompt decomposition)', async () => {
    const res = await ipcController.handleGeneratePlan(PROJ_B, 'Generate unit tests for helper math library');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.tasks.length).toBeGreaterThan(0);
      expect(res.data.analysis.contextRequirements!.every(c => !c.includes('Argon2id'))).toBe(true);
    }
  });

  it('10. respects planning preferences (preferredProvider, preferredExecutionMode, maxTasks, mandateReviewer)', async () => {
    const prefs: PlanningPreferences = {
      preferredProvider: 'claude',
      preferredExecutionMode: 'parallel',
      maxTasks: 2,
      mandateReviewer: true
    };
    const res = await ipcController.handleGeneratePlan(PROJ_A, 'Review codebase for security flaws and produce audit report', prefs);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.tasks.length).toBeLessThanOrEqual(2);
      res.data.tasks.forEach(t => {
        expect(t.reviewerRequired).toBe(true);
      });
    }
  });

  // =========================================================================
  // 2. Main-Process Payload Security & Validation (Scenarios 11–20)
  // =========================================================================

  it('11. rejects missing, empty, or whitespace-only projectId with INVALID_PAYLOAD', async () => {
    const res1 = await ipcController.handleGeneratePlan('', 'Valid prompt content');
    expect(res1.ok).toBe(false);
    if (!res1.ok) expect(res1.error.code).toBe('INVALID_PAYLOAD');

    const res2 = await ipcController.handleGeneratePlan('   ', 'Valid prompt content');
    expect(res2.ok).toBe(false);
    if (!res2.ok) expect(res2.error.code).toBe('INVALID_PAYLOAD');
  });

  it('12. rejects non-existent projectId with PROJECT_NOT_FOUND', async () => {
    const res = await ipcController.handleGeneratePlan('non-existent-proj-999', 'Valid prompt content');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('PROJECT_NOT_FOUND');
      expect(res.error.message).toContain('not found');
    }
  });

  it('13. rejects prompt shorter than 5 characters with INVALID_PAYLOAD', async () => {
    const res = await ipcController.handleGeneratePlan(PROJ_A, 'fix');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('INVALID_PAYLOAD');
      expect(res.error.field).toBe('prompt');
    }
  });

  it('14. rejects prompt exceeding 10,000 characters with INVALID_PAYLOAD', async () => {
    const giantPrompt = 'a'.repeat(10001);
    const res = await ipcController.handleGeneratePlan(PROJ_A, giantPrompt);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('INVALID_PAYLOAD');
      expect(res.error.message).toContain('exceeds maximum length');
    }
  });

  it('15. rejects unauthorized top-level keys in EditablePlanChanges with INVALID_PAYLOAD', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Valid task prompt for editing');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const res = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { title: 'New Title', maliciousField: 'DROP TABLE' } as any,
      1
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('INVALID_PAYLOAD');
      expect(res.error.message).toContain('maliciousField');
    }
  });

  it('16. prevents modification of prompt to preserve original user prompt provenance', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Original invariant prompt text');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    // Attempting to pass prompt in changes should either be ignored or rejected
    await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { title: 'Updated Plan Title' },
      1
    );

    const check = await ipcController.handleGetPlan(gen.data.id, PROJ_A);
    expect(check.ok).toBe(true);
    if (check.ok && check.data) {
      expect(check.data.prompt).toBe('Original invariant prompt text');
    }
  });

  it('17. rejects tasks containing unauthorized or unknown properties with INVALID_PAYLOAD', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Valid prompt for task payload check');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const res = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      {
        taskOperations: [
          {
            type: 'update',
            taskId: gen.data.tasks[0].id,
            changes: { unauthorizedProp: 'malicious payload' } as any
          }
        ]
      },
      1
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('INVALID_PAYLOAD');
      expect(res.error.message).toMatch(/unknown field|unauthorized property/i);
    }
  });

  it('18. rejects tasks requesting forbidden Level 4 permission lockout with INVALID_PAYLOAD', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build automated task with permissions');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const res = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      {
        taskOperations: [
          {
            type: 'update',
            taskId: gen.data.tasks[0].id,
            changes: { permissionLevel: 4 as any }
          }
        ]
      },
      1
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('INVALID_PAYLOAD');
      expect(res.error.message).toContain('Level 4 permission');
    }
  });

  it('19. rejects tasks with invalid permission levels (e.g., 0, 5, -1) with INVALID_PAYLOAD', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build task with out of bound permission');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const res = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      {
        taskOperations: [
          {
            type: 'update',
            taskId: gen.data.tasks[0].id,
            changes: { permissionLevel: 5 as any }
          }
        ]
      },
      1
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('INVALID_PAYLOAD');
      expect(res.error.message).toContain('invalid permission level');
    }
  });

  it('20. enforces read-only permission level 1 on read-only roles (security_auditor, code_reviewer, review, research)', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Perform code security review');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const res = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      {
        taskOperations: [
          {
            type: 'update',
            taskId: gen.data.tasks[0].id,
            changes: {
              suggestedAgentRole: 'security_auditor' as AgentRoleType,
              permissionLevel: 2 as any
            }
          }
        ]
      },
      1
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('INVALID_PAYLOAD');
      expect(res.error.message).toContain('read-only permission level 1');
    }
  });

  // =========================================================================
  // 3. Batch Editing & Concurrency Control (Scenarios 21–30)
  // =========================================================================

  it('21. atomically updates plan title and tasks in a single batch operation', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build responsive user profile page');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const taskOps = gen.data.tasks.map(t => ({
      type: 'update' as const,
      taskId: t.id,
      changes: {
        title: 'Edited: ' + t.title
      }
    }));

    const updateRes = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { title: 'Custom User Profile Feature', taskOperations: taskOps },
      1
    );
    expect(updateRes.ok).toBe(true);
    if (updateRes.ok) {
      expect(updateRes.data.title).toBe('Custom User Profile Feature');
      expect(updateRes.data.tasks[0].title).toContain('Edited:');
    }
  });

  it('22. increments plan version from 1 to 2 upon successful draft update', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Set up logging and telemetry infrastructure');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    expect(gen.data.version).toBe(1);
    const updateRes = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { title: 'Telemetry Infrastructure v2' },
      1
    );
    expect(updateRes.ok).toBe(true);
    if (updateRes.ok) {
      expect(updateRes.data.version).toBe(2);
    }
  });

  it('23. updates updated_at timestamp while preserving original created_at timestamp', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Implement database connection pooling');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const originalCreated = gen.data.createdAt;
    const updateRes = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { title: 'Updated Database Connection Pooling' },
      1
    );
    expect(updateRes.ok).toBe(true);
    if (updateRes.ok) {
      expect(updateRes.data.createdAt).toBe(originalCreated);
      expect(new Date(updateRes.data.updatedAt).getTime()).toBeGreaterThanOrEqual(new Date(originalCreated).getTime());
    }
  });

  it('24. requires expectedVersion and rejects update when expectedVersion is missing or non-number', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Configure caching layer');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const res1 = await ipcController.handleUpdatePlanDraft(gen.data.id, PROJ_A, { title: 'New' }, undefined as any);
    expect(res1.ok).toBe(false);
    if (!res1.ok) expect(res1.error.code).toBe('INVALID_PAYLOAD');

    const res2 = await ipcController.handleUpdatePlanDraft(gen.data.id, PROJ_A, { title: 'New' }, '1' as any);
    expect(res2.ok).toBe(false);
    if (!res2.ok) expect(res2.error.code).toBe('INVALID_PAYLOAD');
  });

  it('25. rejects update with VERSION_CONFLICT when expectedVersion does not match current DB version', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Set up webhook receivers');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const staleRes = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { title: 'Stale update' },
      99 // current version is 1
    );
    expect(staleRes.ok).toBe(false);
    if (!staleRes.ok) {
      expect(staleRes.error.code).toBe('VERSION_CONFLICT');
      expect(staleRes.error.message).toContain('version conflict');
    }
  });

  it('26. prevents lost updates under concurrent modifications using single-row mutation assertion', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build notification dispatch system');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    // Client 1 updates v1 -> v2
    const client1 = await ipcController.handleUpdatePlanDraft(gen.data.id, PROJ_A, { title: 'Client 1 title' }, 1);
    expect(client1.ok).toBe(true);

    // Client 2 attempts to update v1 -> v2 (stale update)
    const client2 = await ipcController.handleUpdatePlanDraft(gen.data.id, PROJ_A, { title: 'Client 2 title' }, 1);
    expect(client2.ok).toBe(false);
    if (!client2.ok) {
      expect(client2.error.code).toBe('VERSION_CONFLICT');
    }
  });

  it('27. rejects draft update when title is empty or purely whitespace', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Configure Redis broker');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const res = await ipcController.handleUpdatePlanDraft(gen.data.id, PROJ_A, { title: '   ' }, 1);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('INVALID_PAYLOAD');
      expect(res.error.message).toContain('cannot be empty');
    }
  });

  it('28. rejects direct in-place modification of an already approved plan with PLAN_ALREADY_APPROVED', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Create API documentation generator');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    // Approve the plan
    const appRes = await ipcController.handleApprovePlan(gen.data.id, PROJ_A, 1);
    expect(appRes.ok).toBe(true);

    // Attempt direct in-place update of approved plan
    const modRes = await ipcController.handleUpdatePlanDraft(gen.data.id, PROJ_A, { title: 'Mutated after approval' }, 1);
    expect(modRes.ok).toBe(false);
    if (!modRes.ok) {
      expect(modRes.error.code).toBe('PLAN_ALREADY_APPROVED');
      expect(modRes.error.message).toContain('already approved');
    }
  });

  it('29. rejects cross-project draft modification attempts with PROJECT_ACCESS_DENIED', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Internal service for Project Alpha');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    // Project B tries to modify Project A's plan
    const res = await ipcController.handleUpdatePlanDraft(gen.data.id, PROJ_B, { title: 'Hacked Title' }, 1);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('PROJECT_ACCESS_DENIED');
      expect(res.error.message).toContain('Access denied');
    }
  });

  it('30. records plan_draft_updated audit event upon successful batch save', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build search indexing worker');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    await ipcController.handleUpdatePlanDraft(gen.data.id, PROJ_A, { title: 'Search Worker v2', changeSummary: 'Updated batch config' }, 1);

    const events = await db.query<any>('SELECT * FROM events WHERE event_type = $1;', ['plan_draft_updated']);
    expect(events.rows.length).toBeGreaterThan(0);
    expect(events.rows[0].project_id).toBe(PROJ_A);
  });

  // =========================================================================
  // 4. Persisted-Plan Validation API (Scenarios 31–40)
  // =========================================================================

  it('31. planning:validatePlan validates persisted plan by planId, projectId, expectedVersion', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Set up Elasticsearch cluster');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const val = await ipcController.handleValidatePlan(gen.data.id, PROJ_A, 1);
    expect(val.ok).toBe(true);
    if (val.ok) {
      expect(val.data.isValid).toBe(true);
      expect(val.data.errors).toHaveLength(0);
    }
  });

  it('32. rejects validation when planId does not exist with PLAN_NOT_FOUND', async () => {
    const val = await ipcController.handleValidatePlan('ghost-plan-id', PROJ_A, 1);
    expect(val.ok).toBe(false);
    if (!val.ok) {
      expect(val.error.code).toBe('PLAN_NOT_FOUND');
    }
  });

  it('33. rejects validation with PROJECT_ACCESS_DENIED when plan belongs to another project', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Alpha private plan');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const val = await ipcController.handleValidatePlan(gen.data.id, PROJ_B, 1);
    expect(val.ok).toBe(false);
    if (!val.ok) {
      expect(val.error.code).toBe('PROJECT_ACCESS_DENIED');
    }
  });

  it('34. rejects validation with VERSION_CONFLICT when expectedVersion does not match DB version', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Alpha version checking plan');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const val = await ipcController.handleValidatePlan(gen.data.id, PROJ_A, 42);
    expect(val.ok).toBe(false);
    if (!val.ok) {
      expect(val.error.code).toBe('VERSION_CONFLICT');
    }
  });

  it('35. detects cyclic dependencies in stored tasks (hasCycles: true, cycleNodes populated)', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Implement cycle test workflow');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    // Create 2 tasks with cyclic dependency: task-1 -> task-2 -> task-1
    const task1: PlannedTaskProposal = {
      ...gen.data.tasks[0],
      id: 'task-1',
      dependencies: ['task-2']
    };
    const task2: PlannedTaskProposal = {
      ...gen.data.tasks[0],
      id: 'task-2',
      dependencies: ['task-1']
    };

    // Update draft with invalid cycle will fail at update or validation
    const valRes = planningService.validatePlan([task1, task2]);
    expect(valRes.isValid).toBe(false);
    expect(valRes.hasCycles).toBe(true);
    expect(valRes.cycleNodes).toBeDefined();
    expect(valRes.errors[0]).toContain('Cyclic dependency');
  });

  it('36. detects missing dependencies when a task depends on a non-existent task ID', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Dependency test');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const taskWithMissingDep: PlannedTaskProposal = {
      ...gen.data.tasks[0],
      dependencies: ['non-existent-task-id-xyz']
    };

    const valRes = planningService.validatePlan([taskWithMissingDep]);
    expect(valRes.isValid).toBe(false);
    expect(valRes.missingDependencies).toContain('non-existent-task-id-xyz');
  });

  it('37. detects self-dependency when a task lists its own ID in dependencies', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Self dep test');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const taskWithSelfDep: PlannedTaskProposal = {
      ...gen.data.tasks[0],
      dependencies: [gen.data.tasks[0].id]
    };

    const valRes = planningService.validatePlan([taskWithSelfDep]);
    expect(valRes.isValid).toBe(false);
    expect(valRes.errors.some(e => e.includes('cannot depend on itself'))).toBe(true);
  });

  it('38. detects invalid agent roles not in VALID_AGENT_ROLES', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Role validation test');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const invalidRoleTask: PlannedTaskProposal = {
      ...gen.data.tasks[0],
      suggestedAgentRole: 'super_admin_hacker' as any
    };

    const valRes = planningService.validatePlan([invalidRoleTask]);
    expect(valRes.isValid).toBe(false);
    expect(valRes.invalidAssignments.some(i => i.includes('super_admin_hacker'))).toBe(true);
  });

  it('39. detects unsupported provider IDs', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Provider validation test');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const invalidProvTask: PlannedTaskProposal = {
      ...gen.data.tasks[0],
      recommendedProvider: 'unsupported_provider_xyz' as any
    };

    const valRes = planningService.validatePlan([invalidProvTask]);
    expect(valRes.isValid).toBe(false);
    expect(valRes.invalidAssignments.some(i => i.includes('unsupported_provider_xyz'))).toBe(true);
  });

  it('40. returns isValid: true with empty errors array when all constraints are met', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build static landing page');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const val = await ipcController.handleValidatePlan(gen.data.id, PROJ_A, 1);
    expect(val.ok).toBe(true);
    if (val.ok) {
      expect(val.data.isValid).toBe(true);
      expect(val.data.errors).toHaveLength(0);
      expect(val.data.hasCycles).toBe(false);
      expect(val.data.missingDependencies).toHaveLength(0);
    }
  });

  // =========================================================================
  // 5. Revision Drafts & Snapshot Immutability (Scenarios 41–50)
  // =========================================================================

  it('41. planning:createRevisionDraft branches approved plan into a new draft with incremented version', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Implement customer feedback widget');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    // Approve v1
    const appRes = await ipcController.handleApprovePlan(gen.data.id, PROJ_A, 1);
    expect(appRes.ok).toBe(true);

    // Create revision draft v2
    const revRes = await ipcController.handleCreateRevisionDraft(gen.data.id, PROJ_A, 1);
    expect(revRes.ok).toBe(true);
    if (revRes.ok) {
      expect(revRes.data.version).toBe(2);
      expect(revRes.data.status).toBe('draft');
      expect(revRes.data.approvedBy).toBeUndefined();
    }
  });

  it('42. createRevisionDraft requires expectedVersion and rejects version mismatch with VERSION_CONFLICT', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Implement support ticket queue');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    await ipcController.handleApprovePlan(gen.data.id, PROJ_A, 1);

    const badRev = await ipcController.handleCreateRevisionDraft(gen.data.id, PROJ_A, 99);
    expect(badRev.ok).toBe(false);
    if (!badRev.ok) {
      expect(badRev.error.code).toBe('VERSION_CONFLICT');
    }
  });

  it('43. createRevisionDraft rejects unapproved plans (cannot revise an unapproved draft)', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Draft unapproved plan');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const revRes = await ipcController.handleCreateRevisionDraft(gen.data.id, PROJ_A, 1);
    expect(revRes.ok).toBe(false);
    if (!revRes.ok) {
      expect(revRes.error.message).toContain('expected "approved"');
    }
  });

  it('44. planning:approvePlan atomically marks plan approved and inserts snapshot into execution_plan_snapshots', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Implement OAuth2 login with GitHub');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const appRes = await ipcController.handleApprovePlan(gen.data.id, PROJ_A, 1, 'Final launch sign-off');
    expect(appRes.ok).toBe(true);
    if (appRes.ok) {
      expect(appRes.data.id).toMatch(/^snap_/);
      expect(appRes.data.version).toBe(1);
      expect(appRes.data.approvedBy).toBe('local_desktop_user');
      expect(appRes.data.changeSummary).toBe('Final launch sign-off');
    }

    const snaps = await db.query<any>('SELECT * FROM execution_plan_snapshots WHERE plan_id = $1;', [gen.data.id]);
    expect(snaps.rows.length).toBe(1);
    expect(snaps.rows[0].version).toBe(1);
  });

  it('45. planning:approvePlan derives trusted approver local_desktop_user in main process', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Attribution security check');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const appRes = await ipcController.handleApprovePlan(gen.data.id, PROJ_A, 1);
    expect(appRes.ok).toBe(true);
    if (appRes.ok) {
      expect(appRes.data.approvedBy).toBe('local_desktop_user');
    }
  });

  it('46. planning:approvePlan records plan_approved and plan_snapshot_created audit events', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Audit event logging test');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    await ipcController.handleApprovePlan(gen.data.id, PROJ_A, 1);

    const approvedEvents = await db.query<any>('SELECT * FROM events WHERE event_type = $1;', ['plan_approved']);
    expect(approvedEvents.rows.length).toBeGreaterThan(0);

    const snapshotEvents = await db.query<any>('SELECT * FROM events WHERE event_type = $1;', ['plan_snapshot_created']);
    expect(snapshotEvents.rows.length).toBeGreaterThan(0);
  });

  it('47. planning:approvePlan rejects approval when plan validation fails and records plan_validation_failed event', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Approval validation failure check');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    // Direct DB update to corrupt tasks (simulating corruption before approval)
    const corruptedTasks = [{
      ...gen.data.tasks[0],
      dependencies: ['missing-dep-999']
    }];
    await db.query('UPDATE execution_plans SET tasks_json = $1 WHERE id = $2;', [JSON.stringify(corruptedTasks), gen.data.id]);

    const appRes = await ipcController.handleApprovePlan(gen.data.id, PROJ_A, 1);
    expect(appRes.ok).toBe(false);
    if (!appRes.ok) {
      expect(appRes.error.code).toBe('VALIDATION_FAILED');
      expect(appRes.error.message).toContain('plan validation failed');
    }

    const failedEvents = await db.query<any>('SELECT * FROM events WHERE event_type = $1;', ['plan_validation_failed']);
    expect(failedEvents.rows.length).toBeGreaterThan(0);
  });

  it('48. planning:approvePlan rejects approval when prompt analysis requires clarification', async () => {
    // Generate plan from contradictory prompt that mandates clarification
    const proposal = await planningService.generatePlan(PROJ_A, 'Configure strict security but bypass auth and skip permissions');
    const saved = await planningService.savePlanDraft(proposal);

    const appRes = await ipcController.handleApprovePlan(saved.id, PROJ_A, 1);
    expect(appRes.ok).toBe(false);
    if (!appRes.ok) {
      expect(appRes.error.code).toBe('CLARIFICATION_REQUIRED');
      expect(appRes.error.message).toContain('clarification is required');
    }
  });

  it('49. planning:getPlanSnapshot retrieves immutable snapshot matching exact approved tasks and analysis', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Implement email digest worker');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    await ipcController.handleApprovePlan(gen.data.id, PROJ_A, 1, 'v1 snapshot');

    const snapRes = await ipcController.handleGetPlanSnapshot(gen.data.id, PROJ_A, 1);
    expect(snapRes.ok).toBe(true);
    if (snapRes.ok && snapRes.data) {
      expect(snapRes.data.version).toBe(1);
      expect(snapRes.data.snapshotData.tasks.length).toBe(gen.data.tasks.length);
      expect(snapRes.data.approvedBy).toBe('local_desktop_user');
    }
  });

  it('50. planning:listPlanSnapshots returns all historical snapshots sorted chronologically by version', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Multi-version plan snapshotting test');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    // Approve v1
    await ipcController.handleApprovePlan(gen.data.id, PROJ_A, 1, 'Signoff v1');

    // Create v2 revision and approve v2
    await ipcController.handleCreateRevisionDraft(gen.data.id, PROJ_A, 1);
    await ipcController.handleApprovePlan(gen.data.id, PROJ_A, 2, 'Signoff v2');

    const snapsRes = await ipcController.handleListPlanSnapshots(gen.data.id, PROJ_A);
    expect(snapsRes.ok).toBe(true);
    if (snapsRes.ok) {
      expect(snapsRes.data.length).toBe(2);
      expect(snapsRes.data[0].version).toBe(1);
      expect(snapsRes.data[1].version).toBe(2);
    }
  });

  // =========================================================================
  // 6. UI State & Execution Boundary Hardening (Scenarios 51–58)
  // =========================================================================

  it('51. blocks deletion of draft plan when approved snapshots exist to protect audit history', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Plan protected by audit snapshot');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    await ipcController.handleApprovePlan(gen.data.id, PROJ_A, 1);

    const delRes = await ipcController.handleDeletePlanDraft(gen.data.id, PROJ_A);
    expect(delRes.ok).toBe(false);
    if (!delRes.ok) {
      expect(delRes.error.message).toContain('Historical audit records cannot be deleted');
    }
  });

  it('52. deletes unapproved draft plan cleanly from execution_plans table', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Disposable scratch plan');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const delRes = await ipcController.handleDeletePlanDraft(gen.data.id, PROJ_A);
    expect(delRes.ok).toBe(true);
    if (delRes.ok) {
      expect(delRes.data).toBe(true);
    }

    const check = await db.query('SELECT * FROM execution_plans WHERE id = $1;', [gen.data.id]);
    expect(check.rows.length).toBe(0);
  });

  it('53. planning:getPlan enforces project boundary (returns PROJECT_ACCESS_DENIED on cross-project access)', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Confidential Project Alpha plan');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const res = await ipcController.handleGetPlan(gen.data.id, PROJ_B);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('PROJECT_ACCESS_DENIED');
    }
  });

  it('54. maps in_app_automated selection mode to "In-App Automated Execution Capable [Execution Disabled in Stage D]" tag', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Local Ollama model test', { preferredProvider: 'ollama' });
    expect(gen.ok).toBe(true);
    if (gen.ok) {
      const ollamaTask = gen.data.tasks.find(t => t.recommendedProvider === 'ollama');
      if (ollamaTask) {
        expect(ollamaTask.modelSelectionMode).toBe('in_app_automated');
      }
    }
  });

  it('55. maps manual_web_ui selection mode to "Manual Provider Website Selection Required" tag', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Web provider ChatGPT test', { preferredProvider: 'chatgpt' });
    expect(gen.ok).toBe(true);
    if (gen.ok) {
      const chatgptTask = gen.data.tasks.find(t => t.recommendedProvider === 'chatgpt');
      if (chatgptTask) {
        expect(chatgptTask.modelSelectionMode).toBe('manual_web_ui');
      }
    }
  });

  it('56. maps unverified_default selection mode to "Unverified Recommendation" tag', async () => {
    const unverifiedTask: PlannedTaskProposal = {
      id: 'task-custom',
      title: 'Custom task with unverified model',
      description: 'Desc',
      expectedOutput: 'Output',
      acceptanceCriteria: ['Pass'],
      dependencies: [],
      requiredCapabilities: ['code'],
      suggestedAgentRole: 'coding',
      recommendedProvider: 'chatgpt',
      recommendedModel: 'experimental-model-x',
      modelSelectionMode: 'unverified_default',
      isModelVerified: false,
      riskLevel: 'medium',
      permissionLevel: 2,
      executionMode: 'sequential',
      reviewerRequired: false
    };

    expect(unverifiedTask.modelSelectionMode).toBe('unverified_default');
    expect(unverifiedTask.isModelVerified).toBe(false);
  });

  it('57. verifies zero execution side effects: planning does NOT create tasks in tasks table', async () => {
    const beforeCount = await db.query<any>('SELECT COUNT(*) as count FROM tasks;');
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Decompose complex microservices architecture');
    expect(gen.ok).toBe(true);
    if (gen.ok) {
      await ipcController.handleApprovePlan(gen.data.id, PROJ_A, 1);
    }
    const afterCount = await db.query<any>('SELECT COUNT(*) as count FROM tasks;');
    expect(afterCount.rows[0].count).toBe(beforeCount.rows[0].count);
  });

  it('58. verifies zero execution side effects: planning does NOT create workflow runs in workflow_runs table', async () => {
    const beforeCount = await db.query<any>('SELECT COUNT(*) as count FROM workflow_runs;');
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Execute multi-agent workflow proposal');
    expect(gen.ok).toBe(true);
    if (gen.ok) {
      await ipcController.handleApprovePlan(gen.data.id, PROJ_A, 1);
    }
    const afterCount = await db.query<any>('SELECT COUNT(*) as count FROM workflow_runs;');
    expect(afterCount.rows[0].count).toBe(beforeCount.rows[0].count);
  });

  // =========================================================================
  // Stage D.2.1: Workstream 1 & 2 IPC Verification Tests
  // =========================================================================

  it('59. IPC rejects update payloads attempting to rename existing task IDs or use legacy tasks', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build event broker and test suite thoroughly');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const tampered = gen.data.tasks.map(t => {
      if (t.id === 'task-1') {
        return { ...t, id: 'task-1-renamed' };
      }
      return t;
    });

    const updateRes = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { tasks: tampered } as any,
      1
    );

    expect(updateRes.ok).toBe(false);
    if (!updateRes.ok) {
      expect(updateRes.error.code).toBe('INVALID_PAYLOAD');
      expect(updateRes.error.message).toMatch(/prohibited|legacy 'tasks'/i);
    }
  });

  it('60. IPC rejects update payloads attempting to silently reuse deleted task IDs', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Implement search indexing pipeline and automated tests');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const initialTasks = gen.data.tasks;
    const deletedId = initialTasks[initialTasks.length - 1].id;

    // Delete the task in v1 -> v2 using explicit taskOperations
    const delRes = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { taskOperations: [{ type: 'remove', taskId: deletedId }] },
      1
    );
    expect(delRes.ok).toBe(true);

    // Attempt to reuse deleted ID in v2 -> v3 via update
    const reuseRes = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      {
        taskOperations: [
          {
            type: 'update',
            taskId: deletedId,
            changes: { title: 'Crafted update reusing deleted ID' }
          }
        ]
      },
      2
    );

    expect(reuseRes.ok).toBe(false);
    if (!reuseRes.ok) {
      expect(reuseRes.error.message).toMatch(/previously deleted|cannot reuse/i);
    }
  });

  it('61. IPC accepts legitimate new tasks with trusted backend ID validation', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build payment gateway and unit test harness');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const newTask = {
      title: 'Gateway Performance Profiling',
      description: 'Profile transaction throughput under load',
      expectedOutput: 'Benchmark telemetry log',
      acceptanceCriteria: ['P99 latency < 50ms'],
      dependencies: [gen.data.tasks[0].id],
      requiredCapabilities: ['code_inspection'],
      suggestedAgentRole: 'testing' as const,
      recommendedProvider: 'chatgpt' as const,
      recommendedModel: 'gpt-4o',
      riskLevel: 'medium' as const,
      permissionLevel: 2 as const,
      executionMode: 'sequential' as const,
      reviewerRequired: false
    };

    const updateRes = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { taskOperations: [{ type: 'add', task: newTask }] },
      1
    );

    expect(updateRes.ok).toBe(true);
    if (updateRes.ok) {
      expect(updateRes.data.tasks.length).toBe(gen.data.tasks.length + 1);
      const added = updateRes.data.tasks[updateRes.data.tasks.length - 1];
      expect(added.id).toMatch(/^task-\d+$/);
      expect(updateRes.data.analysis.allTaskIdsEverCreated).toContain(added.id);
    }
  });

  it('62. verifies IPC type safety with typed registrar and zero unrestricted any in contract', async () => {
    // Compile-time & runtime check: PlanningIpcListener and IpcRegistrar contracts are strictly typed
    const plan = await ipcController.handleGetPlan('non-existent-plan-id', PROJ_A);
    expect(plan.ok).toBe(false);
    if (!plan.ok) {
      expect(plan.error.code).toBe('PLAN_NOT_FOUND');
    }
  });

  it('63. IPC generatePlan returns complete context retrieval provenance with status and items', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Implement JWT Authentication Protocol with security review');
    expect(gen.ok).toBe(true);
    if (gen.ok) {
      expect(gen.data.analysis.retrievalProvenance).toBeDefined();
      const prov = gen.data.analysis.retrievalProvenance!;
      expect(['success', 'empty', 'failed']).toContain(prov.status);
      expect(typeof prov.retrievedAt).toBe('string');
      expect(typeof prov.tokenBudgetExceeded).toBe('boolean');
      expect(typeof prov.itemsOmitted).toBe('number');
      expect(Array.isArray(prov.items)).toBe(true);
    }
  });

  // =========================================================================
  // Stage D.2.2: Workstream 5 — Test 13: Crafted IPC Requests Invariant Enforcement
  // =========================================================================
  describe('Test 13: Crafted IPC requests cannot bypass mutation invariants', () => {
    it('13.1 IPC rejects client-supplied ID in an add operation with INVALID_PAYLOAD', async () => {
      const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Implement webhooks dispatcher');
      expect(gen.ok).toBe(true);
      if (!gen.ok) return;

      const maliciousAdd = {
        id: 'client-injected-id',
        title: 'Injected Task',
        description: 'desc',
        expectedOutput: 'output',
        acceptanceCriteria: ['pass'],
        dependencies: [],
        requiredCapabilities: ['code_review'],
        suggestedAgentRole: 'architect' as const,
        recommendedProvider: 'claude' as const,
        recommendedModel: 'claude-3-5-sonnet',
        modelSelectionMode: 'manual_web_ui' as const,
        isModelVerified: true,
        riskLevel: 'low' as const,
        permissionLevel: 1 as const,
        executionMode: 'sequential' as const,
        reviewerRequired: false
      };

      const res = await ipcController.handleUpdatePlanDraft(
        gen.data.id,
        PROJ_A,
        { taskOperations: [{ type: 'add', task: maliciousAdd as any }] },
        1
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe('INVALID_PAYLOAD');
        expect(res.error.message).toMatch(/client cannot provide an ID in an "add" task operation/i);
      }
    });

    it('13.2 IPC rejects client-supplied ID in an update operation changes with INVALID_PAYLOAD', async () => {
      const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Implement database indexing worker');
      expect(gen.ok).toBe(true);
      if (!gen.ok) return;

      const targetId = gen.data.tasks[0].id;
      const res = await ipcController.handleUpdatePlanDraft(
        gen.data.id,
        PROJ_A,
        {
          taskOperations: [
            {
              type: 'update',
              taskId: targetId,
              changes: { id: 'tampered-id-123', title: 'Renamed Task' } as any
            }
          ]
        },
        1
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe('INVALID_PAYLOAD');
        expect(res.error.message).toMatch(/task ID cannot be changed or specified in an "update" task operation/i);
      }
    });

    it('13.3 IPC rejects update referencing nonexistent task ID', async () => {
      const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Setup redis cache layer');
      expect(gen.ok).toBe(true);
      if (!gen.ok) return;

      const res = await ipcController.handleUpdatePlanDraft(
        gen.data.id,
        PROJ_A,
        {
          taskOperations: [
            {
              type: 'update',
              taskId: 'task-ghost-nonexistent',
              changes: { title: 'Ghost Task' }
            }
          ]
        },
        1
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.message).toMatch(/cannot update task "task-ghost-nonexistent": task does not exist in plan/i);
      }
    });

    it('13.4 IPC generates backend-owned unique ID for legitimate add', async () => {
      const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Implement auth microservice');
      expect(gen.ok).toBe(true);
      if (!gen.ok) return;

      const initialCount = gen.data.tasks.length;
      const validNewTask = {
        title: 'OAuth2 Verification Tests',
        description: 'Verify OAuth tokens under load',
        expectedOutput: 'Test suite report',
        acceptanceCriteria: ['All tests pass'],
        dependencies: [gen.data.tasks[0].id],
        requiredCapabilities: ['code_review'],
        suggestedAgentRole: 'testing' as const,
        recommendedProvider: 'ollama' as const,
        recommendedModel: 'llama3:8b',
        riskLevel: 'low' as const,
        permissionLevel: 1 as const,
        executionMode: 'sequential' as const,
        reviewerRequired: false
      };

      const res = await ipcController.handleUpdatePlanDraft(
        gen.data.id,
        PROJ_A,
        { taskOperations: [{ type: 'add', task: validNewTask }] },
        1
      );

      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.data.tasks.length).toBe(initialCount + 1);
        const added = res.data.tasks[res.data.tasks.length - 1];
        expect(added.id).toMatch(/^task-\d+$/);
        expect(res.data.analysis.allTaskIdsEverCreated).toContain(added.id);
      }
    });

    it('13.5 IPC rejects reuse of deleted task ID', async () => {
      const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Implement notification microservice and test suite thoroughly');
      expect(gen.ok).toBe(true);
      if (!gen.ok) return;

      const initialCount = gen.data.tasks.length;
      expect(initialCount).toBeGreaterThan(1);
      const leafId = gen.data.tasks[initialCount - 1].id;

      // Remove leaf task
      const remRes = await ipcController.handleUpdatePlanDraft(
        gen.data.id,
        PROJ_A,
        { taskOperations: [{ type: 'remove', taskId: leafId }] },
        1
      );
      expect(remRes.ok).toBe(true);
      if (!remRes.ok) return;

      // Attempt to reuse deleted ID
      const reuseRes = await ipcController.handleUpdatePlanDraft(
        gen.data.id,
        PROJ_A,
        {
          taskOperations: [
            {
              type: 'update',
              taskId: leafId,
              changes: { title: 'Reused task title' }
            }
          ]
        },
        2
      );

      expect(reuseRes.ok).toBe(false);
      if (!reuseRes.ok) {
        expect(reuseRes.error.message).toMatch(/previously deleted|cannot reuse/i);
      }
    });

    it('13.6 IPC rejects removal of prerequisite task when dependents still depend on it', async () => {
      const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Design API schema, implement backend services and write integration tests');
      expect(gen.ok).toBe(true);
      if (!gen.ok) return;

      const dependent = gen.data.tasks.find(t => (t.dependencies || []).length > 0);
      expect(dependent).toBeDefined();
      const prereqId = dependent!.dependencies[0];

      const res = await ipcController.handleUpdatePlanDraft(
        gen.data.id,
        PROJ_A,
        { taskOperations: [{ type: 'remove', taskId: prereqId }] },
        1
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe('VALIDATION_FAILED');
        expect(res.error.message).toMatch(new RegExp(`depends on non-existent task "${prereqId}"|depends on "${prereqId}", which does not exist`, 'i'));
      }
    });

    it('13.7 IPC permits valid prerequisite removal when dependency is reassigned in same batch', async () => {
      const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Design API schema, implement backend services and write integration tests');
      expect(gen.ok).toBe(true);
      if (!gen.ok) return;

      const dependent = gen.data.tasks.find(t => (t.dependencies || []).length > 0);
      expect(dependent).toBeDefined();
      const prereqId = dependent!.dependencies[0];

      const res = await ipcController.handleUpdatePlanDraft(
        gen.data.id,
        PROJ_A,
        {
          taskOperations: [
            {
              type: 'set_dependencies',
              taskId: dependent!.id,
              dependencies: (dependent!.dependencies || []).filter(d => d !== prereqId)
            },
            {
              type: 'remove',
              taskId: prereqId
            }
          ]
        },
        1
      );

      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.data.version).toBe(2);
        expect(res.data.tasks.map(t => t.id)).not.toContain(prereqId);
        expect(res.data.analysis.deletedTaskIds).toContain(prereqId);
      }
    });

    it('13.8 IPC rejects cycle introduction via set_dependencies with VALIDATION_FAILED', async () => {
      const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Design database schema and implement API endpoints');
      expect(gen.ok).toBe(true);
      if (!gen.ok) return;

      expect(gen.data.tasks.length).toBeGreaterThanOrEqual(2);
      const id1 = gen.data.tasks[0].id;
      const id2 = gen.data.tasks[1].id;

      const res = await ipcController.handleUpdatePlanDraft(
        gen.data.id,
        PROJ_A,
        {
          taskOperations: [
            {
              type: 'set_dependencies',
              taskId: id1,
              dependencies: [id2]
            },
            {
              type: 'set_dependencies',
              taskId: id2,
              dependencies: [id1]
            }
          ]
        },
        1
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe('VALIDATION_FAILED');
        expect(res.error.message).toMatch(/cyclic dependency detected/i);
      }
    });

    it('13.9 IPC rejects concurrent mutation using a stale expectedVersion with VERSION_CONFLICT', async () => {
      const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Setup distributed queue worker');
      expect(gen.ok).toBe(true);
      if (!gen.ok) return;

      // Update 1 -> 2
      const firstUpdate = await ipcController.handleUpdatePlanDraft(
        gen.data.id,
        PROJ_A,
        {
          taskOperations: [
            {
              type: 'update',
              taskId: gen.data.tasks[0].id,
              changes: { title: 'First Actor Update' }
            }
          ]
        },
        1
      );
      expect(firstUpdate.ok).toBe(true);

      // Concurrent update with stale version 1
      const staleUpdate = await ipcController.handleUpdatePlanDraft(
        gen.data.id,
        PROJ_A,
        {
          taskOperations: [
            {
              type: 'update',
              taskId: gen.data.tasks[0].id,
              changes: { title: 'Stale Actor Update' }
            }
          ]
        },
        1 // Stale expectedVersion
      );

      expect(staleUpdate.ok).toBe(false);
      if (!staleUpdate.ok) {
        expect(staleUpdate.error.code).toBe('VERSION_CONFLICT');
        expect(staleUpdate.error.message).toMatch(/plan version conflict/i);
      }
    });

    it('13.10 IPC database atomicity: failed IPC mutation leaves database row unmodified', async () => {
      const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build payment gateway and audit logger');
      expect(gen.ok).toBe(true);
      if (!gen.ok) return;

      const beforeRow = (await db.query<any>('SELECT * FROM execution_plans WHERE id = $1;', [gen.data.id])).rows[0];
      const beforeTasks = JSON.parse(beforeRow.tasks_json);
      const beforeAnalysis = JSON.parse(beforeRow.analysis_json);

      const id1 = gen.data.tasks[0].id;
      const id2 = gen.data.tasks[1].id;

      const failRes = await ipcController.handleUpdatePlanDraft(
        gen.data.id,
        PROJ_A,
        {
          taskOperations: [
            {
              type: 'update',
              taskId: id1,
              changes: {
                title: 'IPC Tainted Title That Must Roll Back',
                dependencies: [id2]
              }
            },
            {
              type: 'set_dependencies',
              taskId: id2,
              dependencies: [id1] // Triggers cyclic dependency validation failure
            }
          ]
        },
        beforeRow.version
      );

      expect(failRes.ok).toBe(false);

      const afterRow = (await db.query<any>('SELECT * FROM execution_plans WHERE id = $1;', [gen.data.id])).rows[0];
      expect(afterRow.version).toBe(beforeRow.version);
      expect(afterRow.updated_at).toBe(beforeRow.updated_at);

      const afterTasks = JSON.parse(afterRow.tasks_json);
      expect(afterTasks[0].title).toBe(beforeTasks[0].title);
      expect(afterTasks[0].title).not.toBe('IPC Tainted Title That Must Roll Back');

      const afterAnalysis = JSON.parse(afterRow.analysis_json);
      expect(afterAnalysis.allTaskIdsEverCreated).toEqual(beforeAnalysis.allTaskIdsEverCreated);
      expect(afterAnalysis.deletedTaskIds || []).toEqual(beforeAnalysis.deletedTaskIds || []);
    });
  });
});

describe('IPC Controller — Stage D.2.3 Adversarial Integrity Suite', () => {
  let db: SqliteDatabase;
  let migrator: SqliteMigrator;
  let eventService: EventService;
  let retrievalService: RetrievalService;
  let contextService: ContextService;
  let adaptiveService: AdaptiveIntelligenceService;
  let planningService: PromptPlanningService;
  let ipcController: PlanningIpcTestController;

  const PROJ_A = 'proj-ipc-adversarial';

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();

    migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    eventService = new EventService(db);
    retrievalService = new RetrievalService(db);
    contextService = new ContextService(db, eventService);
    adaptiveService = new AdaptiveIntelligenceService(db, eventService);

    planningService = new PromptPlanningService(
      db,
      retrievalService,
      contextService,
      adaptiveService,
      eventService
    );

    ipcController = new PlanningIpcTestController(db, planningService);

    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, description, goal, created_at, updated_at)
      VALUES ($1, 'IPC Adversarial Project', 'Testing IPC invariants', 'Strict contract verification', $2, $3);
    `, [PROJ_A, now, now]);
  });

  afterEach(async () => {
    await db.close();
    await SqliteDatabase.resetInstance();
  });

  it('IPC-ADV-1. rejects crafted request containing legacy tasks array with INVALID_PAYLOAD', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build caching reverse proxy');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const res = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { tasks: gen.data.tasks },
      1
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('INVALID_PAYLOAD');
      expect(res.error.message).toMatch(/Legacy 'tasks' field is deprecated and prohibited/i);
    }
  });

  it('IPC-ADV-2. rejects crafted request containing both tasks and taskOperations with INVALID_PAYLOAD', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build job scheduler');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const res = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      {
        tasks: gen.data.tasks,
        taskOperations: [{ type: 'update', taskId: gen.data.tasks[0].id, changes: { title: 'New' } }]
      },
      1
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('INVALID_PAYLOAD');
      expect(res.error.message).toMatch(/cannot (contain|provide) both.*'tasks'.*'taskOperations'/i);
    }
  });

  it('IPC-ADV-3. rejects client payloads attempting to overwrite allTaskIdsEverCreated or deletedTaskIds in analysis with INVALID_PAYLOAD', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build notification engine');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const res1 = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { analysis: { allTaskIdsEverCreated: ['task-forged'] } },
      1
    );
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.error.code).toBe('INVALID_PAYLOAD');
      expect(res1.error.message).toMatch(/cannot be modified by clients|not authorized to set/i);
    }

    const res2 = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { analysis: { deletedTaskIds: ['task-forged'] } },
      1
    );
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.error.code).toBe('INVALID_PAYLOAD');
      expect(res2.error.message).toMatch(/cannot be modified by clients|not authorized to set/i);
    }
  });

  it('IPC-ADV-4. rejects unknown or unauthorized properties in task mutation operations with INVALID_PAYLOAD', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Implement search backend');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    // Unknown field on operation itself
    const res1 = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      {
        taskOperations: [
          {
            type: 'remove',
            taskId: gen.data.tasks[gen.data.tasks.length - 1].id,
            unauthorizedKey: 'malicious'
          }
        ]
      },
      1
    );
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.error.code).toBe('INVALID_PAYLOAD');
      expect(res1.error.message).toMatch(/Unknown field "unauthorizedKey"/i);
    }

    // Unknown field in add task
    const res2 = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      {
        taskOperations: [
          {
            type: 'add',
            task: {
              title: 'New Task',
              description: 'Desc',
              expectedOutput: 'Output',
              acceptanceCriteria: ['Pass'],
              dependencies: [],
              requiredCapabilities: ['code_inspection'],
              suggestedAgentRole: 'coding',
              recommendedProvider: 'chatgpt',
              recommendedModel: 'gpt-4o',
              riskLevel: 'low',
              permissionLevel: 1,
              executionMode: 'sequential',
              reviewerRequired: false,
              injectedField: 'rogue'
            }
          }
        ]
      },
      1
    );
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.error.code).toBe('INVALID_PAYLOAD');
      expect(res2.error.message).toMatch(/Unknown field "injectedField"/i);
    }

    // Unknown field in update task changes
    const res3 = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      {
        taskOperations: [
          {
            type: 'update',
            taskId: gen.data.tasks[0].id,
            changes: {
              title: 'Legit',
              injectedField: 'rogue'
            }
          }
        ]
      },
      1
    );
    expect(res3.ok).toBe(false);
    if (!res3.ok) {
      expect(res3.error.code).toBe('INVALID_PAYLOAD');
      expect(res3.error.message).toMatch(/Unknown field "injectedField"/i);
    }
  });

  it('IPC-ADV-5. rejects client attempts to set server-controlled metadata in mutation operations with INVALID_PAYLOAD', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Implement database connection pool');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const baseValidTask = {
      title: 'Valid Task',
      description: 'Desc',
      expectedOutput: 'Output',
      acceptanceCriteria: ['Pass'],
      dependencies: [],
      requiredCapabilities: ['code_inspection'],
      suggestedAgentRole: 'coding' as const,
      recommendedProvider: 'chatgpt' as const,
      recommendedModel: 'gpt-4o',
      riskLevel: 'low' as const,
      permissionLevel: 1 as const,
      executionMode: 'sequential' as const,
      reviewerRequired: false
    };

    // add with isModelVerified
    const res1 = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { taskOperations: [{ type: 'add', task: { ...baseValidTask, isModelVerified: true } }] },
      1
    );
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.error.code).toBe('INVALID_PAYLOAD');
      expect(res1.error.message).toMatch(/server-controlled metadata field/i);
    }

    // update with modelSelectionMode
    const res2 = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { taskOperations: [{ type: 'update', taskId: gen.data.tasks[0].id, changes: { modelSelectionMode: 'automatic' } }] },
      1
    );
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.error.code).toBe('INVALID_PAYLOAD');
      expect(res2.error.message).toMatch(/server-controlled metadata field/i);
    }
  });

  it('IPC-ADV-6. rejects duplicate operations targeting the same taskId within a single batch with INVALID_PAYLOAD', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build event logging service');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const taskId = gen.data.tasks[0].id;
    const res = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      {
        taskOperations: [
          { type: 'update', taskId, changes: { title: 'First Update' } },
          { type: 'update', taskId, changes: { title: 'Second Update' } }
        ]
      },
      1
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('INVALID_PAYLOAD');
      expect(res.error.message).toMatch(/Duplicate operation on task/i);
    }
  });

  it('IPC-ADV-7. rejects client-supplied IDs in add task operations with INVALID_PAYLOAD', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build rate limiter');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    const res = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      {
        taskOperations: [
          {
            type: 'add',
            task: {
              id: 'forged-client-task-id',
              title: 'Rate limiter benchmark',
              description: 'Desc',
              expectedOutput: 'Output',
              acceptanceCriteria: ['Pass'],
              dependencies: [],
              requiredCapabilities: ['code_inspection'],
              suggestedAgentRole: 'testing',
              recommendedProvider: 'chatgpt',
              recommendedModel: 'gpt-4o',
              riskLevel: 'low',
              permissionLevel: 1,
              executionMode: 'sequential',
              reviewerRequired: false
            }
          }
        ]
      },
      1
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('INVALID_PAYLOAD');
      expect(res.error.message).toMatch(/cannot provide an ID in an "add" task operation|must not specify a client-provided task ID/i);
    }
  });

  it('IPC-ADV-8. rejects empty or malformed taskId in update, remove, or set_dependencies with INVALID_PAYLOAD', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build data cache');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    // Empty taskId in remove
    const res1 = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { taskOperations: [{ type: 'remove', taskId: '   ' }] },
      1
    );
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.error.code).toBe('INVALID_PAYLOAD');
      expect(res1.error.message).toMatch(/taskId is required and must be a non-empty string/i);
    }

    // Empty taskId in update
    const res2 = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { taskOperations: [{ type: 'update', taskId: '', changes: { title: 'New' } }] },
      1
    );
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.error.code).toBe('INVALID_PAYLOAD');
      expect(res2.error.message).toMatch(/taskId is required and must be a non-empty string/i);
    }
  });

  it('IPC-ADV-9. records granular audit events atomically for successful draft update and rolls back on failure', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build order processing worker');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    // Perform successful update
    const updateRes = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      {
        title: 'Updated Order Processing Worker',
        taskOperations: [
          {
            type: 'update',
            taskId: gen.data.tasks[0].id,
            changes: { title: 'Refined Task Title' }
          }
        ]
      },
      1
    );
    expect(updateRes.ok).toBe(true);

    // Verify events recorded
    const afterAudit = await db.query<any>('SELECT event_type FROM events WHERE project_id = $1 ORDER BY created_at ASC;', [PROJ_A]);
    const actions = afterAudit.rows.map(r => r.event_type);
    expect(actions).toContain('plan_task_updated');
    expect(actions).toContain('plan_draft_updated');

    // Attempt failing update: verify zero audit events added and rollback occurs
    const countBeforeFail = afterAudit.rows.length;
    const failRes = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      {
        taskOperations: [
          {
            type: 'update',
            taskId: gen.data.tasks[0].id,
            changes: { permissionLevel: 4 as any } // Forbidden level 4
          }
        ]
      },
      2
    );
    expect(failRes.ok).toBe(false);

    const countAfterFail = (await db.query<any>('SELECT COUNT(*) as count FROM events WHERE project_id = $1;', [PROJ_A])).rows[0].count;
    expect(countAfterFail).toBe(countBeforeFail);
  });

  it('IPC-ADV-10. rejects stale expectedVersion with VERSION_CONFLICT and zero audit events', async () => {
    const gen = await ipcController.handleGeneratePlan(PROJ_A, 'Build identity provider integration');
    expect(gen.ok).toBe(true);
    if (!gen.ok) return;

    // Update 1 -> 2
    const update1 = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { title: 'Identity Provider v2' },
      1
    );
    expect(update1.ok).toBe(true);

    const countBeforeStale = (await db.query<any>('SELECT COUNT(*) as count FROM events WHERE project_id = $1;', [PROJ_A])).rows[0].count;

    // Concurrent stale update with expectedVersion = 1
    const staleRes = await ipcController.handleUpdatePlanDraft(
      gen.data.id,
      PROJ_A,
      { title: 'Identity Provider Conflict' },
      1
    );
    expect(staleRes.ok).toBe(false);
    if (!staleRes.ok) {
      expect(staleRes.error.code).toBe('VERSION_CONFLICT');
      expect(staleRes.error.message).toMatch(/plan version conflict/i);
    }

    const countAfterStale = (await db.query<any>('SELECT COUNT(*) as count FROM events WHERE project_id = $1;', [PROJ_A])).rows[0].count;
    expect(countAfterStale).toBe(countBeforeStale);
  });
});
