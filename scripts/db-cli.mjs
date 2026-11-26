import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import pg from 'pg';
import fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// Load environment variables
dotenv.config({ path: path.resolve(rootDir, '.env') });

const { Pool } = pg;

function getPool() {
  return new Pool({
    host: process.env.PGHOST || 'localhost',
    port: parseInt(process.env.PGPORT || '5432', 10),
    database: process.env.PGDATABASE || 'mindmesh',
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || undefined,
    connectionTimeoutMillis: 5000
  });
}

async function run() {
  const action = process.argv[2] || 'status';
  const pool = getPool();

  try {
    // Verify connection first
    await pool.query('SELECT 1');
  } catch (connErr) {
    console.error(`[DB CLI Error] Could not connect to PostgreSQL on ${process.env.PGHOST || 'localhost'}:${process.env.PGPORT || '5432'}`);
    console.error(`Reason: ${connErr.message}`);
    console.error('Make sure PostgreSQL is running and .env configuration is correct.');
    await pool.end();
    process.exit(1);
  }

  const migrationsDir = path.resolve(rootDir, 'migrations');

  // Ensure migrations table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(100) PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  if (action === 'status') {
    const res = await pool.query('SELECT version, applied_at FROM schema_migrations ORDER BY version ASC');
    const applied = new Map(res.rows.map((r) => [r.version, r.applied_at]));
    const files = fs.existsSync(migrationsDir)
      ? fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql')).sort()
      : [];

    console.log('\n=== PostgreSQL Schema Migration Status ===');
    console.log(`Database: ${process.env.PGDATABASE || 'mindmesh'} @ ${process.env.PGHOST || 'localhost'}:${process.env.PGPORT || '5432'}\n`);
    for (const f of files) {
      const v = f.replace(/\.sql$/, '');
      if (applied.has(v)) {
        console.log(`  [APPLIED]  ${v}  (at ${applied.get(v)})`);
      } else {
        console.log(`  [PENDING]  ${v}`);
      }
    }
    console.log('');
  } else if (action === 'migrate' || action === 'up') {
    const res = await pool.query('SELECT version FROM schema_migrations');
    const applied = new Set(res.rows.map((r) => r.version));
    const files = fs.existsSync(migrationsDir)
      ? fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql')).sort()
      : [];

    let count = 0;
    for (const f of files) {
      const v = f.replace(/\.sql$/, '');
      if (!applied.has(v)) {
        console.log(`[DB CLI] Applying migration: ${v}...`);
        const sql = fs.readFileSync(path.join(migrationsDir, f), 'utf-8');
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(sql);
          await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [v]);
          await client.query('COMMIT');
          console.log(`[DB CLI] Applied ${v} successfully.`);
          count++;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      }
    }
    if (count === 0) {
      console.log('[DB CLI] Database schema is up to date.');
    } else {
      console.log(`[DB CLI] Applied ${count} migration(s).`);
    }
  } else if (action === 'down') {
    const res = await pool.query('SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1');
    if (res.rows.length === 0) {
      console.log('[DB CLI] No applied migrations to revert.');
    } else {
      const latest = res.rows[0].version;
      const downFile = path.join(migrationsDir, `${latest}.down.sql`);
      if (!fs.existsSync(downFile)) {
        throw new Error(`Down migration ${downFile} does not exist.`);
      }
      console.log(`[DB CLI] Reverting migration: ${latest}...`);
      const sql = fs.readFileSync(downFile, 'utf-8');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('DELETE FROM schema_migrations WHERE version = $1', [latest]);
        await client.query('COMMIT');
        console.log(`[DB CLI] Reverted ${latest} successfully.`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }
  } else if (action === 'reset') {
    const isConfirmed = process.argv.includes('--confirm');
    if (!isConfirmed) {
      console.error('\n[DB CLI ERROR] Database reset is DESTRUCTIVE. You must pass --confirm to execute reset.');
      console.error('Usage: npm run db:reset -- --confirm\n');
      await pool.end();
      process.exit(1);
    }
    console.warn('[DB CLI WARNING] Resetting all database tables...');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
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
      await client.query('COMMIT');
      console.log('[DB CLI] All tables dropped.');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  await pool.end();
}

run().catch((err) => {
  console.error('[DB CLI Error]', err.message);
  process.exit(1);
});
