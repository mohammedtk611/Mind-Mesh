import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { CrossProjectKnowledgeService } from '../src/main/services/crossProjectKnowledgeService';
import { RetrievalService } from '../src/main/services/retrievalService';
import { EventService } from '../src/main/services/eventService';
import fs from 'fs';
import path from 'path';

describe('Phase 5 Prompt 2: Controlled Cross-Project Knowledge Sharing Engine', () => {
  let db: SqliteDatabase;
  let migrator: SqliteMigrator;
  let eventService: EventService;
  let sharingService: CrossProjectKnowledgeService;
  let retrievalService: RetrievalService;

  const testDbPath = path.join(process.cwd(), 'test_cross_project_sharing.sqlite');
  const projectAId = 'proj-alpha-core';
  const projectBId = 'proj-beta-client';
  const projectCId = 'proj-gamma-unauthorized';

  beforeEach(async () => {
    if (fs.existsSync(testDbPath)) {
      try { fs.unlinkSync(testDbPath); } catch {}
    }
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(testDbPath);
    await db.initialize();
    migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    eventService = new EventService(db);
    sharingService = new CrossProjectKnowledgeService(db, eventService);
    retrievalService = new RetrievalService(db, sharingService);

    const now = new Date().toISOString();

    // 1. Create Project A (Core Backend Platform)
    await db.query(`
      INSERT INTO projects (id, name, description, goal, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7);
    `, [
      projectAId,
      'Project Alpha Platform',
      'Core enterprise backend platform with Node.js and SQLite',
      'Build scalable backend architecture',
      'active',
      now,
      now
    ]);

    // 2. Create Project B (Authorized Frontend Web App)
    await db.query(`
      INSERT INTO projects (id, name, description, goal, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7);
    `, [
      projectBId,
      'Project Beta Web',
      'Client facing React and TypeScript application consuming Alpha services',
      'Deliver intuitive web experience with React and TypeScript',
      'active',
      now,
      now
    ]);

    // 3. Create Project C (Isolated / Unauthorized Third-Party)
    await db.query(`
      INSERT INTO projects (id, name, description, goal, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7);
    `, [
      projectCId,
      'Project Gamma Isolated',
      'Experimental legacy Vue and Python project',
      'Test isolated legacy prototypes with Python and Vue',
      'active',
      now,
      now
    ]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
    if (fs.existsSync(testDbPath)) {
      try { fs.unlinkSync(testDbPath); } catch {}
    }
  });

  // =========================================================================
  // 1. Database Schema & Migration 005 Verification
  // =========================================================================
  it('verifies Migration 005 applied cross-project sharing schemas and indexes correctly', async () => {
    const status = await migrator.getStatus();
    const m5 = status.find((m) => m.version === '005');
    expect(m5).toBeDefined();
    expect(m5?.applied).toBe(true);

    const tablesRes = await db.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('cross_project_shares', 'cross_project_share_history', 'project_knowledge_adoptions');"
    );
    const tableNames = tablesRes.rows.map((r) => r.name);
    expect(tableNames).toContain('cross_project_shares');
    expect(tableNames).toContain('cross_project_share_history');
    expect(tableNames).toContain('project_knowledge_adoptions');

    // Verify foreign key cascades and column constraints
    const columnsRes = await db.query<{ name: string; type: string }>(
      "PRAGMA table_info(cross_project_shares);"
    );
    const colNames = columnsRes.rows.map((c) => c.name);
    expect(colNames).toContain('source_project_id');
    expect(colNames).toContain('sharing_scope');
    expect(colNames).toContain('target_project_ids');
    expect(colNames).toContain('sanitized_content');
    expect(colNames).toContain('raw_content_hash');
    expect(colNames).toContain('sanitization_log');
    expect(colNames).toContain('status');
  });

  // =========================================================================
  // 2. Secret Scanning and Automated Redaction Engine
  // =========================================================================
  it('detects and redacts OpenAI, Anthropic, GitHub, AWS, DB URLs, Bearer tokens, and high-entropy secrets', () => {
    const rawContentWithSecrets = `
# Production Integration Config
OpenAI API: sk-1234567890abcdef1234567890abcdef12345678
Anthropic API: sk-ant-api03-abcdef1234567890abcdef1234567890abcdef1234567890
GitHub Token: ghp_1234567890abcdefghijklmnopqrstuvwxyz123456
AWS Access Key: AKIAIOSFODNN7EXAMPLE
Postgres URL: postgres://app_user:SuperSecretPassword99!@db.internal.net:5432/main_db
Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.t-IDcSemACt8x4iTMC6Y5
Private RSA:
-----BEGIN RSA PRIVATE KEY-----
MIIEowIBAAKCAQEA0Yq49xQ5+v0R8Y...fake_private_key...
-----END RSA PRIVATE KEY-----
Custom Random Secret: zK9#mQ2$vL8*xP1@nB4&wR7^tY3%
`;

    const result = sharingService.scanAndRedactSecrets(rawContentWithSecrets);

    expect(result.isSafe).toBe(false);
    expect(result.detectedSecrets.length).toBeGreaterThanOrEqual(7);

    // Verify redactions
    expect(result.sanitizedContent).not.toContain('sk-1234567890');
    expect(result.sanitizedContent).toContain('[REDACTED_SECRET:OPENAI_API_KEY]');

    expect(result.sanitizedContent).not.toContain('sk-ant-api03');
    expect(result.sanitizedContent).toContain('[REDACTED_SECRET:ANTHROPIC_API_KEY]');

    expect(result.sanitizedContent).not.toContain('ghp_1234567890');
    expect(result.sanitizedContent).toContain('[REDACTED_SECRET:GITHUB_TOKEN]');

    expect(result.sanitizedContent).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(result.sanitizedContent).toContain('[REDACTED_SECRET:AWS_ACCESS_KEY]');

    expect(result.sanitizedContent).not.toContain('SuperSecretPassword99!');
    expect(result.sanitizedContent).toContain('[REDACTED_SECRET:DB_PASSWORD]');

    expect(result.sanitizedContent).not.toContain('Bearer eyJhbGciOiJIUzI1NiIs');
    expect(result.sanitizedContent).toContain('[REDACTED_SECRET:BEARER_TOKEN]');

    expect(result.sanitizedContent).not.toContain('-----BEGIN RSA PRIVATE KEY-----');
    expect(result.sanitizedContent).toContain('[REDACTED_SECRET:PRIVATE_KEY]');
  });

  // =========================================================================
  // 3. Knowledge Eligibility and Proposing Shares
  // =========================================================================
  it('enforces knowledge eligibility rules and rejects unapproved decisions and unconfirmed facts', async () => {
    const now = new Date().toISOString();

    // 1. Insert an unapproved decision into Project A
    const unapprovedDecId = 'dec-unapproved-1';
    await db.query(`
      INSERT INTO decisions (id, project_id, title, description, status, proposed_by_type, evidence, created_at, updated_at)
      VALUES ($1, $2, $3, $4, 'proposed', 'user', '{}', $5, $6);
    `, [unapprovedDecId, projectAId, 'Draft Database Choice', 'Still debating NoSQL vs SQLite', now, now]);

    // Attempt to propose unapproved decision -> MUST REJECT
    await expect(
      sharingService.proposeShare({
        sourceProjectId: projectAId,
        entityType: 'decision',
        entityId: unapprovedDecId,
        sharingCategory: 'design_decision',
        sharingScope: 'authorized_project_wide',
        title: 'Database Choice',
        summary: 'Draft database evaluation',
        rawContent: 'Draft notes on databases'
      })
    ).rejects.toThrow(/Only approved decisions can be shared cross-project/);

    // 2. Insert an approved decision into Project A
    const approvedDecId = 'dec-approved-1';
    await db.query(`
      INSERT INTO decisions (id, project_id, title, description, status, proposed_by_type, evidence, created_at, updated_at, approved_at)
      VALUES ($1, $2, $3, $4, 'approved', 'user', '{}', $5, $6, $7);
    `, [approvedDecId, projectAId, 'SQLite WASM Persistence', 'Authoritative local SQLite database with versioned migrations', now, now, now]);

    // Propose approved decision -> MUST SUCCEED
    const share = await sharingService.proposeShare({
      sourceProjectId: projectAId,
      entityType: 'decision',
      entityId: approvedDecId,
      sharingCategory: 'architectural_pattern',
      sharingScope: 'authorized_project_wide',
      title: 'SQLite WASM Persistence Pattern',
      summary: 'Reusable pattern for browser/Electron SQLite persistence',
      rawContent: 'Use sql.js with indexed/file backed transactions and WAL mode.'
    });

    expect(share).toBeDefined();
    expect(share.status).toBe('proposed');
    expect(share.sharingCategory).toBe('architectural_pattern');
    expect(share.sourceProjectId).toBe(projectAId);
    expect(share.rawContentHash).toBeDefined();
  });

  it('rejects invalid categories and empty target projects for selected_projects scope', async () => {
    await expect(
      sharingService.proposeShare({
        sourceProjectId: projectAId,
        entityType: 'note',
        entityId: 'note-1',
        sharingCategory: 'invalid_category' as any,
        sharingScope: 'authorized_project_wide',
        title: 'Invalid',
        summary: 'Invalid category test',
        rawContent: 'Sample content'
      })
    ).rejects.toThrow(/Invalid sharing category/);

    await expect(
      sharingService.proposeShare({
        sourceProjectId: projectAId,
        entityType: 'note',
        entityId: 'note-2',
        sharingCategory: 'technical_solution',
        sharingScope: 'selected_projects',
        targetProjectIds: [], // Empty target projects list
        title: 'Empty Targets',
        summary: 'Testing validation',
        rawContent: 'Sample content'
      })
    ).rejects.toThrow(/requires at least one target project ID/);
  });

  // =========================================================================
  // 4. Approval Lifecycle & Immutable Audit Trail
  // =========================================================================
  it('manages full approval lifecycle with immutable audit history', async () => {
    // 1. Propose
    const share = await sharingService.proposeShare({
      sourceProjectId: projectAId,
      entityType: 'workflow',
      entityId: 'wf-ci-cd',
      sharingCategory: 'workflow_pattern',
      sharingScope: 'selected_projects',
      targetProjectIds: [projectBId],
      title: 'Zero-Downtime Migration Workflow',
      summary: 'Multi-step safe schema migration workflow',
      rawContent: 'Run pre-checks, execute migration in transaction, verify foreign keys.'
    });

    expect(share.status).toBe('proposed');

    // 2. Approve
    const approved = await sharingService.approveShare({
      shareId: share.id,
      approvedBy: 'lead-architect',
      approvalNotes: 'Audited and verified safe for Project Beta'
    });

    expect(approved.status).toBe('shared');
    expect(approved.approvedBy).toBe('lead-architect');
    expect(approved.approvedAt).toBeDefined();

    // 3. Inspect Audit History
    const history = await sharingService.getShareHistory(share.id);
    expect(history.length).toBe(2);
    expect(history[0].transition).toBe('proposed');
    expect(history[1].transition).toBe('approved');
    expect(history[1].toStatus).toBe('shared');
    expect(history[1].actorId).toBe('lead-architect');
  });

  // =========================================================================
  // 5. Sharing Scopes and Strict Isolation Enforcement
  // =========================================================================
  it('enforces sharing scopes: project_private, selected_projects, and authorized_project_wide', async () => {
    // Share 1: project_private (Never visible outside Project A)
    const sharePrivate = await sharingService.proposeShare({
      sourceProjectId: projectAId,
      entityType: 'solution',
      entityId: 'sol-private',
      sharingCategory: 'technical_solution',
      sharingScope: 'project_private',
      title: 'Private Internal Optimization',
      summary: 'Private to Alpha only',
      rawContent: 'Internal algorithm'
    });
    await sharingService.approveShare({ shareId: sharePrivate.id, approvedBy: 'lead-dev' });

    // Share 2: selected_projects (Visible ONLY to Project B, NOT Project C)
    const shareSelected = await sharingService.proposeShare({
      sourceProjectId: projectAId,
      entityType: 'pattern',
      entityId: 'pat-auth',
      sharingCategory: 'architectural_pattern',
      sharingScope: 'selected_projects',
      targetProjectIds: [projectBId],
      title: 'JWT Session Token Architecture',
      summary: 'Token exchange for web clients',
      rawContent: 'Header based bearer exchange pattern.'
    });
    await sharingService.approveShare({ shareId: shareSelected.id, approvedBy: 'lead-dev' });

    // Share 3: authorized_project_wide (Visible to both Project B and Project C)
    const shareWide = await sharingService.proposeShare({
      sourceProjectId: projectAId,
      entityType: 'template',
      entityId: 'tpl-logging',
      sharingCategory: 'implementation_pattern',
      sharingScope: 'authorized_project_wide',
      title: 'Structured JSON Logging Standard',
      summary: 'Universal logger standard',
      rawContent: 'Emit timestamp, level, correlationId, and message.'
    });
    await sharingService.approveShare({ shareId: shareWide.id, approvedBy: 'lead-dev' });

    // 1. Query from Project B (Authorized for selected and project_wide)
    const bResults = await sharingService.getSharedForProject(projectBId);
    const bTitles = bResults.map((r) => r.title);

    expect(bTitles).toContain('JWT Session Token Architecture');
    expect(bTitles).toContain('Structured JSON Logging Standard');
    expect(bTitles).not.toContain('Private Internal Optimization'); // Private excluded

    // 2. Query from Project C (Unauthorized for selected_projects)
    const cResults = await sharingService.getSharedForProject(projectCId);
    const cTitles = cResults.map((r) => r.title);

    expect(cTitles).toContain('Structured JSON Logging Standard'); // Wide allowed
    expect(cTitles).not.toContain('JWT Session Token Architecture'); // Selected strictly DENIED
    expect(cTitles).not.toContain('Private Internal Optimization'); // Private strictly DENIED

    // 3. Query from Project A (Own project cannot consume its own shares as cross-project)
    const aResults = await sharingService.getSharedForProject(projectAId);
    expect(aResults.length).toBe(0);
  });

  // =========================================================================
  // 6. Immediate Revocation Cutoff
  // =========================================================================
  it('instantly cuts off access upon revocation and updates audit trail', async () => {
    // 1. Create and approve a shared pattern
    const share = await sharingService.proposeShare({
      sourceProjectId: projectAId,
      entityType: 'solution',
      entityId: 'sol-security-fix',
      sharingCategory: 'troubleshooting_procedure',
      sharingScope: 'authorized_project_wide',
      title: 'Emergency Hotfix Procedure',
      summary: 'Procedure to patch zero-day exploit',
      rawContent: 'Immediate firewall rule deployment.'
    });
    await sharingService.approveShare({ shareId: share.id, approvedBy: 'security-officer' });

    // Verify it is initially accessible to Project B
    let bResults = await sharingService.getSharedForProject(projectBId);
    expect(bResults.some((r) => r.id === share.id)).toBe(true);

    // 2. Revoke the share immediately
    const revoked = await sharingService.revokeShare({
      shareId: share.id,
      revokedBy: 'compliance-auditor',
      reason: 'Procedure is deprecated and replaced by automated mitigation.'
    });

    expect(revoked.status).toBe('revoked');
    expect(revoked.sharingScope).toBe('revoked');
    expect(revoked.revokedBy).toBe('compliance-auditor');
    expect(revoked.revokedAt).toBeDefined();

    // 3. Immediately verify Project B CANNOT retrieve it anymore
    bResults = await sharingService.getSharedForProject(projectBId);
    expect(bResults.some((r) => r.id === share.id)).toBe(false);

    // 4. Verify history contains revoked event
    const history = await sharingService.getShareHistory(share.id);
    const lastEvent = history[history.length - 1];
    expect(lastEvent.transition).toBe('revoked');
    expect(lastEvent.toStatus).toBe('revoked');
    expect(lastEvent.actorId).toBe('compliance-auditor');
  });

  // =========================================================================
  // 7. Compatibility Evaluation
  // =========================================================================
  it('evaluates compatibility: compatible for matching stack, incompatible for conflicting stack', async () => {
    // Share with React + TypeScript techStack
    const reactShare = await sharingService.proposeShare({
      sourceProjectId: projectAId,
      entityType: 'pattern',
      entityId: 'pat-react-hook',
      sharingCategory: 'implementation_pattern',
      sharingScope: 'authorized_project_wide',
      title: 'Custom React Query Cache Hook',
      summary: 'Optimized state fetching hook for React applications',
      rawContent: 'UseQuery wrapper with retry exponential backoff.',
      compatibilityMetadata: {
        techStack: ['React', 'TypeScript'],
        frameworks: ['React Query']
      }
    });
    await sharingService.approveShare({ shareId: reactShare.id, approvedBy: 'lead' });

    // Project B (React & TypeScript) -> evaluates as 'compatible'
    const bResults = await sharingService.getSharedForProject(projectBId);
    const bMatch = bResults.find((r) => r.id === reactShare.id);
    expect(bMatch).toBeDefined();
    expect(bMatch?.compatibilityRating).toBe('compatible');
    expect(bMatch?.relevanceScore).toBeGreaterThanOrEqual(75);

    // Project C (Vue & Python) -> evaluates as 'incompatible' due to React conflict
    const cResults = await sharingService.getSharedForProject(projectCId);
    const cMatch = cResults.find((r) => r.id === reactShare.id);
    expect(cMatch).toBeDefined();
    expect(cMatch?.compatibilityRating).toBe('incompatible');
    expect(cMatch?.compatibilityReasons.some((r) => r.includes('conflicting technology'))).toBe(true);
  });

  // =========================================================================
  // 8. Target Project Adoption and Exclusion
  // =========================================================================
  it('allows destination project to adopt or exclude shared items with immediate retrieval filtering', async () => {
    const share = await sharingService.proposeShare({
      sourceProjectId: projectAId,
      entityType: 'template',
      entityId: 'tpl-starter',
      sharingCategory: 'project_template',
      sharingScope: 'authorized_project_wide',
      title: 'Monorepo Lerna Starter Template',
      summary: 'Project configuration starter',
      rawContent: 'Root package.json workspaces setup.'
    });
    await sharingService.approveShare({ shareId: share.id, approvedBy: 'lead' });

    // 1. Project B adopts the share
    const adoption = await sharingService.adoptShare({
      projectId: projectBId,
      shareId: share.id,
      notes: 'Adopted for Q4 monorepo migration'
    });
    expect(adoption.adoptionStatus).toBe('adopted');

    let bResults = await sharingService.getSharedForProject(projectBId);
    expect(bResults.find((r) => r.id === share.id)?.adoptionStatus).toBe('adopted');

    // 2. Project B excludes the share (e.g. team decides not to use monorepo)
    const exclusion = await sharingService.excludeShare({
      projectId: projectBId,
      shareId: share.id,
      reason: 'Rejected in favor of standalone repository structure'
    });
    expect(exclusion.adoptionStatus).toBe('excluded');

    // 3. Verify share is now excluded from Project B retrieval
    bResults = await sharingService.getSharedForProject(projectBId);
    expect(bResults.some((r) => r.id === share.id)).toBe(false);
  });

  // =========================================================================
  // 9. RetrievalService Integration & Provenance Tagging
  // =========================================================================
  it('integrates cross-project knowledge into RetrievalService with provenance tags and compatibility badges', async () => {
    // Setup approved cross-project share from Project A
    const share = await sharingService.proposeShare({
      sourceProjectId: projectAId,
      entityType: 'solution',
      entityId: 'sol-sqlite-wal',
      sharingCategory: 'technical_solution',
      sharingScope: 'authorized_project_wide',
      title: 'WAL Mode Concurrency Tuning',
      summary: 'Pragma journal_mode=WAL for high-throughput SQLite read-write concurrency',
      rawContent: 'PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;'
    });
    await sharingService.approveShare({ shareId: share.id, approvedBy: 'lead' });

    // 1. Retrieve context with default options (includeCrossProject: false)
    const localOnlyContext = await retrievalService.retrieveContext(projectBId);
    const hasCrossProjectItem = localOnlyContext.items.some(
      (item) => item.entityType === 'cross_project_knowledge'
    );
    expect(hasCrossProjectItem).toBe(false); // Strict isolation by default

    // 2. Retrieve context with includeCrossProject: true
    const sharedContext = await retrievalService.retrieveContext({
      projectId: projectBId,
      includeCrossProject: true
    });

    const cpItem = sharedContext.items.find((item) => item.entityType === 'cross_project_knowledge');
    expect(cpItem).toBeDefined();
    expect(cpItem?.title).toContain('[Cross-Project: Project Alpha Platform]');
    expect(cpItem?.title).toContain('WAL Mode Concurrency Tuning');
    expect(cpItem?.provenanceTag).toBe('[Cross-Project: Project Alpha Platform]');
    expect(cpItem?.inclusionReason).toContain('Cross-project technical_solution');

    // 3. Verify compiled prompt markdown includes dedicated section
    expect(sharedContext.compiledPrompt).toContain('## Cross-Project Reusable Knowledge (Approved & Sanitized):');
    expect(sharedContext.compiledPrompt).toContain('[Cross-Project: Project Alpha Platform] WAL Mode Concurrency Tuning');
  });

  // =========================================================================
  // 10. Atomic Transactions and Rollback Safety
  // =========================================================================
  it('rolls back database modifications cleanly if an error occurs during proposal or approval', async () => {
    const initialShares = await db.query('SELECT COUNT(*) as count FROM cross_project_shares;');
    const initialCount = (initialShares.rows[0] as any).count;

    // Simulate invalid operation: proposing share with non-existent source project
    await expect(
      sharingService.proposeShare({
        sourceProjectId: 'non-existent-project-id',
        entityType: 'solution',
        entityId: 'sol-ghost',
        sharingCategory: 'technical_solution',
        sharingScope: 'authorized_project_wide',
        title: 'Ghost Share',
        summary: 'Should fail',
        rawContent: 'Content'
      })
    ).rejects.toThrow(/does not exist/);

    const postShares = await db.query('SELECT COUNT(*) as count FROM cross_project_shares;');
    const postCount = (postShares.rows[0] as any).count;
    expect(postCount).toBe(initialCount); // Zero orphan records created
  });
});
