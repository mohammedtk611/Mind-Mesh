import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { MultiAgentCollaborationService } from '../src/main/services/multiAgentCollaborationService';
import { EventService } from '../src/main/services/eventService';
import fs from 'fs';
import path from 'path';

describe('Phase 5 Prompt 4: Advanced Multi-Agent Collaboration and Evidence-Based Review', () => {
  let db: SqliteDatabase;
  let migrator: SqliteMigrator;
  let eventService: EventService;
  let collabService: MultiAgentCollaborationService;

  const testDbPath = path.join(process.cwd(), 'test_advanced_collaboration.sqlite');
  const projectId = 'proj-collab-test';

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
    collabService = new MultiAgentCollaborationService(db, eventService);

    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, description, goal, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7);
    `, [
      projectId,
      'Multi-Agent Collaboration Test Project',
      'Test workspace for multi-agent evidence review workflows',
      'Verify independent reasoning, disagreement tracking, and human escalation',
      'active',
      now,
      now
    ]);

    await db.query(`
      INSERT INTO tasks (id, project_id, title, status, created_at, updated_at)
      VALUES ('task-sec-audit', $1, 'Security Audit Task', 'in_progress', $2, $2);
    `, [projectId, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
    if (fs.existsSync(testDbPath)) {
      try { fs.unlinkSync(testDbPath); } catch {}
    }
  });

  // =========================================================================
  // 1. Schema & Migration 007 Verification
  // =========================================================================
  it('verifies Migration 007 applied collaboration workflows, findings, disagreements, reviews and delegations schemas', async () => {
    const status = await migrator.getStatus();
    const m007 = status.find(m => m.version === '007');
    expect(m007).toBeDefined();
    expect(m007?.applied).toBe(true);

    // Verify tables exist
    const tables = await db.query(`
      SELECT name FROM sqlite_master WHERE type='table' AND name IN (
        'collaboration_workflows',
        'collaboration_findings',
        'collaboration_disagreements',
        'collaboration_reviews',
        'agent_delegations'
      )
    `);
    expect(tables.rows.length).toBe(5);

    // Verify indexes exist
    const indexes = await db.query(`
      SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_c%' OR name = 'idx_ad_project'
    `);
    const indexNames = indexes.rows.map(r => r.name);
    expect(indexNames).toContain('idx_cw_project');
    expect(indexNames).toContain('idx_cw_status');
    expect(indexNames).toContain('idx_cf_collab');
    expect(indexNames).toContain('idx_cd_collab');
    expect(indexNames).toContain('idx_cr_collab');
    expect(indexNames).toContain('idx_ad_project');
  });

  // =========================================================================
  // 2. Persistent Subtask Delegation with Cycle and Depth Checks
  // =========================================================================
  it('persists agent delegations in SQLite and retrieves them', async () => {
    const delegation = await collabService.delegateSubtask({
      projectId,
      coordinatorAgentId: 'agent-coordinator-1',
      targetAgentId: 'agent-specialist-sec',
      taskId: 'task-sec-audit',
      objective: 'Audit JWT token validation logic',
      scope: 'src/main/auth/*',
      requiredOutput: 'Vulnerability report with CVSS scores'
    });

    expect(delegation.id).toMatch(/^del-/);
    expect(delegation.depth).toBe(1);
    expect(delegation.status).toBe('proposed');

    const delegations = await collabService.getDelegations(projectId);
    expect(delegations.length).toBe(1);
    expect(delegations[0].targetAgentId).toBe('agent-specialist-sec');
    expect(delegations[0].objective).toBe('Audit JWT token validation logic');
  });

  it('rejects circular delegations and chains exceeding maximum depth', async () => {
    // 1. Circular check
    await expect(collabService.delegateSubtask({
      projectId,
      coordinatorAgentId: 'agent-A',
      targetAgentId: 'agent-B',
      taskId: 'task-1',
      objective: 'Subtask 1',
      scope: 'test',
      requiredOutput: 'result',
      currentChain: ['agent-A', 'agent-B', 'agent-C'] // agent-B already in chain!
    })).rejects.toThrow(/Circular delegation detected/);

    // 2. Max depth check (> 3)
    await expect(collabService.delegateSubtask({
      projectId,
      coordinatorAgentId: 'agent-D',
      targetAgentId: 'agent-E',
      taskId: 'task-2',
      objective: 'Subtask 2',
      scope: 'test',
      requiredOutput: 'result',
      currentChain: ['agent-A', 'agent-B', 'agent-C', 'agent-D'] // depth 4 > 3
    })).rejects.toThrow(/Maximum delegation depth \(3\) exceeded/);
  });

  // =========================================================================
  // 3. Collaboration Workflows Engine
  // =========================================================================
  it('creates and manages collaboration workflows across supported types', async () => {
    const wf = await collabService.createWorkflow({
      projectId,
      title: 'Database Index Optimization Review',
      workflowType: 'draft_and_critique',
      participatingAgents: ['agent-dba', 'agent-perf-reviewer'],
      maxReviewRounds: 3,
      config: { targetTable: 'events', indexCandidate: 'idx_events_project' }
    });

    expect(wf.id).toMatch(/^collab-/);
    expect(wf.workflowType).toBe('draft_and_critique');
    expect(wf.status).toBe('pending');
    expect(wf.participatingAgents).toEqual(['agent-dba', 'agent-perf-reviewer']);
    expect(wf.maxReviewRounds).toBe(3);

    const fetched = await collabService.getWorkflow(wf.id);
    expect(fetched?.title).toBe('Database Index Optimization Review');

    const projectWfs = await collabService.getWorkflowsForProject(projectId);
    expect(projectWfs.length).toBe(1);
    expect(projectWfs[0].id).toBe(wf.id);
  });

  it('rejects invalid collaboration workflow types', async () => {
    await expect(collabService.createWorkflow({
      projectId,
      title: 'Invalid Workflow',
      workflowType: 'unsupported_type' as any,
      participatingAgents: ['agent-1']
    })).rejects.toThrow(/Invalid workflow type/);
  });

  // =========================================================================
  // 4. Structured Findings with Provenance & Categories
  // =========================================================================
  it('records structured findings with evidence, confidence, and severity', async () => {
    const wf = await collabService.createWorkflow({
      projectId,
      title: 'Security & Performance Audit',
      workflowType: 'specialist_review',
      participatingAgents: ['agent-sec', 'agent-perf']
    });

    const finding = await collabService.addFinding({
      collaborationId: wf.id,
      projectId,
      agentId: 'agent-sec',
      agentRole: 'Security Auditor',
      findingCategory: 'security',
      findingType: 'direct_observation',
      claim: 'Unsanitized user input directly passed to shell execution in backup script.',
      supportingEvidence: ['src/main/services/backupService.ts:L42', 'exec(userDataPath) without quoting'],
      counterEvidence: [],
      confidence: 0.95,
      limitations: ['Static analysis only; runtime dynamic test pending'],
      severity: 'critical'
    });

    expect(finding.id).toMatch(/^fnd-/);
    expect(finding.findingCategory).toBe('security');
    expect(finding.severity).toBe('critical');
    expect(finding.confidence).toBe(0.95);
    expect(finding.reviewStatus).toBe('unreviewed');
    expect(finding.supportingEvidence.length).toBe(2);

    // Workflow status should transition to running
    const updatedWf = await collabService.getWorkflow(wf.id);
    expect(updatedWf?.status).toBe('running');

    const findings = await collabService.getFindings(wf.id);
    expect(findings.length).toBe(1);
    expect(findings[0].claim).toContain('Unsanitized user input');
  });

  // =========================================================================
  // 5. Independent Peer Review & Author Isolation
  // =========================================================================
  it('enforces independent peer review (author cannot review own finding)', async () => {
    const wf = await collabService.createWorkflow({
      projectId,
      title: 'Architecture Review',
      workflowType: 'draft_and_critique',
      participatingAgents: ['agent-author', 'agent-reviewer']
    });

    const finding = await collabService.addFinding({
      collaborationId: wf.id,
      projectId,
      agentId: 'agent-author',
      agentRole: 'Lead Architect',
      findingCategory: 'architecture',
      findingType: 'recommendation',
      claim: 'Migrate to microkernel architecture for provider plugins.',
      supportingEvidence: ['Decouples heavy dependencies'],
      severity: 'medium'
    });

    // Author tries to review own finding -> MUST FAIL
    await expect(collabService.reviewFinding({
      collaborationId: wf.id,
      findingId: finding.id,
      reviewerAgentId: 'agent-author', // Same author!
      reviewerRole: 'Lead Architect',
      verdict: 'verified',
      critiqueNotes: 'I approve my own finding.'
    })).rejects.toThrow(/Independent peer review required/);

    // Independent reviewer conducts review -> SUCCEEDS
    const review = await collabService.reviewFinding({
      collaborationId: wf.id,
      findingId: finding.id,
      reviewerAgentId: 'agent-reviewer',
      reviewerRole: 'Independent Peer Reviewer',
      verdict: 'disputed',
      critiqueNotes: 'Microkernel increases IPC latency and serialization overhead for small local queries.',
      missingEvidence: ['Latency benchmarks on Windows IPC socket vs direct in-process calls'],
      recommendedRevisions: ['Retain monolithic main-process service layer with lazy plugin modules']
    });

    expect(review.verdict).toBe('disputed');
    expect(review.missingEvidence.length).toBe(1);

    // Finding review_status should be updated to 'challenged'
    const findings = await collabService.getFindings(wf.id);
    expect(findings[0].reviewStatus).toBe('challenged');

    const reviews = await collabService.getReviews(wf.id);
    expect(reviews.length).toBe(1);
    expect(reviews[0].reviewerAgentId).toBe('agent-reviewer');
  });

  // =========================================================================
  // 6. Disagreement Ledger & Minority Claim Preservation
  // =========================================================================
  it('records structured disagreements without overwriting or deleting original claims', async () => {
    const wf = await collabService.createWorkflow({
      projectId,
      title: 'Adversarial Code Correctness Assessment',
      workflowType: 'adversarial_review',
      participatingAgents: ['agent-coder', 'agent-adversary']
    });

    // 1. Author's original finding
    const originalFinding = await collabService.addFinding({
      collaborationId: wf.id,
      projectId,
      agentId: 'agent-coder',
      agentRole: 'Backend Developer',
      findingCategory: 'correctness',
      findingType: 'inference',
      claim: 'Transaction isolation level SERIALIZABLE prevents all race conditions in concurrent task dispatch.',
      supportingEvidence: ['SQLite documentation on locking'],
      severity: 'high'
    });

    // 2. Adversary's counter finding
    const challengingFinding = await collabService.addFinding({
      collaborationId: wf.id,
      projectId,
      agentId: 'agent-adversary',
      agentRole: 'Adversarial Challenger',
      findingCategory: 'correctness',
      findingType: 'direct_observation',
      claim: 'SQL.js in WASM single-thread mode does not support multi-process file locking; external process writes cause silent lockouts.',
      supportingEvidence: ['sql-wasm.js runtime specs', 'Windows EPERM on simultaneous open'],
      counterEvidence: ['SQLite doc assumes native C file descriptor locking'],
      severity: 'critical'
    });

    // 3. Record structured disagreement
    const disagreement = await collabService.recordDisagreement({
      collaborationId: wf.id,
      projectId,
      originalFindingId: originalFinding.id,
      challengingFindingId: challengingFinding.id,
      originalAgentId: 'agent-coder',
      challengingAgentId: 'agent-adversary',
      disagreementCategory: 'conflicting_evidence',
      reason: 'WASM in-memory vs native locking semantics conflict.',
      impactAssessment: 'High risk of database corruption if multiple processes attempt concurrent writes.'
    });

    expect(disagreement.status).toBe('open');
    expect(disagreement.disagreementCategory).toBe('conflicting_evidence');

    // CRITICAL SAFETY RULE VERIFICATION:
    // Original finding MUST NOT be deleted or mutated!
    const findingsAfter = await collabService.getFindings(wf.id);
    expect(findingsAfter.length).toBe(2);
    const persistedOriginal = findingsAfter.find(f => f.id === originalFinding.id);
    expect(persistedOriginal?.claim).toBe('Transaction isolation level SERIALIZABLE prevents all race conditions in concurrent task dispatch.');
    expect(persistedOriginal?.reviewStatus).toBe('challenged');

    const disagreements = await collabService.getDisagreements(wf.id);
    expect(disagreements.length).toBe(1);
    expect(disagreements[0].status).toBe('open');
  });

  // =========================================================================
  // 7. Human Resolution Authority
  // =========================================================================
  it('resolves disagreements with user authority and updates finding statuses accordingly', async () => {
    const wf = await collabService.createWorkflow({
      projectId,
      title: 'Human Review Decision Workflow',
      workflowType: 'draft_and_critique',
      participatingAgents: ['agent-A', 'agent-B']
    });

    const f1 = await collabService.addFinding({
      collaborationId: wf.id,
      projectId,
      agentId: 'agent-A',
      agentRole: 'Dev A',
      findingCategory: 'code_quality',
      findingType: 'recommendation',
      claim: 'Use Promise.allSettled for parallel provider query fanout.',
      severity: 'low'
    });

    const f2 = await collabService.addFinding({
      collaborationId: wf.id,
      projectId,
      agentId: 'agent-B',
      agentRole: 'Dev B',
      findingCategory: 'code_quality',
      findingType: 'recommendation',
      claim: 'Use bounded worker pool (p-limit) to avoid provider rate limiting.',
      severity: 'medium'
    });

    const disagreement = await collabService.recordDisagreement({
      collaborationId: wf.id,
      projectId,
      originalFindingId: f1.id,
      challengingFindingId: f2.id,
      originalAgentId: 'agent-A',
      challengingAgentId: 'agent-B',
      disagreementCategory: 'incomplete_implementation',
      reason: 'Unbounded Promise.all triggers 429 Too Many Requests.',
      impactAssessment: 'External API failure under load.'
    });

    // Human user reviews and accepts the challenge
    const resolved = await collabService.resolveDisagreement({
      disagreementId: disagreement.id,
      resolutionDecision: 'accept_challenge',
      resolutionNotes: 'Accepted rate-limiting bounded worker pool recommendation to protect API quotas.',
      resolvedBy: 'Lead Engineer (Human)'
    });

    expect(resolved.status).toBe('resolved');
    expect(resolved.resolutionDecision).toBe('accept_challenge');
    expect(resolved.resolvedBy).toBe('Lead Engineer (Human)');

    // Verify finding statuses updated: f1 rejected, f2 accepted
    const findings = await collabService.getFindings(wf.id);
    const updatedF1 = findings.find(f => f.id === f1.id);
    const updatedF2 = findings.find(f => f.id === f2.id);
    expect(updatedF1?.reviewStatus).toBe('rejected');
    expect(updatedF2?.reviewStatus).toBe('accepted');
  });

  // =========================================================================
  // 8. Debate Limiter & Zero Forced Consensus (Automatic User Escalation)
  // =========================================================================
  it('escalates to user when max review rounds reached with open disagreements (never forces consensus)', async () => {
    const wf = await collabService.createWorkflow({
      projectId,
      title: 'Deadlocked Architectural Debate',
      workflowType: 'consensus_escalation',
      participatingAgents: ['agent-proponent', 'agent-skeptic'],
      maxReviewRounds: 3
    });

    const f1 = await collabService.addFinding({
      collaborationId: wf.id,
      projectId,
      agentId: 'agent-proponent',
      agentRole: 'Proponent',
      findingCategory: 'architecture',
      findingType: 'inference',
      claim: 'Replace SQLite with client-server PostgreSQL.',
      severity: 'high'
    });

    const f2 = await collabService.addFinding({
      collaborationId: wf.id,
      projectId,
      agentId: 'agent-skeptic',
      agentRole: 'Skeptic',
      findingCategory: 'architecture',
      findingType: 'inference',
      claim: 'PostgreSQL violates offline-first desktop constraint.',
      severity: 'critical'
    });

    await collabService.recordDisagreement({
      collaborationId: wf.id,
      projectId,
      originalFindingId: f1.id,
      challengingFindingId: f2.id,
      originalAgentId: 'agent-proponent',
      challengingAgentId: 'agent-skeptic',
      disagreementCategory: 'conflicting_evidence',
      reason: 'Architectural constraint violation.',
      impactAssessment: 'Application cannot run without external server.'
    });

    // Round 1 -> 2
    const step1 = await collabService.advanceWorkflow(wf.id);
    expect(step1.actionTaken).toBe('advanced_to_round_2');
    expect(step1.escalatedToUser).toBe(false);

    // Round 2 -> 3
    const step2 = await collabService.advanceWorkflow(wf.id);
    expect(step2.actionTaken).toBe('advanced_to_round_3');
    expect(step2.escalatedToUser).toBe(false);

    // Round 3 (Max reached!) -> ESCALATE TO USER
    const step3 = await collabService.advanceWorkflow(wf.id);
    expect(step3.actionTaken).toBe('escalated_to_user');
    expect(step3.escalatedToUser).toBe(true);
    expect(step3.openDisagreements).toBe(1);

    const escalatedWf = await collabService.getWorkflow(wf.id);
    expect(escalatedWf?.status).toBe('escalated');
    expect(escalatedWf?.summary).toContain('Escalated to user');

    // Both findings remain intact in database (zero forced consensus)
    const findings = await collabService.getFindings(wf.id);
    expect(findings.length).toBe(2);
  });

  // =========================================================================
  // 9. Context Isolation for Independent Agents
  // =========================================================================
  it('enforces context isolation for independent_analysis in generation round', async () => {
    const wf = await collabService.createWorkflow({
      projectId,
      title: 'Independent Performance Evaluation',
      workflowType: 'independent_analysis',
      participatingAgents: ['agent-A', 'agent-B']
    });

    // Agent A adds finding
    await collabService.addFinding({
      collaborationId: wf.id,
      projectId,
      agentId: 'agent-A',
      agentRole: 'Analyst A',
      findingCategory: 'performance',
      findingType: 'direct_observation',
      claim: 'CPU usage spikes to 100% during vector indexing.',
      severity: 'medium'
    });

    // Agent B adds finding
    await collabService.addFinding({
      collaborationId: wf.id,
      projectId,
      agentId: 'agent-B',
      agentRole: 'Analyst B',
      findingCategory: 'performance',
      findingType: 'direct_observation',
      claim: 'Memory allocation reaches 1.2 GB during full text scan.',
      severity: 'medium'
    });

    // Check context for Agent A: should ONLY see Agent A findings
    const ctxA = await collabService.getIsolatedContextForAgent(wf.id, 'agent-A');
    expect(ctxA.isolationEnforced).toBe(true);
    expect(ctxA.stage).toBe('independent_generation');
    expect(ctxA.allowedFindings.length).toBe(1);
    expect(ctxA.allowedFindings[0].agentId).toBe('agent-A');

    // Check context for Agent B: should ONLY see Agent B findings
    const ctxB = await collabService.getIsolatedContextForAgent(wf.id, 'agent-B');
    expect(ctxB.isolationEnforced).toBe(true);
    expect(ctxB.allowedFindings.length).toBe(1);
    expect(ctxB.allowedFindings[0].agentId).toBe('agent-B');
  });

  // =========================================================================
  // 10. Down Migration 007
  // =========================================================================
  it('rolls back Migration 007 cleanly via down SQL script', async () => {
    const downSqlPath = path.join(process.cwd(), 'migrations', '007_phase5_advanced_collaboration.down.sql');
    const downSql = fs.readFileSync(downSqlPath, 'utf-8');
    const statements = downSql.split(';').map(s => s.trim()).filter(s => s.length > 0);
    for (const stmt of statements) {
      await db.query(stmt);
    }

    // Collaboration tables should be dropped
    const tables = await db.query(`
      SELECT name FROM sqlite_master WHERE type='table' AND name IN (
        'collaboration_workflows',
        'collaboration_findings',
        'collaboration_disagreements',
        'collaboration_reviews',
        'agent_delegations'
      )
    `);
    expect(tables.rows.length).toBe(0);
  });
});
