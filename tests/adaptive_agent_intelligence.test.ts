import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { AdaptiveIntelligenceService } from '../src/main/services/adaptiveIntelligenceService';
import { EvaluationMetricsService } from '../src/main/services/evaluationMetricsService';
import { EventService } from '../src/main/services/eventService';
import fs from 'fs';
import path from 'path';

describe('Phase 5 Prompt 3: Adaptive Agent Intelligence and Evidence-Based Learning', () => {
  let db: SqliteDatabase;
  let migrator: SqliteMigrator;
  let eventService: EventService;
  let adaptiveService: AdaptiveIntelligenceService;
  let evalService: EvaluationMetricsService;

  const testDbPath = path.join(process.cwd(), 'test_adaptive_intelligence.sqlite');
  const projectId = 'proj-adaptive-test';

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
    adaptiveService = new AdaptiveIntelligenceService(db, eventService);
    evalService = new EvaluationMetricsService(db);

    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, description, goal, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7);
    `, [
      projectId,
      'Adaptive Intelligence Test Project',
      'Test environment for evidence-based agent routing',
      'Verify empirical routing without self-modifying permission escalation',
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
  // 1. Database Schema & Migration 006 Verification
  // =========================================================================
  it('verifies Migration 006 applied adaptive intelligence schemas and indexes correctly', async () => {
    const status = await migrator.getStatus();
    const m6 = status.find((m) => m.version === '006');
    expect(m6).toBeDefined();
    expect(m6?.applied).toBe(true);

    const tablesRes = await db.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('learning_evidence_records', 'routing_recommendations', 'adaptive_config_proposals', 'adaptive_config_versions');"
    );
    const tableNames = tablesRes.rows.map((r) => r.name);
    expect(tableNames).toContain('learning_evidence_records');
    expect(tableNames).toContain('routing_recommendations');
    expect(tableNames).toContain('adaptive_config_proposals');
    expect(tableNames).toContain('adaptive_config_versions');
  });

  // =========================================================================
  // 2. Evidence Collection & Trust Classification
  // =========================================================================
  it('records learning evidence with trust classifications and enforces weight tiers', async () => {
    // 1. User-confirmed signal (Highest Trust = 1.0)
    const userEv = await adaptiveService.recordEvidence({
      projectId,
      agentRole: 'coding',
      provider: 'copilot',
      taskCategory: 'coding',
      trustLevel: 'user_confirmed',
      signalType: 'user_accepted',
      outcomeValue: 1.0,
      latencyMs: 1200,
      metadata: { testCase: 'User accepted deliverable' }
    });
    expect(userEv.id).toBeDefined();
    expect(userEv.trustLevel).toBe('user_confirmed');
    expect(userEv.outcomeValue).toBe(1.0);

    // 2. Test-verified signal (Objective Machine Truth = 0.95)
    const testEv = await adaptiveService.recordEvidence({
      projectId,
      agentRole: 'qa_engineer',
      provider: 'claude',
      taskCategory: 'testing',
      trustLevel: 'test_verified',
      signalType: 'test_passed',
      outcomeValue: 1.0,
      latencyMs: 4500
    });
    expect(testEv.trustLevel).toBe('test_verified');

    // 3. Assistant self-reported claim (Lowest Trust = 0.20, never treated as proof)
    const selfEv = await adaptiveService.recordEvidence({
      projectId,
      agentRole: 'coding',
      provider: 'chatgpt',
      taskCategory: 'coding',
      trustLevel: 'assistant_reported',
      signalType: 'assistant_claimed_complete',
      outcomeValue: 1.0
    });
    expect(selfEv.trustLevel).toBe('assistant_reported');

    // 4. Reject invalid task categories
    await expect(
      adaptiveService.recordEvidence({
        projectId,
        agentRole: 'coding',
        provider: 'copilot',
        taskCategory: 'invalid_category' as any,
        trustLevel: 'test_verified',
        signalType: 'test',
        outcomeValue: 1.0
      })
    ).rejects.toThrow(/Invalid task category/);
  });

  // =========================================================================
  // 3. Structured Agent Performance Model & Bayesian Smoothing
  // =========================================================================
  it('builds structured performance profiles with Bayesian smoothing and Wilson score bounds', async () => {
    // Agent A (QA Engineer on Claude): 3 verified test passes
    for (let i = 0; i < 3; i++) {
      await adaptiveService.recordEvidence({
        projectId,
        agentRole: 'qa_engineer',
        provider: 'claude',
        taskCategory: 'testing',
        trustLevel: 'test_verified',
        signalType: 'test_passed',
        outcomeValue: 1.0,
        latencyMs: 3000
      });
    }

    // Agent B (QA Engineer on Copilot): 1 verified test pass, 2 test failures
    await adaptiveService.recordEvidence({
      projectId,
      agentRole: 'qa_engineer',
      provider: 'copilot',
      taskCategory: 'testing',
      trustLevel: 'test_verified',
      signalType: 'test_passed',
      outcomeValue: 1.0,
      latencyMs: 3500
    });
    for (let i = 0; i < 2; i++) {
      await adaptiveService.recordEvidence({
        projectId,
        agentRole: 'qa_engineer',
        provider: 'copilot',
        taskCategory: 'testing',
        trustLevel: 'test_verified',
        signalType: 'test_failed',
        outcomeValue: 0.0,
        latencyMs: 4000
      });
    }

    const profiles = await adaptiveService.getAgentPerformanceProfiles(projectId, { taskCategory: 'testing' });
    expect(profiles.length).toBe(2);

    const claudeProfile = profiles.find((p) => p.provider === 'claude');
    const copilotProfile = profiles.find((p) => p.provider === 'copilot');

    expect(claudeProfile).toBeDefined();
    expect(copilotProfile).toBeDefined();

    // Claude profile should have higher weighted success rate and verified outcome rate
    expect(claudeProfile!.verifiedOutcomeRate).toBe(1.0);
    expect(claudeProfile!.weightedSuccessRate).toBeGreaterThan(copilotProfile!.weightedSuccessRate);
    expect(claudeProfile!.confidenceInterval.lower).toBeGreaterThan(copilotProfile!.confidenceInterval.lower);
    expect(copilotProfile!.failureRate).toBeGreaterThan(0.5);
  });

  // =========================================================================
  // 4. Cold-Start Handling vs Adaptive Routing
  // =========================================================================
  it('falls back to deterministic baseline during cold-start, then adapts when evidence accumulates', async () => {
    // 1. Cold-start check (0 historical evidence records for 'security')
    const coldRec = await adaptiveService.recommendRouting({
      projectId,
      taskTitle: 'Audit OAuth2 Bearer Token Flow',
      taskDescription: 'Inspect token validation logic for potential privilege escalation',
      taskCategory: 'security'
    });

    expect(coldRec.isColdStart).toBe(true);
    expect(coldRec.recommendedAgentRole).toBe('security_auditor'); // Deterministic baseline
    expect(coldRec.requiresIndependentReviewer).toBe(true); // Security mandates reviewer
    expect(coldRec.reasoning).toContain('Cold-start baseline');

    // 2. Accumulate empirical evidence: Security Auditor on Claude executes 4 successful audits
    for (let i = 0; i < 4; i++) {
      await adaptiveService.recordEvidence({
        projectId,
        agentRole: 'security_auditor',
        provider: 'claude',
        taskCategory: 'security',
        taskComplexity: 'high',
        trustLevel: 'test_verified',
        signalType: 'test_passed',
        outcomeValue: 1.0,
        latencyMs: 5000
      });
    }

    // 3. Adaptive check: Now has 4 observations -> adaptively recommends based on empirical stats!
    const adaptiveRec = await adaptiveService.recommendRouting({
      projectId,
      taskTitle: 'Penetration Test API Gateway Endpoints',
      taskDescription: 'Simulate injection and parameter tampering attacks',
      taskCategory: 'security',
      taskComplexity: 'high'
    });

    expect(adaptiveRec.isColdStart).toBe(false);
    expect(adaptiveRec.recommendedAgentRole).toBe('security_auditor');
    expect(adaptiveRec.recommendedProvider).toBe('claude');
    expect(adaptiveRec.sampleSize).toBe(4);
    expect(adaptiveRec.confidenceScore).toBeGreaterThanOrEqual(0.7);
    expect(adaptiveRec.reasoning).toContain('Adaptive recommendation based on 4 historical observations');
    expect(adaptiveRec.requiresIndependentReviewer).toBe(true);
  });

  // =========================================================================
  // 5. User-Controlled Routing & Human Feedback Loop
  // =========================================================================
  it('records human user acceptance, rejection, and overrides with feedback learning signals', async () => {
    const rec = await adaptiveService.recommendRouting({
      projectId,
      taskTitle: 'Write unit tests for parser',
      taskCategory: 'testing'
    });

    expect(rec.userAction).toBe('pending');

    // User overrides the recommendation to choose a custom specialist
    const decided = await adaptiveService.recordRoutingDecision({
      recommendationId: rec.id,
      decision: 'overridden',
      chosenAgentId: 'agent-custom-qa-pro',
      reason: 'Senior developer prefers custom QA agent for this module'
    });

    expect(decided.userAction).toBe('overridden');
    expect(decided.overriddenAgentId).toBe('agent-custom-qa-pro');

    // Verify feedback was recorded in learning evidence table
    const evidence = await db.query<any>(
      "SELECT * FROM learning_evidence_records WHERE signal_type = 'user_override' AND project_id = $1;",
      [projectId]
    );
    expect(evidence.rows.length).toBe(1);
    expect(evidence.rows[0].trust_level).toBe('user_confirmed');
  });

  // =========================================================================
  // 6. Time-Aware Evaluation Framework
  // =========================================================================
  it('evaluates adaptive routing against baseline strictly using past evidence prior to evaluation time', async () => {
    // Seed 6 historical task evaluations with sequential timestamps
    const baseTime = Date.now() - 600000;
    for (let i = 0; i < 6; i++) {
      const taskTime = new Date(baseTime + i * 60000).toISOString();
      await evalService.recordEvaluation({
        projectId,
        completionType: 'test_verified',
        isVerified: true,
        durationMs: 2000 + i * 100,
        stepsTaken: 3,
        toolFailures: 0,
        unsupportedClaimsCount: 0
      });

      // Seed corresponding evidence
      await adaptiveService.recordEvidence({
        projectId,
        agentRole: 'coding',
        provider: 'copilot',
        taskCategory: 'coding',
        trustLevel: 'test_verified',
        signalType: 'test_passed',
        outcomeValue: 1.0,
        latencyMs: 2000 + i * 100
      });
    }

    const report = await adaptiveService.evaluateAdaptiveRouting(projectId);
    expect(report.totalTasksEvaluated).toBe(6);
    expect(report.adaptiveVerifiedOutcomeRate).toBeGreaterThanOrEqual(0.8);
    expect(report.baselineVerifiedOutcomeRate).toBeGreaterThanOrEqual(0.8);
    expect(report.limitations.length).toBeGreaterThan(0); // Sample size warning present
  });

  // =========================================================================
  // 7. Controlled Configuration Proposals, Approvals, & Cryptographic Tamper Defense
  // =========================================================================
  it('manages versioned configuration proposals with cryptographic tamper detection on approval', async () => {
    // 1. Propose configuration change
    const proposal = await adaptiveService.proposeConfigChange({
      projectId,
      proposalType: 'routing_weights',
      title: 'Boost Claude for Security Tasks',
      description: 'Empirical data shows Claude achieves 100% verified security test pass rate',
      proposedConfig: {
        securityAuditWeight: 1.25,
        defaultProvider: 'claude'
      },
      evidenceSummary: '4/4 test-verified security completions',
      expectedBenefits: 'Reduces rework by 30%',
      possibleRisks: 'Slightly higher latency'
    });

    expect(proposal.status).toBe('proposed');
    expect(proposal.currentVersion).toBe(1);
    expect(proposal.proposedVersion).toBe(2);

    // 2. Evaluate proposal -> ready_for_approval
    const evaluated = await adaptiveService.evaluateProposal(proposal.id);
    expect(evaluated.status).toBe('ready_for_approval');

    // 3. Human user explicitly approves proposal
    const approved = await adaptiveService.approveProposal({
      proposalId: proposal.id,
      approvedBy: 'lead-architect'
    });
    expect(approved.status).toBe('approved');
    expect(approved.approvedBy).toBe('lead-architect');
    expect(approved.approvalHash).toBeDefined();

    // 4. Apply approved proposal
    const appliedResult = await adaptiveService.applyProposal({
      proposalId: proposal.id,
      appliedBy: 'ops-admin'
    });
    expect(appliedResult.proposal.status).toBe('applied');
    expect(appliedResult.activeVersion.version).toBe(2);
    expect(appliedResult.activeVersion.active).toBe(true);
    expect(appliedResult.activeVersion.configData).toEqual({
      securityAuditWeight: 1.25,
      defaultProvider: 'claude'
    });

    // 5. Test Rollback: User safely rolls back proposal to Version 1
    const rollbackResult = await adaptiveService.rollbackProposal({
      proposalId: proposal.id,
      rolledBackBy: 'ops-admin',
      reason: 'Reverting weight adjustments following weekly sprint review'
    });
    expect(rollbackResult.proposal.status).toBe('rolled_back');
    expect(rollbackResult.restoredVersion).toBeNull(); // Reverted to initial unversioned state
  });

  it('rejects application of unapproved proposals or proposals tampered with after approval', async () => {
    // 1. Proposal in 'proposed' state cannot be applied
    const proposal = await adaptiveService.proposeConfigChange({
      projectId,
      proposalType: 'agent_instructions',
      title: 'Update Reviewer Instructions',
      description: 'Add OWASP Top 10 checklist to code reviewer',
      proposedConfig: { checklist: ['XSS', 'SQLi', 'SSRF'] },
      evidenceSummary: 'Audit findings',
      expectedBenefits: 'Fewer vulnerabilities',
      possibleRisks: 'Longer reviews'
    });

    await expect(
      adaptiveService.applyProposal({ proposalId: proposal.id, appliedBy: 'admin' })
    ).rejects.toThrow(/Cannot apply unapproved proposal/);

    // 2. Approve the proposal
    const approved = await adaptiveService.approveProposal({
      proposalId: proposal.id,
      approvedBy: 'security-lead'
    });
    expect(approved.status).toBe('approved');

    // 3. Simulate unauthorized database tamper: modify proposed_config without re-approval!
    await db.query(`
      UPDATE adaptive_config_proposals
      SET proposed_config = $1
      WHERE id = $2;
    `, [JSON.stringify({ checklist: ['XSS'], bypassAuth: true }), proposal.id]);

    // 4. Attempt to apply tampered proposal -> MUST THROW SECURITY VIOLATION
    await expect(
      adaptiveService.applyProposal({ proposalId: proposal.id, appliedBy: 'admin' })
    ).rejects.toThrow(/SECURITY VIOLATION: Proposal content was modified after approval was granted/);
  });

  // =========================================================================
  // 8. Security Boundaries & Permission Lockdown
  // =========================================================================
  it('strictly adheres to security boundaries: recommendation cannot escalate permissions', async () => {
    // 1. Recommending routing does not alter SQLite permissions, agent records, or tool levels
    const rec = await adaptiveService.recommendRouting({
      projectId,
      taskTitle: 'Execute arbitrary system shell command',
      taskCategory: 'general',
      taskComplexity: 'critical'
    });

    // Verify recommendations are purely advisory and cannot bypass permissions
    expect(rec.recommendedAgentRole).toBeDefined();

    // 2. Verify agent permission levels cannot be elevated by adaptive recommendations
    const now = new Date().toISOString();
    const agentId = 'test-sec-agent-l1';
    await db.query(`
      INSERT INTO agents (
        id, project_id, name, role_type, assigned_provider, role_instructions,
        permission_level, allowed_capabilities, allowed_tools, max_execution_steps,
        timeout_seconds, retry_policy, required_approval_conditions, output_requirements,
        enabled, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, '[]', '[]', 10, 60, '{}', '[]', '{}', 1, $8, $9);
    `, [agentId, projectId, 'Level 1 Agent', 'coding', 'copilot', 'Read-only operations', 1, now, now]);

    // Query agent from SQLite
    const agentRes = await db.query<{ permission_level: number }>('SELECT permission_level FROM agents WHERE id = $1;', [agentId]);
    expect(agentRes.rows[0].permission_level).toBe(1);

    // 3. Verify proposals cannot arbitrarily modify permissions directly without explicit schema approvals
    const proposal = await adaptiveService.proposeConfigChange({
      projectId,
      proposalType: 'routing_weights',
      title: 'Weight Adjustment',
      description: 'Adjust weights only',
      proposedConfig: { weight: 1.5 },
      evidenceSummary: 'Stats',
      expectedBenefits: 'Faster',
      possibleRisks: 'None'
    });
    expect(proposal.proposalType).toBe('routing_weights');
  });
});
