import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { AgentExecutionService } from '../src/main/services/agentExecutionService';
import { ToolRegistryService } from '../src/main/services/toolRegistryService';
import { EventService } from '../src/main/services/eventService';
import { RetrievalService } from '../src/main/services/retrievalService';
import { EvaluationMetricsService } from '../src/main/services/evaluationMetricsService';

describe('Phase 4: Agent Execution Engine & State Machine', () => {
  let db: SqliteDatabase;
  let eventService: EventService;
  let toolService: ToolRegistryService;
  let retrievalService: RetrievalService;
  let evalService: EvaluationMetricsService;
  let execService: AgentExecutionService;

  const testProjectId = 'proj-agent-test';

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();

    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    eventService = new EventService(db);
    toolService = new ToolRegistryService(db, eventService);
    retrievalService = new RetrievalService(db);
    evalService = new EvaluationMetricsService(db);
    execService = new AgentExecutionService(db, toolService, eventService, retrievalService, evalService);

    // Create a mock project
    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES ($1, 'Test Agent Project', $2, $2);
    `, [testProjectId, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  it('creates and configures an execution agent with explicit permission profile', async () => {
    const agent = await execService.createAgent({
      projectId: testProjectId,
      name: 'Research Specialist',
      description: 'Gathers context and validates requirements',
      roleType: 'research',
      assignedProvider: 'claude',
      roleInstructions: 'Analyze requirements strictly according to project facts.',
      permissionLevel: 1,
      allowedTools: ['fs_read_file', 'db_query_decisions'],
      maxExecutionSteps: 5,
      timeoutSeconds: 60
    });

    expect(agent.id).toBeDefined();
    expect(agent.name).toBe('Research Specialist');
    expect(agent.permissionLevel).toBe(1);
    expect(agent.allowedTools).toEqual(['fs_read_file', 'db_query_decisions']);
    expect(agent.maxExecutionSteps).toBe(5);
    expect(agent.enabled).toBe(true);
  });

  it('rejects an execution plan that requests unauthorized tools or exceeds agent permissions', async () => {
    const agent = await execService.createAgent({
      projectId: testProjectId,
      name: 'Restricted Reader',
      roleType: 'research',
      assignedProvider: 'chatgpt',
      roleInstructions: 'Read only.',
      permissionLevel: 1, // Read-only
      allowedTools: ['fs_read_file']
    });

    // Propose a plan with Level 3 tool (fs_edit_file)
    await expect(execService.startAgentExecution({
      projectId: testProjectId,
      agentId: agent.id,
      objective: 'Attempt unauthorized modification',
      customPlan: {
        objective: 'Attempt unauthorized modification',
        steps: [
          {
            index: 0,
            title: 'Unauthorized edit',
            description: 'Try to edit file with Level 1 permission',
            requiredTool: 'fs_edit_file' // Requires Level 3!
          }
        ]
      }
    })).rejects.toThrow(/Plan Rejected: Step "Unauthorized edit" requires tool "fs_edit_file" at Level 3/);
  });

  it('rejects an execution plan that requests permanently blocked Level 4 tools', async () => {
    const agent = await execService.createAgent({
      projectId: testProjectId,
      name: 'Shell Agent Attempt',
      roleType: 'coding',
      assignedProvider: 'deepseek',
      roleInstructions: 'Try shell execution',
      permissionLevel: 3,
      allowedTools: ['admin_execute_shell']
    });

    await expect(execService.startAgentExecution({
      projectId: testProjectId,
      agentId: agent.id,
      objective: 'Run shell command',
      customPlan: {
        objective: 'Run shell command',
        steps: [
          {
            index: 0,
            title: 'Execute arbitrary shell',
            description: 'Attempt shell tool',
            requiredTool: 'admin_execute_shell' // Level 4 restricted!
          }
        ]
      }
    })).rejects.toThrow(/Plan Rejected: Step "Execute arbitrary shell" requests restricted Level 4 tool/);
  });

  it('enforces maximum execution steps limit', async () => {
    const agent = await execService.createAgent({
      projectId: testProjectId,
      name: 'Low Step Agent',
      roleType: 'planning',
      assignedProvider: 'gemini',
      roleInstructions: 'Quick plan',
      permissionLevel: 1,
      maxExecutionSteps: 2
    });

    await expect(execService.startAgentExecution({
      projectId: testProjectId,
      agentId: agent.id,
      objective: 'Too many steps',
      customPlan: {
        objective: 'Too many steps',
        steps: [
          { index: 0, title: 'Step 1', description: '' },
          { index: 1, title: 'Step 2', description: '' },
          { index: 2, title: 'Step 3', description: '' }
        ]
      }
    })).rejects.toThrow(/Plan Rejected: Steps count \(3\) exceeds configured maximum steps \(2\)/);
  });

  it('executes bounded state machine transitions and advances steps sequentially', async () => {
    const agent = await execService.createAgent({
      projectId: testProjectId,
      name: 'Step Runner',
      roleType: 'testing',
      assignedProvider: 'chatgpt',
      roleInstructions: 'Run simple query steps',
      permissionLevel: 1,
      allowedTools: ['db_query_tasks']
    });

    const execution = await execService.startAgentExecution({
      projectId: testProjectId,
      agentId: agent.id,
      objective: 'Run two safe steps',
      customPlan: {
        objective: 'Run two safe steps',
        steps: [
          { index: 0, title: 'Query Tasks', description: 'Read tasks', requiredTool: 'db_query_tasks' },
          { index: 1, title: 'Finalize', description: 'Done' }
        ]
      }
    });

    expect(execution.status).toBe('running');
    expect(execution.currentStepIndex).toBe(0);

    // Execute step 0
    const step0Res = await execService.executeNextStep(execution.id);
    expect(step0Res.step.status).toBe('completed');
    expect(step0Res.execution.currentStepIndex).toBe(1);

    // Execute step 1 (Final step)
    const step1Res = await execService.executeNextStep(execution.id);
    expect(step1Res.execution.status).toBe('completed');
    expect(step1Res.execution.resultSummary).toBeDefined();
  });

  it('supports pause and resume of active execution without loss of progress', async () => {
    const agent = await execService.createAgent({
      projectId: testProjectId,
      name: 'Pausable Agent',
      roleType: 'coordinator',
      assignedProvider: 'claude',
      roleInstructions: 'Coordinate',
      permissionLevel: 1
    });

    const execution = await execService.startAgentExecution({
      projectId: testProjectId,
      agentId: agent.id,
      objective: 'Test pausing'
    });

    const paused = await execService.pauseExecution(execution.id);
    expect(paused.status).toBe('paused');
    expect(paused.pausedAt).toBeDefined();

    // Attempting to execute step while paused must fail
    await expect(execService.executeNextStep(execution.id)).rejects.toThrow(/Cannot execute step for execution in state "paused"/);

    // Resume execution
    const resumed = await execService.resumeExecution(execution.id);
    expect(resumed.status).toBe('running');
    expect(resumed.pausedAt).toBeNull();
  });

  it('enforces cancellation and halts execution', async () => {
    const agent = await execService.createAgent({
      projectId: testProjectId,
      name: 'Cancellable Agent',
      roleType: 'research',
      assignedProvider: 'chatgpt',
      roleInstructions: 'Research',
      permissionLevel: 1
    });

    const execution = await execService.startAgentExecution({
      projectId: testProjectId,
      agentId: agent.id,
      objective: 'Test cancellation'
    });

    const cancelled = await execService.cancelExecution(execution.id, 'User intervened');
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancellationReason).toBe('User intervened');
  });

  it('enforces global emergency stop across all running executions', async () => {
    const agent = await execService.createAgent({
      projectId: testProjectId,
      name: 'Emergency Target Agent',
      roleType: 'coding',
      assignedProvider: 'copilot',
      roleInstructions: 'Code',
      permissionLevel: 2
    });

    const exec1 = await execService.startAgentExecution({ projectId: testProjectId, agentId: agent.id, objective: 'Task 1' });
    const exec2 = await execService.startAgentExecution({ projectId: testProjectId, agentId: agent.id, objective: 'Task 2' });

    await execService.emergencyStopAll();

    expect(execService.getGlobalPaused()).toBe(true);

    const d1 = await execService.getAgentExecutionDetails(exec1.id);
    const d2 = await execService.getAgentExecutionDetails(exec2.id);

    expect(d1?.execution.status).toBe('cancelled');
    expect(d2?.execution.status).toBe('cancelled');
    expect(d1?.execution.cancellationReason).toContain('EMERGENCY GLOBAL STOP');

    // Starting new task while paused must be rejected
    await expect(execService.startAgentExecution({
      projectId: testProjectId,
      agentId: agent.id,
      objective: 'Blocked task'
    })).rejects.toThrow(/Global execution pause is currently active/);
  });
});
