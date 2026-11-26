import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { BackupService } from '../src/main/services/backupService';
import { ProjectService } from '../src/main/services/projectService';
import { TaskService } from '../src/main/services/taskService';
import fs from 'fs';
import path from 'path';

describe('Backup and Recovery Engine', () => {
  let db: SqliteDatabase;
  let backupService: BackupService;
  let projectService: ProjectService;
  let taskService: TaskService;
  const testDbPath = path.resolve(process.cwd(), 'test_active.sqlite');
  const testBackupDir = path.resolve(process.cwd(), 'test_backups');

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    if (fs.existsSync(testDbPath)) {
      try { fs.unlinkSync(testDbPath); } catch (_) {}
    }
    if (fs.existsSync(testBackupDir)) {
      try { fs.rmSync(testBackupDir, { recursive: true, force: true }); } catch (_) {}
    }
    fs.mkdirSync(testBackupDir, { recursive: true });

    db = SqliteDatabase.getInstance(testDbPath);
    await db.initialize();
    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    projectService = new ProjectService(db);
    taskService = new TaskService(db);
    backupService = new BackupService(db, testBackupDir);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
    if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
    if (fs.existsSync(testBackupDir)) fs.rmSync(testBackupDir, { recursive: true, force: true });
  });

  it('creates an atomic SQLite backup and validates integrity', async () => {
    const proj = await projectService.createProject({ name: 'Backup Test Project' });
    await taskService.createTask({ projectId: proj.id, title: 'Task to backup' });

    const backup = await backupService.createBackup('test_snapshot');
    expect(fs.existsSync(backup.filePath)).toBe(true);
    expect(backup.sizeBytes).toBeGreaterThan(0);

    const isValid = await backupService.validateBackup(backup.filePath);
    expect(isValid).toBe(true);

    const list = await backupService.listBackups();
    expect(list.length).toBe(1);
    expect(list[0].id).toBe(backup.id);
  });

  it('restores database safely while creating a pre-restore safety snapshot', async () => {
    const proj = await projectService.createProject({ name: 'State A' });
    await taskService.createTask({ projectId: proj.id, title: 'Task in State A' });

    // Create backup of State A
    const backupA = await backupService.createBackup('state_a');

    // Mutate state to State B
    await taskService.createTask({ projectId: proj.id, title: 'Task added in State B' });
    const tasksBeforeRestore = await taskService.getTasks(proj.id);
    expect(tasksBeforeRestore.length).toBe(2);

    // Restore to State A
    const restoreRes = await backupService.restoreBackup(backupA.filePath);
    expect(restoreRes.success).toBe(true);

    // Verify state reverted to State A (1 task)
    const tasksAfterRestore = await taskService.getTasks(proj.id);
    expect(tasksAfterRestore.length).toBe(1);
    expect(tasksAfterRestore[0].title).toBe('Task in State A');

    // Verify safety pre-restore backup was created
    const list = await backupService.listBackups();
    const safetyBackup = list.find(b => b.filename.includes('pre_restore_safety'));
    expect(safetyBackup).toBeDefined();
  });

  it('rejects invalid or corrupted backup files safely', async () => {
    const corruptFile = path.join(testBackupDir, 'corrupt.sqlite');
    fs.writeFileSync(corruptFile, 'not a sqlite database file at all');

    const isValid = await backupService.validateBackup(corruptFile);
    expect(isValid).toBe(false);

    await expect(backupService.restoreBackup(corruptFile)).rejects.toThrow('Invalid or corrupted backup file');
  });
});
