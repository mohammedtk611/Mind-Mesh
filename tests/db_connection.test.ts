import { describe, it, expect } from 'vitest';
import { getDatabaseConfig, getSafeConnectionString } from '../src/main/db/config';
import { sanitizeDbError } from '../src/main/db/connection';

describe('Database Configuration & Security', () => {
  it('loads database configuration with default values', () => {
    const config = getDatabaseConfig();
    expect(config.host).toBeDefined();
    expect(config.port).toBeTypeOf('number');
    expect(config.database).toBeDefined();
    expect(config.user).toBeDefined();
    expect(config.maxPool).toBeGreaterThan(0);
  });

  it('masks database passwords in connection strings and logs', () => {
    const baseConfig = getDatabaseConfig();
    const safeString = getSafeConnectionString({
      ...baseConfig,
      password: 'supersecretpassword123'
    });
    expect(safeString).toContain('postgresql://');
    expect(safeString).toContain(':***@');
    expect(safeString).not.toContain('supersecretpassword123');
  });

  it('sanitizes database error messages to prevent credential leakage', () => {
    const sensitiveError = new Error('password authentication failed for user "postgres" at host "127.0.0.1" password=secret_password_here');
    const sanitized = sanitizeDbError(sensitiveError);

    expect(sanitized).not.toContain('secret_password_here');
    expect(sanitized).toContain('PostgreSQL Connection Error:');
  });

  it('handles non-error objects gracefully during error sanitization', () => {
    const rawString = 'Connection refused at localhost:5432';
    const sanitized = sanitizeDbError(rawString);
    expect(sanitized).toBe('PostgreSQL Connection Error: Connection refused at localhost:5432');
  });
});
