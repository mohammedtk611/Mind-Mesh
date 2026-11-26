import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { AgentExecutionService } from '../src/main/services/agentExecutionService';
import { ToolRegistryService } from '../src/main/services/toolRegistryService';
import { WorkspaceFileService } from '../src/main/services/workspaceFileService';
import { CodeExecutionService } from '../src/main/services/codeExecutionService';
import { EventService } from '../src/main/services/eventService';
import { RetrievalService } from '../src/main/services/retrievalService';
import { EvaluationMetricsService } from '../src/main/services/evaluationMetricsService';

describe('Phase 4: Specialist Agents & Hardened Approvals', () => {
  let db: SqliteDatabase;
  let eventService: EventService;
  let toolService: ToolRegistryService;
  let wsService: WorkspaceFileService;
  let codeService: CodeExecutionService;
  let retrievalService: RetrievalService;
  let evalService: EvaluationMetricsService;
  let execService: AgentExecutionService;

  const testProjectId = 'proj-specialist-test';
  const tempWorkspaceDir = path.resolve(process.cwd(), 'temp_specialist_workspace');

  beforeEach(async () => {
    if (!fs.existsSync(tempWorkspaceDir)) {
      fs.mkdirSync(tempWorkspaceDir, { recursive: true });
    }

    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();

    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    eventService = new EventService(db);
    toolService = new ToolRegistryService(db, eventService);
    wsService = new WorkspaceFileService(db, eventService);
    codeService = new CodeExecutionService(wsService, db);
    retrievalService = new RetrievalService(db);
    evalService = new EvaluationMetricsService(db);
    execService = new AgentExecutionService(db, toolService, eventService, retrievalService, evalService);

    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES ($1, 'Specialist Test Project', $2, $2);
    `, [testProjectId, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
    if (fs.existsSync(tempWorkspaceDir)) {
      fs.rmSync(tempWorkspaceDir, { recursive: true, force: true });
    }
  });

  it('provides all 4 specialist agent templates with strict least-privilege configurations', () => {
    const templates = execService.getSpecialistAgentTemplates();
    expect(templates.length).toBe(4);

    const codeReviewer = templates.find(t => t.roleType === 'code_reviewer')!;
    expect(codeReviewer).toBeDefined();
    expect(codeReviewer.permissionLevel).toBe(1);
    expect(codeReviewer.allowedTools).toContain('fs_read_file');
    expect(codeReviewer.allowedTools).not.toContain('fs_create_file');
    expect(codeReviewer.allowedTools).not.toContain('git_commit_changes');

    const qaEngineer = templates.find(t => t.roleType === 'qa_engineer')!;
    expect(qaEngineer).toBeDefined();
    expect(qaEngineer.permissionLevel).toBe(2);
    expect(qaEngineer.allowedTools).toContain('project_run_tests');
    expect(qaEngineer.allowedTools).not.toContain('git_commit_changes');

    const secAuditor = templates.find(t => t.roleType === 'security_auditor')!;
    expect(secAuditor).toBeDefined();
    expect(secAuditor.permissionLevel).toBe(1);
    expect(secAuditor.allowedTools).not.toContain('project_run_tests');

    const releaseCoord = templates.find(t => t.roleType === 'release_coordinator')!;
    expect(releaseCoord).toBeDefined();
    expect(releaseCoord.permissionLevel).toBe(3);
    expect(releaseCoord.allowedTools).toContain('git_commit_changes');
  });

  it('deploys specialist agents into the project database successfully', async () => {
    const reviewer = await execService.createSpecialistAgent(testProjectId, 'code_reviewer', 'Audit Reviewer');
    expect(reviewer.id).toBeDefined();
    expect(reviewer.name).toBe('Audit Reviewer');
    expect(reviewer.roleType).toBe('code_reviewer');
    expect(reviewer.permissionLevel).toBe(1);

    const qa = await execService.createSpecialistAgent(testProjectId, 'qa_engineer');
    expect(qa.name).toBe('QA Automation Engineer');
    expect(qa.roleType).toBe('qa_engineer');
    expect(qa.permissionLevel).toBe(2);
  });

  it('strictly prevents Code Reviewer agent from executing file modifications or commits', async () => {
    const reviewer = await execService.createSpecialistAgent(testProjectId, 'code_reviewer');

    // Attempt to submit a plan with file creation
    const writePlan = {
      objective: 'Review and modify source files',
      steps: [
        {
          index: 0,
          title: 'Attempt unauthorized write',
          description: 'Attempt to write files without permission',
          requiredTool: 'fs_create_file'
        }
      ]
    };

    await expect(execService.startAgentExecution({
      projectId: testProjectId,
      agentId: reviewer.id,
      objective: 'Review code',
      customPlan: writePlan
    })).rejects.toThrow(/Plan Rejected/);
  });

  it('strictly prevents Security Auditor agent from running tests or creating files', async () => {
    const auditor = await execService.createSpecialistAgent(testProjectId, 'security_auditor');

    const testPlan = {
      objective: 'Audit and run test runner',
      steps: [
        {
          index: 0,
          title: 'Attempt unauthorized test execution',
          description: 'Attempt to run tests without permission',
          requiredTool: 'project_run_tests'
        }
      ]
    };

    await expect(execService.startAgentExecution({
      projectId: testProjectId,
      agentId: auditor.id,
      objective: 'Run test scan',
      customPlan: testPlan
    })).rejects.toThrow(/Plan Rejected/);
  });

  it('validates human approvals cryptographically before allowing Git commits', async () => {
    const now = new Date().toISOString();

    const ws = await wsService.addAuthorizedWorkspace({
      projectId: testProjectId,
      name: 'Specialist Workspace',
      workspacePath: tempWorkspaceDir,
      permissionLevel: 'readwrite'
    });

    // 1. Missing approval reference
    const resNoApproval = await codeService.commitGitChanges({
      workspaceId: ws.id,
      message: 'feat: new feature',
      approvalId: ''
    });
    expect(resNoApproval.success).toBe(false);
    expect(resNoApproval.error).toContain('Missing required explicit approval reference');

    // 2. Non-existent approval ID
    const resFakeApproval = await codeService.commitGitChanges({
      workspaceId: ws.id,
      message: 'feat: new feature',
      approvalId: 'approval-non-existent'
    });
    expect(resFakeApproval.success).toBe(false);
    expect(resFakeApproval.error).toContain('does not exist');

    // Insert prerequisite agent and execution to satisfy foreign keys
    await db.query(`
      INSERT INTO agents (id, project_id, name, created_at, updated_at)
      VALUES ('agent-rel-1', $1, 'Rel Agent', $2, $2);
    `, [testProjectId, now]);

    await db.query(`
      INSERT INTO agent_executions (id, project_id, agent_id, status, plan, created_at, updated_at)
      VALUES ('exec-rel-1', $1, 'agent-rel-1', 'running', '{}', $2, $2);
    `, [testProjectId, now]);

    // 3. Approval status is pending (not approved by user)
    await db.query(`
      INSERT INTO approval_requests (
        id, project_id, execution_id, request_type, description, status, requested_at
      ) VALUES ('appr-pending', $1, 'exec-rel-1', 'git_commit', 'Pending commit approval', 'pending', $2);
    `, [testProjectId, now]);

    const resPending = await codeService.commitGitChanges({
      workspaceId: ws.id,
      message: 'feat: new feature',
      approvalId: 'appr-pending'
    });
    expect(resPending.success).toBe(false);
    expect(resPending.error).toContain('is currently "pending", not approved');

    // 4. Approval lacks human authorizer attribution (decided_by is null)
    await db.query(`
      INSERT INTO approval_requests (
        id, project_id, execution_id, request_type, description, status, requested_at, decided_at
      ) VALUES ('appr-no-user', $1, 'exec-rel-1', 'git_commit', 'Unattributed approval', 'approved', $2, $2);
    `, [testProjectId, now]);

    const resNoUser = await codeService.commitGitChanges({
      workspaceId: ws.id,
      message: 'feat: new feature',
      approvalId: 'appr-no-user'
    });
    expect(resNoUser.success).toBe(false);
    expect(resNoUser.error).toContain('lacks verified human authorizer attribution');

    // 5. Staged content has materially changed since approval was granted
    const stagedHashAtApproval = crypto.createHash('sha256').update('diff --git a/foo b/foo\n+line1').digest('hex');
    await db.query(`
      INSERT INTO approval_requests (
        id, project_id, execution_id, request_type, description, payload, status, requested_at, decided_at, decided_by
      ) VALUES ('appr-hash-mismatch', $1, 'exec-rel-1', 'git_commit', 'Hash check approval', $2, 'approved', $3, $3, 'user-admin');
    `, [testProjectId, JSON.stringify({ stagedHash: stagedHashAtApproval, workspaceId: ws.id }), now]);

    const resHashMismatch = await codeService.commitGitChanges({
      workspaceId: ws.id,
      message: 'feat: new feature',
      approvalId: 'appr-hash-mismatch'
    });
    expect(resHashMismatch.success).toBe(false);
    expect(resHashMismatch.error).toContain('Staged content has materially changed since approval was granted');

    // 6. Approval has already been consumed
    await db.query(`
      INSERT INTO approval_requests (
        id, project_id, execution_id, request_type, description, payload, status, requested_at, decided_at, decided_by
      ) VALUES ('appr-consumed', $1, 'exec-rel-1', 'git_commit', 'Consumed approval', '{"consumed": true}', 'consumed', $2, $2, 'user-admin');
    `, [testProjectId, now]);

    const resConsumed = await codeService.commitGitChanges({
      workspaceId: ws.id,
      message: 'feat: new feature',
      approvalId: 'appr-consumed'
    });
    expect(resConsumed.success).toBe(false);
    expect(resConsumed.error).toContain('is currently "consumed", not approved');
  });
});
