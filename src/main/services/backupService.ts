import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { SqliteDatabase } from '../db/sqliteConnection';
import { BackupItem, BackupStatus } from '../../shared/types';
import { DocumentationService } from './documentationService';
import { EventService } from './eventService';

export class BackupService {
  private db: SqliteDatabase;
  private backupDir: string;
  private docService: DocumentationService | null = null;
  private eventService: EventService | null = null;
  private retentionLimit: number = 10;
  private autoBackupIntervalHours: number = 24;
  private autoBackupTimer: NodeJS.Timeout | null = null;

  constructor(
    db?: SqliteDatabase,
    customBackupDir?: string,
    docService?: DocumentationService,
    eventService?: EventService
  ) {
    this.db = db || SqliteDatabase.getInstance();
    this.docService = docService || null;
    this.eventService = eventService || null;

    if (customBackupDir) {
      this.backupDir = customBackupDir;
    } else {
      try {
        const userData = app?.getPath ? app.getPath('userData') : process.cwd();
        this.backupDir = path.join(userData, 'backups');
      } catch {
        this.backupDir = path.join(process.cwd(), 'backups');
      }
    }

    if (!fs.existsSync(this.backupDir)) {
      fs.mkdirSync(this.backupDir, { recursive: true });
    }
  }

  public getBackupDir(): string {
    return this.backupDir;
  }

  /**
   * Creates an atomic, SQLite-safe snapshot backup file
   */
  public async createBackup(label: string = 'manual'): Promise<BackupItem> {
    await this.db.initialize();

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const sanitizedLabel = label.replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `backup_${timestamp}_${sanitizedLabel}.sqlite`;
    const targetPath = path.join(this.backupDir, filename);

    // Export raw SQLite binary buffer directly from in-memory engine
    const binaryData = this.db.exportDatabase();
    const tmpPath = `${targetPath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(binaryData));
    fs.renameSync(tmpPath, targetPath);

    const stats = fs.statSync(targetPath);
    const item: BackupItem = {
      id: filename,
      filename,
      filePath: targetPath,
      createdAt: new Date().toISOString(),
      sizeBytes: stats.size,
      label
    };

    console.log(`[BackupService] Successfully created backup "${filename}" (${stats.size} bytes)`);

    // Record audit event if event service available
    if (this.eventService) {
      try {
        const defaultProjRes = await this.db.query<{ id: string }>('SELECT id FROM projects LIMIT 1;');
        if (defaultProjRes.rows.length > 0) {
          await this.eventService.recordEvent({
            projectId: defaultProjRes.rows[0].id,
            eventType: 'backup_created',
            actorType: 'system',
            actorCategory: 'application_action',
            summary: `Created local database backup: ${filename}`,
            details: { filename, sizeBytes: stats.size, label }
          });
        }
      } catch (_) {}
    }

    // Apply retention policy cleanup
    await this.enforceRetention();

    return item;
  }

  /**
   * Lists all existing valid backup snapshots
   */
  public async listBackups(): Promise<BackupItem[]> {
    if (!fs.existsSync(this.backupDir)) return [];

    const files = fs.readdirSync(this.backupDir);
    const backups: BackupItem[] = [];

    for (const file of files) {
      if (file.endsWith('.sqlite')) {
        const fullPath = path.join(this.backupDir, file);
        try {
          const stats = fs.statSync(fullPath);
          backups.push({
            id: file,
            filename: file,
            filePath: fullPath,
            createdAt: stats.mtime.toISOString(),
            sizeBytes: stats.size
          });
        } catch (_) {}
      }
    }

    // Sort newest first
    return backups.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  /**
   * Validates a backup file integrity (verifies SQLite header magic bytes)
   */
  public async validateBackup(backupPath: string): Promise<boolean> {
    if (!fs.existsSync(backupPath)) return false;
    try {
      const buffer = Buffer.alloc(16);
      const fd = fs.openSync(backupPath, 'r');
      fs.readSync(fd, buffer, 0, 16, 0);
      fs.closeSync(fd);

      // Standard SQLite file header magic string
      const header = buffer.toString('utf8', 0, 15);
      return header === 'SQLite format 3';
    } catch {
      return false;
    }
  }

  /**
   * Safely restores a backup with pre-restore safety snapshot and documentation reconciliation
   */
  public async restoreBackup(backupPath: string): Promise<{ success: boolean; message: string }> {
    // 1. Validate chosen backup
    const isValid = await this.validateBackup(backupPath);
    if (!isValid) {
      throw new Error(`Invalid or corrupted backup file: ${backupPath}`);
    }

    // 2. Create safety snapshot of current state before replacing
    try {
      console.log('[BackupService] Creating pre-restore safety snapshot...');
      await this.createBackup('pre_restore_safety');
    } catch (err: any) {
      console.warn('[BackupService] Could not create pre-restore snapshot:', err.message);
    }

    // 3. Close active database and write new binary file
    const activeDbPath = this.db.getDatabasePath();
    await this.db.close();

    try {
      fs.copyFileSync(backupPath, activeDbPath);
    } catch (err: any) {
      throw new Error(`Failed to replace active database file: ${err.message}`);
    }

    // 4. Reopen and validate restored database
    await this.db.initialize();
    const health = await this.db.checkHealth();
    if (!health.connected) {
      throw new Error(`Restored database failed health check: ${health.error}`);
    }

    // 5. Reconcile living documentation from restored database
    if (this.docService) {
      try {
        console.log('[BackupService] Reconciling living documentation from restored database...');
        await this.docService.generateDocumentationFile();
      } catch (docErr: any) {
        console.warn('[BackupService] Documentation reconciliation warning:', docErr.message);
      }
    }

    // 6. Record restore audit event
    if (this.eventService) {
      try {
        const defaultProjRes = await this.db.query<{ id: string }>('SELECT id FROM projects LIMIT 1;');
        if (defaultProjRes.rows.length > 0) {
          await this.eventService.recordEvent({
            projectId: defaultProjRes.rows[0].id,
            eventType: 'backup_restored',
            actorType: 'system',
            actorCategory: 'completed_application_action',
            summary: `Restored database from snapshot: ${path.basename(backupPath)}`,
            details: { sourceBackup: backupPath, restoredAt: new Date().toISOString() }
          });
        }
      } catch (_) {}
    }

    return {
      success: true,
      message: `Database successfully restored from ${path.basename(backupPath)}.`
    };
  }

  /**
   * Enforces retention policy by removing oldest backups exceeding retentionLimit
   */
  private async enforceRetention(): Promise<void> {
    const backups = await this.listBackups();
    if (backups.length > this.retentionLimit) {
      const toRemove = backups.slice(this.retentionLimit);
      for (const item of toRemove) {
        try {
          fs.unlinkSync(item.filePath);
          console.log(`[BackupService] Pruned old backup beyond retention limit: ${item.filename}`);
        } catch (_) {}
      }
    }
  }

  public async getStatus(): Promise<BackupStatus> {
    const list = await this.listBackups();
    return {
      backupDirectory: this.backupDir,
      totalBackups: list.length,
      lastBackupAt: list.length > 0 ? list[0].createdAt : null,
      autoBackupIntervalHours: this.autoBackupIntervalHours,
      retentionCount: this.retentionLimit
    };
  }
}
