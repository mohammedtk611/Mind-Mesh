import { SqliteDatabase } from '../db/sqliteConnection';
import { EventService } from './eventService';
import { ToolRegistryService } from './toolRegistryService';
import { RetrievalService } from './retrievalService';
import { EvaluationMetricsService } from './evaluationMetricsService';
import {
  Agent,
  AgentExecution,
  AgentExecutionStep,
  AgentExecutionStatus,
  AgentExecutionPlan,
  ApprovalRequest,
  PermissionLevel,
  AgentRoleType
} from '../../shared/types';

export class AgentExecutionService {
  private db: SqliteDatabase;
  private eventService?: EventService;
  private toolRegistryService: ToolRegistryService;
  private retrievalService?: RetrievalService;
  private evalService?: EvaluationMetricsService;
  private isGlobalPaused: boolean = false;

  constructor(
    db?: SqliteDatabase,
    toolRegistryService?: ToolRegistryService,
    eventService?: EventService,
    retrievalService?: RetrievalService,
    evalService?: EvaluationMetricsService
  ) {
    this.db = db || SqliteDatabase.getInstance();
    this.toolRegistryService = toolRegistryService || new ToolRegistryService(this.db, eventService);
    this.eventService = eventService;
    this.retrievalService = retrievalService;
    this.evalService = evalService;
  }

  public setGlobalPaused(paused: boolean): void {
    this.isGlobalPaused = paused;
  }

  public getGlobalPaused(): boolean {
    return this.isGlobalPaused;
  }

  // ==========================================
  // Agent Management (CRUD)
  // ==========================================

  public async getAgents(projectId: string): Promise<Agent[]> {
    await this.db.initialize();
    const res = await this.db.query<any>(
      'SELECT * FROM agents WHERE project_id = $1 ORDER BY created_at ASC;',
      [projectId]
    );

    return res.rows.map(r => ({
      id: r.id,
      projectId: r.project_id,
      name: r.name,
      description: r.description,
      roleType: r.role_type as AgentRoleType,
      assignedProvider: r.assigned_provider,
      assignedAssistantId: r.assigned_assistant_id,
      roleInstructions: r.role_instructions,
      permissionLevel: r.permission_level as PermissionLevel,
      allowedCapabilities: JSON.parse(r.allowed_capabilities || '[]'),
      allowedTools: JSON.parse(r.allowed_tools || '[]'),
      maxExecutionSteps: r.max_execution_steps,
      timeoutSeconds: r.timeout_seconds,
      retryPolicy: JSON.parse(r.retry_policy || '{"maxRetries": 3, "backoffMs": 1000}'),
      requiredApprovalConditions: JSON.parse(r.required_approval_conditions || '["file_modify", "file_delete", "code_execute", "git_commit"]'),
      outputRequirements: JSON.parse(r.output_requirements || '{}'),
      enabled: Boolean(r.enabled),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  public async createAgent(data: {
    projectId: string;
    name: string;
    description?: string;
    roleType: AgentRoleType;
    assignedProvider: Agent['assignedProvider'];
    assignedAssistantId?: string | null;
    roleInstructions: string;
    permissionLevel: PermissionLevel;
    allowedCapabilities?: string[];
    allowedTools?: string[];
    maxExecutionSteps?: number;
    timeoutSeconds?: number;
    requiredApprovalConditions?: string[];
  }): Promise<Agent> {
    await this.db.initialize();
    const id = `agent-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    const allowedCaps = JSON.stringify(data.allowedCapabilities || ['read_context', 'propose_plan']);
    const allowedTools = JSON.stringify(data.allowedTools || ['fs_read_file', 'fs_search_files', 'db_query_tasks', 'db_query_decisions']);
    const approvalConds = JSON.stringify(data.requiredApprovalConditions || ['file_modify', 'file_delete', 'code_execute', 'git_commit']);

    await this.db.query(`
      INSERT INTO agents (
        id, project_id, name, description, role_type, assigned_provider, assigned_assistant_id,
        role_instructions, permission_level, allowed_capabilities, allowed_tools,
        max_execution_steps, timeout_seconds, retry_policy, required_approval_conditions,
        output_requirements, enabled, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, '{"maxRetries": 3, "backoffMs": 1000}', $14, '{}', 1, $15, $16);
    `, [
      id,
      data.projectId,
      data.name,
      data.description || '',
      data.roleType,
      data.assignedProvider,
      data.assignedAssistantId || null,
      data.roleInstructions,
      data.permissionLevel,
      allowedCaps,
      allowedTools,
      data.maxExecutionSteps || 10,
      data.timeoutSeconds || 180,
      approvalConds,
      now,
      now
    ]);

    if (this.eventService) {
      await this.eventService.recordEvent({
        projectId: data.projectId,
        eventType: 'agent_created',
        actorType: 'user',
        summary: `Created agent "${data.name}" (${data.roleType}, Level ${data.permissionLevel})`,
        details: { agentId: id, roleType: data.roleType, permissionLevel: data.permissionLevel },
        verificationStatus: 'verified'
      });
    }

    return {
      id,
      projectId: data.projectId,
      name: data.name,
      description: data.description || '',
      roleType: data.roleType,
      assignedProvider: data.assignedProvider,
      assignedAssistantId: data.assignedAssistantId,
      roleInstructions: data.roleInstructions,
      permissionLevel: data.permissionLevel,
      allowedCapabilities: JSON.parse(allowedCaps),
      allowedTools: JSON.parse(allowedTools),
      maxExecutionSteps: data.maxExecutionSteps || 10,
      timeoutSeconds: data.timeoutSeconds || 180,
      retryPolicy: { maxRetries: 3, backoffMs: 1000 },
      requiredApprovalConditions: JSON.parse(approvalConds),
      outputRequirements: {},
      enabled: true,
      createdAt: now,
      updatedAt: now
    };
  }

  public getSpecialistAgentTemplates(): Array<Partial<Agent> & { roleType: AgentRoleType }> {
    return [
      {
        name: 'Code Reviewer',
        description: 'Level 1 read-only reviewer inspecting code changes, checking architectural compliance, and identifying vulnerabilities.',
        roleType: 'code_reviewer',
        assignedProvider: 'claude',
        permissionLevel: 1,
        allowedCapabilities: ['read_context', 'code_inspection', 'evidence_based_review'],
        allowedTools: ['fs_read_file', 'fs_list_files', 'workspace_search_text', 'git_status', 'generate_doc_summary'],
        roleInstructions: 'Inspect proposed code changes and compare them against approved architectural constraints in project_facts and decisions. Identify violations, security vulnerabilities, missing tests, and unsupported assumptions. Formulate structured, evidence-based review findings referencing exact files and line ranges. You are strictly read-only and cannot edit files or commit changes.',
        maxExecutionSteps: 10,
        timeoutSeconds: 300,
        requiredApprovalConditions: ['file_modify', 'file_delete', 'code_execute', 'git_commit']
      },
      {
        name: 'QA Automation Engineer',
        description: 'Level 2 reversible local test engineer creating regression test suites and executing verified test runners.',
        roleType: 'qa_engineer',
        assignedProvider: 'deepseek',
        permissionLevel: 2,
        allowedCapabilities: ['read_context', 'create_tests', 'run_tests'],
        allowedTools: ['fs_read_file', 'fs_list_files', 'fs_create_file', 'workspace_search_text', 'project_run_tests'],
        roleInstructions: 'Inspect existing test suites, identify coverage gaps, formulate regression test cases, create test files strictly in authorized test directories (tests/), execute the configured test runner, and capture actual process exit codes and standard error output. You cannot modify production source files or claim tests passed without captured process exit code 0.',
        maxExecutionSteps: 15,
        timeoutSeconds: 300,
        requiredApprovalConditions: ['file_modify', 'file_delete', 'code_execute', 'git_commit']
      },
      {
        name: 'Security & Dependency Auditor',
        description: 'Level 1 read-only auditor inspecting manifests for vulnerabilities, scanning for credential leaks, and verifying Electron boundaries.',
        roleType: 'security_auditor',
        assignedProvider: 'chatgpt',
        permissionLevel: 1,
        allowedCapabilities: ['read_context', 'credential_scanning', 'security_audit'],
        allowedTools: ['fs_read_file', 'fs_list_files', 'workspace_search_text', 'git_status', 'generate_doc_summary'],
        roleInstructions: 'Inspect dependency manifests (package.json, lockfiles) for suspicious packages, scan project files for hardcoded secrets or API key patterns, and review Electron IPC boundaries. Redact any potential credentials in reports and formulate evidence-based findings classified by confidence. You are strictly read-only.',
        maxExecutionSteps: 10,
        timeoutSeconds: 300,
        requiredApprovalConditions: ['file_modify', 'file_delete', 'code_execute', 'git_commit']
      },
      {
        name: 'Release Coordinator',
        description: 'Level 3 coordinator managing release notes, git staging, and requesting human-in-the-loop approvals for commits.',
        roleType: 'release_coordinator',
        assignedProvider: 'gemini',
        permissionLevel: 3,
        allowedCapabilities: ['read_context', 'git_operations', 'release_management'],
        allowedTools: ['git_status', 'git_diff', 'prepare_release_notes', 'git_stage_changes', 'git_commit_changes'],
        roleInstructions: 'Inspect staged changes, formulate release changelogs, verify test verification records, stage modified files, prepare clear commit messages, and request explicit user approval before executing any Git commit. Commits are strictly bound to verified human approval tokens and change-set hashes. Remote push is prohibited.',
        maxExecutionSteps: 12,
        timeoutSeconds: 300,
        requiredApprovalConditions: ['git_commit']
      }
    ];
  }

  public async createSpecialistAgent(
    projectId: string,
    roleType: 'code_reviewer' | 'qa_engineer' | 'security_auditor' | 'release_coordinator',
    customName?: string
  ): Promise<Agent> {
    const templates = this.getSpecialistAgentTemplates();
    const template = templates.find(t => t.roleType === roleType);
    if (!template) {
      throw new Error(`Specialist role template "${roleType}" not found.`);
    }

    return await this.createAgent({
      projectId,
      name: customName || template.name!,
      description: template.description || '',
      roleType,
      assignedProvider: template.assignedProvider || 'chatgpt',
      roleInstructions: template.roleInstructions!,
      permissionLevel: template.permissionLevel!,
      allowedCapabilities: template.allowedCapabilities,
      allowedTools: template.allowedTools,
      maxExecutionSteps: template.maxExecutionSteps,
      timeoutSeconds: template.timeoutSeconds,
      requiredApprovalConditions: template.requiredApprovalConditions
    });
  }

  public async getAgentById(agentId: string): Promise<Agent> {
    await this.db.initialize();
    const res = await this.db.query<any>('SELECT * FROM agents WHERE id = $1;', [agentId]);
    if (res.rows.length === 0) {
      throw new Error(`Agent "${agentId}" not found`);
    }
    const r = res.rows[0];
    return {
      id: r.id,
      projectId: r.project_id,
      name: r.name,
      description: r.description,
      roleType: r.role_type as AgentRoleType,
      assignedProvider: r.assigned_provider,
      assignedAssistantId: r.assigned_assistant_id,
      roleInstructions: r.role_instructions,
      permissionLevel: r.permission_level as PermissionLevel,
      allowedCapabilities: JSON.parse(r.allowed_capabilities || '[]'),
      allowedTools: JSON.parse(r.allowed_tools || '[]'),
      maxExecutionSteps: r.max_execution_steps,
      timeoutSeconds: r.timeout_seconds,
      retryPolicy: JSON.parse(r.retry_policy || '{"maxRetries": 3, "backoffMs": 1000}'),
      requiredApprovalConditions: JSON.parse(r.required_approval_conditions || '["file_modify", "file_delete", "code_execute", "git_commit"]'),
      outputRequirements: JSON.parse(r.output_requirements || '{}'),
      enabled: Boolean(r.enabled),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  public async updateAgent(agentId: string, updates: Partial<Agent>): Promise<Agent> {
    await this.db.initialize();
    const current = await this.getAgentById(agentId);

    const name = updates.name ?? current.name;
    const desc = updates.description ?? current.description;
    const instructions = updates.roleInstructions ?? current.roleInstructions;
    const perm = updates.permissionLevel ?? current.permissionLevel;
    const maxSteps = updates.maxExecutionSteps ?? current.maxExecutionSteps;
    const timeout = updates.timeoutSeconds ?? current.timeoutSeconds;
    const enabled = updates.enabled !== undefined ? (updates.enabled ? 1 : 0) : (current.enabled ? 1 : 0);
    const tools = updates.allowedTools ? JSON.stringify(updates.allowedTools) : JSON.stringify(current.allowedTools);
    const now = new Date().toISOString();

    await this.db.query(`
      UPDATE agents
      SET name = $1, description = $2, role_instructions = $3, permission_level = $4,
          max_execution_steps = $5, timeout_seconds = $6, enabled = $7, allowed_tools = $8,
          updated_at = $9
      WHERE id = $10;
    `, [name, desc, instructions, perm, maxSteps, timeout, enabled, tools, now, agentId]);

    return this.getAgentById(agentId);
  }

  public async deleteAgent(agentId: string): Promise<boolean> {
    await this.db.initialize();
    await this.db.query('DELETE FROM agents WHERE id = $1;', [agentId]);
    return true;
  }

  // ==========================================
  // Execution Lifecycle & State Machine
  // ==========================================

  private validateStateTransition(current: AgentExecutionStatus, next: AgentExecutionStatus): void {
    const validTransitions: Record<AgentExecutionStatus, AgentExecutionStatus[]> = {
      created: ['ready', 'cancelled'],
      ready: ['running', 'cancelled'],
      running: ['waiting_for_tool', 'waiting_for_user', 'waiting_for_review', 'paused', 'completed', 'failed', 'cancelled', 'expired'],
      waiting_for_tool: ['running', 'failed', 'cancelled'],
      waiting_for_user: ['running', 'cancelled'],
      waiting_for_review: ['completed', 'running', 'failed', 'cancelled'],
      paused: ['running', 'cancelled'],
      completed: [],
      failed: [],
      cancelled: [],
      expired: []
    };

    const allowed = validTransitions[current] || [];
    if (!allowed.includes(next)) {
      throw new Error(`Invalid execution state transition from "${current}" to "${next}".`);
    }
  }

  public async getAgentExecutions(projectId: string, taskId?: string): Promise<AgentExecution[]> {
    await this.db.initialize();
    let query = 'SELECT e.*, a.name as agent_name FROM agent_executions e JOIN agents a ON e.agent_id = a.id WHERE e.project_id = $1';
    const params: any[] = [projectId];

    if (taskId) {
      query += ' AND e.task_id = $2';
      params.push(taskId);
    }
    query += ' ORDER BY e.created_at DESC LIMIT 50;';

    const res = await this.db.query<any>(query, params);
    return res.rows.map(r => ({
      id: r.id,
      projectId: r.project_id,
      agentId: r.agent_id,
      agentName: r.agent_name,
      taskId: r.task_id,
      workflowRunId: r.workflow_run_id,
      parentExecutionId: r.parent_execution_id,
      status: r.status as AgentExecutionStatus,
      currentStepIndex: r.current_step_index,
      maxSteps: r.max_steps,
      plan: JSON.parse(r.plan || '{}'),
      contextPackage: JSON.parse(r.context_package || '{}'),
      startedAt: r.started_at,
      completedAt: r.completed_at,
      pausedAt: r.paused_at,
      cancellationReason: r.cancellation_reason,
      errorMessage: r.error_message,
      resultSummary: r.result_summary,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  public async getAgentExecutionDetails(executionId: string): Promise<{
    execution: AgentExecution;
    steps: AgentExecutionStep[];
    toolInvocations: any[];
    approvals: ApprovalRequest[];
  } | null> {
    await this.db.initialize();
    const execRes = await this.db.query<any>(
      'SELECT e.*, a.name as agent_name FROM agent_executions e JOIN agents a ON e.agent_id = a.id WHERE e.id = $1;',
      [executionId]
    );
    if (execRes.rows.length === 0) return null;
    const r = execRes.rows[0];

    const execution: AgentExecution = {
      id: r.id,
      projectId: r.project_id,
      agentId: r.agent_id,
      agentName: r.agent_name,
      taskId: r.task_id,
      workflowRunId: r.workflow_run_id,
      parentExecutionId: r.parent_execution_id,
      status: r.status as AgentExecutionStatus,
      currentStepIndex: r.current_step_index,
      maxSteps: r.max_steps,
      plan: JSON.parse(r.plan || '{}'),
      contextPackage: JSON.parse(r.context_package || '{}'),
      startedAt: r.started_at,
      completedAt: r.completed_at,
      pausedAt: r.paused_at,
      cancellationReason: r.cancellation_reason,
      errorMessage: r.error_message,
      resultSummary: r.result_summary,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };

    const stepsRes = await this.db.query<any>(
      'SELECT * FROM agent_execution_steps WHERE execution_id = $1 ORDER BY step_index ASC;',
      [executionId]
    );
    const steps: AgentExecutionStep[] = stepsRes.rows.map(s => ({
      id: s.id,
      executionId: s.execution_id,
      stepIndex: s.step_index,
      title: s.title,
      description: s.description,
      status: s.status,
      toolId: s.tool_id,
      toolInput: JSON.parse(s.tool_input || '{}'),
      toolOutput: s.tool_output,
      attemptCount: s.attempt_count,
      maxAttempts: s.max_attempts,
      approvalStatus: s.approval_status,
      approvalId: s.approval_id,
      verificationStatus: s.verification_status,
      errorMessage: s.error_message,
      startedAt: s.started_at,
      completedAt: s.completed_at,
      createdAt: s.created_at
    }));

    const toolsRes = await this.db.query<any>(
      'SELECT * FROM tool_invocations WHERE execution_id = $1 ORDER BY created_at ASC;',
      [executionId]
    );

    const apprRes = await this.db.query<any>(
      'SELECT * FROM approval_requests WHERE execution_id = $1 ORDER BY requested_at ASC;',
      [executionId]
    );
    const approvals: ApprovalRequest[] = apprRes.rows.map(a => ({
      id: a.id,
      projectId: a.project_id,
      executionId: a.execution_id,
      stepId: a.step_id,
      requestType: a.request_type,
      description: a.description,
      payload: JSON.parse(a.payload || '{}'),
      status: a.status,
      requestedAt: a.requested_at,
      decidedAt: a.decided_at,
      decidedBy: a.decided_by,
      notes: a.notes
    }));

    return { execution, steps, toolInvocations: toolsRes.rows, approvals };
  }

  /**
   * Starts a bounded execution of a task with an agent.
   * Compiles context, validates the proposed plan against agent permissions, and creates steps.
   */
  public async startAgentExecution(data: {
    projectId: string;
    agentId: string;
    taskId?: string;
    objective: string;
    customPlan?: AgentExecutionPlan;
  }): Promise<AgentExecution> {
    if (this.isGlobalPaused) {
      throw new Error('Execution Blocked: Global execution pause is currently active.');
    }

    await this.db.initialize();
    const agent = await this.getAgentById(data.agentId);
    if (!agent.enabled) {
      throw new Error(`Agent "${agent.name}" is currently disabled.`);
    }

    // 1. Compile project context
    let contextPkg: Record<string, any> = {};
    if (this.retrievalService) {
      contextPkg = await this.retrievalService.retrieveContext(data.projectId, data.taskId, 2000);
    }

    // 2. Formulate or validate plan
    const defaultSteps = [
      {
        index: 0,
        title: 'Inspect Project Context & Requirements',
        description: 'Review project facts, decisions, and constraints relevant to the task.',
        requiredTool: 'db_query_decisions'
      },
      {
        index: 1,
        title: 'Inspect Target Files or Tasks',
        description: 'Inspect workspace files or tasks to prepare the output.',
        requiredTool: 'fs_search_files'
      },
      {
        index: 2,
        title: agent.permissionLevel >= 2 ? 'Generate Verified Deliverable' : 'Compile Context Summary',
        description: agent.permissionLevel >= 2 ? 'Create the deliverable artifact or response for human review.' : 'Compile read-only summary for human review.',
        requiredTool: (agent.permissionLevel >= 2 && (!agent.allowedTools || agent.allowedTools.length === 0 || agent.allowedTools.includes('fs_create_file'))) ? 'fs_create_file' : undefined
      }
    ];

    const plan: AgentExecutionPlan = data.customPlan || {
      objective: data.objective,
      steps: defaultSteps,
      completionCriteria: 'Deliverable produced, reviewed, and recorded.'
    };

    // 3. Plan Validation: Check tool permissions, levels, whitelists, and role restrictions
    for (const step of plan.steps) {
      if (step.requiredTool) {
        const tool = this.toolRegistryService.getTool(step.requiredTool);
        if (tool) {
          if (tool.requiredPermissionLevel === 4) {
            throw new Error(`Plan Rejected: Step "${step.title}" requests restricted Level 4 tool "${step.requiredTool}".`);
          }
          if (agent.permissionLevel < tool.requiredPermissionLevel) {
            throw new Error(`Plan Rejected: Step "${step.title}" requires tool "${step.requiredTool}" at Level ${tool.requiredPermissionLevel}, which exceeds agent permission level (${agent.permissionLevel}).`);
          }
        }

        // Whitelist check
        if (agent.allowedTools && agent.allowedTools.length > 0 && !agent.allowedTools.includes(step.requiredTool)) {
          throw new Error(`Plan Rejected: Step "${step.title}" requests tool "${step.requiredTool}" which is not in agent allowed tools whitelist.`);
        }

        // Role-specific constraints
        if (agent.roleType === 'code_reviewer' && ['fs_create_file', 'fs_edit_file', 'fs_delete_file', 'git_commit_changes'].includes(step.requiredTool)) {
          throw new Error(`Plan Rejected: Code Reviewer agent is strictly read-only and cannot execute file modification or commit tool "${step.requiredTool}".`);
        }
        if (agent.roleType === 'security_auditor' && ['fs_create_file', 'fs_edit_file', 'fs_delete_file', 'git_commit_changes', 'project_run_tests'].includes(step.requiredTool)) {
          throw new Error(`Plan Rejected: Security Auditor agent is strictly read-only and cannot execute file modification or execution tool "${step.requiredTool}".`);
        }
        if (agent.roleType === 'qa_engineer' && ['fs_edit_file', 'fs_delete_file', 'git_commit_changes'].includes(step.requiredTool)) {
          throw new Error(`Plan Rejected: QA Engineer agent cannot modify production code files or commit changes via tool "${step.requiredTool}".`);
        }
      }
    }

    if (plan.steps.length > agent.maxExecutionSteps) {
      throw new Error(`Plan Rejected: Steps count (${plan.steps.length}) exceeds configured maximum steps (${agent.maxExecutionSteps}).`);
    }

    const executionId = `exec-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    // 4. Create Agent Execution record in SQLite
    await this.db.query(`
      INSERT INTO agent_executions (
        id, project_id, agent_id, task_id, status, current_step_index,
        max_steps, plan, context_package, started_at, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, 'running', 0, $5, $6, $7, $8, $8, $8);
    `, [
      executionId,
      data.projectId,
      agent.id,
      data.taskId || null,
      agent.maxExecutionSteps,
      JSON.stringify(plan),
      JSON.stringify(contextPkg),
      now
    ]);

    // 5. Create initial execution steps
    for (let i = 0; i < plan.steps.length; i++) {
      const stepPlan = plan.steps[i];
      const stepId = `step-${executionId}-${i}`;
      await this.db.query(`
        INSERT INTO agent_execution_steps (
          id, execution_id, step_index, title, description, status,
          tool_id, tool_input, attempt_count, max_attempts, approval_status,
          verification_status, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, '{}', 0, 3, 'none', 'unverified', $8);
      `, [
        stepId,
        executionId,
        i,
        stepPlan.title,
        stepPlan.description,
        i === 0 ? 'running' : 'pending',
        stepPlan.requiredTool || null,
        now
      ]);
    }

    if (this.eventService) {
      await this.eventService.recordEvent({
        projectId: data.projectId,
        eventType: 'agent_execution_started',
        actorType: 'assistant',
        actorId: agent.id,
        taskId: data.taskId,
        summary: `Agent "${agent.name}" started execution for: ${data.objective}`,
        details: { executionId, stepCount: plan.steps.length },
        verificationStatus: 'unverified'
      });
    }

    return {
      id: executionId,
      projectId: data.projectId,
      agentId: agent.id,
      agentName: agent.name,
      taskId: data.taskId,
      status: 'running',
      currentStepIndex: 0,
      maxSteps: agent.maxExecutionSteps,
      plan,
      contextPackage: contextPkg,
      startedAt: now,
      createdAt: now,
      updatedAt: now
    };
  }

  /**
   * Advances and executes the current step in a bounded execution.
   */
  public async executeNextStep(executionId: string): Promise<{ execution: AgentExecution; step: AgentExecutionStep }> {
    if (this.isGlobalPaused) {
      throw new Error('Execution Halted: Global execution pause is currently active.');
    }

    const details = await this.getAgentExecutionDetails(executionId);
    if (!details) {
      throw new Error(`Execution "${executionId}" not found`);
    }

    const exec = details.execution;
    if (exec.status !== 'running' && exec.status !== 'ready') {
      throw new Error(`Cannot execute step for execution in state "${exec.status}". Resume or restart first.`);
    }

    const currentStep = details.steps.find(s => s.stepIndex === exec.currentStepIndex);
    if (!currentStep) {
      // All steps completed!
      const now = new Date().toISOString();
      await this.db.query(`
        UPDATE agent_executions
        SET status = 'completed', completed_at = $1, result_summary = 'All planned steps executed and verified.', updated_at = $1
        WHERE id = $2;
      `, [now, executionId]);

      if (this.evalService) {
        await this.evalService.recordEvaluation({
          projectId: exec.projectId,
          executionId: exec.id,
          taskId: exec.taskId || undefined,
          completionType: 'application_executed',
          isVerified: true,
          durationMs: Date.now() - new Date(exec.startedAt || exec.createdAt).getTime(),
          stepsTaken: details.steps.length,
          toolFailures: 0,
          unsupportedClaimsCount: 0,
          evaluationNotes: 'Execution completed all steps without errors.'
        });
      }

      exec.status = 'completed';
      exec.completedAt = now;
      return { execution: exec, step: details.steps[details.steps.length - 1] };
    }

    // Step retry check
    if (currentStep.attemptCount >= currentStep.maxAttempts) {
      const now = new Date().toISOString();
      await this.db.query(`
        UPDATE agent_executions
        SET status = 'failed', error_message = 'Max step retry limit (3) exceeded', updated_at = $1
        WHERE id = $2;
      `, [now, executionId]);
      exec.status = 'failed';
      return { execution: exec, step: currentStep };
    }

    // Increment attempt count
    await this.db.query(
      'UPDATE agent_execution_steps SET attempt_count = attempt_count + 1, status = \'running\' WHERE id = $1;',
      [currentStep.id]
    );

    // If step requires a tool, execute tool via ToolRegistryService
    if (currentStep.toolId) {
      const agent = await this.getAgentById(exec.agentId);

      // Check if approval condition is triggered
      const requiresApproval = agent.requiredApprovalConditions.some(cond => currentStep.toolId?.includes(cond));
      if (requiresApproval && currentStep.approvalStatus !== 'approved') {
        // Create an approval request and wait for user
        const apprId = `appr-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        const nowIso = new Date().toISOString();

        await this.db.query(`
          INSERT INTO approval_requests (
            id, project_id, execution_id, step_id, request_type, description,
            payload, status, requested_at
          ) VALUES ($1, $2, $3, $4, 'high_risk_tool', $5, $6, 'pending', $7);
        `, [
          apprId,
          exec.projectId,
          exec.id,
          currentStep.id,
          `Execution step "${currentStep.title}" requires tool "${currentStep.toolId}".`,
          JSON.stringify({ toolId: currentStep.toolId, input: currentStep.toolInput }),
          nowIso
        ]);

        await this.db.query(
          'UPDATE agent_execution_steps SET status = \'waiting_for_approval\', approval_id = $1 WHERE id = $2;',
          [apprId, currentStep.id]
        );

        await this.db.query(
          'UPDATE agent_executions SET status = \'waiting_for_user\', updated_at = $1 WHERE id = $2;',
          [nowIso, executionId]
        );

        exec.status = 'waiting_for_user';
        currentStep.status = 'waiting_for_approval';
        return { execution: exec, step: currentStep };
      }

      // Execute tool
      const toolRes = await this.toolRegistryService.invokeTool({
        projectId: exec.projectId,
        toolId: currentStep.toolId,
        input: currentStep.toolInput,
        agentId: exec.agentId,
        agentPermissionLevel: agent.permissionLevel,
        allowedTools: agent.allowedTools,
        executionId: exec.id,
        stepId: currentStep.id
      });

      const now = new Date().toISOString();

      if (!toolRes.success) {
        await this.db.query(`
          UPDATE agent_execution_steps
          SET status = 'failed', error_message = $1, completed_at = $2
          WHERE id = $3;
        `, [toolRes.error, now, currentStep.id]);

        currentStep.status = 'failed';
        currentStep.errorMessage = toolRes.error;
        return { execution: exec, step: currentStep };
      }

      await this.db.query(`
        UPDATE agent_execution_steps
        SET status = 'completed', tool_output = $1, verification_status = 'verified', completed_at = $2
        WHERE id = $3;
      `, [JSON.stringify(toolRes.result || {}), now, currentStep.id]);

      currentStep.status = 'completed';
      currentStep.toolOutput = JSON.stringify(toolRes.result || {});
      currentStep.verificationStatus = 'verified';
    } else {
      const now = new Date().toISOString();
      await this.db.query(`
        UPDATE agent_execution_steps
        SET status = 'completed', verification_status = 'verified', completed_at = $1
        WHERE id = $2;
      `, [now, currentStep.id]);
      currentStep.status = 'completed';
      currentStep.verificationStatus = 'verified';
    }

    // Advance step index
    const nextIndex = exec.currentStepIndex + 1;
    const nowIso = new Date().toISOString();

    if (nextIndex >= exec.plan.steps.length) {
      await this.db.query(`
        UPDATE agent_executions
        SET status = 'completed', current_step_index = $1, completed_at = $2,
            result_summary = 'Task completed and verified across all execution steps.', updated_at = $2
        WHERE id = $3;
      `, [nextIndex, nowIso, executionId]);

      exec.status = 'completed';
      exec.currentStepIndex = nextIndex;
      exec.completedAt = nowIso;
    } else {
      await this.db.query(`
        UPDATE agent_executions
        SET current_step_index = $1, updated_at = $2
        WHERE id = $3;
      `, [nextIndex, nowIso, executionId]);
      exec.currentStepIndex = nextIndex;
    }

    return { execution: exec, step: currentStep };
  }

  public async pauseExecution(executionId: string): Promise<AgentExecution> {
    const details = await this.getAgentExecutionDetails(executionId);
    if (!details) throw new Error('Execution not found');
    this.validateStateTransition(details.execution.status, 'paused');

    const now = new Date().toISOString();
    await this.db.query(
      'UPDATE agent_executions SET status = \'paused\', paused_at = $1, updated_at = $1 WHERE id = $2;',
      [now, executionId]
    );
    details.execution.status = 'paused';
    details.execution.pausedAt = now;
    return details.execution;
  }

  public async resumeExecution(executionId: string): Promise<AgentExecution> {
    const details = await this.getAgentExecutionDetails(executionId);
    if (!details) throw new Error('Execution not found');
    this.validateStateTransition(details.execution.status, 'running');

    const now = new Date().toISOString();
    await this.db.query(
      'UPDATE agent_executions SET status = \'running\', paused_at = NULL, updated_at = $1 WHERE id = $2;',
      [now, executionId]
    );
    details.execution.status = 'running';
    details.execution.pausedAt = null;
    return details.execution;
  }

  public async cancelExecution(executionId: string, reason?: string): Promise<AgentExecution> {
    const details = await this.getAgentExecutionDetails(executionId);
    if (!details) throw new Error('Execution not found');
    this.validateStateTransition(details.execution.status, 'cancelled');

    const now = new Date().toISOString();
    await this.db.query(`
      UPDATE agent_executions
      SET status = 'cancelled', cancellation_reason = $1, completed_at = $2, updated_at = $2
      WHERE id = $3;
    `, [reason || 'Cancelled by user', now, executionId]);

    details.execution.status = 'cancelled';
    details.execution.cancellationReason = reason || 'Cancelled by user';
    return details.execution;
  }

  // ==========================================
  // Approvals & Gates
  // ==========================================

  public async getPendingApprovals(projectId: string): Promise<ApprovalRequest[]> {
    await this.db.initialize();
    const res = await this.db.query<any>(
      'SELECT * FROM approval_requests WHERE project_id = $1 AND status = \'pending\' ORDER BY requested_at ASC;',
      [projectId]
    );

    return res.rows.map(r => ({
      id: r.id,
      projectId: r.project_id,
      executionId: r.execution_id,
      stepId: r.step_id,
      requestType: r.request_type,
      description: r.description,
      payload: JSON.parse(r.payload || '{}'),
      status: r.status,
      requestedAt: r.requested_at,
      decidedAt: r.decided_at,
      decidedBy: r.decided_by,
      notes: r.notes
    }));
  }

  public async decideApproval(data: {
    approvalId: string;
    decision: 'approved' | 'rejected';
    notes?: string;
  }): Promise<ApprovalRequest> {
    await this.db.initialize();
    const now = new Date().toISOString();

    await this.db.query(`
      UPDATE approval_requests
      SET status = $1, decided_at = $2, decided_by = 'user', notes = $3
      WHERE id = $4;
    `, [data.decision, now, data.notes || null, data.approvalId]);

    const res = await this.db.query<any>('SELECT * FROM approval_requests WHERE id = $1;', [data.approvalId]);
    const r = res.rows[0];

    // Update corresponding step and execution status
    if (r.step_id) {
      await this.db.query(
        'UPDATE agent_execution_steps SET approval_status = $1 WHERE id = $2;',
        [data.decision, r.step_id]
      );
    }

    if (r.execution_id) {
      const nextExecStatus = data.decision === 'approved' ? 'running' : 'failed';
      await this.db.query(
        'UPDATE agent_executions SET status = $1, updated_at = $2 WHERE id = $3;',
        [nextExecStatus, now, r.execution_id]
      );
    }

    return {
      id: r.id,
      projectId: r.project_id,
      executionId: r.execution_id,
      stepId: r.step_id,
      requestType: r.request_type,
      description: r.description,
      payload: JSON.parse(r.payload || '{}'),
      status: data.decision,
      requestedAt: r.requested_at,
      decidedAt: now,
      decidedBy: 'user',
      notes: data.notes
    };
  }

  // ==========================================
  // Global Emergency Controls
  // ==========================================

  public async emergencyStopAll(): Promise<boolean> {
    this.isGlobalPaused = true;
    await this.db.initialize();
    const now = new Date().toISOString();
    await this.db.query(`
      UPDATE agent_executions
      SET status = 'cancelled', cancellation_reason = 'EMERGENCY GLOBAL STOP TRIGGERED', completed_at = $1, updated_at = $1
      WHERE status IN ('running', 'ready', 'waiting_for_tool', 'waiting_for_user', 'paused');
    `, [now]);
    return true;
  }
}
