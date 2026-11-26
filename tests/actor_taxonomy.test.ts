import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { DecisionService } from '../src/main/services/decisionService';
import { FactService } from '../src/main/services/factService';
import { TaskService } from '../src/main/services/taskService';
import { EventService } from '../src/main/services/eventService';
import { ProjectService } from '../src/main/services/projectService';

describe('Actor & Verification Taxonomy Guardrails', () => {
  let db: SqliteDatabase;
  let eventService: EventService;
  let decisionService: DecisionService;
  let factService: FactService;
  let taskService: TaskService;
  let projectService: ProjectService;
  let projectId: string;

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();
    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    eventService = new EventService(db);
    decisionService = new DecisionService(db, eventService);
    factService = new FactService(db, eventService);
    taskService = new TaskService(db, eventService);
    projectService = new ProjectService(db, eventService);

    const project = await projectService.createProject({
      name: 'Taxonomy Test Project',
      goal: 'Validate ground truth separation'
    });
    projectId = project.id;
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  it('ensures LLM proposals remain proposed until explicitly approved by user', async () => {
    // Assistant proposes a decision
    const decision = await decisionService.proposeDecision({
      projectId,
      title: 'Switch to GraphQL',
      description: 'Assistant recommends replacing REST with GraphQL',
      proposedByType: 'assistant',
      proposedById: 'claude'
    });

    expect(decision.status).toBe('proposed');
    expect(decision.approvedAt).toBeNull();

    // Verify audit log recorded it as llm_proposal
    const timeline = await eventService.getTimeline(projectId);
    const proposalEvent = timeline.events.find(e => e.eventType === 'decision_proposed');
    expect(proposalEvent).toBeDefined();
    expect(proposalEvent?.actorCategory).toBe('llm_proposal');
    expect(proposalEvent?.actorType).toBe('assistant');

    // Only user action can approve it
    const approved = await decisionService.updateDecisionStatus(decision.id, 'approved', 'User evaluated and accepted');
    expect(approved.status).toBe('approved');
    expect(approved.approvedAt).not.toBeNull();

    // Verify approval audit event
    const updatedTimeline = await eventService.getTimeline(projectId);
    const approvalEvent = updatedTimeline.events.find(e => e.eventType === 'decision_approved');
    expect(approvalEvent).toBeDefined();
    expect(approvalEvent?.actorCategory).toBe('approved_decision');
    expect(approvalEvent?.actorType).toBe('user');
  });

  it('preserves disputed status and prevents assistant claims from overwriting confirmed facts', async () => {
    // 1. User records a confirmed fact
    const userFact = await factService.createFact({
      projectId,
      factType: 'constraint',
      content: 'Database must run locally without external cloud services',
      sourceType: 'user'
    });
    expect(userFact.status).toBe('confirmed');

    // 2. Assistant makes a conflicting claim
    const assistantFact = await factService.createFact({
      projectId,
      factType: 'constraint',
      content: 'We should use AWS RDS Aurora for database storage',
      sourceType: 'assistant',
      sourceId: 'chatgpt'
    });

    // Assistant claim must NEVER default to confirmed
    expect(assistantFact.status).toBe('disputed');

    // Verify timeline tracks LLM claim
    const timeline = await eventService.getTimeline(projectId);
    const claimEvent = timeline.events.find(e => e.summary.includes('AWS RDS'));
    expect(claimEvent?.actorCategory).toBe('llm_claim');

    // Original confirmed fact remains intact
    const allFacts = await factService.getFacts(projectId);
    const original = allFacts.find(f => f.id === userFact.id);
    expect(original?.status).toBe('confirmed');
  });

  it('requires explicit user verification before marking tasks completed', async () => {
    const task = await taskService.createTask({
      projectId,
      title: 'Implement SQLite Connection',
      priority: 'high'
    });

    expect(task.status).toBe('backlog');
    expect(task.completedAt).toBeNull();

    // User explicitly completes and verifies
    const completed = await taskService.updateTask(task.id, {
      status: 'completed'
    });

    expect(completed.status).toBe('completed');
    expect(completed.completedAt).not.toBeNull();

    const timeline = await eventService.getTimeline(projectId);
    const taskEvent = timeline.events.find(e => e.eventType === 'task_status_changed');
    expect(taskEvent?.actorCategory).toBe('verified_external_outcome');
  });

  it('keeps superseded decisions traceable in historical records', async () => {
    const d1 = await decisionService.proposeDecision({
      projectId,
      title: 'Use XML Config',
      description: 'Store settings in XML'
    });
    await decisionService.updateDecisionStatus(d1.id, 'approved');

    const d2 = await decisionService.proposeDecision({
      projectId,
      title: 'Use JSON Config',
      description: 'Replace XML with JSON for settings',
      supersedesDecisionId: d1.id
    });
    await decisionService.updateDecisionStatus(d2.id, 'approved');

    // d1 should now be marked superseded but still exists in database
    const allDecisions = await decisionService.getDecisions(projectId);
    const oldDec = allDecisions.find(d => d.id === d1.id);
    const newDec = allDecisions.find(d => d.id === d2.id);

    expect(oldDec?.status).toBe('superseded');
    expect(newDec?.status).toBe('approved');
    expect(newDec?.supersedesDecisionId).toBe(d1.id);
  });
});
