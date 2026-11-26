import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { ToolRegistryService } from '../src/main/services/toolRegistryService';
import { EventService } from '../src/main/services/eventService';
import { redactSensitiveData, isPathSafe } from '../src/shared/security';

describe('Phase 4: Tool Security & Permission Enforcement', () => {
  let db: SqliteDatabase;
  let eventService: EventService;
  let toolService: ToolRegistryService;
  const testProjectId = 'proj-tool-sec-test';

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();

    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    eventService = new EventService(db);
    toolService = new ToolRegistryService(db, eventService);

    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES ($1, 'Test Tool Project', $2, $2);
    `, [testProjectId, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  it('permanently blocks Level 4 restricted operations from being invoked by agents', async () => {
    const res = await toolService.invokeTool({
      projectId: testProjectId,
      toolId: 'admin_execute_shell',
      input: { command: 'dir' },
      agentPermissionLevel: 3 // Even a Level 3 agent must be blocked!
    });

    expect(res.success).toBe(false);
    expect(res.error).toContain('Security Policy Violation: Tool "admin_execute_shell" requires Level 4 restricted access and is permanently blocked for AI agents');

    // Verify rejection is recorded in SQLite audit table
    const invocations = await toolService.getToolInvocations(testProjectId);
    expect(invocations.length).toBe(1);
    expect(invocations[0].status).toBe('rejected');
    expect(invocations[0].toolId).toBe('admin_execute_shell');
  });

  it('rejects invocation when agent permission level is lower than required tool level', async () => {
    const res = await toolService.invokeTool({
      projectId: testProjectId,
      toolId: 'fs_edit_file', // Requires Level 3
      input: { filePath: 'README.md', proposedContent: 'hacked' },
      agentPermissionLevel: 1 // Agent is only Level 1 Read-only
    });

    expect(res.success).toBe(false);
    expect(res.error).toContain('Permission Denied: Agent permission level (1) is insufficient for tool "fs_edit_file" (requires Level 3)');
  });

  it('rejects invocation when tool is not present in agent allowed tools whitelist', async () => {
    const res = await toolService.invokeTool({
      projectId: testProjectId,
      toolId: 'propose_task',
      input: { title: 'New Task' },
      agentPermissionLevel: 2,
      allowedTools: ['fs_create_file'] // propose_task is NOT in whitelist!
    });

    expect(res.success).toBe(false);
    expect(res.error).toContain('Permission Denied: Tool "propose_task" is not in the agent\'s explicit allowed tools list');
  });

  it('validates input schema and rejects missing required arguments', async () => {
    const res = await toolService.invokeTool({
      projectId: testProjectId,
      toolId: 'fs_create_file', // Requires filePath and content
      input: { filePath: 'test.txt' }, // Missing 'content'
      agentPermissionLevel: 2,
      allowedTools: ['fs_create_file']
    });

    expect(res.success).toBe(false);
    expect(res.error).toContain('Missing required field: "content"');
  });

  it('redacts sensitive API keys, bearer tokens, and credentials from logs', () => {
    const sampleInput = 'Connecting with sk-proj-1234567890abcdef1234567890 and Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9 and password="SuperSecretPassword123"';
    const redacted = redactSensitiveData(sampleInput);

    expect(redacted).not.toContain('sk-proj-1234567890abcdef1234567890');
    expect(redacted).toContain('sk-***REDACTED***');
    expect(redacted).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(redacted).toContain('Bearer ***REDACTED***');
    expect(redacted).not.toContain('SuperSecretPassword123');
    expect(redacted).toContain('password="***REDACTED***"');
  });

  it('detects and rejects path traversal attempts in file paths', () => {
    expect(isPathSafe('docs/notes.md')).toBe(true);
    expect(isPathSafe('src/components/App.tsx')).toBe(true);

    // Path traversal attacks
    expect(isPathSafe('../../../Windows/System32/cmd.exe')).toBe(false);
    expect(isPathSafe('src/../../etc/passwd')).toBe(false);
    expect(isPathSafe('C:\\Windows\\System32')).toBe(false);
    expect(isPathSafe('\\\\network-share\\file')).toBe(false);
    expect(isPathSafe('notes.md\0.exe')).toBe(false);
  });
});
