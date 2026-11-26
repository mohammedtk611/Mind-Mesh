import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { getDatabaseConfig, getSanitizedDbConfig, DbConfig } from './config';

export interface DbHealthStatus {
  connected: boolean;
  message: string;
  host: string;
  port: number;
  database: string;
  user: string;
  serverVersion?: string;
  error?: string;
}

export class DatabaseConnection {
  private static instance: DatabaseConnection | null = null;
  private pool: Pool | null = null;
  private config: DbConfig;
  private isConnecting: boolean = false;

  private constructor(customConfig?: Partial<DbConfig>) {
    this.config = { ...getDatabaseConfig(), ...customConfig };
  }

  public static getInstance(customConfig?: Partial<DbConfig>): DatabaseConnection {
    if (!DatabaseConnection.instance) {
      DatabaseConnection.instance = new DatabaseConnection(customConfig);
    }
    return DatabaseConnection.instance;
  }

  /**
   * For testing or reconfiguration: reset singleton
   */
  public static async resetInstance(): Promise<void> {
    if (DatabaseConnection.instance) {
      await DatabaseConnection.instance.close();
      DatabaseConnection.instance = null;
    }
  }

  public getPool(): Pool {
    if (!this.pool) {
      this.initPool();
    }
    return this.pool!;
  }

  private initPool(): void {
    const sanitized = getSanitizedDbConfig(this.config);
    console.log('[Database] Initializing PostgreSQL connection pool:', JSON.stringify(sanitized));

    this.pool = new Pool({
      host: this.config.host,
      port: this.config.port,
      database: this.config.database,
      user: this.config.user,
      password: this.config.password,
      max: this.config.maxPool,
      idleTimeoutMillis: this.config.idleTimeoutMillis,
      connectionTimeoutMillis: this.config.connectionTimeoutMillis,
      ssl: this.config.ssl ? { rejectUnauthorized: false } : false
    });

    this.pool.on('error', (err) => {
      console.error('[Database Pool Error] Unexpected idle client error:', this.sanitizeError(err));
    });
  }

  /**
   * Checks database connectivity without throwing unhandled exceptions.
   */
  public async checkHealth(): Promise<DbHealthStatus> {
    const baseInfo = {
      host: this.config.host,
      port: this.config.port,
      database: this.config.database,
      user: this.config.user
    };

    try {
      const pool = this.getPool();
      const res = await pool.query('SELECT version();');
      const versionStr = res.rows[0]?.version || 'PostgreSQL';

      return {
        connected: true,
        message: 'Successfully connected to PostgreSQL',
        serverVersion: versionStr,
        ...baseInfo
      };
    } catch (err: any) {
      const sanitized = this.sanitizeError(err);
      return {
        connected: false,
        message: 'Unable to connect to PostgreSQL. Verify that PostgreSQL is running and credentials in .env are correct.',
        error: sanitized,
        ...baseInfo
      };
    }
  }

  /**
   * Parameterized query wrapper with error sanitization and timeout guard.
   */
  public async query<T extends QueryResultRow = any>(text: string, params?: any[]): Promise<QueryResult<T>> {
    const pool = this.getPool();
    try {
      return await pool.query<T>(text, params);
    } catch (err: any) {
      throw new Error(this.sanitizeError(err));
    }
  }

  /**
   * Executes multiple queries within an ACID transaction.
   */
  public async withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const pool = this.getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err: any) {
      await client.query('ROLLBACK');
      throw new Error(this.sanitizeError(err));
    } finally {
      client.release();
    }
  }

  /**
   * Sanitizes error message so passwords, tokens, or raw credentials are never printed or leaked to UI.
   */
  public sanitizeError(err: any): string {
    return sanitizeDbError(err, this.config.password);
  }

  /**
   * Graceful pool teardown on application exit.
   */
  public async close(): Promise<void> {
    if (this.pool) {
      try {
        await this.pool.end();
      } catch (err) {
        console.warn('[Database] Error while closing pool:', err);
      } finally {
        this.pool = null;
      }
    }
  }
}

/**
 * Standalone error sanitization helper
 */
export function sanitizeDbError(err: any, explicitPassword?: string): string {
  if (!err) return 'PostgreSQL Connection Error: Unknown database error';
  let msg = typeof err === 'string' ? err : err.message || String(err);
  if (explicitPassword) {
    msg = msg.split(explicitPassword).join('******');
  }
  msg = msg.replace(/password="[^"]*"/gi, 'password="***"');
  msg = msg.replace(/password=[^\s;]+/gi, 'password=***');
  msg = msg.replace(/postgres(?:ql)?:\/\/[^:]+:([^@]+)@/g, 'postgres://user:******@');
  if (!msg.toLowerCase().includes('postgresql connection error:')) {
    return `PostgreSQL Connection Error: ${msg}`;
  }
  return msg;
}

