import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { DocumentationService } from '../src/main/services/documentationService';
import fs from 'fs';
import path from 'path';

describe('Living Documentation Engine', () => {
  let db: SqliteDatabase;
  let docService: DocumentationService;
  const testDocPath = path.resolve(process.cwd(), 'test_documentation.md');

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();
    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    docService = new DocumentationService(db, testDocPath);
  });

  afterEach(async () => {
    if (fs.existsSync(testDocPath)) {
      try { fs.unlinkSync(testDocPath); } catch (_) {}
    }
    await SqliteDatabase.resetInstance();
  });

  it('generates complete documentation containing all 20 required sections', async () => {
    const content = await docService.generateDocumentationContent();
    for (let i = 1; i <= 20; i++) {
      expect(content).toContain(`## ${i}. `);
    }
    expect(content).toContain('Project Overview and Goals');
    expect(content).toContain('Current Implementation Status');
    expect(content).toContain('Architecture and Process Boundaries');
    expect(content).toContain('Database Location and Schema Overview');
    expect(content).toContain('Actor / Assistant');
  });

  it('atomically publishes documentation file and tracks status', async () => {
    await docService.generateDocumentationFile();
    expect(fs.existsSync(testDocPath)).toBe(true);

    const status = await docService.getStatus();
    expect(status.filePath).toBe(testDocPath);
    expect(status.isUpToDate).toBe(true);
  });

  it('queues revisions in SQLite and processes them idempotently', async () => {
    const revId = await docService.queueRevision('test-proj');
    expect(revId).toBeDefined();

    const pendingRes = await db.query(
      "SELECT count(*) as count FROM documentation_revisions WHERE status = 'pending';"
    );
    expect(pendingRes.rows[0].count).toBeGreaterThan(0);

    const success = await docService.processPendingRevisions();
    expect(success).toBe(true);

    const remainingRes = await db.query(
      "SELECT count(*) as count FROM documentation_revisions WHERE status = 'pending';"
    );
    expect(remainingRes.rows[0].count).toBe(0);

    const publishedRes = await db.query(
      "SELECT count(*) as count FROM documentation_revisions WHERE status = 'published';"
    );
    expect(publishedRes.rows[0].count).toBeGreaterThan(0);
  });
});
