import { describe, it, expect, vi } from 'vitest';
import { TaskService } from '../src/main/services/taskService';
import { sanitizeDbError } from '../src/main/db/connection';

describe('Phase 2 Security & SQL Injection Protections', () => {
  it('safely handles malicious SQL injection strings in task titles via parameterization', async () => {
    const maliciousInput = "Test Task'; DROP TABLE tasks; SELECT * FROM users WHERE '1'='1";

    let capturedSql = '';
    let capturedParams: any[] = [];

    const mockDb: any = {
      query: vi.fn(),
      withTransaction: vi.fn().mockImplementation(async (cb) => {
        const client = {
          query: vi.fn().mockImplementation((sql: string, params: any[]) => {
            capturedSql = sql;
            capturedParams = params;
            return Promise.resolve({
              rows: [
                {
                  id: 'task-inj-1',
                  project_id: 'proj-1',
                  title: maliciousInput,
                  description: 'Safe description',
                  status: 'ready',
                  priority: 'medium',
                  assigned_assistant_id: null,
                  created_by: 'user',
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                  started_at: null,
                  completed_at: null,
                  due_at: null
                }
              ]
            });
          })
        };
        return cb(client);
      })
    };

    const mockEventService: any = {
      recordEvent: vi.fn().mockResolvedValue({ id: 'evt-1' })
    };

    const taskService = new TaskService(mockDb, mockEventService);

    const created = await taskService.createTask({
      projectId: 'proj-1',
      title: maliciousInput,
      description: 'Safe description'
    });

    // Verify the query used parameters $1, $2, etc., not raw interpolation
    expect(capturedSql).toContain('$1');
    expect(capturedSql).toContain('$2');
    expect(capturedSql).not.toContain("DROP TABLE tasks");
    // Verify malicious string is strictly within parameters array
    expect(capturedParams).toContain(maliciousInput);
    expect(created.title).toBe(maliciousInput);
  });

  it('guarantees connection credentials and passwords are never exposed in error traces', () => {
    const leakError = new Error(
      'connection to server at "127.0.0.1", port 5432 failed: password="super_secret_pg_pass" user="postgres"'
    );
    const sanitized = sanitizeDbError(leakError);

    expect(sanitized).not.toContain('super_secret_pg_pass');
    expect(sanitized).toContain('PostgreSQL Connection Error:');
  });

  it('verifies preload bridge does not expose raw query or pool methods to renderer', async () => {
    // Read the preload source code to statically verify that no query() or raw pool access is bridged
    const fs = await import('fs');
    const path = await import('path');
    const preloadPath = path.resolve(__dirname, '../src/preload/index.ts');
    const content = fs.readFileSync(preloadPath, 'utf8');

    expect(content).not.toContain('executeSql');
    expect(content).not.toContain('rawQuery');
    expect(content).not.toContain('db.query');
    expect(content).not.toContain('postgres.connect');
    expect(content).toContain('contextBridge.exposeInMainWorld');
  });
});
