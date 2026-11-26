import path from 'path';
import fs from 'fs';
import { AsyncLocalStorage } from 'async_hooks';
import { app } from 'electron';
// @ts-ignore
import initSqlJs from 'sql.js/dist/sql-wasm-inline.js';
import type { Database, SqlJsStatic } from 'sql.js';

export interface SqliteHealthStatus {
  connected: boolean;
  engine: 'SQLite';
  databasePath: string;
  sizeBytes: number;
  tablesCount: number;
  message: string;
  error?: string;
}

export interface QueryResult<T = any> {
  rows: T[];
  rowCount: number;
}

interface SharedDbState {
  db: Database | null;
  SQL: SqlJsStatic | null;
  isInitialized: boolean;
  saveDebounceTimer: NodeJS.Timeout | null;
  isDirty: boolean;
  transactionTail: Promise<void>;
}

export class SqliteDatabase {
  private static instance: SqliteDatabase | null = null;
  private static sharedPool = new Map<string, SharedDbState>();
  private dbPath: string;
  private poolKey: string;
  private txStorage = new AsyncLocalStorage<boolean>();

  private constructor(customPath?: string, mode: 'singleton' | 'connection' = 'singleton') {
    if (customPath) {
      this.dbPath = customPath;
    } else {
      try {
        const userData = app?.getPath ? app.getPath('userData') : process.cwd();
        this.dbPath = path.join(userData, 'mindmesh.sqlite');
      } catch {
        this.dbPath = path.join(process.cwd(), 'mindmesh.sqlite');
      }
    }

    if (this.dbPath === ':memory:') {
      this.poolKey = mode === 'singleton' ? ':memory:default' : `:memory:${Math.random().toString(36).substring(2, 9)}`;
    } else {
      this.poolKey = path.resolve(this.dbPath);
    }
  }

  public static getInstance(customPath?: string): SqliteDatabase {
    if (!SqliteDatabase.instance) {
      SqliteDatabase.instance = new SqliteDatabase(customPath, 'singleton');
    }
    return SqliteDatabase.instance;
  }

  /**
   * Creates a distinct SQLite connection instance.
   * If connecting to an existing file path, shares the underlying persistent SQLite engine
   * while maintaining separate connection lifecycles and transaction execution contexts.
   */
  public static createConnection(customPath?: string): SqliteDatabase {
    return new SqliteDatabase(customPath, 'connection');
  }

  public static async resetInstance(): Promise<void> {
    if (SqliteDatabase.instance) {
      await SqliteDatabase.instance.close();
      SqliteDatabase.instance = null;
    }
    for (const [key, state] of SqliteDatabase.sharedPool.entries()) {
      if (state.db) {
        if (state.isDirty && !key.startsWith(':memory:')) {
          try {
            const data = state.db.export();
            fs.writeFileSync(key, Buffer.from(data));
          } catch (_) {}
        }
        state.db.close();
        state.db = null;
      }
    }
    SqliteDatabase.sharedPool.clear();
  }

  public getDatabasePath(): string {
    return this.dbPath;
  }

  private getState(): SharedDbState {
    let state = SqliteDatabase.sharedPool.get(this.poolKey);
    if (!state) {
      state = {
        db: null,
        SQL: null,
        isInitialized: false,
        saveDebounceTimer: null,
        isDirty: false,
        transactionTail: Promise.resolve()
      };
      SqliteDatabase.sharedPool.set(this.poolKey, state);
    }
    return state;
  }

  public async initialize(): Promise<void> {
    const state = this.getState();

    if (state.isInitialized && state.db) return;

    if (!state.SQL) {
      state.SQL = await initSqlJs();
    }
    const SQL = state.SQL!;

    if (this.dbPath !== ':memory:') {
      const dir = path.dirname(this.dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      if (fs.existsSync(this.dbPath)) {
        try {
          const fileBuffer = fs.readFileSync(this.dbPath);
          state.db = new SQL.Database(fileBuffer);
          console.log(`[SQLite] Loaded existing database from ${this.dbPath} (${fileBuffer.length} bytes)`);
        } catch (err: any) {
          console.error(`[SQLite] Error reading existing database file: ${err.message}. Creating backup.`);
          const backupPath = `${this.dbPath}.corrupt.${Date.now()}`;
          fs.copyFileSync(this.dbPath, backupPath);
          state.db = new SQL.Database();
          this.persistSync();
        }
      } else {
        console.log(`[SQLite] Creating fresh database at ${this.dbPath}`);
        state.db = new SQL.Database();
        this.persistSync();
      }
    } else {
      state.db = new SQL.Database();
    }

    // Enable foreign keys
    state.db.run('PRAGMA foreign_keys = ON;');
    state.isInitialized = true;
  }

  /**
   * Translates $1, $2 query parameters to SQLite compatible format if needed
   * and maps values.
   */
  public async query<T = any>(sql: string, params: any[] = []): Promise<QueryResult<T>> {
    const state = this.getState();
    if (!state.isInitialized || !state.db) {
      await this.initialize();
    }

    try {
      // Translate PostgreSQL style $1, $2 to SQLite positional ?1, ?2 for array binding
      const sqliteSql = sql.replace(/\$([0-9]+)/g, '?$1');
      const trimmed = sqliteSql.trim();
      const isSelect = /^(SELECT|PRAGMA|EXPLAIN|WITH)/i.test(trimmed);

      // Sanitize parameters: convert undefined to null, booleans to 1/0 for SQLite compatibility
      const sanitizedParams = params.map(p => {
        if (p === undefined) return null;
        if (typeof p === 'boolean') return p ? 1 : 0;
        return p;
      });

      if (isSelect) {
        const stmt = state.db!.prepare(sqliteSql);
        stmt.bind(sanitizedParams);
        const rows: T[] = [];
        while (stmt.step()) {
          rows.push(stmt.getAsObject() as unknown as T);
        }
        stmt.free();
        return { rows, rowCount: rows.length };
      } else {
        // Handle INSERT ... RETURNING * or UPDATE ... RETURNING *
        const hasReturning = /RETURNING\s+/i.test(trimmed);
        if (hasReturning) {
          const stmt = state.db!.prepare(sqliteSql);
          stmt.bind(sanitizedParams);
          const rows: T[] = [];
          while (stmt.step()) {
            rows.push(stmt.getAsObject() as unknown as T);
          }
          stmt.free();
          this.markDirty();
          return { rows, rowCount: rows.length };
        } else {
          state.db!.run(sqliteSql, sanitizedParams);
          this.markDirty();
          return { rows: [], rowCount: 1 };
        }
      }
    } catch (err: any) {
      console.error(`[SQLite Error] Query failed: "${sql}"`, err.message);
      throw new Error(`SQLite Error: ${err.message}`);
    }
  }

  public async withTransaction<T>(fn: (client?: any) => Promise<T>): Promise<T> {
    const state = this.getState();
    if (!state.isInitialized || !state.db) {
      await this.initialize();
    }

    if (this.txStorage.getStore()) {
      // Re-entrant: already executing within an active transaction on this context
      return await fn(this);
    }

    let releaseLock: () => void;
    const currentLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });

    const previousLock = state.transactionTail;
    state.transactionTail = currentLock;

    await previousLock;

    try {
      return await this.txStorage.run(true, async () => {
        state.db!.run('BEGIN TRANSACTION;');
        try {
          const result = await fn(this);
          state.db!.run('COMMIT;');
          this.markDirty();
          // Flush transaction immediately to disk
          await this.persistToDisk();
          return result;
        } catch (err) {
          try {
            state.db!.run('ROLLBACK;');
          } catch (_) {}
          throw err;
        }
      });
    } finally {
      releaseLock!();
    }
  }

  private markDirty(): void {
    const state = this.getState();
    state.isDirty = true;
    if (this.dbPath === ':memory:') return;

    if (!state.saveDebounceTimer) {
      state.saveDebounceTimer = setTimeout(() => {
        this.persistToDisk().catch(err => {
          console.error('[SQLite] Debounced persist error:', err);
        });
      }, 300);
    }
  }

  public persistSync(): void {
    const state = this.getState();
    if (!state.db || this.dbPath === ':memory:') return;
    try {
      const data = state.db.export();
      // sql.js export() resets connection pragmas back to default (foreign_keys=0)
      state.db.run('PRAGMA foreign_keys = ON;');
      const tmpPath = `${this.dbPath}.tmp`;
      fs.writeFileSync(tmpPath, Buffer.from(data));
      fs.renameSync(tmpPath, this.dbPath);
      state.isDirty = false;
    } catch (err: any) {
      console.error(`[SQLite] Failed to persist database to ${this.dbPath}:`, err.message);
    }
  }

  public async persistToDisk(): Promise<void> {
    const state = this.getState();
    if (state.saveDebounceTimer) {
      clearTimeout(state.saveDebounceTimer);
      state.saveDebounceTimer = null;
    }
    this.persistSync();
  }

  public exportDatabase(): Uint8Array {
    const state = this.getState();
    if (!state.db) throw new Error('Database is not initialized');
    const data = state.db.export();
    // sql.js export() resets connection pragmas back to default (foreign_keys=0)
    state.db.run('PRAGMA foreign_keys = ON;');
    return data;
  }

  public async checkHealth(): Promise<SqliteHealthStatus> {
    try {
      const state = this.getState();
      if (!state.isInitialized || !state.db) {
        await this.initialize();
      }

      let sizeBytes = 0;
      if (this.dbPath !== ':memory:' && fs.existsSync(this.dbPath)) {
        sizeBytes = fs.statSync(this.dbPath).size;
      }

      const res = await this.query<{ count: number }>(
        "SELECT count(*) as count FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%';"
      );
      const tablesCount = res.rows[0]?.count || 0;

      return {
        connected: true,
        engine: 'SQLite',
        databasePath: this.dbPath,
        sizeBytes,
        tablesCount,
        message: `SQLite database operational at ${this.dbPath}`
      };
    } catch (err: any) {
      return {
        connected: false,
        engine: 'SQLite',
        databasePath: this.dbPath,
        sizeBytes: 0,
        tablesCount: 0,
        message: 'SQLite database initialization failed',
        error: err.message
      };
    }
  }

  public async close(): Promise<void> {
    const state = SqliteDatabase.sharedPool.get(this.poolKey);
    if (!state) return;

    if (state.saveDebounceTimer) {
      clearTimeout(state.saveDebounceTimer);
      state.saveDebounceTimer = null;
    }
    if (state.db) {
      if (state.isDirty) {
        this.persistSync();
      }
      state.db.close();
      state.db = null;
    }
    state.isInitialized = false;
    SqliteDatabase.sharedPool.delete(this.poolKey);
  }
}
