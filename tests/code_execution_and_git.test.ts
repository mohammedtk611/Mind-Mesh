import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { WorkspaceFileService } from '../src/main/services/workspaceFileService';
import { CodeExecutionService } from '../src/main/services/codeExecutionService';
import { EventService } from '../src/main/services/eventService';

describe('Phase 4: Code Execution & Verification', () => {
  let db: SqliteDatabase;
  let wsService: WorkspaceFileService;
  let codeService: CodeExecutionService;
  const testProjectId = 'proj-code-test';
  const tempWorkspaceDir = path.resolve(process.cwd(), 'temp_code_workspace');

  beforeEach(async () => {
    if (!fs.existsSync(tempWorkspaceDir)) {
      fs.mkdirSync(tempWorkspaceDir, { recursive: true });
    }

    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();

    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    const eventService = new EventService(db);
    wsService = new WorkspaceFileService(db, eventService);
    codeService = new CodeExecutionService(wsService);

    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES ($1, 'Code Execution Project', $2, $2);
    `, [testProjectId, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
    if (fs.existsSync(tempWorkspaceDir)) {
      fs.rmSync(tempWorkspaceDir, { recursive: true, force: true });
    }
  });

  it('executes a safe bounded command with sanitized environment variables', async () => {
    const ws = await wsService.addAuthorizedWorkspace({
      projectId: testProjectId,
      name: 'Code WS',
      workspacePath: tempWorkspaceDir,
      permissionLevel: 'readwrite'
    });

    const isWin = process.platform === 'win32';
    const testCmd = isWin ? 'echo MindMesh Execution Engine' : 'echo "MindMesh Execution Engine"';

    const res = await codeService.executeRestrictedCommand({
      workspaceId: ws.id,
      command: testCmd
    });

    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain('MindMesh Execution Engine');
    expect(res.environmentSanitized).toBe(true);
    expect(res.timedOut).toBe(false);
  });

  it('captures nonzero exit codes and error output properly without crashing', async () => {
    const ws = await wsService.addAuthorizedWorkspace({
      projectId: testProjectId,
      name: 'Fail WS',
      workspacePath: tempWorkspaceDir,
      permissionLevel: 'readwrite'
    });

    const isWin = process.platform === 'win32';
    // Deliberate invalid command
    const res = await codeService.executeRestrictedCommand({
      workspaceId: ws.id,
      command: isWin ? 'cmd /c exit 42' : 'sh -c "exit 42"'
    });

    expect(res.exitCode).toBe(42);
    expect(res.timedOut).toBe(false);
  });

  it('enforces test verification truthfulness: only verified if actual exit code is 0', async () => {
    const ws = await wsService.addAuthorizedWorkspace({
      projectId: testProjectId,
      name: 'Test Runner WS',
      workspacePath: tempWorkspaceDir,
      permissionLevel: 'readwrite'
    });

    // 1. Successful test command simulation
    const isWin = process.platform === 'win32';
    const successTest = await codeService.runProjectTests({
      workspaceId: ws.id,
      testCommand: isWin ? 'echo Tests 5 passed, 0 failed' : 'echo "Tests 5 passed, 0 failed"'
    });

    expect(successTest.isVerified).toBe(true);
    expect(successTest.passed).toBe(5);
    expect(successTest.failed).toBe(0);

    // 2. Failing test simulation
    const failingTest = await codeService.runProjectTests({
      workspaceId: ws.id,
      testCommand: isWin ? 'cmd /c "echo Tests 3 passed, 2 failed & exit 1"' : 'sh -c "echo Tests 3 passed, 2 failed; exit 1"'
    });

    expect(failingTest.isVerified).toBe(false);
    expect(failingTest.exitCode).not.toBe(0);
    expect(failingTest.failed).toBe(2);
  });

  it('rejects Git commits that lack an explicit human approval ID', async () => {
    const ws = await wsService.addAuthorizedWorkspace({
      projectId: testProjectId,
      name: 'Git WS',
      workspacePath: tempWorkspaceDir,
      permissionLevel: 'readwrite'
    });

    const res = await codeService.commitGitChanges({
      workspaceId: ws.id,
      message: 'Unapproved commit attempt',
      approvalId: '' // Missing approval ID!
    });

    expect(res.success).toBe(false);
    expect(res.error).toContain('Commit rejected: Missing required explicit approval reference');
  });
});
