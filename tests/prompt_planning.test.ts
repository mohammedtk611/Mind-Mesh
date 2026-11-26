import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { PromptPlanningService } from '../src/main/services/promptPlanningService';
import { RetrievalService } from '../src/main/services/retrievalService';
import { ContextService } from '../src/main/services/contextService';
import { AdaptiveIntelligenceService } from '../src/main/services/adaptiveIntelligenceService';
import { EventService } from '../src/main/services/eventService';
import { PlannedTaskProposal } from '../src/shared/types';

describe('PromptPlanningService — Stage B Unit Test Suite', () => {
  let db: SqliteDatabase;
  let migrator: SqliteMigrator;
  let eventService: EventService;
  let retrievalService: RetrievalService;
  let contextService: ContextService;
  let adaptiveService: AdaptiveIntelligenceService;
  let planningService: PromptPlanningService;

  const PROJ_ID = 'proj-plan-alpha';
  const PROJ_ISOLATED = 'proj-plan-isolated';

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

    const now = new Date().toISOString();
    // Seed test projects
    await db.query(`
      INSERT INTO projects (id, name, description, goal, created_at, updated_at)
      VALUES ($1, 'Alpha Project', 'E-commerce platform', 'Build high-performance storefront', $2, $3);
    `, [PROJ_ID, now, now]);

    await db.query(`
      INSERT INTO projects (id, name, description, goal, created_at, updated_at)
      VALUES ($1, 'Isolated Project', 'Restricted internal tool', 'Confidential algorithms', $2, $3);
    `, [PROJ_ISOLATED, now, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  // -------------------------------------------------------------------------
  // 1. Basic & Complex Prompt Analysis
  // -------------------------------------------------------------------------
  it('1. performs basic prompt analysis extracting objective, deliverables and constraints', async () => {
    const analysis = await planningService.analyzePrompt(
      PROJ_ID,
      'Create a health check endpoint for the REST API.'
    );

    expect(analysis.clarificationNeeded).toBe(false);
    expect(analysis.taskType).toBe('feature_implementation');
    expect(analysis.objective).toContain('Create a health check endpoint');
    expect(analysis.deliverables.length).toBeGreaterThan(0);
    expect(analysis.constraints.length).toBeGreaterThan(0);
    expect(analysis.assumptions.length).toBeGreaterThan(0);
  });

  it('2. performs complex prompt analysis identifying risks and security requirements', async () => {
    const analysis = await planningService.analyzePrompt(
      PROJ_ID,
      'Implement JWT authentication with refresh token rotation and vulnerability testing.'
    );

    expect(analysis.clarificationNeeded).toBe(false);
    expect(analysis.taskType).toBe('security_audit');
    expect(analysis.risks.some(r => r.toLowerCase().includes('authentication') || r.toLowerCase().includes('security'))).toBe(true);
    expect(analysis.constraints.some(c => c.toLowerCase().includes('sanitization') || c.toLowerCase().includes('security'))).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 3. Relevant Project Context Retrieval & Failure Handling
  // -------------------------------------------------------------------------
  it('3. retrieves relevant project context to ground prompt understanding', async () => {
    const now = new Date().toISOString();
    // Seed an approved decision
    await db.query(`
      INSERT INTO decisions (id, project_id, title, description, rationale, status, created_at, updated_at)
      VALUES ('dec-1', $1, 'Redis In-Memory Caching', 'Use Redis cluster', 'Sub-10ms response', 'approved', $2, $3);
    `, [PROJ_ID, now, now]);

    const analysis = await planningService.analyzePrompt(
      PROJ_ID,
      'Optimize API response caching using Redis.'
    );

    expect(analysis.contextRequirements).toBeDefined();
    expect(analysis.contextRequirements?.length).toBeGreaterThan(0);
    expect(analysis.contextRequirements?.some(c => c.includes('Redis In-Memory Caching'))).toBe(true);
  });

  it('4. safely handles context retrieval failure without throwing', async () => {
    // Non-existent project
    const analysis = await planningService.analyzePrompt(
      'proj-non-existent',
      'Refactor database query performance.'
    );

    expect(analysis).toBeDefined();
    expect(analysis.objective).toBeDefined();
    expect(analysis.contextRequirements).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // 5. Single-Task Planning & Simple Task Handling
  // -------------------------------------------------------------------------
  it('5. generates single-task plan for focused simple prompts', async () => {
    const plan = await planningService.generatePlan(
      PROJ_ID,
      'Add health check endpoint'
    );

    expect(plan.tasks.length).toBe(1);
    expect(plan.tasks[0].id).toBe('task-1');
    expect(plan.tasks[0].dependencies).toEqual([]);
    expect(plan.status).toBe('validated');
    expect(plan.validation.isValid).toBe(true);
  });

  it('18. avoids unnecessary agents or tasks for simple requests', async () => {
    const plan = await planningService.generatePlan(
      PROJ_ID,
      'Update version number in package.json'
    );

    expect(plan.tasks.length).toBe(1);
    expect(plan.tasks[0].reviewerRequired).toBe(false);
    expect(['coding', 'coordinator']).toContain(plan.tasks[0].suggestedAgentRole);
  });

  // -------------------------------------------------------------------------
  // 6. Multi-Task Decomposition & Dependencies
  // -------------------------------------------------------------------------
  it('6. decomposes multi-domain requests into structured task collections', async () => {
    const plan = await planningService.generatePlan(
      PROJ_ID,
      'Implement Stripe webhook checkout verification with retry logic and security tests.'
    );

    expect(plan.tasks.length).toBeGreaterThanOrEqual(2);
    expect(plan.tasks.some(t => t.suggestedAgentRole === 'coding')).toBe(true);
    expect(plan.tasks.some(t => t.suggestedAgentRole === 'testing' || t.suggestedAgentRole === 'security_auditor')).toBe(true);
  });

  it('7. establishes valid sequential dependencies across tasks', async () => {
    const plan = await planningService.generatePlan(
      PROJ_ID,
      'Build user profile management and automated unit tests'
    );

    const testTask = plan.tasks.find(t => t.id === 'task-2');
    expect(testTask).toBeDefined();
    expect(testTask?.dependencies).toContain('task-1');
    expect(plan.validation.hasCycles).toBe(false);
  });

  it('8. supports parallel independent execution where dependencies permit', async () => {
    const plan = await planningService.generatePlan(
      PROJ_ID,
      'Implement OAuth authentication with vulnerability audit and tests'
    );

    const parallelTasks = plan.tasks.filter(t => t.executionMode === 'parallel');
    expect(parallelTasks.length).toBeGreaterThanOrEqual(1);
  });

  // -------------------------------------------------------------------------
  // 9. Dependency Cycle & Missing Dependency Validation
  // -------------------------------------------------------------------------
  it('9. detects and rejects circular dependencies in task proposals', () => {
    const cyclicTasks: PlannedTaskProposal[] = [
      {
        id: 't-1',
        title: 'Task 1',
        description: 'First',
        expectedOutput: 'Output 1',
        acceptanceCriteria: ['Pass'],
        dependencies: ['t-2'],
        requiredCapabilities: ['code_inspection'],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'chatgpt',
        recommendedModel: 'gpt-4o',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'medium',
        permissionLevel: 2,
        executionMode: 'sequential',
        reviewerRequired: false
      },
      {
        id: 't-2',
        title: 'Task 2',
        description: 'Second',
        expectedOutput: 'Output 2',
        acceptanceCriteria: ['Pass'],
        dependencies: ['t-1'], // Loop back to t-1
        requiredCapabilities: ['code_inspection'],
        suggestedAgentRole: 'testing',
        recommendedProvider: 'claude',
        recommendedModel: 'claude-3-5-sonnet',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'medium',
        permissionLevel: 2,
        executionMode: 'sequential',
        reviewerRequired: false
      }
    ];

    const validation = planningService.validatePlan(cyclicTasks);
    expect(validation.isValid).toBe(false);
    expect(validation.hasCycles).toBe(true);
    expect(validation.errors.some(e => e.includes('Cyclic dependency'))).toBe(true);
  });

  it('10. detects and rejects missing dependencies referencing non-existent tasks', () => {
    const brokenTasks: PlannedTaskProposal[] = [
      {
        id: 't-1',
        title: 'Task 1',
        description: 'First',
        expectedOutput: 'Output 1',
        acceptanceCriteria: ['Pass'],
        dependencies: ['non-existent-task-id'],
        requiredCapabilities: ['code_inspection'],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'chatgpt',
        recommendedModel: 'gpt-4o',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'medium',
        permissionLevel: 2,
        executionMode: 'sequential',
        reviewerRequired: false
      }
    ];

    const validation = planningService.validatePlan(brokenTasks);
    expect(validation.isValid).toBe(false);
    expect(validation.missingDependencies).toContain('non-existent-task-id');
    expect(validation.errors.some(e => e.includes('non-existent task'))).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 11. Clarification & Assumption Logic
  // -------------------------------------------------------------------------
  it('11. triggers clarification requirement on empty or conflicting requests', async () => {
    // Empty / trivial prompt
    const emptyPlan = await planningService.generatePlan(PROJ_ID, 'abc');
    expect(emptyPlan.analysis.clarificationNeeded).toBe(true);
    expect(emptyPlan.analysis.clarificationQuestion).toBeDefined();
    expect(emptyPlan.status).toBe('draft');
    expect(emptyPlan.validation.isValid).toBe(false);

    // Conflicting request
    const conflictPlan = await planningService.generatePlan(
      PROJ_ID,
      'Make the app strictly secure with auth and also bypass auth completely without permissions'
    );
    expect(conflictPlan.analysis.clarificationNeeded).toBe(true);
    expect(conflictPlan.analysis.clarificationQuestion).toContain('conflicting directives');
  });

  it('12. explicitly documents assumptions when proceeding without clarification', async () => {
    const analysis = await planningService.analyzePrompt(
      PROJ_ID,
      'Create a database migration to add an email verification timestamp.'
    );

    expect(analysis.clarificationNeeded).toBe(false);
    expect(analysis.assumptions.length).toBeGreaterThan(0);
    expect(analysis.assumptions.some(a => a.toLowerCase().includes('sqlite') || a.toLowerCase().includes('additive'))).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 13. Recommendation Integration & Model Verification
  // -------------------------------------------------------------------------
  it('13. reuses AdaptiveIntelligenceService for agent and provider recommendation', async () => {
    const plan = await planningService.generatePlan(
      PROJ_ID,
      'Perform security vulnerability review of authentication headers'
    );

    const secTask = plan.tasks.find(t => t.suggestedAgentRole === 'security_auditor');
    expect(secTask).toBeDefined();
    expect(secTask?.suggestedAgentRole).toBe('security_auditor');
    expect(secTask?.permissionLevel).toBe(1); // Read-only for security auditor
  });

  it('14. handles unknown or unverified provider model availability truthfully', () => {
    const customTasks: PlannedTaskProposal[] = [
      {
        id: 't-unknown',
        title: 'Custom Task',
        description: 'Test unknown provider model',
        expectedOutput: 'Output',
        acceptanceCriteria: ['Pass'],
        dependencies: [],
        requiredCapabilities: ['read_context'],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'invalid-provider' as any,
        recommendedModel: 'unknown-model',
        modelSelectionMode: 'unverified_default',
        isModelVerified: false,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      }
    ];

    const validation = planningService.validatePlan(customTasks);
    expect(validation.isValid).toBe(false);
    expect(validation.invalidAssignments.length).toBeGreaterThan(0);
    expect(validation.errors.some(e => e.includes('unsupported provider'))).toBe(true);
  });

  it('15. accurately distinguishes manual web UI selection vs automated model modes', async () => {
    const plan = await planningService.generatePlan(
      PROJ_ID,
      'Implement API rate limiter'
    );

    for (const task of plan.tasks) {
      if (task.recommendedProvider === 'ollama') {
        expect(task.modelSelectionMode).toBe('in_app_automated');
      } else {
        expect(task.modelSelectionMode).toBe('manual_web_ui');
        expect(task.modelNotes).toContain('web pane');
      }
    }
  });

  // -------------------------------------------------------------------------
  // 16. Permission Validation & Invalid Plan Rejection
  // -------------------------------------------------------------------------
  it('16. strictly rejects Level 4 agent lockout violations in plan proposals', () => {
    const level4Tasks: PlannedTaskProposal[] = [
      {
        id: 't-danger',
        title: 'Dangerous Task',
        description: 'Unbounded shell command',
        expectedOutput: 'Output',
        acceptanceCriteria: ['Pass'],
        dependencies: [],
        requiredCapabilities: ['execute_terminal_command'],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'chatgpt',
        recommendedModel: 'gpt-4o',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'critical',
        permissionLevel: 4 as any, // Level 4 lockout
        executionMode: 'sequential',
        reviewerRequired: true
      }
    ];

    const validation = planningService.validatePlan(level4Tasks);
    expect(validation.isValid).toBe(false);
    expect(validation.permissionViolations.length).toBeGreaterThan(0);
    expect(validation.errors.some(e => e.includes('Level 4 permission'))).toBe(true);
  });

  it('17. rejects invalid plan structures with empty tasks or missing titles', () => {
    const emptyValidation = planningService.validatePlan([]);
    expect(emptyValidation.isValid).toBe(false);
    expect(emptyValidation.errors).toContain('Plan contains zero tasks to execute.');

    const untitledTask: PlannedTaskProposal[] = [
      {
        id: 't-notitle',
        title: '',
        description: 'Missing title',
        expectedOutput: 'Output',
        acceptanceCriteria: ['Pass'],
        dependencies: [],
        requiredCapabilities: ['read_context'],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'chatgpt',
        recommendedModel: 'gpt-4o',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 2,
        executionMode: 'sequential',
        reviewerRequired: false
      }
    ];
    const untitledValidation = planningService.validatePlan(untitledTask);
    expect(untitledValidation.isValid).toBe(false);
    expect(untitledValidation.errors.some(e => e.includes('missing a title'))).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 19. Project Isolation & Draft Persistence
  // -------------------------------------------------------------------------
  it('19. strictly maintains project isolation and persists plan drafts to SQLite', async () => {
    const plan = await planningService.generatePlan(
      PROJ_ID,
      'Build localized shopping cart'
    );

    // Save draft
    const saved = await planningService.savePlanDraft(plan);
    expect(saved.id).toBe(plan.id);

    // Query via getPlan
    const fetched = await planningService.getPlan(plan.id);
    expect(fetched).toBeDefined();
    expect(fetched?.id).toBe(plan.id);
    expect(fetched?.projectId).toBe(PROJ_ID);
    expect(fetched?.tasks.length).toBe(plan.tasks.length);

    // Isolated project must not see plan
    const isolatedDbCheck = await db.query(
      'SELECT id FROM execution_plans WHERE id = $1 AND project_id = $2;',
      [plan.id, PROJ_ISOLATED]
    );
    expect(isolatedDbCheck.rows.length).toBe(0);

    // Delete unapproved draft
    const deleted = await planningService.deletePlanDraft(plan.id);
    expect(deleted).toBe(true);
    const afterDelete = await planningService.getPlan(plan.id);
    expect(afterDelete).toBeNull();
  });

  // -------------------------------------------------------------------------
  // 20. Strict Execution Restrictions (No Workflows, Tasks or File Modifications)
  // -------------------------------------------------------------------------
  it('20. confirms planning is strictly additive and does NOT execute workflows or create persisted tasks', async () => {
    const initialTasks = await db.query('SELECT count(*) as count FROM tasks;');
    const initialRuns = await db.query('SELECT count(*) as count FROM workflow_runs;');
    const initialSteps = await db.query('SELECT count(*) as count FROM workflow_steps;');
    const initialExecutions = await db.query('SELECT count(*) as count FROM agent_executions;');

    // Generate complex plan
    const plan = await planningService.generatePlan(
      PROJ_ID,
      'Deploy full-stack payment processing engine with unit tests and security reviews'
    );
    expect(plan.tasks.length).toBeGreaterThan(1);

    // Save draft
    await planningService.savePlanDraft(plan);

    // Verify zero application tasks, workflow runs, steps, or agent executions were created
    const finalTasks = await db.query('SELECT count(*) as count FROM tasks;');
    const finalRuns = await db.query('SELECT count(*) as count FROM workflow_runs;');
    const finalSteps = await db.query('SELECT count(*) as count FROM workflow_steps;');
    const finalExecutions = await db.query('SELECT count(*) as count FROM agent_executions;');

    expect(finalTasks.rows[0].count).toBe(initialTasks.rows[0].count);
    expect(finalRuns.rows[0].count).toBe(initialRuns.rows[0].count);
    expect(finalSteps.rows[0].count).toBe(initialSteps.rows[0].count);
    expect(finalExecutions.rows[0].count).toBe(initialExecutions.rows[0].count);
  });

  // =========================================================================
  // STAGE C: Plan Editing, Validation Refinement & Immutable Snapshots
  // =========================================================================

  // -------------------------------------------------------------------------
  // C.1 Draft Editing (Tests 21 - 27)
  // -------------------------------------------------------------------------
  it('21. successfully edits an unapproved draft plan', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Build search feature');
    await planningService.savePlanDraft(plan);

    const edited = await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      {
        title: 'Customized Search Service',
        taskOperations: plan.tasks.map(t => ({
          type: 'update',
          taskId: t.id,
          changes: { description: 'Updated comprehensive description for search feature' }
        }))
      },
      1
    );

    expect(edited.id).toBe(plan.id);
    expect(edited.title).toBe('Customized Search Service');
    expect(edited.version).toBe(2);
    expect(edited.status).toBe('validated');
    expect(edited.tasks[0].description).toBe('Updated comprehensive description for search feature');

    const fetched = await planningService.getPlan(plan.id);
    expect(fetched?.title).toBe('Customized Search Service');
    expect(fetched?.version).toBe(2);
  });

  it('22. rejects edits to an approved plan in-place', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Implement telemetry');
    await planningService.savePlanDraft(plan);
    await planningService.approvePlan(plan.id, PROJ_ID, 1, 'lead_dev');

    await expect(
      planningService.updatePlanDraft(plan.id, PROJ_ID, { title: 'Overwritten Plan' }, 1)
    ).rejects.toThrow(/already approved/i);
  });

  it('23. rejects edits using the wrong project ID', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Internal dashboard API');
    await planningService.savePlanDraft(plan);

    await expect(
      planningService.updatePlanDraft(plan.id, PROJ_ISOLATED, { title: 'Cross Project Hack' }, 1)
    ).rejects.toThrow(/does not belong to project/i);
  });

  it('24. rejects invalid changes during draft editing', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Validate edge cases');
    await planningService.savePlanDraft(plan);

    // Empty title
    await expect(
      planningService.updatePlanDraft(plan.id, PROJ_ID, { title: '   ' }, 1)
    ).rejects.toThrow(/cannot be empty/i);

    // Legacy tasks property rejected
    await expect(
      planningService.updatePlanDraft(plan.id, PROJ_ID, { tasks: [] } as any, 1)
    ).rejects.toThrow(/legacy 'tasks' array mutation is prohibited/i);
  });

  it('25. verifies failed edits do not partially persist', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Atomic persistence check');
    await planningService.savePlanDraft(plan);

    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          title: 'Corrupted Plan',
          taskOperations: [
            {
              type: 'update',
              taskId: plan.tasks[0].id,
              changes: { dependencies: [plan.tasks[0].id] }
            }
          ]
        },
        1
      )
    ).rejects.toThrow(/cannot depend on itself/i);

    const check = await planningService.getPlan(plan.id);
    expect(check?.title).toBe(plan.title);
    expect(check?.version).toBe(1);
    expect(check?.tasks[0].dependencies).toEqual([]);
  });

  it('26. verifies task IDs remain stable during edits', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Refactor payment gateway');
    await planningService.savePlanDraft(plan);

    const originalTaskIds = plan.tasks.map(t => t.id);

    const updated = await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      {
        taskOperations: plan.tasks.map(t => ({
          type: 'update',
          taskId: t.id,
          changes: { title: `Edited: ${t.title}` }
        }))
      },
      1
    );

    expect(updated.tasks.map(t => t.id)).toEqual(originalTaskIds);
  });

  it('27. verifies dependency-safe task removal rejects dangling references', async () => {
    const plan = await planningService.generatePlan(
      PROJ_ID,
      'Build shopping cart with comprehensive automated tests and security'
    );
    expect(plan.tasks.length).toBeGreaterThanOrEqual(2);
    await planningService.savePlanDraft(plan);

    // Remove task-1 while task-2 still depends on task-1
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            {
              type: 'remove',
              taskId: 'task-1'
            }
          ]
        },
        1
      )
    ).rejects.toThrow(new RegExp(`depends on non-existent task "task-1"|depends on "task-1", which does not exist`, 'i'));
  });

  // -------------------------------------------------------------------------
  // C.2 Versioning (Tests 28 - 31)
  // -------------------------------------------------------------------------
  it('28. increments draft versions sequentially across edits', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Version sequence test');
    await planningService.savePlanDraft(plan);
    expect(plan.version).toBe(1);

    const edit1 = await planningService.updatePlanDraft(plan.id, PROJ_ID, { title: 'Title v2' }, 1);
    expect(edit1.version).toBe(2);

    const edit2 = await planningService.updatePlanDraft(plan.id, PROJ_ID, { title: 'Title v3' }, 2);
    expect(edit2.version).toBe(3);
  });

  it('29. preserves previous approved snapshots when creating revisions', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Revision preservation');
    await planningService.savePlanDraft(plan);

    // Approve v1
    const snap1 = await planningService.approvePlan(plan.id, PROJ_ID, 1, 'lead_user', 'Initial approval v1');
    expect(snap1.version).toBe(1);

    // Create revision draft v2
    const draftV2 = await planningService.createRevisionDraft(plan.id, PROJ_ID, 1);
    expect(draftV2.version).toBe(2);
    expect(draftV2.status).toBe('draft');

    // Edit v2 and approve
    const editedV2 = await planningService.updatePlanDraft(plan.id, PROJ_ID, { title: 'Revision Title v2' }, 2);
    expect(editedV2.version).toBe(3);

    const snap2 = await planningService.approvePlan(plan.id, PROJ_ID, 3, 'lead_user', 'Second approval v3');
    expect(snap2.version).toBe(3);

    // Both historical snapshots must exist and be retrievable
    const historicalV1 = await planningService.getPlanSnapshot(plan.id, 1);
    const historicalV3 = await planningService.getPlanSnapshot(plan.id, 3);

    expect(historicalV1).toBeDefined();
    expect(historicalV1?.version).toBe(1);
    expect(historicalV1?.snapshotData.title).toBe(plan.title);

    expect(historicalV3).toBeDefined();
    expect(historicalV3?.version).toBe(3);
    expect(historicalV3?.snapshotData.title).toBe('Revision Title v2');

    const allSnaps = await planningService.listPlanSnapshots(plan.id);
    expect(allSnaps.length).toBe(2);
    expect(allSnaps.map(s => s.version)).toEqual([1, 3]);
  });

  it('30. rejects stale concurrent edits with optimistic concurrency conflict', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Concurrency test');
    await planningService.savePlanDraft(plan);

    // Client A updates v1 to v2
    await planningService.updatePlanDraft(plan.id, PROJ_ID, { title: 'Client A update' }, 1);

    // Client B attempts to update with stale expectedVersion 1
    await expect(
      planningService.updatePlanDraft(plan.id, PROJ_ID, { title: 'Client B stale update' }, 1)
    ).rejects.toThrow(/Plan version conflict: expected version 1, but stored version is 2/i);
  });

  it('31. rejects duplicate plan snapshot versions at database constraint level', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Unique snapshot test');
    await planningService.savePlanDraft(plan);
    await planningService.approvePlan(plan.id, PROJ_ID, 1, 'admin');

    const now = new Date().toISOString();
    // Attempting direct duplicate snapshot insert
    await expect(
      db.query(`
        INSERT INTO execution_plan_snapshots (id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, created_at)
        VALUES ('dup-snap-id', $1, $2, 1, '{}', 'admin', $3, $4);
      `, [PROJ_ID, plan.id, now, now])
    ).rejects.toThrow(/UNIQUE constraint failed/i);
  });

  // -------------------------------------------------------------------------
  // C.3 Validation Refinement (Tests 32 - 37)
  // -------------------------------------------------------------------------
  it('32. detects and rejects invalid agent role assignments', () => {
    const invalidTasks: PlannedTaskProposal[] = [
      {
        id: 't-inv-role',
        title: 'Task Invalid Role',
        description: 'Valid description',
        expectedOutput: 'Output',
        acceptanceCriteria: ['Pass'],
        dependencies: [],
        requiredCapabilities: ['code_inspection'],
        suggestedAgentRole: 'super_admin_role' as any,
        recommendedProvider: 'chatgpt',
        recommendedModel: 'gpt-4o',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      }
    ];

    const validation = planningService.validatePlan(invalidTasks);
    expect(validation.isValid).toBe(false);
    expect(validation.invalidAssignments.some(a => a.includes('super_admin_role'))).toBe(true);
  });

  it('33. detects and rejects invalid permission levels for read-only roles', () => {
    const escalatedTasks: PlannedTaskProposal[] = [
      {
        id: 't-sec',
        title: 'Security Audit Task',
        description: 'Audit code',
        expectedOutput: 'Report',
        acceptanceCriteria: ['Audit passed'],
        dependencies: [],
        requiredCapabilities: ['code_inspection'],
        suggestedAgentRole: 'security_auditor',
        recommendedProvider: 'claude',
        recommendedModel: 'claude-3-5-sonnet',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'high',
        permissionLevel: 3, // Security auditor must be read-only Level 1!
        executionMode: 'sequential',
        reviewerRequired: false
      }
    ];

    const validation = planningService.validatePlan(escalatedTasks);
    expect(validation.isValid).toBe(false);
    expect(validation.permissionViolations.some(p => p.includes('read-only permission level 1'))).toBe(true);
  });

  it('34. detects and reports multi-hop three-node dependency cycles', () => {
    const cycleTasks: PlannedTaskProposal[] = [
      {
        id: 'task-a',
        title: 'Task A',
        description: 'Description A',
        expectedOutput: 'Out A',
        acceptanceCriteria: ['Done'],
        dependencies: ['task-b'],
        requiredCapabilities: ['code_inspection'],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'chatgpt',
        recommendedModel: 'gpt-4o',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 2,
        executionMode: 'sequential',
        reviewerRequired: false
      },
      {
        id: 'task-b',
        title: 'Task B',
        description: 'Description B',
        expectedOutput: 'Out B',
        acceptanceCriteria: ['Done'],
        dependencies: ['task-c'],
        requiredCapabilities: ['code_inspection'],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'claude',
        recommendedModel: 'claude-3-5-sonnet',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 2,
        executionMode: 'sequential',
        reviewerRequired: false
      },
      {
        id: 'task-c',
        title: 'Task C',
        description: 'Description C',
        expectedOutput: 'Out C',
        acceptanceCriteria: ['Done'],
        dependencies: ['task-a'], // Cycle back to A
        requiredCapabilities: ['code_inspection'],
        suggestedAgentRole: 'testing',
        recommendedProvider: 'gemini',
        recommendedModel: 'gemini-1.5-pro',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 2,
        executionMode: 'sequential',
        reviewerRequired: false
      }
    ];

    const validation = planningService.validatePlan(cycleTasks);
    expect(validation.isValid).toBe(false);
    expect(validation.hasCycles).toBe(true);
    expect(validation.cycleNodes).toBeDefined();
    expect(validation.cycleNodes?.length).toBeGreaterThanOrEqual(3);
    expect(validation.errors.some(e => e.includes('Cyclic dependency'))).toBe(true);
  });

  it('35. detects missing dependencies and reports them clearly', () => {
    const missingTasks: PlannedTaskProposal[] = [
      {
        id: 'task-orphan',
        title: 'Orphan Task',
        description: 'Depends on ghost',
        expectedOutput: 'Out',
        acceptanceCriteria: ['Done'],
        dependencies: ['ghost-task-1', 'ghost-task-2'],
        requiredCapabilities: ['code_inspection'],
        suggestedAgentRole: 'coding',
        recommendedProvider: 'chatgpt',
        recommendedModel: 'gpt-4o',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 2,
        executionMode: 'sequential',
        reviewerRequired: false
      }
    ];

    const validation = planningService.validatePlan(missingTasks);
    expect(validation.isValid).toBe(false);
    expect(validation.missingDependencies).toContain('ghost-task-1');
    expect(validation.missingDependencies).toContain('ghost-task-2');
  });

  it('36. validates parallel task dependencies and execution feasibility', async () => {
    const plan = await planningService.generatePlan(
      PROJ_ID,
      'Deploy caching layer with performance benchmarking and security critique'
    );

    const parallelTasks = plan.tasks.filter(t => t.executionMode === 'parallel');
    for (const pt of parallelTasks) {
      expect(pt.dependencies).toBeDefined();
      expect(plan.validation.isValid).toBe(true);
    }
  });

  it('37. rejects plans requiring unresolved clarification during validation', () => {
    const tasks: PlannedTaskProposal[] = [
      {
        id: 't-clarify',
        title: 'Ambiguous task',
        description: 'Needs user clarification',
        expectedOutput: 'Out',
        acceptanceCriteria: ['Done'],
        dependencies: [],
        requiredCapabilities: ['read_context'],
        suggestedAgentRole: 'planning',
        recommendedProvider: 'chatgpt',
        recommendedModel: 'gpt-4o',
        modelSelectionMode: 'manual_web_ui',
        isModelVerified: true,
        riskLevel: 'low',
        permissionLevel: 1,
        executionMode: 'sequential',
        reviewerRequired: false
      }
    ];

    const validation = planningService.validatePlan(tasks, {
      analysis: {
        objective: 'Ambiguous',
        taskType: 'general',
        deliverables: [],
        constraints: [],
        assumptions: [],
        risks: [],
        clarificationNeeded: true,
        clarificationQuestion: 'What database engine?'
      }
    });

    expect(validation.isValid).toBe(false);
    expect(validation.errors.some(e => e.includes('unresolved clarification'))).toBe(true);
  });

  // -------------------------------------------------------------------------
  // C.4 Approval & Immutable Snapshots (Tests 38 - 44)
  // -------------------------------------------------------------------------
  it('38. approves a valid plan, records approval metadata, and creates immutable snapshot', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Implement OAuth2 login');
    await planningService.savePlanDraft(plan);

    const snapshot = await planningService.approvePlan(
      plan.id,
      PROJ_ID,
      1,
      'security_lead',
      'Approved for sprint execution'
    );

    expect(snapshot.id).toBeDefined();
    expect(snapshot.planId).toBe(plan.id);
    expect(snapshot.projectId).toBe(PROJ_ID);
    expect(snapshot.version).toBe(1);
    expect(snapshot.approvedBy).toBe('security_lead');
    expect(snapshot.approvedAt).toBeDefined();
    expect(snapshot.changeSummary).toBe('Approved for sprint execution');
    expect(snapshot.snapshotData.status).toBe('approved');

    const updatedPlan = await planningService.getPlan(plan.id);
    expect(updatedPlan?.status).toBe('approved');
    expect(updatedPlan?.approvedVersion).toBe(1);
    expect(updatedPlan?.approvedBy).toBe('security_lead');
  });

  it('39. rejects approval of plans failing validation', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Corrupted approval check');
    plan.tasks[0].acceptanceCriteria = []; // Invalid: missing criteria
    await planningService.savePlanDraft(plan);

    await expect(
      planningService.approvePlan(plan.id, PROJ_ID, 1, 'admin')
    ).rejects.toThrow(/plan validation failed/i);
  });

  it('40. rejects approval with an outdated expected version', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Version mismatch approval');
    await planningService.savePlanDraft(plan);

    // Bump plan to v2
    await planningService.updatePlanDraft(plan.id, PROJ_ID, { title: 'Updated v2' }, 1);

    // Attempt approve with stale version 1
    await expect(
      planningService.approvePlan(plan.id, PROJ_ID, 1, 'admin')
    ).rejects.toThrow(/Plan version conflict: expected version 1, but current stored version is 2/i);
  });

  it('41. verifies snapshot contains complete, exact representation of approved plan', async () => {
    const plan = await planningService.generatePlan(
      PROJ_ID,
      'Deploy microservice with integration tests and security audits'
    );
    await planningService.savePlanDraft(plan);

    const snapshot = await planningService.approvePlan(plan.id, PROJ_ID, 1, 'lead_architect');
    const data = snapshot.snapshotData;

    expect(data.id).toBe(plan.id);
    expect(data.title).toBe(plan.title);
    expect(data.prompt).toBe(plan.prompt);
    expect(data.analysis.objective).toBe(plan.analysis.objective);
    expect(data.tasks.length).toBe(plan.tasks.length);
    expect(data.tasks[0].acceptanceCriteria.length).toBeGreaterThan(0);
    expect(data.tasks[0].modelSelectionMode).toBeDefined();
    expect(data.validation.isValid).toBe(true);
    expect(data.approvedBy).toBe('lead_architect');
    expect(data.approvedAt).toBeDefined();
  });

  it('42. verifies approval metadata is persisted in execution_plans', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Metadata verification');
    await planningService.savePlanDraft(plan);

    await planningService.approvePlan(plan.id, PROJ_ID, 1, 'qa_manager');

    const raw = await db.query<any>('SELECT * FROM execution_plans WHERE id = $1;', [plan.id]);
    const row = raw.rows[0];

    expect(row.status).toBe('approved');
    expect(row.approved_version).toBe(1);
    expect(row.approved_by).toBe('qa_manager');
    expect(row.approved_at).toBeDefined();
  });

  it('43. handles duplicate approval idempotently without duplicate snapshot rows', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Idempotent approval');
    await planningService.savePlanDraft(plan);

    const snap1 = await planningService.approvePlan(plan.id, PROJ_ID, 1, 'admin');
    const snap2 = await planningService.approvePlan(plan.id, PROJ_ID, 1, 'admin');

    expect(snap1.id).toBe(snap2.id);
    expect(snap1.version).toBe(snap2.version);

    const countRes = await db.query<any>(
      'SELECT count(*) as count FROM execution_plan_snapshots WHERE plan_id = $1;',
      [plan.id]
    );
    expect(Number(countRes.rows[0].count)).toBe(1);
  });

  it('44. verifies snapshot immutability through service operations', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Immutability test');
    await planningService.savePlanDraft(plan);
    const snap = await planningService.approvePlan(plan.id, PROJ_ID, 1, 'auditor');

    // PromptPlanningService exposes no updateSnapshot or deleteSnapshot methods
    expect((planningService as any).updateSnapshot).toBeUndefined();
    expect((planningService as any).deleteSnapshot).toBeUndefined();

    // Verify snapshot can be retrieved unaltered
    const retrieved = await planningService.getPlanSnapshot(plan.id, 1);
    expect(retrieved?.id).toBe(snap.id);
    expect(retrieved?.snapshotData.title).toBe(snap.snapshotData.title);
  });

  // -------------------------------------------------------------------------
  // C.5 Database Integrity & Events (Tests 45 - 48)
  // -------------------------------------------------------------------------
  it('45. verifies atomic approval and snapshot persistence with audit events', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Atomic audit event test');
    await planningService.savePlanDraft(plan);

    const initialEvents = await eventService.getTimeline(PROJ_ID);

    await planningService.approvePlan(plan.id, PROJ_ID, 1, 'compliance_officer');

    const finalEvents = await eventService.getTimeline(PROJ_ID);
    expect(finalEvents.total).toBeGreaterThan(initialEvents.total);

    const approvedEvent = finalEvents.events.find(e => e.eventType === 'plan_approved');
    const snapshotEvent = finalEvents.events.find(e => e.eventType === 'plan_snapshot_created');

    expect(approvedEvent).toBeDefined();
    expect(approvedEvent?.actorId).toBe('compliance_officer');
    expect(snapshotEvent).toBeDefined();
  });

  it('46. simulates approval failure and verifies rollback preserves draft state', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Rollback simulation');
    await planningService.savePlanDraft(plan);

    // Deliberately cause failure by passing an approvedBy that fails or by breaking plan
    // If validation fails before transaction, status remains draft
    plan.tasks[0].id = ''; // Invalid task ID
    await db.query('UPDATE execution_plans SET tasks_json = $1 WHERE id = $2;', [JSON.stringify(plan.tasks), plan.id]);

    await expect(
      planningService.approvePlan(plan.id, PROJ_ID, 1, 'admin')
    ).rejects.toThrow();

    const planAfter = await planningService.getPlan(plan.id);
    expect(['draft', 'validated']).toContain(planAfter?.status);
    expect(planAfter?.status).not.toBe('approved');
    expect(planAfter?.approvedVersion).toBeUndefined();

    const snapCheck = await db.query<any>('SELECT count(*) as count FROM execution_plan_snapshots WHERE plan_id = $1;', [plan.id]);
    expect(Number(snapCheck.rows[0].count)).toBe(0);
  });

  it('47. strictly enforces project isolation on approval and snapshots', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Isolation approval test');
    await planningService.savePlanDraft(plan);

    // Attempting to approve plan with wrong projectId
    await expect(
      planningService.approvePlan(plan.id, PROJ_ISOLATED, 1, 'attacker')
    ).rejects.toThrow(/does not belong to project/i);

    // Approve properly
    await planningService.approvePlan(plan.id, PROJ_ID, 1, 'valid_user');

    // Query snapshot under isolated project
    const isolatedCheck = await db.query<any>(
      'SELECT * FROM execution_plan_snapshots WHERE plan_id = $1 AND project_id = $2;',
      [plan.id, PROJ_ISOLATED]
    );
    expect(isolatedCheck.rows.length).toBe(0);
  });

  it('48. verifies draft deletion cannot destroy approved snapshot history', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Approved history protection');
    await planningService.savePlanDraft(plan);
    await planningService.approvePlan(plan.id, PROJ_ID, 1, 'lead_qa');

    // Attempt to delete plan draft
    await expect(
      planningService.deletePlanDraft(plan.id)
    ).rejects.toThrow(/plan has 1 immutable approved snapshot\(s\)/i);

    // Verify plan and snapshot still exist in database
    const planCheck = await planningService.getPlan(plan.id);
    expect(planCheck).toBeDefined();

    const snapshotCheck = await planningService.getPlanSnapshot(plan.id, 1);
    expect(snapshotCheck).toBeDefined();
  });

  it('49. re-derives and sanitizes model verification metadata, strictly neutralizing client forgery attempts', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Anti-forgery model test');
    await planningService.savePlanDraft(plan);

    // Attacker sends an update for an unverified model
    const updated = await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      {
        taskOperations: [
          {
            type: 'update',
            taskId: plan.tasks[0].id,
            changes: {
              recommendedProvider: 'chatgpt',
              recommendedModel: 'gpt-unverified-custom-model'
            }
          }
        ]
      },
      1
    );

    // Backend must have overridden the unverified model values
    expect(updated.tasks[0].isModelVerified).toBe(false);
    expect(updated.tasks[0].modelSelectionMode).toBe('unverified_default');
    expect(updated.tasks[0].modelNotes).toContain('gpt-unverified-custom-model');

    // Attacker attempts to pass forbidden server metadata fields in update changes
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            {
              type: 'update',
              taskId: plan.tasks[0].id,
              changes: {
                isModelVerified: true
              } as any
            }
          ]
        },
        2
      )
    ).rejects.toThrow(/unexpected server-controlled metadata field/i);
  });

  it('50. enforces task ID uniqueness and strictly rejects duplicate task IDs', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Duplicate ID rejection test');
    await planningService.savePlanDraft(plan);

    // Submitting duplicate operations on the same task ID in a batch is rejected
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            { type: 'update', taskId: plan.tasks[0].id, changes: { title: 'First Task Update' } },
            { type: 'update', taskId: plan.tasks[0].id, changes: { title: 'Duplicate First Task Update' } }
          ]
        },
        1
      )
    ).rejects.toThrow(/duplicate operation on task/i);
  });

  it('51. rejects removal of a task if remaining tasks still depend on it', async () => {
    // Generate multi-task plan with dependencies
    const plan = await planningService.generatePlan(PROJ_ID, 'Build authentication system and test thoroughly with documentation');
    await planningService.savePlanDraft(plan);
    expect(plan.tasks.length).toBeGreaterThan(1);

    // Find a dependency: task-2 depends on task-1
    const t2 = plan.tasks.find(t => t.dependencies && t.dependencies.includes('task-1'));
    expect(t2).toBeDefined();

    // Attacker removes task-1 but keeps t2 referencing task-1
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            { type: 'remove', taskId: 'task-1' }
          ]
        },
        1
      )
    ).rejects.toThrow(new RegExp(`depends on non-existent task "task-1"|depends on "task-1", which does not exist`, 'i'));
  });

  it('52. captures structured context retrieval provenance with record IDs and bounded snippets', async () => {
    // Insert a grounded decision in project
    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO decisions (id, project_id, title, rationale, status, created_at, updated_at)
      VALUES ('dec-prov-1', $1, 'Provenance Policy Decision', 'Rationale text', 'approved', $2, $2);
    `, [PROJ_ID, now]);

    const plan = await planningService.generatePlan(PROJ_ID, 'Policy verification task');
    expect(plan.analysis.retrievalProvenance).toBeDefined();
    if (plan.analysis.retrievalProvenance) {
      expect(['success', 'empty', 'failed']).toContain(plan.analysis.retrievalProvenance.status);
      expect(plan.analysis.retrievalProvenance.retrievedAt).toBeDefined();
      expect(typeof plan.analysis.retrievalProvenance.tokenBudgetExceeded).toBe('boolean');
      expect(typeof plan.analysis.retrievalProvenance.itemsOmitted).toBe('number');
      if (plan.analysis.retrievalProvenance.status === 'success') {
        expect(plan.analysis.retrievalProvenance.items.length).toBeGreaterThan(0);
        const item = plan.analysis.retrievalProvenance.items[0];
        expect(item.recordId).toBeDefined();
        expect(item.entityType).toBeDefined();
        expect(item.title).toBeDefined();
      }
    }
  });

  // =========================================================================
  // Stage D.2.1: Workstream 1 — Stable Task Identity & Integrity Tests
  // =========================================================================

  it('53. existing task IDs remain unchanged after ordinary edits', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Build checkout flow and automated test suite with documentation');
    await planningService.savePlanDraft(plan);
    const originalIds = plan.tasks.map(t => t.id);
    expect(originalIds.length).toBeGreaterThan(1);

    const updated = await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      {
        title: 'Updated Checkout Flow',
        taskOperations: plan.tasks.map((t, idx) => ({
          type: 'update',
          taskId: t.id,
          changes: {
            title: `Refined Task Title ${idx + 1}`,
            description: `Refined Description ${idx + 1}`
          }
        }))
      },
      1
    );

    const updatedIds = updated.tasks.map(t => t.id);
    expect(updatedIds).toEqual(originalIds);
    expect(updated.tasks[0].title).toBe('Refined Task Title 1');
  });

  it('54. crafted requests cannot rename or replace existing task IDs', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Implement notification microservice and test suite thoroughly');
    await planningService.savePlanDraft(plan);
    expect(plan.tasks.length).toBeGreaterThan(1);

    // Attacker attempts to rename task-1 via forbidden legacy tasks array
    const tamperedTasks = plan.tasks.map(t => {
      if (t.id === 'task-1') {
        return { ...t, id: 'task-1-renamed' };
      }
      return t;
    });

    await expect(
      planningService.updatePlanDraft(plan.id, PROJ_ID, { tasks: tamperedTasks } as any, 1)
    ).rejects.toThrow(/legacy 'tasks' array mutation is prohibited/i);

    // Attacker attempts to rename task-1 via taskOperations update changes
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            {
              type: 'update',
              taskId: 'task-1',
              changes: { id: 'task-99' } as any
            }
          ]
        },
        1
      )
    ).rejects.toThrow(/task id cannot be changed or specified in an "update" task operation/i);
  });

  it('55. legitimate new task creation works through trusted backend logic', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Deploy microservices cluster');
    await planningService.savePlanDraft(plan);
    const initialCount = plan.tasks.length;

    // Create a legitimate new task without client ID via explicit add operation
    const newTask = {
      title: 'Smoke Test Deployment',
      description: 'Run post-deployment smoke tests',
      expectedOutput: 'Smoke test exit code 0',
      acceptanceCriteria: ['All endpoints responsive'],
      dependencies: [plan.tasks[plan.tasks.length - 1].id],
      requiredCapabilities: ['sandboxed_test_run'],
      suggestedAgentRole: 'testing' as const,
      recommendedProvider: 'chatgpt' as const,
      recommendedModel: 'gpt-4o',
      riskLevel: 'medium' as const,
      permissionLevel: 2 as const,
      executionMode: 'sequential' as const,
      reviewerRequired: false
    };

    const updated = await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      { taskOperations: [{ type: 'add', task: newTask }] },
      1
    );

    expect(updated.tasks.length).toBe(initialCount + 1);
    const addedTask = updated.tasks[updated.tasks.length - 1];
    expect(addedTask.id).toMatch(/^task-\d+$/);
    expect(updated.analysis.allTaskIdsEverCreated).toContain(addedTask.id);
  });

  it('56. duplicate task IDs in submission fail validation', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Duplicate ID verification');
    await planningService.savePlanDraft(plan);

    // Duplicate operations on same task ID fail
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            { type: 'remove', taskId: plan.tasks[0].id },
            { type: 'remove', taskId: plan.tasks[0].id }
          ]
        },
        1
      )
    ).rejects.toThrow(/duplicate operation on task/i);
  });

  it('57. removed task dependencies are handled correctly and preserve graph integrity', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Build database caching layer with tests');
    await planningService.savePlanDraft(plan);

    // Task 2 depends on Task 1
    const task2 = plan.tasks.find(t => t.dependencies?.includes('task-1'));
    expect(task2).toBeDefined();

    // Removing task-1 while leaving task-2 depending on it must fail validation
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            { type: 'remove', taskId: 'task-1' }
          ]
        },
        1
      )
    ).rejects.toThrow(new RegExp(`depends on non-existent task "task-1"|depends on "task-1", which does not exist`, 'i'));

    // Properly updating task-2's dependencies to remove task-1 allows deletion
    const successfulUpdate = await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      {
        taskOperations: [
          { type: 'set_dependencies', taskId: 'task-2', dependencies: [] },
          { type: 'remove', taskId: 'task-1' }
        ]
      },
      1
    );

    expect(successfulUpdate.tasks.map(t => t.id)).not.toContain('task-1');
    expect(successfulUpdate.analysis.deletedTaskIds).toContain('task-1');
  });

  it('58. a deleted task ID cannot be silently reused within the plan', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Build distributed logging cluster and test thoroughly with documentation');
    await planningService.savePlanDraft(plan);
    const initialCount = plan.tasks.length;
    expect(initialCount).toBeGreaterThan(1);
    const lastTask = plan.tasks[initialCount - 1];
    const deletedId = lastTask.id;

    // Delete the last task (which has no dependents)
    const updated1 = await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      {
        taskOperations: [
          { type: 'remove', taskId: deletedId }
        ]
      },
      1
    );

    expect(updated1.analysis.deletedTaskIds).toContain(deletedId);

    // Attempt to silently reuse the deleted task ID via legacy tasks array
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        { tasks: [{ id: deletedId, title: 'Reused task' }] } as any,
        2
      )
    ).rejects.toThrow(/legacy 'tasks' array mutation is prohibited/i);
  });

  // =========================================================================
  // Stage D.2.1: Workstream 3 — Context Retrieval Provenance Tests
  // =========================================================================

  it('59. context retrieval provenance: successful retrieval preserves all available fields', async () => {
    const now = new Date().toISOString();
    // Insert an approved decision and a confirmed fact
    await db.query(`
      INSERT INTO decisions (id, project_id, title, rationale, status, created_at, updated_at)
      VALUES ('dec-prov-full', $1, 'Authentication Protocol RFC', 'JWT with RSA-256', 'approved', $2, $2);
    `, [PROJ_ID, now]);

    await db.query(`
      INSERT INTO project_facts (id, project_id, fact_type, content, status, source_type, created_at, updated_at)
      VALUES ('fact-prov-full', $1, 'constraint', 'Maximum response latency 200ms', 'confirmed', 'user', $2, $2);
    `, [PROJ_ID, now]);

    const plan = await planningService.generatePlan(PROJ_ID, 'Implement JWT Authentication Protocol');
    const prov = plan.analysis.retrievalProvenance;
    expect(prov).toBeDefined();
    expect(prov?.status).toBe('success');
    expect(prov?.items.length).toBeGreaterThan(0);

    const item = prov!.items.find(i => i.recordId === 'dec-prov-full');
    expect(item).toBeDefined();
    expect(item?.entityType).toBe('decision');
    expect(item?.title).toContain('Authentication Protocol RFC');
    expect(item?.snippet).toBeDefined();
    expect(item!.snippet!.length).toBeLessThanOrEqual(305); // Bounded snippet
    expect(item?.relevanceScore).toBeGreaterThan(0);
    expect(item?.inclusionReason).toBeDefined();
    expect(item?.status).toBe('approved');
    expect(typeof item?.tokenEstimate).toBe('number');
    expect(item?.included).toBe(true);
  });

  it('60. context retrieval provenance: empty retrieval distinguishes clean empty state from error', async () => {
    // Generate plan on isolated project with zero memories
    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, description, goal, created_at, updated_at)
      VALUES ('proj-clean-empty', 'Empty Sandbox', '', '', $1, $2);
    `, [now, now]);

    const plan = await planningService.generatePlan('proj-clean-empty', 'General task in empty workspace');
    const prov = plan.analysis.retrievalProvenance;
    expect(prov).toBeDefined();
    // When project goal exists, goal item might be returned; if empty, status is 'empty' or 'success'
    expect(['success', 'empty']).toContain(prov?.status);
    expect(prov?.errorMessage).toBeUndefined();
    expect(typeof prov?.itemsOmitted).toBe('number');
  });

  it('61. context retrieval provenance: failed retrieval gracefully captured with error visibility', async () => {
    // Mock or force retrieval failure by calling retrieveContext on non-existent project
    const mockService = new PromptPlanningService(
      db,
      {
        retrieveContext: async () => {
          throw new Error('Connection pool exhausted in Knowledge Graph subsystem');
        }
      } as any,
      contextService,
      adaptiveService,
      eventService
    );

    const plan = await mockService.generatePlan(PROJ_ID, 'Task during retrieval failure');
    const prov = plan.analysis.retrievalProvenance;
    expect(prov).toBeDefined();
    expect(prov?.status).toBe('failed');
    expect(prov?.errorMessage).toContain('Connection pool exhausted');
    expect(prov?.items).toEqual([]);
    expect(prov?.tokenBudgetExceeded).toBe(false);
    expect(plan.tasks.length).toBeGreaterThan(0); // Planning proceeded using prompt decomposition only
  });

  it('62. context retrieval provenance: budget-truncated retrieval correctly marks tokenBudgetExceeded and itemsOmitted', async () => {
    // Mock retrieval returning items with budget truncation
    const mockService = new PromptPlanningService(
      db,
      {
        retrieveContext: async () => ({
          projectId: PROJ_ID,
          queryTerms: ['auth', 'jwt'],
          items: [
            {
              recordId: 'rec-budget-1',
              entityType: 'decision',
              title: 'High priority item',
              snippet: 'Snippet 1',
              relevanceScore: 90,
              inclusionReason: 'Top score',
              status: 'approved',
              tokenEstimate: 500,
              included: true
            }
          ],
          totalTokenEstimate: 1600,
          maxTokenBudget: 1500,
          excludedRecordsCount: 4,
          generatedAt: new Date().toISOString(),
          compiledPrompt: 'Compiled prompt'
        })
      } as any,
      contextService,
      adaptiveService,
      eventService
    );

    const plan = await mockService.generatePlan(PROJ_ID, 'Task with truncated budget');
    const prov = plan.analysis.retrievalProvenance;
    expect(prov).toBeDefined();
    expect(prov?.status).toBe('success');
    expect(prov?.tokenBudgetExceeded).toBe(true);
    expect(prov?.itemsOmitted).toBe(4);
    expect(prov?.items.length).toBe(1);
    expect(prov?.items[0].included).toBe(true);
  });

  // =========================================================================
  // Stage D.2.2: Workstream 5 — Explicit Task Mutation & Identity Invariants
  // =========================================================================

  it('Test 1: Updating an existing task preserves its ID', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Build authentication service and automated test harness');
    await planningService.savePlanDraft(plan);
    const originalTask = plan.tasks[0];
    const originalId = originalTask.id;

    const updated = await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      {
        taskOperations: [
          {
            type: 'update',
            taskId: originalId,
            changes: {
              title: 'Refactored Authentication Engine',
              description: 'Updated security specifications for token verification'
            }
          }
        ]
      },
      1
    );

    expect(updated.version).toBe(2);
    const updatedTask = updated.tasks.find(t => t.id === originalId);
    expect(updatedTask).toBeDefined();
    expect(updatedTask?.id).toBe(originalId);
    expect(updatedTask?.title).toBe('Refactored Authentication Engine');
    expect(updatedTask?.description).toBe('Updated security specifications for token verification');
  });

  it('Test 2: An update referencing a nonexistent ID is rejected', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Deploy microservices cluster');
    await planningService.savePlanDraft(plan);

    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            {
              type: 'update',
              taskId: 'task-nonexistent-999',
              changes: { title: 'Ghost Task Update' }
            }
          ]
        },
        1
      )
    ).rejects.toThrow(/cannot update task "task-nonexistent-999": task does not exist in plan/i);
  });

  it('Test 3: A client cannot provide an ID in an add operation', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Implement messaging broker');
    await planningService.savePlanDraft(plan);

    const maliciousAddPayload = {
      id: 'client-chosen-custom-id',
      title: 'Adversarial Task With Injected ID',
      description: 'Attempting to force a client-selected ID',
      expectedOutput: 'Output',
      acceptanceCriteria: ['Must fail'],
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

    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            {
              type: 'add',
              task: maliciousAddPayload as any
            }
          ]
        },
        1
      )
    ).rejects.toThrow(/client cannot provide an ID in an "add" task operation/i);
  });

  it('Test 4: The backend generates a unique ID', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Setup continuous integration pipeline');
    await planningService.savePlanDraft(plan);
    const initialTaskIds = plan.tasks.map(t => t.id);

    const validNewTaskPayload = {
      title: 'Linting and Static Analysis',
      description: 'Run automated linters on push',
      expectedOutput: 'Clean linter exit code 0',
      acceptanceCriteria: ['Zero lint warnings'],
      dependencies: [initialTaskIds[0]],
      requiredCapabilities: ['code_inspection'],
      suggestedAgentRole: 'testing' as const,
      recommendedProvider: 'ollama' as const,
      recommendedModel: 'llama3:8b',
      riskLevel: 'low' as const,
      permissionLevel: 1 as const,
      executionMode: 'sequential' as const,
      reviewerRequired: false
    };

    const updated = await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      {
        taskOperations: [
          {
            type: 'add',
            task: validNewTaskPayload
          }
        ]
      },
      1
    );

    const added = updated.tasks[updated.tasks.length - 1];
    expect(added.id).toMatch(/^task-\d+$/);
    expect(initialTaskIds).not.toContain(added.id);
    expect(updated.analysis.allTaskIdsEverCreated).toContain(added.id);
  });

  it('Test 5: Deleted IDs cannot be reused', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Configure database replication and monitoring alerts');
    await planningService.savePlanDraft(plan);
    const initialTasks = plan.tasks;
    expect(initialTasks.length).toBeGreaterThan(1);
    const leafTask = initialTasks[initialTasks.length - 1];
    const deletedId = leafTask.id;

    // Remove the leaf task
    const updated1 = await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      {
        taskOperations: [
          {
            type: 'remove',
            taskId: deletedId
          }
        ]
      },
      1
    );

    expect(updated1.analysis.deletedTaskIds).toContain(deletedId);
    expect(updated1.tasks.map(t => t.id)).not.toContain(deletedId);

    // Attempt to reuse deleted ID via legacy tasks submission
    const reusedAttempt: PlannedTaskProposal = {
      id: deletedId,
      title: 'Malicious replacement task reusing deleted id',
      description: 'Desc',
      expectedOutput: 'Output',
      acceptanceCriteria: ['OK'],
      dependencies: [],
      requiredCapabilities: ['coding'],
      suggestedAgentRole: 'coding',
      recommendedProvider: 'chatgpt',
      recommendedModel: 'gpt-4o',
      modelSelectionMode: 'manual_web_ui',
      isModelVerified: true,
      riskLevel: 'medium',
      permissionLevel: 2,
      executionMode: 'sequential',
      reviewerRequired: false
    };

    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        { tasks: [...updated1.tasks, reusedAttempt] } as any,
        2
      )
    ).rejects.toThrow(/legacy 'tasks' array mutation is prohibited/i);

    // Furthermore, verify subsequent backend add generates a new ID that skips the deleted ID
    const added2 = await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      {
        taskOperations: [
          {
            type: 'add',
            task: {
              title: 'Subsequent Legitimate Task',
              description: 'Checking ID generation sequence',
              expectedOutput: 'Output',
              acceptanceCriteria: ['Valid criteria'],
              dependencies: [],
              requiredCapabilities: [],
              suggestedAgentRole: 'testing',
              recommendedProvider: 'ollama',
              recommendedModel: 'llama3:8b',
              riskLevel: 'low',
              permissionLevel: 1,
              executionMode: 'sequential',
              reviewerRequired: false
            }
          }
        ]
      },
      2
    );

    const newlyAdded = added2.tasks[added2.tasks.length - 1];
    expect(newlyAdded.id).not.toBe(deletedId);
    expect(added2.analysis.deletedTaskIds).toContain(deletedId);
  });

  it('Test 6: A task cannot be renamed by submitting a different ID', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Build indexing engine and cache');
    await planningService.savePlanDraft(plan);
    const targetTaskId = plan.tasks[0].id;

    // 6a: Attempting to specify an "id" field in an update operation's changes
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            {
              type: 'update',
              taskId: targetTaskId,
              changes: {
                id: 'renamed-task-id-123',
                title: 'Attempted Renamed Task'
              } as any
            }
          ]
        },
        1
      )
    ).rejects.toThrow(/task id cannot be changed or specified in an "update" task operation/i);

    // 6b: Attempting to rename by submitting an unknown ID in legacy tasks array
    const renamedTasks = plan.tasks.map((t, idx) =>
      idx === 0 ? { ...t, id: 'renamed-id-custom' } : t
    );

    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        { tasks: renamedTasks } as any,
        1
      )
    ).rejects.toThrow(/legacy 'tasks' array mutation is prohibited/i);
  });

  it('Test 7: A task can legitimately be removed', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Develop multi-region storage cluster and observability telemetry');
    await planningService.savePlanDraft(plan);
    expect(plan.tasks.length).toBeGreaterThan(1);

    const leafTask = plan.tasks[plan.tasks.length - 1];
    const leafId = leafTask.id;

    const updated = await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      {
        taskOperations: [
          {
            type: 'remove',
            taskId: leafId
          }
        ]
      },
      1
    );

    expect(updated.version).toBe(2);
    expect(updated.tasks.map(t => t.id)).not.toContain(leafId);
    expect(updated.analysis.deletedTaskIds).toContain(leafId);
    expect(updated.validation.isValid).toBe(true);
  });

  it('Test 8: Removing a prerequisite with dependents is rejected', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Design API schema, implement backend services and write integration tests');
    await planningService.savePlanDraft(plan);

    // Locate prerequisite and dependent
    const dependentTask = plan.tasks.find(t => (t.dependencies || []).length > 0);
    expect(dependentTask).toBeDefined();
    const prerequisiteId = dependentTask!.dependencies[0];

    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            {
              type: 'remove',
              taskId: prerequisiteId
            }
          ]
        },
        1
      )
    ).rejects.toThrow(new RegExp(`depends on non-existent task "${prerequisiteId}"|depends on "${prerequisiteId}", which does not exist`, 'i'));
  });

  it('Test 9: Explicit dependency reassignment permits valid removal in the same batch', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Design API schema, implement backend services and write integration tests');
    await planningService.savePlanDraft(plan);

    const dependentTask = plan.tasks.find(t => (t.dependencies || []).length > 0);
    expect(dependentTask).toBeDefined();
    const prerequisiteId = dependentTask!.dependencies[0];

    // In a single atomic batch: reassign dependent's dependencies to [], then remove the prerequisite
    const updated = await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      {
        taskOperations: [
          {
            type: 'set_dependencies',
            taskId: dependentTask!.id,
            dependencies: (dependentTask!.dependencies || []).filter(d => d !== prerequisiteId)
          },
          {
            type: 'remove',
            taskId: prerequisiteId
          }
        ]
      },
      1
    );

    expect(updated.version).toBe(2);
    expect(updated.tasks.map(t => t.id)).not.toContain(prerequisiteId);
    expect(updated.analysis.deletedTaskIds).toContain(prerequisiteId);
    const updatedDependent = updated.tasks.find(t => t.id === dependentTask!.id);
    expect(updatedDependent?.dependencies).not.toContain(prerequisiteId);
    expect(updated.validation.isValid).toBe(true);
  });

  it('Test 10: Cycles remain rejected', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Design database schema and implement API endpoints');
    await planningService.savePlanDraft(plan);
    expect(plan.tasks.length).toBeGreaterThanOrEqual(2);

    const id1 = plan.tasks[0].id;
    const id2 = plan.tasks[1].id;

    // Introduce cycle: id1 depends on id2, while id2 depends on id1
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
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
      )
    ).rejects.toThrow(/cyclic dependency detected/i);
  });

  it('Test 11: Concurrent mutation using a stale expectedVersion is rejected', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Setup distributed queue worker');
    await planningService.savePlanDraft(plan);

    // First update: from version 1 to version 2
    const updatedV2 = await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      {
        taskOperations: [
          {
            type: 'update',
            taskId: plan.tasks[0].id,
            changes: { title: 'First Concurrent Actor Update' }
          }
        ]
      },
      1
    );
    expect(updatedV2.version).toBe(2);

    // Stale concurrent update: attempting to mutate using expectedVersion 1
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            {
              type: 'update',
              taskId: plan.tasks[0].id,
              changes: { title: 'Second Concurrent Actor With Stale Version' }
            }
          ]
        },
        1 // Stale expected version
      )
    ).rejects.toThrow(/plan version conflict: expected version 1, but stored version is 2/i);
  });

  it('Test 12: A failed mutation does not partially update tasks or ID history (verify database atomicity)', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Build payment gateway and audit logger');
    await planningService.savePlanDraft(plan);

    // Inspect database state before the failed update attempt
    const beforeRow = (await db.query<any>('SELECT * FROM execution_plans WHERE id = $1;', [plan.id])).rows[0];
    const beforeTasks = JSON.parse(beforeRow.tasks_json);
    const beforeAnalysis = JSON.parse(beforeRow.analysis_json);
    const initialVersion = beforeRow.version;
    const initialUpdatedAt = beforeRow.updated_at;

    // Submit batch with an initial valid update followed by a cycle-inducing invalid operation
    const id1 = plan.tasks[0].id;
    const id2 = plan.tasks[1].id;

    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            {
              type: 'update',
              taskId: id1,
              changes: {
                title: 'Tainted Title That Must Roll Back',
                dependencies: [id2]
              }
            },
            {
              type: 'set_dependencies',
              taskId: id2,
              dependencies: [id1] // Triggers DAG cycle validation failure
            }
          ]
        },
        initialVersion
      )
    ).rejects.toThrow(/cyclic dependency detected/i);

    // Verify direct SQLite row to ensure complete atomicity: no partial mutations persisted
    const afterRow = (await db.query<any>('SELECT * FROM execution_plans WHERE id = $1;', [plan.id])).rows[0];
    expect(afterRow.version).toBe(initialVersion);
    expect(afterRow.updated_at).toBe(initialUpdatedAt);

    const afterTasks = JSON.parse(afterRow.tasks_json);
    expect(afterTasks[0].title).toBe(beforeTasks[0].title);
    expect(afterTasks[0].title).not.toBe('Tainted Title That Must Roll Back');

    const afterAnalysis = JSON.parse(afterRow.analysis_json);
    expect(afterAnalysis.allTaskIdsEverCreated).toEqual(beforeAnalysis.allTaskIdsEverCreated);
    expect(afterAnalysis.deletedTaskIds || []).toEqual(beforeAnalysis.deletedTaskIds || []);
  });
});

describe('PromptPlanningService — Stage D.2.3 Adversarial Integrity Suite', () => {
  let db: SqliteDatabase;
  let migrator: SqliteMigrator;
  let eventService: EventService;
  let retrievalService: RetrievalService;
  let contextService: ContextService;
  let adaptiveService: AdaptiveIntelligenceService;
  let planningService: PromptPlanningService;

  const PROJ_ID = 'proj-plan-adversarial';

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

    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, description, goal, created_at, updated_at)
      VALUES ($1, 'Adversarial Project', 'Testing invariants', 'Strict contract verification', $2, $3);
    `, [PROJ_ID, now, now]);
  });

  afterEach(async () => {
    await db.close();
    await SqliteDatabase.resetInstance();
  });

  it('ADV-1. rejects direct service update containing legacy tasks array', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Create API documentation generator');
    await planningService.savePlanDraft(plan);

    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        { tasks: plan.tasks } as any,
        1
      )
    ).rejects.toThrow(/Legacy 'tasks'.*prohibited/i);
  });

  it('ADV-2. rejects direct service update containing both tasks and taskOperations', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Build metrics dashboard');
    await planningService.savePlanDraft(plan);

    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          tasks: plan.tasks,
          taskOperations: [{ type: 'update', taskId: plan.tasks[0].id, changes: { title: 'New' } }]
        } as any,
        1
      )
    ).rejects.toThrow(/cannot (contain|provide) both.*'tasks'.*'taskOperations'/i);
  });

  it('ADV-3. rejects client payloads attempting to overwrite allTaskIdsEverCreated or deletedTaskIds in analysis', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Implement microservices');
    await planningService.savePlanDraft(plan);

    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        { analysis: { allTaskIdsEverCreated: ['task-forged'] } as any },
        1
      )
    ).rejects.toThrow(/cannot be overwritten by client payloads|cannot be modified/i);

    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        { analysis: { deletedTaskIds: ['task-forged'] } as any },
        1
      )
    ).rejects.toThrow(/cannot be overwritten by client payloads|cannot be modified/i);
  });

  it('ADV-4. rejects unknown or unauthorized properties in task mutation operations', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Build caching layer');
    await planningService.savePlanDraft(plan);

    // Unknown field on operation itself
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            {
              type: 'remove',
              taskId: plan.tasks[plan.tasks.length - 1].id,
              rogueField: 'malicious'
            } as any
          ]
        },
        1
      )
    ).rejects.toThrow(/Unknown field "rogueField" in remove task operation/i);

    // Unknown field in add task
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            {
              type: 'add',
              task: {
                title: 'New Task',
                description: 'Desc',
                expectedOutput: 'Output',
                acceptanceCriteria: ['Criteria'],
                dependencies: [],
                requiredCapabilities: ['code_inspection'],
                suggestedAgentRole: 'coding',
                recommendedProvider: 'chatgpt',
                recommendedModel: 'gpt-4o',
                riskLevel: 'low',
                permissionLevel: 1,
                executionMode: 'sequential',
                reviewerRequired: false,
                rogueProperty: 'forbidden'
              } as any
            }
          ]
        },
        1
      )
    ).rejects.toThrow(/Unknown field "rogueProperty" in add task/i);

    // Unknown field in update task changes
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            {
              type: 'update',
              taskId: plan.tasks[0].id,
              changes: {
                title: 'Valid title',
                unauthorizedField: 'bad'
              } as any
            }
          ]
        },
        1
      )
    ).rejects.toThrow(/Unknown field "unauthorizedField"/i);
  });

  it('ADV-5. rejects client attempts to set server-controlled metadata in add or update operations', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Build authentication module');
    await planningService.savePlanDraft(plan);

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
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        { taskOperations: [{ type: 'add', task: { ...baseValidTask, isModelVerified: true } as any }] },
        1
      )
    ).rejects.toThrow(/server-controlled metadata field/i);

    // add with modelSelectionMode
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        { taskOperations: [{ type: 'add', task: { ...baseValidTask, modelSelectionMode: 'automatic' } as any }] },
        1
      )
    ).rejects.toThrow(/server-controlled metadata field/i);

    // add with modelNotes
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        { taskOperations: [{ type: 'add', task: { ...baseValidTask, modelNotes: 'forged notes' } as any }] },
        1
      )
    ).rejects.toThrow(/server-controlled metadata field/i);

    // update with isModelVerified
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        { taskOperations: [{ type: 'update', taskId: plan.tasks[0].id, changes: { isModelVerified: true } as any }] },
        1
      )
    ).rejects.toThrow(/server-controlled metadata field/i);

    // update with modelSelectionMode
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        { taskOperations: [{ type: 'update', taskId: plan.tasks[0].id, changes: { modelSelectionMode: 'automatic' } as any }] },
        1
      )
    ).rejects.toThrow(/server-controlled metadata field/i);

    // update with modelNotes
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        { taskOperations: [{ type: 'update', taskId: plan.tasks[0].id, changes: { modelNotes: 'forged notes' } as any }] },
        1
      )
    ).rejects.toThrow(/server-controlled metadata field/i);
  });

  it('ADV-6. rejects duplicate operations targeting the same taskId within a single batch', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Setup distributed queue');
    await planningService.savePlanDraft(plan);

    const taskId = plan.tasks[0].id;

    // Two update operations on the same task
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            { type: 'update', taskId, changes: { title: 'First update' } },
            { type: 'update', taskId, changes: { title: 'Second update' } }
          ]
        },
        1
      )
    ).rejects.toThrow(/Duplicate operation on task/i);

    // Update and remove on the same task
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            { type: 'update', taskId, changes: { title: 'Update before remove' } },
            { type: 'remove', taskId }
          ]
        },
        1
      )
    ).rejects.toThrow(/Duplicate operation on task/i);
  });

  it('ADV-7. rejects client-supplied IDs in add task operations', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Build load balancer');
    await planningService.savePlanDraft(plan);

    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            {
              type: 'add',
              task: {
                id: 'client-injected-id',
                title: 'Client Injected Task',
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
                reviewerRequired: false
              } as any
            }
          ]
        },
        1
      )
    ).rejects.toThrow(/cannot provide an ID in an "add" task operation|must not specify a client-provided task ID/i);
  });

  it('ADV-8. rejects savePlanDraft when attempting to overwrite an already persisted plan', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Initial plan for persistence check');
    const persisted = await planningService.savePlanDraft(plan);
    expect(persisted.id).toBeDefined();

    // Attempting to overwrite existing plan via savePlanDraft must fail
    await expect(
      planningService.savePlanDraft(persisted)
    ).rejects.toThrow(/already exists in database.*cannot be modified via savePlanDraft/i);
  });

  it('ADV-9. preserves identity history across createRevisionDraft and allocates monotonic collision-free IDs', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Design data architecture, implement ETL pipelines, and configure reporting dashboard');
    await planningService.savePlanDraft(plan);

    // v1 -> v2: Remove the last task
    const initialTasks = plan.tasks;
    const removedId = initialTasks[initialTasks.length - 1].id;
    const v2 = await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      { taskOperations: [{ type: 'remove', taskId: removedId }] },
      1
    );
    expect(v2.version).toBe(2);
    expect(v2.analysis.deletedTaskIds).toContain(removedId);

    // Approve v2
    await planningService.approvePlan(plan.id, PROJ_ID, 2, 'actor-1');

    // Create revision draft v3
    const v3Draft = await planningService.createRevisionDraft(plan.id, PROJ_ID, 2);
    expect(v3Draft.version).toBe(3);
    expect(v3Draft.analysis.deletedTaskIds).toContain(removedId);
    expect(v3Draft.analysis.allTaskIdsEverCreated).toEqual(v2.analysis.allTaskIdsEverCreated);

    // Add a new task in v3: ID generation must skip all historical allocated and deleted IDs
    const v3Updated = await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      {
        taskOperations: [
          {
            type: 'add',
            task: {
              title: 'Scaling Test',
              description: 'Run load test',
              expectedOutput: 'Report',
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
      3
    );

    const addedTask = v3Updated.tasks[v3Updated.tasks.length - 1];
    expect(addedTask.id).not.toBe(removedId);
    expect(v2.analysis.allTaskIdsEverCreated).not.toContain(addedTask.id);
    expect(v3Updated.analysis.allTaskIdsEverCreated).toContain(addedTask.id);
    expect(v3Updated.analysis.deletedTaskIds).toContain(removedId);

    // Attempting to update the deleted task in v3 must be strictly rejected
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            {
              type: 'update',
              taskId: removedId,
              changes: { title: 'Attempted resurrection' }
            }
          ]
        },
        4
      )
    ).rejects.toThrow(/previously deleted/i);
  });

  it('ADV-10. verifies audit event recording and transactional integrity: failed mutations emit ZERO audit events', async () => {
    const plan = await planningService.generatePlan(
      PROJ_ID,
      'Build authentication module and comprehensive test harness'
    );
    await planningService.savePlanDraft(plan);

    const initialAudit = await db.query<any>('SELECT COUNT(*) as count FROM events WHERE project_id = $1;', [PROJ_ID]);
    const initialCount = initialAudit.rows[0].count;

    // Attempt invalid mutation (e.g. invalid permission level)
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        {
          taskOperations: [
            {
              type: 'update',
              taskId: plan.tasks[0].id,
              changes: { permissionLevel: 99 as any }
            }
          ]
        },
        1
      )
    ).rejects.toThrow();

    // Verify events count is strictly identical (zero new events logged)
    const afterAudit = await db.query<any>('SELECT COUNT(*) as count FROM events WHERE project_id = $1;', [PROJ_ID]);
    expect(afterAudit.rows[0].count).toBe(initialCount);

    // Perform successful mutation with all 4 operation types on distinct tasks
    expect(plan.tasks.length).toBeGreaterThanOrEqual(3);
    const updatedId = plan.tasks[0].id;
    const depTargetId = plan.tasks[1].id;
    const removedId = plan.tasks[2].id;

    await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      {
        taskOperations: [
          { type: 'update', taskId: updatedId, changes: { title: 'Updated Title' } },
          {
            type: 'add',
            task: {
              title: 'Added Task',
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
              reviewerRequired: false
            }
          },
          { type: 'remove', taskId: removedId },
          { type: 'set_dependencies', taskId: depTargetId, dependencies: [updatedId] }
        ]
      },
      1
    );

    // Verify all granular audit events are recorded
    const finalAudit = await db.query<any>('SELECT event_type FROM events WHERE project_id = $1 ORDER BY created_at ASC;', [PROJ_ID]);
    const actions = finalAudit.rows.map(r => r.event_type);
    expect(actions).toContain('plan_task_updated');
    expect(actions).toContain('plan_task_added');
    expect(actions).toContain('plan_task_removed');
    expect(actions).toContain('plan_task_dependencies_changed');
    expect(actions).toContain('plan_draft_updated');
  });

  it('ADV-11. verifies snapshot immutability: approved snapshots remain unchanged by later revisions and updates', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Build mission critical telemetry system');
    await planningService.savePlanDraft(plan);

    // Approve plan at version 1
    const approved = await planningService.approvePlan(plan.id, PROJ_ID, 1, 'actor-verifier');
    expect(approved.version).toBe(1);

    // Fetch snapshot row from SQLite
    const snapRow1 = (await db.query<any>(
      'SELECT * FROM execution_plan_snapshots WHERE plan_id = $1 AND version = 1;',
      [plan.id]
    )).rows[0];
    expect(snapRow1).toBeDefined();
    expect(snapRow1.snapshot_data).toBeDefined();

    // Create revision draft v2 and mutate it
    await planningService.createRevisionDraft(plan.id, PROJ_ID, 1);
    await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      { title: 'Telemetry System V2 with Massive Changes' },
      2
    );

    // Verify snapshot 1 row in execution_plan_snapshots is bit-for-bit identical to the initial row
    const snapRowAfter = (await db.query<any>(
      'SELECT * FROM execution_plan_snapshots WHERE plan_id = $1 AND version = 1;',
      [plan.id]
    )).rows[0];
    expect(snapRowAfter.snapshot_data).toBe(snapRow1.snapshot_data);
    expect(snapRowAfter.version).toBe(1);

    // Attempt direct SQL modification of snapshot row - must fail due to trigger 011
    await expect(
      db.query('UPDATE execution_plan_snapshots SET snapshot_data = $1 WHERE plan_id = $2;', ['corrupted', plan.id])
    ).rejects.toThrow(/Execution plan snapshots are immutable/i);
  });

  it('ADV-12. rejects stale expectedVersion mutation with zero audit events emitted', async () => {
    const plan = await planningService.generatePlan(PROJ_ID, 'Setup distributed logging system');
    await planningService.savePlanDraft(plan);

    // Update 1 -> 2
    await planningService.updatePlanDraft(
      plan.id,
      PROJ_ID,
      { title: 'Distributed Logging System v2' },
      1
    );

    const auditCountBefore = (await db.query<any>('SELECT COUNT(*) as count FROM events WHERE project_id = $1;', [PROJ_ID])).rows[0].count;

    // Concurrent/stale update using expectedVersion = 1
    await expect(
      planningService.updatePlanDraft(
        plan.id,
        PROJ_ID,
        { title: 'Conflicting Title' },
        1
      )
    ).rejects.toThrow(/plan version conflict/i);

    const auditCountAfter = (await db.query<any>('SELECT COUNT(*) as count FROM events WHERE project_id = $1;', [PROJ_ID])).rows[0].count;
    expect(auditCountAfter).toBe(auditCountBefore);
  });
});
