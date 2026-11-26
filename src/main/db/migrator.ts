import fs from 'fs';
import path from 'path';
import { DatabaseConnection } from './connection';

export interface MigrationStatus {
  version: string;
  applied: boolean;
  appliedAt?: Date;
}

export class Migrator {
  private db: DatabaseConnection;
  private migrationsDir: string;

  constructor(db?: DatabaseConnection, customMigrationsDir?: string) {
    this.db = db || DatabaseConnection.getInstance();
    this.migrationsDir = customMigrationsDir || path.resolve(__dirname, '../../migrations');
    if (!fs.existsSync(this.migrationsDir)) {
      // Fallback for development / bundle path resolution
      const fallback = path.resolve(process.cwd(), 'migrations');
      if (fs.existsSync(fallback)) {
        this.migrationsDir = fallback;
      }
    }
  }

  /**
   * Ensure migration tracking table exists
   */
  public async ensureMigrationsTable(): Promise<void> {
    await this.db.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(100) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
  }

  /**
   * Get list of applied migration versions from the database
   */
  public async getAppliedMigrations(): Promise<Map<string, Date>> {
    await this.ensureMigrationsTable();
    const result = await this.db.query('SELECT version, applied_at FROM schema_migrations ORDER BY version ASC');
    const map = new Map<string, Date>();
    for (const row of result.rows) {
      map.set(row.version, new Date(row.applied_at));
    }
    return map;
  }

  /**
   * Get list of migration files on disk (excluding .down.sql)
   */
  public getAvailableMigrations(): string[] {
    if (!fs.existsSync(this.migrationsDir)) {
      return [];
    }
    const files = fs.readdirSync(this.migrationsDir);
    return files
      .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
      .sort();
  }

  /**
   * Return comprehensive migration status
   */
  public async getStatus(): Promise<MigrationStatus[]> {
    const available = this.getAvailableMigrations();
    const applied = await this.getAppliedMigrations();

    return available.map((file) => {
      const version = file.replace(/\.sql$/, '');
      const isApplied = applied.has(version);
      return {
        version,
        applied: isApplied,
        appliedAt: isApplied ? applied.get(version) : undefined
      };
    });
  }

  /**
   * Apply all pending migrations in ascending version order
   */
  public async migrateUp(): Promise<string[]> {
    await this.ensureMigrationsTable();
    const applied = await this.getAppliedMigrations();
    const available = this.getAvailableMigrations();
    const appliedVersions: string[] = [];

    for (const file of available) {
      const version = file.replace(/\.sql$/, '');
      if (applied.has(version)) {
        continue; // Already applied
      }

      const filePath = path.join(this.migrationsDir, file);
      const sql = fs.readFileSync(filePath, 'utf-8');

      console.log(`[Migrator] Applying migration: ${version}...`);
      await this.db.withTransaction(async (client) => {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
      });

      console.log(`[Migrator] Successfully applied: ${version}`);
      appliedVersions.push(version);
    }

    return appliedVersions;
  }

  /**
   * Roll back the most recent applied migration using its .down.sql file
   */
  public async migrateDown(): Promise<string | null> {
    await this.ensureMigrationsTable();
    const applied = await this.getAppliedMigrations();
    const appliedList = Array.from(applied.keys()).sort();

    if (appliedList.length === 0) {
      console.log('[Migrator] No applied migrations to revert.');
      return null;
    }

    const latest = appliedList[appliedList.length - 1];
    const downFile = path.join(this.migrationsDir, `${latest}.down.sql`);

    if (!fs.existsSync(downFile)) {
      throw new Error(`Cannot rollback ${latest}: down migration file ${downFile} does not exist.`);
    }

    const sql = fs.readFileSync(downFile, 'utf-8');
    console.log(`[Migrator] Rolling back migration: ${latest}...`);

    await this.db.withTransaction(async (client) => {
      await client.query(sql);
      await client.query('DELETE FROM schema_migrations WHERE version = $1', [latest]);
    });

    console.log(`[Migrator] Successfully rolled back: ${latest}`);
    return latest;
  }

  /**
   * Destructive database reset - drops all tables and migrations
   * Requires explicit confirmation flag to prevent accidents
   */
  public async resetDatabase(confirm: boolean): Promise<void> {
    if (!confirm) {
      throw new Error('Database reset is destructive and requires explicit confirmation (confirm: true).');
    }

    console.warn('[Migrator WARNING] Resetting entire database schema...');
    await this.db.withTransaction(async (client) => {
      await client.query(`
        DROP TABLE IF EXISTS context_snapshots CASCADE;
        DROP TABLE IF EXISTS handoffs CASCADE;
        DROP TABLE IF EXISTS artifacts CASCADE;
        DROP TABLE IF EXISTS project_facts CASCADE;
        DROP TABLE IF EXISTS decisions CASCADE;
        DROP TABLE IF EXISTS events CASCADE;
        DROP TABLE IF EXISTS task_dependencies CASCADE;
        DROP TABLE IF EXISTS tasks CASCADE;
        DROP TABLE IF EXISTS project_assistants CASCADE;
        DROP TABLE IF EXISTS projects CASCADE;
        DROP TABLE IF EXISTS schema_migrations CASCADE;
      `);
    });
    console.log('[Migrator] Database reset completed.');
  }
}
