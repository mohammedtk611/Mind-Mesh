import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { ProviderInteractionService } from '../src/main/services/providerInteractionService';
import { ReviewService } from '../src/main/services/reviewService';
import { ConflictService } from '../src/main/services/conflictService';

describe('Review, Critique, Conflict Detection & Memory Commit Suite', () => {
  let db: SqliteDatabase;
  let providerService: ProviderInteractionService;
  let reviewService: ReviewService;
  let conflictService: ConflictService;

  const PROJ_ID = 'proj-review-test';
  const TASK_ID = 'task-security-eval';

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();
    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    providerService = new ProviderInteractionService(db);
    reviewService = new ReviewService(db);
    conflictService = new ConflictService(db);

    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, goal, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6);
    `, [PROJ_ID, 'Security & Architecture Review', 'Evaluate secure storage and auth', 'active', now, now]);

    await db.query(`
      INSERT INTO tasks (id, project_id, title, description, status, priority, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8);
    `, [TASK_ID, PROJ_ID, 'Implement Secure Credential Storage', 'Store encryption keys using Windows DPAPI', 'in_progress', 'high', now, now]);

    // Insert an approved decision to test conflict detection
    await db.query(`
      INSERT INTO decisions (id, project_id, title, description, rationale, status, approved_at, created_at, updated_at)
      VALUES ('dec-approved-dpapi', $1, 'Use Windows DPAPI for Master Secret', 'Direct OS-level key encryption using CryptProtectData', 'Native Windows protection without external vaults', 'approved', $2, $2, $2);
    `, [PROJ_ID, now]);

    // Insert a confirmed fact to test constraint compliance
    await db.query(`
      INSERT INTO project_facts (id, project_id, fact_type, content, status, source_type, created_at, updated_at)
      VALUES ('fact-win10-req', $1, 'constraint', 'Application must run on standard Windows 10/11 without admin rights', 'confirmed', 'user', $2, $2);
    `, [PROJ_ID, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  it('captures assistant responses and extracts structured sections cleanly', async () => {
    const rawMarkdownResponse = `
### Summary
We propose storing database encryption keys in the Windows Registry under CurrentUser.

### Proposed Result
Implement a registry-based encryption key storage module that reads HKCU\\Software\\MindMesh.

### Assumptions
- Registry access does not require administrator privileges
- CurrentUser branch is isolated per Windows user account

### Supporting Evidence
Windows API RegOpenKeyExW provides access without UAC elevation.

### Risks
Registry keys in plain text can be read by any process running in the same user session.

### Next Steps
1. Create registry helper in native Node addon
2. Implement key derivation with PBKDF2
`;

    const captured = await providerService.captureResponse({
      projectId: PROJ_ID,
      taskId: TASK_ID,
      provider: 'chatgpt',
      captureMethod: 'user_import',
      rawContent: rawMarkdownResponse
    });

    expect(captured).toBeDefined();
    expect(captured.verificationStatus).toBe('unverified');
    expect(captured.reviewStatus).toBe('pending');
    expect(captured.structuredOutput.summary).toContain('storing database encryption keys in the Windows Registry');
    expect(captured.structuredOutput.assumptions?.length).toBeGreaterThanOrEqual(1);
    expect(captured.structuredOutput.risks?.length).toBeGreaterThanOrEqual(1);
  });

  it('detects conflicts between new assistant recommendations and existing approved decisions', async () => {
    // Assistant proposes plaintext key storage, contradicting approved DPAPI decision
    const conflictingContent = `
We recommend avoiding Windows DPAPI because of portability issues. We propose storing keys in a local plaintext .env file.
`;

    const captured = await providerService.captureResponse({
      projectId: PROJ_ID,
      taskId: TASK_ID,
      provider: 'claude',
      captureMethod: 'user_import',
      rawContent: conflictingContent
    });

    const detected = await conflictService.detectConflictsForResponse(PROJ_ID, captured.id, conflictingContent);
    expect(detected.length).toBeGreaterThan(0);

    const conflict = detected[0];
    expect(conflict.description).toContain('Windows DPAPI');
    expect(conflict.severity).toBe('critical');
    expect(conflict.status).toBe('open');

    // Resolve conflict explicitly
    const resolved = await conflictService.resolveConflict(conflict.id, {
      status: 'resolved',
      notes: 'Rejected assistant proposal; adhering to approved DPAPI decision'
    });
    expect(resolved.status).toBe('resolved');
    expect(resolved.resolution).toContain('adhering to approved DPAPI');
  });

  it('evaluates response against project constraints and flags unsupported claims', async () => {
    const responseWithUnsupportedClaim = `
Windows DPAPI is completely uncrackable under all scenarios even if the machine is compromised with kernel rootkits.
`;

    const captured = await providerService.captureResponse({
      projectId: PROJ_ID,
      taskId: TASK_ID,
      provider: 'gemini',
      captureMethod: 'user_import',
      rawContent: responseWithUnsupportedClaim
    });

    const review = await reviewService.createReview({
      projectId: PROJ_ID,
      responseId: captured.id,
      reviewerProvider: 'claude',
      rawCritique: 'The claim that DPAPI is uncrackable against kernel rootkits is factually incorrect and unsupported.'
    });

    expect(review).toBeDefined();
    expect(review.status).toBe('needs_human_review');
    expect(review.findings.length).toBeGreaterThan(0);

    // Human Approval Gate: human approval is distinct from reviewer status
    expect(review.humanApprovalStatus).toBe('pending');

    const humanApprovedReview = await reviewService.recordHumanDecision(review.id, {
      status: 'rejected',
      notes: 'Rejected claims of absolute immunity to kernel compromise'
    });

    expect(humanApprovedReview.humanApprovalStatus).toBe('rejected');
    expect(humanApprovedReview.humanNotes).toContain('Rejected claims');
  });

  it('executes controlled memory update pipeline transactionally with explicit user provenance', async () => {
    const captured = await providerService.captureResponse({
      projectId: PROJ_ID,
      taskId: TASK_ID,
      provider: 'chatgpt',
      captureMethod: 'user_import',
      rawContent: 'Approved proposal: Use SQLite in WAL mode with synchronous=NORMAL for desktop speed and ACID safety.'
    });

    const result = await conflictService.commitResponseToMemory({
      projectId: PROJ_ID,
      responseId: captured.id,
      approvedFacts: [
        { content: 'SQLite WAL mode is enabled for all desktop database operations', factType: 'fact' }
      ],
      approvedDecisions: [
        {
          title: 'Enable SQLite WAL Mode',
          description: 'PRAGMA journal_mode=WAL ensures concurrent readers without blocking writers',
          rationale: 'Maximizes desktop UI responsiveness'
        }
      ],
      createArtifact: {
        name: 'Database Configuration Guide',
        contentText: 'PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;',
        artifactType: 'document'
      }
    });

    expect(result.factsCreated).toBe(1);
    expect(result.decisionsCreated).toBe(1);
    expect(result.artifactId).toBeDefined();

    // Verify database records have user provenance
    const factsRes = await db.query('SELECT * FROM project_facts WHERE content LIKE $1;', ['%WAL mode%']);
    expect(factsRes.rows.length).toBe(1);
    expect(factsRes.rows[0].source_type).toBe('user'); // Provenance assigned to user approval!
    expect(factsRes.rows[0].status).toBe('confirmed');

    const decsRes = await db.query('SELECT * FROM decisions WHERE title = $1;', ['Enable SQLite WAL Mode']);
    expect(decsRes.rows.length).toBe(1);
    expect(decsRes.rows[0].status).toBe('approved');
    expect(decsRes.rows[0].approved_at).toBeDefined();

    // Verification status on the response is now confirmed
    const updatedResp = await db.query('SELECT verification_status FROM assistant_responses WHERE id = $1;', [captured.id]);
    expect(updatedResp.rows[0].verification_status).toBe('confirmed');
  });
});
