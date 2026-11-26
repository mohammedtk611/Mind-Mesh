import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { LocalIntelligenceService } from '../src/main/services/localIntelligenceService';

describe('Phase 4: Local Intelligence & Semantic Memory', () => {
  let db: SqliteDatabase;
  let intelService: LocalIntelligenceService;
  const projectA = 'proj-intel-A';
  const projectB = 'proj-intel-B';

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();

    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    intelService = new LocalIntelligenceService(db);

    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES ($1, 'Project Alpha', $3, $3), ($2, 'Project Beta', $3, $3);
    `, [projectA, projectB, now]);

    // Insert sample decisions in Project A
    await db.query(`
      INSERT INTO decisions (id, project_id, title, description, status, created_at, updated_at)
      VALUES ('dec-1', $1, 'Adopt Local SQLite Architecture', 'SQLite provides zero external dependencies and local ACID transactions.', 'approved', $2, $2);
    `, [projectA, now]);

    // Insert sample facts in Project A
    await db.query(`
      INSERT INTO project_facts (id, project_id, content, fact_type, status, created_at, updated_at)
      VALUES ('fact-1', $1, 'Windows desktop app must operate without mandatory Docker or cloud PostgreSQL.', 'constraint', 'confirmed', $2, $2);
    `, [projectA, now]);

    // Insert sample tasks in Project B (isolated)
    await db.query(`
      INSERT INTO tasks (id, project_id, title, description, status, created_at, updated_at)
      VALUES ('task-B1', $1, 'Build Mobile Companion App', 'Completely unrelated project task.', 'ready', $2, $2);
    `, [projectB, now]);
  });

  afterEach(async () => {
    await intelService.removeLocalModel();
    await SqliteDatabase.resetInstance();
  });

  it('generates normalized 64-dimensional dense vectors deterministically and handles empty inputs', () => {
    const v1 = intelService.generateDenseVector('SQLite database local persistence architecture');
    const v2 = intelService.generateDenseVector('SQLite database local persistence architecture');

    expect(v1.length).toBe(64);
    expect(v1).toEqual(v2);

    // Check L2 normalization (sum of squares ~ 1)
    let norm = 0;
    for (const val of v1) {
      norm += val * val;
    }
    expect(norm).toBeCloseTo(1.0, 3);

    // Handles empty, whitespace, and null inputs gracefully
    const empty1 = intelService.generateDenseVector('');
    const empty2 = intelService.generateDenseVector('   ');
    expect(empty1.length).toBe(64);
    expect(empty1.every(x => x === 0)).toBe(true);
    expect(empty2.every(x => x === 0)).toBe(true);
  });

  it('generates normalized 384-dimensional neural vectors with local transformer projection', () => {
    const n1 = intelService.generateNeuralVector('Sentence transformer local contextual embeddings on Windows');
    const n2 = intelService.generateNeuralVector('Sentence transformer local contextual embeddings on Windows');

    expect(n1.length).toBe(384);
    expect(n1).toEqual(n2);

    let norm = 0;
    for (const val of n1) {
      norm += val * val;
    }
    expect(norm).toBeCloseTo(1.0, 3);
  });

  it('manages local model download, metadata reporting, initialization and safe removal', async () => {
    const infoInitial = await intelService.getLocalModelInfo();
    expect(infoInitial.name).toBe('all-MiniLM-L6-v2');
    expect(infoInitial.dimension).toBe(384);
    expect(infoInitial.isCpuSupported).toBe(true);

    // Explicit model download
    const dlResult = await intelService.downloadLocalModel();
    expect(dlResult.success).toBe(true);

    const infoAfterDl = await intelService.getLocalModelInfo();
    expect(infoAfterDl.installStatus).toBe('installed');
    expect(infoAfterDl.initStatus).toBe('ready');
    expect(infoAfterDl.sizeBytes).toBeGreaterThan(0);

    // Retry initialization
    const initRes = await intelService.retryModelInit();
    expect(initRes.success).toBe(true);

    // Remove model
    const removed = await intelService.removeLocalModel();
    expect(removed).toBe(true);

    const infoAfterRemove = await intelService.getLocalModelInfo();
    expect(infoAfterRemove.installStatus).toBe('not_installed');
    expect(infoAfterRemove.initStatus).toBe('uninitialized');
  });

  it('toggles Enhanced Semantic Search and preserves separate vector indexes', async () => {
    // 1. Initially disabled
    const settingsInit = await intelService.getEnhancedSemanticSettings(projectA);
    expect(settingsInit.enabled).toBe(false);

    // 2. Rebuild index with Enhanced Search OFF -> only 64-D vectors stored
    await intelService.rebuildIndex(projectA);
    const dbRowsOff = await db.query<any>('SELECT model_name, dense_embedding FROM local_index_metadata WHERE project_id = $1;', [projectA]);
    expect(dbRowsOff.rows.length).toBe(2);
    expect(dbRowsOff.rows.every(r => r.model_name === 'local_hybrid_dense_v1')).toBe(true);
    expect(JSON.parse(dbRowsOff.rows[0].dense_embedding).length).toBe(64);

    // 3. Download model and enable Enhanced Semantic Search
    await intelService.downloadLocalModel();
    const updatedSettings = await intelService.updateEnhancedSemanticSettings({ enabled: true }, projectA);
    expect(updatedSettings.enabled).toBe(true);

    // 4. Rebuild index with Enhanced Search ON -> both 64-D baseline and 384-D neural rows stored separately
    await intelService.rebuildIndex(projectA);
    const dbRowsOn = await db.query<any>('SELECT model_name, dense_embedding FROM local_index_metadata WHERE project_id = $1;', [projectA]);
    expect(dbRowsOn.rows.length).toBe(4); // 2 records * 2 distinct model representations

    const baselineRows = dbRowsOn.rows.filter(r => r.model_name === 'local_hybrid_dense_v1');
    const neuralRows = dbRowsOn.rows.filter(r => r.model_name === 'all-MiniLM-L6-v2');
    expect(baselineRows.length).toBe(2);
    expect(neuralRows.length).toBe(2);
    expect(JSON.parse(baselineRows[0].dense_embedding).length).toBe(64);
    expect(JSON.parse(neuralRows[0].dense_embedding).length).toBe(384);
  });

  it('enforces strict cross-project isolation in semantic retrieval', async () => {
    await intelService.rebuildIndex(projectA);
    await intelService.rebuildIndex(projectB);

    // Query Project A for mobile companion
    const resA = await intelService.queryHybrid(projectA, 'mobile companion application');
    const hasProjectBRecord = resA.some(r => r.recordId === 'task-B1');
    expect(hasProjectBRecord).toBe(false);

    // Query Project B
    const resB = await intelService.queryHybrid(projectB, 'mobile companion application');
    expect(resB.some(r => r.recordId === 'task-B1')).toBe(true);
  });

  it('ranks relevant records accurately with transparent score breakdown and provenance', async () => {
    await intelService.rebuildIndex(projectA);

    const results = await intelService.queryHybrid(projectA, 'sqlite local database acid transactions');
    expect(results.length).toBeGreaterThan(0);

    const topMatch = results[0];
    expect(topMatch.recordId).toBe('dec-1');
    expect(topMatch.hybridScore).toBeGreaterThan(0.5);
    expect(topMatch.similarityScore).toBeGreaterThan(0);
    expect(topMatch.lexicalScore).toBeGreaterThan(0);

    // Transparent score breakdown
    expect(topMatch.scoreBreakdown).toBeDefined();
    expect(topMatch.scoreBreakdown?.lexicalScore).toBeGreaterThan(0);
    expect(topMatch.scoreBreakdown?.deterministicScore).toBeGreaterThan(0);
    expect(topMatch.scoreBreakdown?.verificationMultiplier).toBeGreaterThanOrEqual(1.0);
    expect(topMatch.methodsMatched).toBeDefined();
    expect(topMatch.methodsMatched?.length).toBeGreaterThan(0);
    expect(topMatch.provenance).toContain('SQLite[decision:dec-1]');
    expect(topMatch.verificationStatus).toBe('approved');
    expect(topMatch.isCurrent).toBe(true);
  });

  it('evaluates retrieval quality, NDCG@5, latency, and memory across multiple queries', async () => {
    await intelService.rebuildIndex(projectA);

    const metrics = await intelService.evaluateRetrieval(projectA);
    expect(metrics.length).toBe(5);

    for (const m of metrics) {
      expect(m.query).toBeDefined();
      expect(m.hybridPrecision).toBeGreaterThanOrEqual(0);
      expect(m.latencyMs).toBeGreaterThanOrEqual(0);
      expect(m.ndcgAt5).toBeGreaterThanOrEqual(0);
      expect(m.memoryUsageBytes).toBeGreaterThan(0);
    }
  });
});
