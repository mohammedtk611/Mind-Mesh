import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { RetrievalService } from '../src/main/services/retrievalService';

describe('Retrieval Evaluation & Benchmarking Test Suite', () => {
  let db: SqliteDatabase;
  let retrievalService: RetrievalService;

  const PROJ_A = 'proj-auth-system';
  const PROJ_B = 'proj-unrelated-billing';

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();
    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    retrievalService = new RetrievalService(db);

    const now = new Date().toISOString();
    const older = new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString();

    // 1. Projects
    await db.query(`
      INSERT INTO projects (id, name, goal, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6);
    `, [PROJ_A, 'Auth System Project', 'Build OAuth2 and JWT authentication for Windows desktop', 'active', now, now]);

    await db.query(`
      INSERT INTO projects (id, name, goal, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6);
    `, [PROJ_B, 'Billing System Project', 'Stripe checkout and invoice generator', 'active', now, now]);

    // 2. Tasks for Proj A
    await db.query(`
      INSERT INTO tasks (id, project_id, title, description, status, priority, created_at, updated_at)
      VALUES 
        ('task-login', $1, 'Implement JWT Login Flow', 'Create JWT token generation, refresh tokens, and password hashing with Argon2', 'in_progress', 'high', $2, $2),
        ('task-oauth', $1, 'Setup GitHub OAuth Provider', 'Configure client ID and secret for GitHub OAuth', 'completed', 'medium', $2, $2),
        ('task-crypto-base', $1, 'Cryptographic Primitives Dependency', 'Setup secure random number generation and hashing routines', 'completed', 'high', $3, $3);
    `, [PROJ_A, now, older]);

    // Task dependency: task-login depends on task-crypto-base
    await db.query(`
      INSERT INTO task_dependencies (task_id, depends_on_task_id, created_at)
      VALUES ('task-login', 'task-crypto-base', $1);
    `, [now]);

    // Task for Proj B (unrelated)
    await db.query(`
      INSERT INTO tasks (id, project_id, title, description, status, priority, created_at, updated_at)
      VALUES ('task-stripe', $1, 'Setup Stripe Webhooks for Payments', 'Process invoice.paid events', 'in_progress', 'urgent', $2, $2);
    `, [PROJ_B, now]);

    // 3. Decisions for Proj A (Approved vs Superseded)
    await db.query(`
      INSERT INTO decisions (id, project_id, title, description, rationale, status, approved_at, created_at, updated_at)
      VALUES 
        ('dec-jwt-rs256', $1, 'Use RS256 for JWT Signature Validation', 'Asymmetric keys for token signing and validation', 'Enables public key distribution without secret exposure', 'approved', $2, $2, $2),
        ('dec-jwt-hs256', $1, 'Use HS256 for JWT Signature Validation', 'Symmetric HMAC signing for tokens', 'Superseded by RS256 for security compliance', 'superseded', $3, $3, $3);
    `, [PROJ_A, now, older]);

    // 4. Project Facts for Proj A (Confirmed, Constraint, Disputed)
    await db.query(`
      INSERT INTO project_facts (id, project_id, fact_type, content, status, source_type, created_at, updated_at)
      VALUES 
        ('fact-jwt-expiry', $1, 'constraint', 'Access tokens must expire within 15 minutes', 'confirmed', 'user', $2, $2),
        ('fact-argon2', $1, 'tech_choice', 'Argon2id is mandatory for user password hashing', 'confirmed', 'user', $2, $2),
        ('fact-disputed-session', $1, 'architecture', 'Session cookies can be used instead of Bearer header', 'disputed', 'assistant', $2, $2);
    `, [PROJ_A, now]);

    // Facts for Proj B
    await db.query(`
      INSERT INTO project_facts (id, project_id, fact_type, content, status, source_type, created_at, updated_at)
      VALUES ('fact-stripe-fee', $1, 'business_rule', 'Stripe fee is 2.9% + 30 cents per transaction', 'confirmed', 'user', $2, $2);
    `, [PROJ_B, now]);

    // 5. Artifacts for Proj A
    await db.query(`
      INSERT INTO artifacts (id, project_id, task_id, name, artifact_type, content_text, created_at)
      VALUES ('art-jwt-spec', $1, 'task-login', 'JWT Architecture Specification', 'specification', 'The JWT header contains alg: RS256 and typ: JWT. Payload includes sub, exp, and iat.', $2);
    `, [PROJ_A, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  it('strictly excludes records from unrelated projects (Cross-Project Isolation)', async () => {
    const pkg = await retrievalService.retrieveContext({
      projectId: PROJ_A,
      taskId: 'task-login'
    });

    const candidateIds = pkg.items.map(i => i.recordId);
    expect(candidateIds).not.toContain('task-stripe');
    expect(candidateIds).not.toContain('fact-stripe-fee');
    expect(pkg.projectId).toBe(PROJ_A);
  });

  it('boosts directly linked task dependencies with high priority score', async () => {
    const pkg = await retrievalService.retrieveContext({
      projectId: PROJ_A,
      taskId: 'task-login'
    });

    const depItem = pkg.items.find(i => i.recordId === 'task-crypto-base');
    expect(depItem).toBeDefined();
    expect(depItem?.inclusionReason.toLowerCase()).toContain('dependency');
    // Direct dependency receives +50 bonus
    expect(depItem!.relevanceScore).toBeGreaterThanOrEqual(50);
  });

  it('prioritizes approved decisions over superseded decisions', async () => {
    const pkg = await retrievalService.retrieveContext({
      projectId: PROJ_A,
      taskId: 'task-login'
    });

    const approvedDec = pkg.items.find(i => i.recordId === 'dec-jwt-rs256');
    const supersededDec = pkg.items.find(i => i.recordId === 'dec-jwt-hs256');

    expect(approvedDec).toBeDefined();
    expect(approvedDec!.status).toBe('approved');
    if (supersededDec) {
      expect(approvedDec!.relevanceScore).toBeGreaterThan(supersededDec.relevanceScore);
      expect(supersededDec.inclusionReason).toContain('superseded');
    }
  });

  it('preserves disputed facts and marks their controversial status', async () => {
    const pkg = await retrievalService.retrieveContext({
      projectId: PROJ_A,
      taskId: 'task-login'
    });

    const disputedItem = pkg.items.find(i => i.recordId === 'fact-disputed-session');
    expect(disputedItem).toBeDefined();
    expect(disputedItem?.status).toBe('disputed');
  });

  it('produces 100% reproducible rankings and deterministic outputs for identical inputs', async () => {
    const run1 = await retrievalService.retrieveContext({
      projectId: PROJ_A,
      taskId: 'task-login',
      maxTokenBudget: 3000
    });

    const run2 = await retrievalService.retrieveContext({
      projectId: PROJ_A,
      taskId: 'task-login',
      maxTokenBudget: 3000
    });

    expect(run1.items.length).toBe(run2.items.length);
    expect(run1.totalTokenEstimate).toBe(run2.totalTokenEstimate);
    expect(run1.items.map(i => i.recordId)).toEqual(run2.items.map(i => i.recordId));
    expect(run1.items.map(i => i.relevanceScore)).toEqual(run2.items.map(i => i.relevanceScore));
  });

  it('enforces token budget limits and calculates exclusion counts', async () => {
    // Run with very small token budget (e.g. 150 tokens)
    const smallBudgetPkg = await retrievalService.retrieveContext({
      projectId: PROJ_A,
      taskId: 'task-login',
      maxTokenBudget: 150
    });

    expect(smallBudgetPkg.totalTokenEstimate).toBeLessThanOrEqual(150);
    expect(smallBudgetPkg.excludedRecordsCount).toBeGreaterThan(0);
  });

  it('measures retrieval precision and recall on labeled benchmark set', async () => {
    // Ground truth relevant records for 'task-login' (JWT implementation):
    // 1. task-crypto-base (direct dependency)
    // 2. dec-jwt-rs256 (approved signature algorithm)
    // 3. fact-jwt-expiry (constraint on tokens)
    // 4. fact-argon2 (password hashing for login)
    // 5. art-jwt-spec (jwt specification artifact)
    const groundTruthRelevant = new Set([
      'task-crypto-base',
      'dec-jwt-rs256',
      'fact-jwt-expiry',
      'fact-argon2',
      'art-jwt-spec'
    ]);

    const pkg = await retrievalService.retrieveContext({
      projectId: PROJ_A,
      taskId: 'task-login',
      maxTokenBudget: 4000
    });

    const retrievedIds = new Set(pkg.items.map(i => i.recordId));

    let truePositives = 0;
    for (const id of groundTruthRelevant) {
      if (retrievedIds.has(id)) {
        truePositives++;
      }
    }

    const recall = truePositives / groundTruthRelevant.size;
    const precision = truePositives / retrievedIds.size;

    // Report actual benchmark results
    expect(recall).toBeGreaterThanOrEqual(0.8); // At least 80% recall on ground truth
    expect(precision).toBeGreaterThanOrEqual(0.6); // High precision
    expect(truePositives).toBeGreaterThanOrEqual(4);
  });
});
