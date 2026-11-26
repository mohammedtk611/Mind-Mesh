import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { MultiAgentCollaborationService } from '../src/main/services/multiAgentCollaborationService';
import { EventService } from '../src/main/services/eventService';
import { ConflictService } from '../src/main/services/conflictService';

describe('Phase 4: Multi-Agent Dynamic Collaboration', () => {
  let db: SqliteDatabase;
  let eventService: EventService;
  let conflictService: ConflictService;
  let collabService: MultiAgentCollaborationService;
  const testProjectId = 'proj-collab-test';

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();

    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    eventService = new EventService(db);
    conflictService = new ConflictService(db, eventService);
    collabService = new MultiAgentCollaborationService(db, eventService, conflictService);

    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES ($1, 'Collaboration Test Project', $2, $2);
    `, [testProjectId, now]);

    // Insert task to satisfy foreign key in events
    await db.query(`
      INSERT INTO tasks (id, project_id, title, created_at, updated_at)
      VALUES ('task-1', $1, 'Test Collaboration Task', $2, $2);
    `, [testProjectId, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  it('delegates a subtask from coordinator to a specialist agent', async () => {
    const delegation = await collabService.delegateSubtask({
      projectId: testProjectId,
      coordinatorAgentId: 'agent-coord-1',
      targetAgentId: 'agent-qa-1',
      taskId: 'task-1',
      objective: 'Run integration test verification',
      scope: 'tests/review_and_conflicts.test.ts',
      requiredOutput: 'Test execution log and pass/fail summary'
    });

    expect(delegation.id).toBeDefined();
    expect(delegation.coordinatorAgentId).toBe('agent-coord-1');
    expect(delegation.targetAgentId).toBe('agent-qa-1');
    expect(delegation.depth).toBe(1);
    expect(delegation.status).toBe('proposed');
  });

  it('detects and rejects circular delegation loops (A -> B -> A)', async () => {
    // Chain has Agent A and Agent B
    const chain = ['agent-A', 'agent-B'];

    // Agent B tries to delegate back to Agent A
    await expect(collabService.delegateSubtask({
      projectId: testProjectId,
      coordinatorAgentId: 'agent-B',
      targetAgentId: 'agent-A', // Target is already in delegation chain!
      taskId: 'task-1',
      objective: 'Circular loop',
      scope: 'all',
      requiredOutput: 'output',
      currentChain: chain
    })).rejects.toThrow(/Circular delegation detected: Agent "agent-A" is already present in delegation chain/);
  });

  it('strictly enforces maximum delegation depth (limit 3)', async () => {
    // Chain at depth 4 (Agent 1 -> Agent 2 -> Agent 3 -> Agent 4)
    const deepChain = ['agent-1', 'agent-2', 'agent-3', 'agent-4'];

    await expect(collabService.delegateSubtask({
      projectId: testProjectId,
      coordinatorAgentId: 'agent-4',
      targetAgentId: 'agent-5',
      taskId: 'task-1',
      objective: 'Too deep',
      scope: 'all',
      requiredOutput: 'output',
      currentChain: deepChain
    })).rejects.toThrow(/Maximum delegation depth \(3\) exceeded/);
  });

  it('executes the 5 supported multi-agent coordination strategies', async () => {
    // 1. Sequential delegation
    const seq = await collabService.executeCoordinationStrategy({
      projectId: testProjectId,
      strategy: 'sequential_delegation',
      agents: ['agent-planner', 'agent-coder'],
      taskId: 'task-seq',
      topic: 'API architecture'
    });
    expect(seq.steps.length).toBe(2);
    expect(seq.requiresUserEscalation).toBe(false);

    // 2. Parallel analysis
    const par = await collabService.executeCoordinationStrategy({
      projectId: testProjectId,
      strategy: 'parallel_analysis',
      agents: ['claude-agent', 'gemini-agent'],
      taskId: 'task-par',
      topic: 'Cache invalidation strategy'
    });
    expect(par.steps.length).toBe(2);
    expect(par.steps[0].role).toBe('Independent Analyst');

    // 3. Draft & Review
    const rev = await collabService.executeCoordinationStrategy({
      projectId: testProjectId,
      strategy: 'draft_and_review',
      agents: ['author-agent', 'reviewer-agent'],
      taskId: 'task-rev',
      topic: 'Security review'
    });
    expect(rev.steps[0].role).toBe('Author');
    expect(rev.steps[1].role).toBe('Independent Reviewer');

    // 4. Specialist subtasks
    const spec = await collabService.executeCoordinationStrategy({
      projectId: testProjectId,
      strategy: 'specialist_subtasks',
      agents: ['agent-1', 'agent-2', 'agent-3'],
      taskId: 'task-spec',
      topic: 'Database indexing'
    });
    expect(spec.steps.length).toBe(3);

    // 5. User escalation when agents disagree
    const esc = await collabService.executeCoordinationStrategy({
      projectId: testProjectId,
      strategy: 'user_escalation',
      agents: ['agent-pro-sql', 'agent-pro-nosql'],
      taskId: 'task-conflict',
      topic: 'Relational vs Document Database Selection'
    });
    expect(esc.requiresUserEscalation).toBe(true);
    expect(esc.escalationReason).toContain('Human evaluation required');
  });
});
