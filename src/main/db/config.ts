import dotenv from 'dotenv';
import path from 'path';

// Load .env if present in root or app directory
dotenv.config();

export interface DbConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password?: string;
  maxPool: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
  ssl?: boolean;
}

export function getDatabaseConfig(): DbConfig {
  return {
    host: process.env.PGHOST || 'localhost',
    port: parseInt(process.env.PGPORT || '5432', 10),
    database: process.env.PGDATABASE || 'mindmesh',
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || undefined,
    maxPool: parseInt(process.env.PG_POOL_MAX || '10', 10),
    idleTimeoutMillis: parseInt(process.env.PG_IDLE_TIMEOUT_MS || '30000', 10),
    connectionTimeoutMillis: parseInt(process.env.PG_CONNECTION_TIMEOUT_MS || '5000', 10),
    ssl: process.env.PGSSLMODE === 'require' ? true : false
  };
}

/**
 * Returns a sanitized configuration string safe for logs (never reveals password)
 */
export function getSanitizedDbConfig(config: DbConfig): Record<string, unknown> {
  return {
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    hasPassword: Boolean(config.password && config.password.length > 0),
    maxPool: config.maxPool,
    connectionTimeoutMillis: config.connectionTimeoutMillis
  };
}

/**
 * Returns a sanitized connection URI string safe for logs (masks password)
 */
export function getSafeConnectionString(config?: DbConfig): string {
  const cfg = config || getDatabaseConfig();
  return `postgresql://${encodeURIComponent(cfg.user)}:***@${cfg.host}:${cfg.port}/${cfg.database}`;
}

