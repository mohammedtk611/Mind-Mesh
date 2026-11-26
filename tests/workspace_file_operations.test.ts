import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { WorkspaceFileService } from '../src/main/services/workspaceFileService';
import { EventService } from '../src/main/services/eventService';

describe('Phase 4: Workspace & Controlled File Operations', () => {
  let db: SqliteDatabase;
  let eventService: EventService;
  let wsService: WorkspaceFileService;
  const testProjectId = 'proj-ws-test';
  const tempWorkspaceDir = path.resolve(process.cwd(), 'temp_test_workspace');

  beforeEach(async () => {
    // Setup clean test workspace directory
    if (!fs.existsSync(tempWorkspaceDir)) {
      fs.mkdirSync(tempWorkspaceDir, { recursive: true });
    }

    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();

    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    eventService = new EventService(db);
    wsService = new WorkspaceFileService(db, eventService);

    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES ($1, 'Workspace Test Project', $2, $2);
    `, [testProjectId, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
    // Clean up temporary workspace
    if (fs.existsSync(tempWorkspaceDir)) {
      fs.rmSync(tempWorkspaceDir, { recursive: true, force: true });
    }
  });

  it('authorizes a workspace directory with path existence validation', async () => {
    const ws = await wsService.addAuthorizedWorkspace({
      projectId: testProjectId,
      name: 'Main Source Workspace',
      workspacePath: tempWorkspaceDir,
      permissionLevel: 'readwrite'
    });

    expect(ws.id).toBeDefined();
    expect(ws.name).toBe('Main Source Workspace');
    expect(ws.permissionLevel).toBe('readwrite');
    expect(ws.workspacePath).toBe(tempWorkspaceDir);

    const list = await wsService.getAuthorizedWorkspaces(testProjectId);
    expect(list.length).toBe(1);
    expect(list[0].id).toBe(ws.id);
  });

  it('rejects nonexistent directories when adding authorized workspace', async () => {
    const invalidPath = path.resolve(process.cwd(), 'nonexistent_directory_12345');
    await expect(wsService.addAuthorizedWorkspace({
      projectId: testProjectId,
      name: 'Invalid WS',
      workspacePath: invalidPath,
      permissionLevel: 'readonly'
    })).rejects.toThrow(/Workspace path does not exist/);
  });

  it('safely reads files within authorized workspace and computes SHA-256 hash', async () => {
    const ws = await wsService.addAuthorizedWorkspace({
      projectId: testProjectId,
      name: 'Read WS',
      workspacePath: tempWorkspaceDir,
      permissionLevel: 'readonly'
    });

    const testFile = path.join(tempWorkspaceDir, 'example.txt');
    fs.writeFileSync(testFile, 'Hello MindMesh Controlled Execution!', 'utf8');

    const readRes = await wsService.readFile(ws.id, 'example.txt');
    expect(readRes.content).toBe('Hello MindMesh Controlled Execution!');
    expect(readRes.hash).toBeDefined();
    expect(readRes.hash.length).toBe(64); // SHA-256 is 64 hex characters
  });

  it('strictly rejects path traversal attempts escaping the workspace root', async () => {
    const ws = await wsService.addAuthorizedWorkspace({
      projectId: testProjectId,
      name: 'Strict WS',
      workspacePath: tempWorkspaceDir,
      permissionLevel: 'readonly'
    });

    await expect(wsService.readFile(ws.id, '../../package.json')).rejects.toThrow(
      /Security Exception: Directory traversal attempt detected/
    );
  });

  it('generates a clean unified diff preview before modifying files', async () => {
    const ws = await wsService.addAuthorizedWorkspace({
      projectId: testProjectId,
      name: 'Diff WS',
      workspacePath: tempWorkspaceDir,
      permissionLevel: 'readwrite'
    });

    const targetFile = path.join(tempWorkspaceDir, 'config.json');
    fs.writeFileSync(targetFile, '{\n  "version": "1.0.0"\n}\n', 'utf8');

    const preview = await wsService.getFileDiffPreview({
      workspaceId: ws.id,
      filePath: 'config.json',
      proposedContent: '{\n  "version": "1.1.0"\n}\n',
      operation: 'modify',
      reason: 'Bump version'
    });

    expect(preview.filePath).toBe('config.json');
    expect(preview.diffPatch).toContain('-  "version": "1.0.0"');
    expect(preview.diffPatch).toContain('+  "version": "1.1.0"');
    expect(preview.requiresApproval).toBe(true);
  });

  it('applies file modifications atomically and supports verified rollback', async () => {
    const ws = await wsService.addAuthorizedWorkspace({
      projectId: testProjectId,
      name: 'Rollback WS',
      workspacePath: tempWorkspaceDir,
      permissionLevel: 'readwrite'
    });

    const targetPath = path.join(tempWorkspaceDir, 'document.txt');
    const initialContent = 'Original Version 1.0 Content';
    fs.writeFileSync(targetPath, initialContent, 'utf8');

    // Apply modification
    const change = await wsService.applyFileChange({
      workspaceId: ws.id,
      filePath: 'document.txt',
      proposedContent: 'Modified Version 2.0 Content',
      operation: 'modify',
      reason: 'Updating document specification'
    });

    expect(change.id).toBeDefined();
    expect(fs.readFileSync(targetPath, 'utf8')).toBe('Modified Version 2.0 Content');

    // Verify change is logged in history
    const history = await wsService.getFileChangeHistory(testProjectId);
    expect(history.length).toBe(1);
    expect(history[0].rollbackStatus).toBe('available');

    // Perform Rollback
    const rollbackRes = await wsService.rollbackFileChange(change.id);
    expect(rollbackRes.success).toBe(true);

    // Verify file content is restored to initial content
    expect(fs.readFileSync(targetPath, 'utf8')).toBe(initialContent);

    // Verify rollback status is updated
    const updatedHistory = await wsService.getFileChangeHistory(testProjectId);
    expect(updatedHistory[0].rollbackStatus).toBe('rolled_back');
  });

  it('rejects file creation or modification on read-only workspaces', async () => {
    const ws = await wsService.addAuthorizedWorkspace({
      projectId: testProjectId,
      name: 'Protected WS',
      workspacePath: tempWorkspaceDir,
      permissionLevel: 'readonly'
    });

    await expect(wsService.applyFileChange({
      workspaceId: ws.id,
      filePath: 'newfile.txt',
      proposedContent: 'Should fail',
      operation: 'create',
      reason: 'Unauthorized create'
    })).rejects.toThrow(/Permission Denied: Workspace "Protected WS" is configured as read-only/);
  });
});
