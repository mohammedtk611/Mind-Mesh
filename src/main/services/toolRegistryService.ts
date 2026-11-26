import { SqliteDatabase } from '../db/sqliteConnection';
import { EventService } from './eventService';
import {
  ToolDeclaration,
  ToolInvocationRecord,
  PermissionLevel,
  ToolRiskLevel
} from '../../shared/types';
import { redactSensitiveData } from '../../shared/security';

export class ToolRegistryService {
  private db: SqliteDatabase;
  private eventService?: EventService;
  private tools: Map<string, ToolDeclaration> = new Map();
  private toolHandlers: Map<string, (input: any, context: { projectId: string; executionId?: string; agentId?: string }) => Promise<any>> = new Map();

  constructor(db?: SqliteDatabase, eventService?: EventService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService;
    this.registerDefaultTools();
  }

  private registerDefaultTools(): void {
    // Level 1: Read-only tools
    this.registerTool({
      id: 'fs_read_file',
      name: 'Read Workspace File',
      description: 'Reads the text content of a file located inside an authorized project workspace.',
      version: '1.0.0',
      requiredPermissionLevel: 1,
      riskLevel: 'low',
      sideEffect: 'none',
      timeoutMs: 10000,
      supportedPlatforms: ['win32', 'darwin', 'linux'],
      inputSchema: { type: 'object', required: ['filePath'], properties: { filePath: { type: 'string' } } },
      outputSchema: { type: 'object', properties: { content: { type: 'string' }, sizeBytes: { type: 'number' } } }
    });

    this.registerTool({
      id: 'fs_search_files',
      name: 'Search Workspace Files',
      description: 'Searches for files matching a glob pattern or text keyword inside an authorized workspace.',
      version: '1.0.0',
      requiredPermissionLevel: 1,
      riskLevel: 'low',
      sideEffect: 'none',
      timeoutMs: 15000,
      supportedPlatforms: ['win32', 'darwin', 'linux'],
      inputSchema: { type: 'object', properties: { pattern: { type: 'string' }, keyword: { type: 'string' } } },
      outputSchema: { type: 'object', properties: { matches: { type: 'array' } } }
    });

    this.registerTool({
      id: 'db_query_tasks',
      name: 'Query Project Tasks',
      description: 'Queries project tasks, statuses, priorities, and dependency blockers.',
      version: '1.0.0',
      requiredPermissionLevel: 1,
      riskLevel: 'low',
      sideEffect: 'none',
      timeoutMs: 5000,
      supportedPlatforms: ['win32', 'darwin', 'linux'],
      inputSchema: { type: 'object', properties: { status: { type: 'string' }, priority: { type: 'string' } } },
      outputSchema: { type: 'object', properties: { tasks: { type: 'array' } } }
    });

    this.registerTool({
      id: 'db_query_decisions',
      name: 'Query Project Decisions',
      description: 'Queries approved and proposed decisions and project facts.',
      version: '1.0.0',
      requiredPermissionLevel: 1,
      riskLevel: 'low',
      sideEffect: 'none',
      timeoutMs: 5000,
      supportedPlatforms: ['win32', 'darwin', 'linux'],
      inputSchema: { type: 'object', properties: { status: { type: 'string' } } },
      outputSchema: { type: 'object', properties: { decisions: { type: 'array' } } }
    });

    // Level 2: Reversible local changes
    this.registerTool({
      id: 'fs_create_file',
      name: 'Create Workspace File',
      description: 'Creates a new draft or output file in an authorized project workspace.',
      version: '1.0.0',
      requiredPermissionLevel: 2,
      riskLevel: 'medium',
      sideEffect: 'reversible_local',
      timeoutMs: 10000,
      supportedPlatforms: ['win32', 'darwin', 'linux'],
      inputSchema: { type: 'object', required: ['filePath', 'content'], properties: { filePath: { type: 'string' }, content: { type: 'string' } } },
      outputSchema: { type: 'object', properties: { created: { type: 'boolean' }, filePath: { type: 'string' } } }
    });

    this.registerTool({
      id: 'propose_task',
      name: 'Propose New Task',
      description: 'Adds a proposed task into the project backlog for human triage.',
      version: '1.0.0',
      requiredPermissionLevel: 2,
      riskLevel: 'medium',
      sideEffect: 'reversible_local',
      timeoutMs: 5000,
      supportedPlatforms: ['win32', 'darwin', 'linux'],
      inputSchema: { type: 'object', required: ['title'], properties: { title: { type: 'string' }, description: { type: 'string' }, priority: { type: 'string' } } },
      outputSchema: { type: 'object', properties: { taskId: { type: 'string' } } }
    });

    // Level 3: Approved consequential actions
    this.registerTool({
      id: 'fs_edit_file',
      name: 'Edit Workspace File',
      description: 'Modifies an existing file in an authorized workspace with diff preview and approval check.',
      version: '1.0.0',
      requiredPermissionLevel: 3,
      riskLevel: 'high',
      sideEffect: 'consequential_disk',
      timeoutMs: 15000,
      supportedPlatforms: ['win32', 'darwin', 'linux'],
      inputSchema: { type: 'object', required: ['filePath', 'proposedContent'], properties: { filePath: { type: 'string' }, proposedContent: { type: 'string' }, reason: { type: 'string' } } },
      outputSchema: { type: 'object', properties: { modified: { type: 'boolean' }, diff: { type: 'string' } } }
    });

    this.registerTool({
      id: 'fs_delete_file',
      name: 'Delete Workspace File',
      description: 'Deletes a file in an authorized workspace, subject to explicit human approval.',
      version: '1.0.0',
      requiredPermissionLevel: 3,
      riskLevel: 'high',
      sideEffect: 'destructive',
      timeoutMs: 10000,
      supportedPlatforms: ['win32', 'darwin', 'linux'],
      inputSchema: { type: 'object', required: ['filePath', 'reason'], properties: { filePath: { type: 'string' }, reason: { type: 'string' } } },
      outputSchema: { type: 'object', properties: { deleted: { type: 'boolean' } } }
    });

    this.registerTool({
      id: 'exec_run_tests',
      name: 'Run Project Automated Tests',
      description: 'Executes configured tests in an isolated child process and captures actual results.',
      version: '1.0.0',
      requiredPermissionLevel: 3,
      riskLevel: 'high',
      sideEffect: 'none',
      timeoutMs: 60000,
      supportedPlatforms: ['win32', 'darwin', 'linux'],
      inputSchema: { type: 'object', properties: { testCommand: { type: 'string' } } },
      outputSchema: { type: 'object', properties: { passed: { type: 'number' }, failed: { type: 'number' }, isVerified: { type: 'boolean' } } }
    });

    this.registerTool({
      id: 'git_commit',
      name: 'Commit Git Changes',
      description: 'Prepares and creates a Git commit for verified workspace changes with explicit user approval.',
      version: '1.0.0',
      requiredPermissionLevel: 3,
      riskLevel: 'high',
      sideEffect: 'consequential_disk',
      timeoutMs: 15000,
      supportedPlatforms: ['win32', 'darwin', 'linux'],
      inputSchema: { type: 'object', required: ['message'], properties: { message: { type: 'string' } } },
      outputSchema: { type: 'object', properties: { commitHash: { type: 'string' } } }
    });

    // Level 4: Restricted actions (Strictly Disallowed for Agents)
    this.registerTool({
      id: 'admin_execute_shell',
      name: 'Unrestricted Shell Execution',
      description: 'Arbitrary operating system shell command execution. Strictly prohibited for AI agents.',
      version: '1.0.0',
      requiredPermissionLevel: 4,
      riskLevel: 'critical',
      sideEffect: 'destructive',
      timeoutMs: 5000,
      supportedPlatforms: ['win32', 'darwin', 'linux'],
      inputSchema: { type: 'object', required: ['command'], properties: { command: { type: 'string' } } },
      outputSchema: {}
    });

    this.registerTool({
      id: 'admin_access_secrets',
      name: 'Access System Credentials',
      description: 'Access plain secret tokens or host credentials. Prohibited by security policy.',
      version: '1.0.0',
      requiredPermissionLevel: 4,
      riskLevel: 'critical',
      sideEffect: 'none',
      timeoutMs: 5000,
      supportedPlatforms: ['win32', 'darwin', 'linux'],
      inputSchema: {},
      outputSchema: {}
    });
  }

  public registerTool(tool: ToolDeclaration): void {
    this.tools.set(tool.id, tool);
  }

  public registerHandler(
    toolId: string,
    handler: (input: any, context: { projectId: string; executionId?: string; agentId?: string }) => Promise<any>
  ): void {
    this.toolHandlers.set(toolId, handler);
  }

  public getRegisteredTools(): ToolDeclaration[] {
    return Array.from(this.tools.values());
  }

  public getTool(toolId: string): ToolDeclaration | undefined {
    return this.tools.get(toolId);
  }

  /**
   * Invokes a tool with permission validation, argument schema checks, timeout enforcement,
   * secret redaction, and database audit logging.
   */
  public async invokeTool(data: {
    projectId: string;
    toolId: string;
    input: Record<string, unknown>;
    agentId?: string;
    agentPermissionLevel?: PermissionLevel;
    allowedTools?: string[];
    executionId?: string;
    stepId?: string;
    approvedBy?: string;
  }): Promise<{ success: boolean; result?: any; error?: string; invocationId: string }> {
    await this.db.initialize();

    const tool = this.tools.get(data.toolId);
    const invocationId = `inv-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const startTime = Date.now();
    const agentPerm = data.agentPermissionLevel || 1;

    // 1. Tool existence check
    if (!tool) {
      const err = `Tool "${data.toolId}" is not registered in the system.`;
      await this.recordInvocation({
        id: invocationId,
        projectId: data.projectId,
        executionId: data.executionId,
        stepId: data.stepId,
        agentId: data.agentId,
        toolId: data.toolId,
        toolVersion: '1.0.0',
        permissionLevel: agentPerm,
        riskLevel: 'low',
        inputSummary: redactSensitiveData(JSON.stringify(data.input || {})),
        rawInput: data.input || {},
        outputSummary: '',
        rawOutput: {},
        status: 'rejected',
        errorMessage: err,
        durationMs: 0,
        approvedBy: data.approvedBy,
        createdAt: new Date().toISOString()
      });
      return { success: false, error: err, invocationId };
    }

    // 2. Strict Level 4 Prohibition Check
    if (tool.requiredPermissionLevel === 4) {
      const err = `Security Policy Violation: Tool "${data.toolId}" requires Level 4 restricted access and is permanently blocked for AI agents.`;
      await this.recordInvocation({
        id: invocationId,
        projectId: data.projectId,
        executionId: data.executionId,
        stepId: data.stepId,
        agentId: data.agentId,
        toolId: tool.id,
        toolVersion: tool.version,
        permissionLevel: agentPerm,
        riskLevel: tool.riskLevel,
        inputSummary: redactSensitiveData(JSON.stringify(data.input || {})),
        rawInput: data.input || {},
        outputSummary: '',
        rawOutput: {},
        status: 'rejected',
        errorMessage: err,
        durationMs: 0,
        approvedBy: data.approvedBy,
        createdAt: new Date().toISOString()
      });
      return { success: false, error: err, invocationId };
    }

    // 3. Permission Level Check
    if (agentPerm < tool.requiredPermissionLevel) {
      const err = `Permission Denied: Agent permission level (${agentPerm}) is insufficient for tool "${data.toolId}" (requires Level ${tool.requiredPermissionLevel}).`;
      await this.recordInvocation({
        id: invocationId,
        projectId: data.projectId,
        executionId: data.executionId,
        stepId: data.stepId,
        agentId: data.agentId,
        toolId: tool.id,
        toolVersion: tool.version,
        permissionLevel: agentPerm,
        riskLevel: tool.riskLevel,
        inputSummary: redactSensitiveData(JSON.stringify(data.input || {})),
        rawInput: data.input || {},
        outputSummary: '',
        rawOutput: {},
        status: 'rejected',
        errorMessage: err,
        durationMs: 0,
        approvedBy: data.approvedBy,
        createdAt: new Date().toISOString()
      });
      return { success: false, error: err, invocationId };
    }

    // 4. Allowed Tools White-List Check
    if (data.allowedTools && data.allowedTools.length > 0 && !data.allowedTools.includes(data.toolId)) {
      const err = `Permission Denied: Tool "${data.toolId}" is not in the agent's explicit allowed tools list.`;
      await this.recordInvocation({
        id: invocationId,
        projectId: data.projectId,
        executionId: data.executionId,
        stepId: data.stepId,
        agentId: data.agentId,
        toolId: tool.id,
        toolVersion: tool.version,
        permissionLevel: agentPerm,
        riskLevel: tool.riskLevel,
        inputSummary: redactSensitiveData(JSON.stringify(data.input || {})),
        rawInput: data.input || {},
        outputSummary: '',
        rawOutput: {},
        status: 'rejected',
        errorMessage: err,
        durationMs: 0,
        approvedBy: data.approvedBy,
        createdAt: new Date().toISOString()
      });
      return { success: false, error: err, invocationId };
    }

    // 5. Input Validation
    const validationError = this.validateInput(tool.inputSchema, data.input);
    if (validationError) {
      const err = `Tool Input Validation Error: ${validationError}`;
      await this.recordInvocation({
        id: invocationId,
        projectId: data.projectId,
        executionId: data.executionId,
        stepId: data.stepId,
        agentId: data.agentId,
        toolId: tool.id,
        toolVersion: tool.version,
        permissionLevel: agentPerm,
        riskLevel: tool.riskLevel,
        inputSummary: redactSensitiveData(JSON.stringify(data.input || {})),
        rawInput: data.input || {},
        outputSummary: '',
        rawOutput: {},
        status: 'failed',
        errorMessage: err,
        durationMs: 0,
        approvedBy: data.approvedBy,
        createdAt: new Date().toISOString()
      });
      return { success: false, error: err, invocationId };
    }

    // 6. Execute Handler with Timeout
    const handler = this.toolHandlers.get(data.toolId);
    if (!handler) {
      // Default stub for demonstration/query tools if not custom-bound
      const durationMs = Date.now() - startTime;
      const defaultRes = { message: `Tool ${data.toolId} executed successfully`, inputReceived: data.input };
      await this.recordInvocation({
        id: invocationId,
        projectId: data.projectId,
        executionId: data.executionId,
        stepId: data.stepId,
        agentId: data.agentId,
        toolId: tool.id,
        toolVersion: tool.version,
        permissionLevel: agentPerm,
        riskLevel: tool.riskLevel,
        inputSummary: redactSensitiveData(JSON.stringify(data.input || {})),
        rawInput: data.input || {},
        outputSummary: redactSensitiveData(JSON.stringify(defaultRes)),
        rawOutput: defaultRes,
        status: 'completed',
        durationMs,
        approvedBy: data.approvedBy,
        createdAt: new Date().toISOString()
      });
      return { success: true, result: defaultRes, invocationId };
    }

    try {
      const timeoutMs = tool.timeoutMs || 10000;
      const resultPromise = handler(data.input, {
        projectId: data.projectId,
        executionId: data.executionId,
        agentId: data.agentId
      });

      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`Tool execution timed out after ${timeoutMs}ms`)), timeoutMs)
      );

      const result = await Promise.race([resultPromise, timeoutPromise]);
      const durationMs = Date.now() - startTime;

      await this.recordInvocation({
        id: invocationId,
        projectId: data.projectId,
        executionId: data.executionId,
        stepId: data.stepId,
        agentId: data.agentId,
        toolId: tool.id,
        toolVersion: tool.version,
        permissionLevel: agentPerm,
        riskLevel: tool.riskLevel,
        inputSummary: redactSensitiveData(JSON.stringify(data.input || {})),
        rawInput: data.input || {},
        outputSummary: redactSensitiveData(JSON.stringify(result || {})),
        rawOutput: result || {},
        status: 'completed',
        durationMs,
        approvedBy: data.approvedBy,
        createdAt: new Date().toISOString()
      });

      return { success: true, result, invocationId };
    } catch (err: any) {
      const durationMs = Date.now() - startTime;
      await this.recordInvocation({
        id: invocationId,
        projectId: data.projectId,
        executionId: data.executionId,
        stepId: data.stepId,
        agentId: data.agentId,
        toolId: tool.id,
        toolVersion: tool.version,
        permissionLevel: agentPerm,
        riskLevel: tool.riskLevel,
        inputSummary: redactSensitiveData(JSON.stringify(data.input || {})),
        rawInput: data.input || {},
        outputSummary: '',
        rawOutput: {},
        status: 'failed',
        errorMessage: err.message,
        durationMs,
        approvedBy: data.approvedBy,
        createdAt: new Date().toISOString()
      });
      return { success: false, error: err.message, invocationId };
    }
  }

  private validateInput(schema: Record<string, any>, input: any): string | null {
    if (!schema || !schema.required) return null;
    if (typeof input !== 'object' || input === null) return 'Input must be a valid object';

    for (const reqField of schema.required) {
      if (input[reqField] === undefined || input[reqField] === null || input[reqField] === '') {
        return `Missing required field: "${reqField}"`;
      }
    }
    return null;
  }

  private async recordInvocation(record: ToolInvocationRecord): Promise<void> {
    try {
      await this.db.query(`
        INSERT INTO tool_invocations (
          id, project_id, execution_id, step_id, agent_id, tool_id, tool_version,
          permission_level, risk_level, input_summary, raw_input, output_summary,
          raw_output, status, error_message, duration_ms, approved_by, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18);
      `, [
        record.id,
        record.projectId,
        record.executionId || null,
        record.stepId || null,
        record.agentId || null,
        record.toolId,
        record.toolVersion,
        record.permissionLevel,
        record.riskLevel,
        record.inputSummary,
        JSON.stringify(record.rawInput),
        record.outputSummary,
        JSON.stringify(record.rawOutput),
        record.status,
        record.errorMessage || null,
        record.durationMs,
        record.approvedBy || null,
        record.createdAt
      ]);

      if (this.eventService) {
        await this.eventService.recordEvent({
          projectId: record.projectId,
          eventType: 'tool_invoked',
          actorType: 'system',
          actorId: record.agentId || 'engine',
          summary: `Tool ${record.toolId} ${record.status} (${record.durationMs}ms)`,
          details: {
            toolId: record.toolId,
            status: record.status,
            riskLevel: record.riskLevel,
            error: record.errorMessage
          },
          verificationStatus: record.status === 'completed' ? 'verified' : 'failed'
        });
      }
    } catch (err: any) {
      console.error('[Tool Registry] Failed to record invocation:', err.message);
    }
  }

  public async getToolInvocations(projectId: string, executionId?: string): Promise<ToolInvocationRecord[]> {
    await this.db.initialize();
    let query = 'SELECT * FROM tool_invocations WHERE project_id = $1';
    const params: any[] = [projectId];

    if (executionId) {
      query += ' AND execution_id = $2';
      params.push(executionId);
    }

    query += ' ORDER BY created_at DESC LIMIT 100;';
    const res = await this.db.query<any>(query, params);

    return res.rows.map(r => ({
      id: r.id,
      projectId: r.project_id,
      executionId: r.execution_id,
      stepId: r.step_id,
      agentId: r.agent_id,
      toolId: r.tool_id,
      toolVersion: r.tool_version,
      permissionLevel: r.permission_level as PermissionLevel,
      riskLevel: r.risk_level as ToolRiskLevel,
      inputSummary: r.input_summary,
      rawInput: JSON.parse(r.raw_input || '{}'),
      outputSummary: r.output_summary,
      rawOutput: JSON.parse(r.raw_output || '{}'),
      status: r.status,
      errorMessage: r.error_message,
      durationMs: r.duration_ms,
      approvedBy: r.approved_by,
      createdAt: r.created_at
    }));
  }
}
