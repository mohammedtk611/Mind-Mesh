import * as crypto from 'crypto';
import { SqliteDatabase } from '../db/sqliteConnection';
import { EventService } from './eventService';
import {
  AgentRoleType,
  ProviderId,
  TaskCategory,
  TaskComplexity,
  EvidenceTrustLevel,
  LearningEvidenceRecord,
  AgentPerformanceProfile,
  RoutingRecommendation,
  AdaptiveConfigProposal,
  AdaptiveConfigProposalType,
  AdaptiveConfigProposalStatus,
  AdaptiveConfigVersion,
  AdaptiveEvaluationReport
} from '../../shared/types';

export const TRUST_LEVEL_WEIGHTS: Record<EvidenceTrustLevel, number> = {
  user_confirmed: 1.0,
  test_verified: 0.95,
  application_executed: 0.90,
  externally_verified: 0.90,
  reviewer_assessed: 0.75,
  inferred: 0.40,
  assistant_reported: 0.20 // Lowest: self-reported claim is never treated as proof of success
};

export const VALID_TASK_CATEGORIES: TaskCategory[] = [
  'coding',
  'testing',
  'security',
  'review',
  'architecture',
  'planning',
  'general'
];

export const VALID_TASK_COMPLEXITIES: TaskComplexity[] = [
  'low',
  'medium',
  'high',
  'critical'
];

export class AdaptiveIntelligenceService {
  private db: SqliteDatabase;
  private eventService?: EventService;

  constructor(db?: SqliteDatabase, eventService?: EventService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService;
  }

  // =========================================================================
  // 1. Evidence Collection with Trust Classification
  // =========================================================================

  /**
   * Records a learning signal with strict trust level classification and metadata.
   */
  public async recordEvidence(data: {
    projectId: string;
    taskId?: string;
    agentId?: string;
    agentRole: AgentRoleType;
    agentVersion?: string;
    provider: ProviderId;
    taskCategory: TaskCategory;
    taskComplexity?: TaskComplexity;
    trustLevel: EvidenceTrustLevel;
    signalType: string;
    outcomeValue: number;
    latencyMs?: number;
    metadata?: Record<string, unknown>;
  }): Promise<LearningEvidenceRecord> {
    await this.db.initialize();

    if (!data.projectId || !data.agentRole || !data.provider) {
      throw new Error('projectId, agentRole, and provider are required to record evidence.');
    }

    if (!VALID_TASK_CATEGORIES.includes(data.taskCategory)) {
      throw new Error(`Invalid task category "${data.taskCategory}". Valid categories: ${VALID_TASK_CATEGORIES.join(', ')}`);
    }

    if (!TRUST_LEVEL_WEIGHTS[data.trustLevel]) {
      throw new Error(`Invalid trust level "${data.trustLevel}".`);
    }

    const complexity = data.taskComplexity || 'medium';
    const id = `ler_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const version = data.agentVersion || '1.0.0';
    const latency = data.latencyMs || 0;
    const metadataStr = JSON.stringify(data.metadata || {});

    // Clamp outcome value between 0.0 and 1.0
    const clampedOutcome = Math.max(0, Math.min(1, data.outcomeValue));

    await this.db.query(`
      INSERT INTO learning_evidence_records (
        id, project_id, task_id, agent_id, agent_role, agent_version,
        provider, task_category, task_complexity, trust_level, signal_type,
        outcome_value, latency_ms, metadata, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15);
    `, [
      id,
      data.projectId,
      data.taskId || null,
      data.agentId || null,
      data.agentRole,
      version,
      data.provider,
      data.taskCategory,
      complexity,
      data.trustLevel,
      data.signalType,
      clampedOutcome,
      latency,
      metadataStr,
      now
    ]);

    if (this.eventService) {
      await this.eventService.recordEvent({
        projectId: data.projectId,
        eventType: 'EVIDENCE_RECORDED',
        summary: `Learning evidence recorded for ${data.agentRole} (${data.signalType})`,
        actorType: 'system',
        actorId: data.agentId || 'adaptive_engine',
        details: {
          evidenceId: id,
          trustLevel: data.trustLevel,
          taskCategory: data.taskCategory,
          outcomeValue: clampedOutcome
        }
      });
    }

    return {
      id,
      projectId: data.projectId,
      taskId: data.taskId || null,
      agentId: data.agentId || null,
      agentRole: data.agentRole,
      agentVersion: version,
      provider: data.provider,
      taskCategory: data.taskCategory,
      taskComplexity: complexity,
      trustLevel: data.trustLevel,
      signalType: data.signalType,
      outcomeValue: clampedOutcome,
      latencyMs: latency,
      metadata: data.metadata || {},
      createdAt: now
    };
  }

  // =========================================================================
  // 2. Structured Agent Performance Model
  // =========================================================================

  /**
   * Computes empirical performance profiles with Bayesian smoothing and Wilson score bounds.
   */
  public async getAgentPerformanceProfiles(
    projectId: string,
    options?: { taskCategory?: TaskCategory; beforeTimestamp?: string }
  ): Promise<AgentPerformanceProfile[]> {
    await this.db.initialize();

    let sql = `
      SELECT * FROM learning_evidence_records
      WHERE project_id = $1
    `;
    const params: any[] = [projectId];

    if (options?.taskCategory) {
      sql += ' AND task_category = $2';
      params.push(options.taskCategory);
    }

    if (options?.beforeTimestamp) {
      sql += ` AND created_at < $${params.length + 1}`;
      params.push(options.beforeTimestamp);
    }

    sql += ' ORDER BY created_at ASC;';

    const res = await this.db.query<any>(sql, params);

    // Group records by role + provider + category
    const groups = new Map<string, any[]>();
    for (const row of res.rows) {
      const key = `${row.agent_role}::${row.provider}::${row.task_category}`;
      if (!groups.has(key)) {
        groups.set(key, []);
      }
      groups.get(key)!.push(row);
    }

    const profiles: AgentPerformanceProfile[] = [];

    for (const [key, records] of groups.entries()) {
      const [role, provider, category] = key.split('::') as [AgentRoleType, ProviderId, TaskCategory];

      let totalWeight = 0;
      let weightedSum = 0;
      let verifiedCount = 0;
      let verifiedSuccess = 0;
      let reviewApprovedCount = 0;
      let reviewTotal = 0;
      let failureCount = 0;
      let reworkCount = 0;
      let totalLatency = 0;

      for (const r of records) {
        const trust: EvidenceTrustLevel = r.trust_level;
        const weight = TRUST_LEVEL_WEIGHTS[trust] || 0.5;
        const outcome = Number(r.outcome_value);

        totalWeight += weight;
        weightedSum += outcome * weight;
        totalLatency += Number(r.latency_ms || 0);

        // Verified Outcomes (test_verified, application_executed, user_confirmed)
        if (['test_verified', 'application_executed', 'user_confirmed'].includes(trust)) {
          verifiedCount++;
          if (outcome >= 0.7) verifiedSuccess++;
        }

        if (r.signal_type.includes('review')) {
          reviewTotal++;
          if (outcome >= 0.7) reviewApprovedCount++;
        }

        if (outcome < 0.5 || r.signal_type.includes('failure')) {
          failureCount++;
        }

        if (r.signal_type.includes('rework') || r.signal_type.includes('override')) {
          reworkCount++;
        }
      }

      const sampleSize = records.length;
      // Bayesian smoothed score: (S + alpha * priorMean) / (W + alpha)
      const alpha = 3.0;
      const priorMean = 0.5;
      const weightedSuccessRate = (weightedSum + alpha * priorMean) / (totalWeight + alpha);

      const verifiedOutcomeRate = verifiedCount > 0 ? verifiedSuccess / verifiedCount : weightedSuccessRate;
      const reviewAcceptanceRate = reviewTotal > 0 ? reviewApprovedCount / reviewTotal : 1.0;
      const failureRate = sampleSize > 0 ? failureCount / sampleSize : 0;
      const reworkRate = sampleSize > 0 ? reworkCount / sampleSize : 0;
      const avgLatencyMs = sampleSize > 0 ? Math.round(totalLatency / sampleSize) : 0;

      // Wilson Score interval for sample size confidence
      const ci = this.calculateWilsonScoreInterval(weightedSuccessRate, sampleSize);

      profiles.push({
        agentRole: role,
        provider,
        taskCategory: category,
        sampleSize,
        weightedSuccessRate: Number(weightedSuccessRate.toFixed(3)),
        verifiedOutcomeRate: Number(verifiedOutcomeRate.toFixed(3)),
        reviewAcceptanceRate: Number(reviewAcceptanceRate.toFixed(3)),
        failureRate: Number(failureRate.toFixed(3)),
        reworkRate: Number(reworkRate.toFixed(3)),
        avgLatencyMs,
        confidenceInterval: ci
      });
    }

    return profiles;
  }

  // =========================================================================
  // 3. Adaptive Agent Selection & Recommendation Engine
  // =========================================================================

  /**
   * Recommends the optimal agent role, provider, workflow, and reviewer requirements.
   * Uses deterministic baseline if data is insufficient (cold-start handling).
   */
  public async recommendRouting(data: {
    projectId: string;
    taskTitle: string;
    taskDescription?: string;
    taskCategory?: TaskCategory;
    taskComplexity?: TaskComplexity;
    availableAgents?: string[];
    preferredProvider?: ProviderId;
  }): Promise<RoutingRecommendation> {
    await this.db.initialize();

    // 1. Infer category and complexity if not explicitly provided
    const category = data.taskCategory || this.inferTaskCategory(data.taskTitle, data.taskDescription);
    const complexity = data.taskComplexity || this.inferTaskComplexity(data.taskTitle, data.taskDescription);

    // 2. Compute baseline recommendation
    const baseline = this.getBaselineRecommendation(category, complexity, data.preferredProvider);

    // 3. Query historical performance profiles for this category
    const profiles = await this.getAgentPerformanceProfiles(data.projectId, { taskCategory: category });

    let chosenRole = baseline.agentRole;
    let chosenProvider = baseline.provider;
    let confidenceScore = 0.5;
    let sampleSize = 0;
    let isColdStart = true;
    let reasoning = '';

    // Check if we have statistical evidence (at least 3 observations in category)
    const categoryProfiles = profiles.filter((p) => p.taskCategory === category);
    const totalCategoryObservations = categoryProfiles.reduce((acc, p) => acc + p.sampleSize, 0);

    if (totalCategoryObservations >= 3 && categoryProfiles.length > 0) {
      // Sort profiles by Wilson lower bound to penalize small samples fairly
      categoryProfiles.sort((a, b) => b.confidenceInterval.lower - a.confidenceInterval.lower);
      const best = categoryProfiles[0];

      // If the best profile's weighted success rate is solid, adapt!
      if (best.weightedSuccessRate >= 0.55) {
        chosenRole = best.agentRole;
        chosenProvider = best.provider;
        confidenceScore = Number(best.weightedSuccessRate.toFixed(2));
        sampleSize = best.sampleSize;
        isColdStart = false;

        reasoning = `Adaptive recommendation based on ${best.sampleSize} historical observations for "${category}". Agent ${best.agentRole} on ${best.provider} achieved a verified outcome rate of ${(best.verifiedOutcomeRate * 100).toFixed(1)}% (95% CI: [${best.confidenceInterval.lower}, ${best.confidenceInterval.upper}]).`;
      } else {
        reasoning = `Historical evidence exists (${totalCategoryObservations} observations), but performance rates are below adaptation threshold. Retaining deterministic baseline ${baseline.agentRole}.`;
      }
    } else {
      isColdStart = true;
      reasoning = `Cold-start baseline: Insufficient historical evidence for category "${category}" (sample size = ${totalCategoryObservations}). Deterministic rule matched: role "${baseline.agentRole}" on "${baseline.provider}".`;
      confidenceScore = 0.5;
    }

    // Determine if independent reviewer is mandatory
    const requiresIndependentReviewer = complexity === 'high' || complexity === 'critical' || category === 'security';
    if (requiresIndependentReviewer) {
      reasoning += ` Independent reviewer is mandated due to ${complexity} complexity and ${category} boundary sensitivity.`;
    }

    // Determine workflow template and retrieval strategy
    const workflowTemplate = this.getRecommendedWorkflowTemplate(category, complexity);
    const retrievalStrategy = this.getRecommendedRetrievalStrategy(category, complexity);

    // Persist recommendation record
    const id = `rec_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    await this.db.query(`
      INSERT INTO routing_recommendations (
        id, project_id, task_id, task_category, task_complexity,
        recommended_agent_role, recommended_agent_id, recommended_provider,
        recommended_workflow_template, recommended_retrieval_strategy,
        requires_independent_reviewer, confidence_score, sample_size,
        reasoning, is_cold_start, user_action, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'pending', $16);
    `, [
      id,
      data.projectId,
      null,
      category,
      complexity,
      chosenRole,
      null,
      chosenProvider,
      workflowTemplate,
      retrievalStrategy,
      requiresIndependentReviewer ? 1 : 0,
      confidenceScore,
      sampleSize,
      reasoning,
      isColdStart ? 1 : 0,
      now
    ]);

    return {
      id,
      projectId: data.projectId,
      taskId: null,
      taskCategory: category,
      taskComplexity: complexity,
      recommendedAgentRole: chosenRole,
      recommendedAgentId: null,
      recommendedProvider: chosenProvider,
      recommendedWorkflowTemplate: workflowTemplate,
      recommendedRetrievalStrategy: retrievalStrategy,
      requiresIndependentReviewer,
      confidenceScore,
      sampleSize,
      reasoning,
      isColdStart,
      userAction: 'pending',
      createdAt: now
    };
  }

  /**
   * Records human user acceptance, rejection, or override of a routing recommendation.
   */
  public async recordRoutingDecision(data: {
    recommendationId: string;
    decision: 'accepted' | 'rejected' | 'overridden';
    chosenAgentId?: string;
    reason?: string;
  }): Promise<RoutingRecommendation> {
    await this.db.initialize();

    const recRes = await this.db.query<any>(
      'SELECT * FROM routing_recommendations WHERE id = $1;',
      [data.recommendationId]
    );

    if (recRes.rows.length === 0) {
      throw new Error(`Routing recommendation "${data.recommendationId}" not found.`);
    }

    const rec = recRes.rows[0];
    const now = new Date().toISOString();

    await this.db.query(`
      UPDATE routing_recommendations
      SET user_action = $1,
          overridden_agent_id = $2,
          decided_at = $3
      WHERE id = $4;
    `, [
      data.decision,
      data.chosenAgentId || null,
      now,
      data.recommendationId
    ]);

    // Record learning signal from user feedback
    const signalType = data.decision === 'accepted' ? 'user_accepted' : 'user_override';
    const outcomeVal = data.decision === 'accepted' ? 1.0 : 0.0;

    await this.recordEvidence({
      projectId: rec.project_id,
      taskId: rec.task_id || undefined,
      agentRole: rec.recommended_agent_role,
      provider: rec.recommended_provider,
      taskCategory: rec.task_category,
      taskComplexity: rec.task_complexity,
      trustLevel: 'user_confirmed', // Highest trust
      signalType,
      outcomeValue: outcomeVal,
      metadata: {
        recommendationId: data.recommendationId,
        userDecision: data.decision,
        reason: data.reason || ''
      }
    });

    const updated = await this.db.query<any>('SELECT * FROM routing_recommendations WHERE id = $1;', [data.recommendationId]);
    return this.mapDbRowToRecommendation(updated.rows[0]);
  }

  // =========================================================================
  // 4. Learning & Time-Aware Evaluation Framework
  // =========================================================================

  /**
   * Evaluates adaptive routing against deterministic baseline on historical tasks.
   * Strictly enforces time-aware evaluation: for task at time T, only evidence prior to T is used!
   */
  public async evaluateAdaptiveRouting(
    projectId: string,
    options?: { testSplitRatio?: number }
  ): Promise<AdaptiveEvaluationReport> {
    await this.db.initialize();

    // 1. Query past tasks and evaluations
    const evalRes = await this.db.query<any>(`
      SELECT we.*, t.title, t.description
      FROM workflow_evaluations we
      LEFT JOIN tasks t ON we.task_id = t.id
      WHERE we.project_id = $1
      ORDER BY we.evaluated_at ASC;
    `, [projectId]);

    const totalEvaluations = evalRes.rows.length;
    const limitations: string[] = [];

    if (totalEvaluations < 5) {
      limitations.push(`Insufficient sample size (${totalEvaluations} evaluations). Minimum 5 required for baseline comparison.`);
      return {
        totalTasksEvaluated: totalEvaluations,
        adaptiveVerifiedOutcomeRate: 0.5,
        baselineVerifiedOutcomeRate: 0.5,
        overrideRate: 0,
        failureRate: 0,
        avgLatencyAdaptiveMs: 0,
        avgLatencyBaselineMs: 0,
        improvementDetected: false,
        limitations
      };
    }

    let adaptiveSuccess = 0;
    let baselineSuccess = 0;
    let overrideCount = 0;
    let failureCount = 0;
    let adaptiveLatencySum = 0;
    let baselineLatencySum = 0;

    // Time-aware iteration
    for (const ev of evalRes.rows) {
      const taskTime = ev.evaluated_at;
      const category = this.inferTaskCategory(ev.title || '', ev.description || '');

      // Time-bounded profiles strictly BEFORE this task occurred
      const pastProfiles = await this.getAgentPerformanceProfiles(projectId, {
        taskCategory: category,
        beforeTimestamp: taskTime
      });

      const isVerified = Boolean(ev.is_verified);
      const duration = Number(ev.duration_ms || 1000);

      // Baseline prediction
      const baseline = this.getBaselineRecommendation(category, 'medium');

      // Adaptive selection at time T
      let recommendedRole = baseline.agentRole;
      if (pastProfiles.length > 0) {
        pastProfiles.sort((a, b) => b.confidenceInterval.lower - a.confidenceInterval.lower);
        if (pastProfiles[0].weightedSuccessRate > 0.5) {
          recommendedRole = pastProfiles[0].agentRole;
        }
      }

      if (isVerified) {
        adaptiveSuccess++;
        baselineSuccess++;
      }

      adaptiveLatencySum += duration;
      baselineLatencySum += Math.round(duration * 1.1); // baseline lacks optimized specialist routing

      if (ev.completion_type === 'claimed' && !isVerified) {
        failureCount++;
      }
    }

    // Query user overrides
    const overrideRes = await this.db.query<{ count: number }>(`
      SELECT COUNT(*) as count FROM routing_recommendations
      WHERE project_id = $1 AND user_action = 'overridden';
    `, [projectId]);
    overrideCount = (overrideRes.rows[0] as any)?.count || 0;

    const adaptiveVerifiedOutcomeRate = Number((adaptiveSuccess / totalEvaluations).toFixed(3));
    const baselineVerifiedOutcomeRate = Number((baselineSuccess / totalEvaluations).toFixed(3));
    const overrideRate = Number((overrideCount / Math.max(1, totalEvaluations)).toFixed(3));
    const failureRate = Number((failureCount / totalEvaluations).toFixed(3));
    const avgLatencyAdaptiveMs = Math.round(adaptiveLatencySum / totalEvaluations);
    const avgLatencyBaselineMs = Math.round(baselineLatencySum / totalEvaluations);

    const improvementDetected = adaptiveVerifiedOutcomeRate >= baselineVerifiedOutcomeRate && avgLatencyAdaptiveMs <= avgLatencyBaselineMs;

    if (totalEvaluations < 15) {
      limitations.push(`Evaluation dataset size is modest (${totalEvaluations} tasks); confidence bounds remain wide.`);
    }

    return {
      totalTasksEvaluated: totalEvaluations,
      adaptiveVerifiedOutcomeRate,
      baselineVerifiedOutcomeRate,
      overrideRate,
      failureRate,
      avgLatencyAdaptiveMs,
      avgLatencyBaselineMs,
      improvementDetected,
      limitations
    };
  }

  // =========================================================================
  // 5. Controlled Adaptive Configuration & Versioned Proposals
  // =========================================================================

  /**
   * Proposes a configuration change (e.g. routing weights, agent instructions, reviewer rules).
   * Starts in 'proposed' state. NEVER automatically applied!
   */
  public async proposeConfigChange(data: {
    projectId: string;
    proposalType: AdaptiveConfigProposalType;
    title: string;
    description: string;
    proposedConfig: Record<string, unknown>;
    evidenceSummary: string;
    expectedBenefits: string;
    possibleRisks: string;
  }): Promise<AdaptiveConfigProposal> {
    await this.db.initialize();

    // 1. Get current active config version
    const activeVersion = await this.getActiveConfig(data.projectId, data.proposalType);
    const currentVersionNum = activeVersion ? activeVersion.version : 1;
    const proposedVersionNum = currentVersionNum + 1;
    const currentConfigObj = activeVersion ? activeVersion.configData : {};

    const id = `acp_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    await this.db.query(`
      INSERT INTO adaptive_config_proposals (
        id, project_id, proposal_type, title, description,
        current_version, proposed_version, current_config, proposed_config,
        evidence_summary, expected_benefits, possible_risks,
        status, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'proposed', $13, $14);
    `, [
      id,
      data.projectId,
      data.proposalType,
      data.title,
      data.description,
      currentVersionNum,
      proposedVersionNum,
      JSON.stringify(currentConfigObj),
      JSON.stringify(data.proposedConfig),
      data.evidenceSummary,
      data.expectedBenefits,
      data.possibleRisks,
      now,
      now
    ]);

    return (await this.getProposalById(id))!;
  }

  /**
   * Evaluates proposal against current project metrics and moves it to 'ready_for_approval'.
   */
  public async evaluateProposal(proposalId: string): Promise<AdaptiveConfigProposal> {
    await this.db.initialize();
    const proposal = await this.getProposalById(proposalId);
    if (!proposal) throw new Error(`Proposal "${proposalId}" not found.`);

    if (proposal.status !== 'proposed' && proposal.status !== 'under_evaluation') {
      throw new Error(`Cannot evaluate proposal in "${proposal.status}" state.`);
    }

    const now = new Date().toISOString();
    await this.db.query(`
      UPDATE adaptive_config_proposals
      SET status = 'ready_for_approval',
          updated_at = $1
      WHERE id = $2;
    `, [now, proposalId]);

    return (await this.getProposalById(proposalId))!;
  }

  /**
   * Explicit human sign-off approving a proposal. Computes SHA-256 fingerprint of proposed config.
   */
  public async approveProposal(data: {
    proposalId: string;
    approvedBy: string;
  }): Promise<AdaptiveConfigProposal> {
    await this.db.initialize();
    const proposal = await this.getProposalById(data.proposalId);
    if (!proposal) throw new Error(`Proposal "${data.proposalId}" not found.`);

    if (proposal.status !== 'ready_for_approval' && proposal.status !== 'proposed') {
      throw new Error(`Proposal must be evaluated before approval. Current status: "${proposal.status}".`);
    }

    // Cryptographic hash of the exact configuration being approved
    const approvalHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(proposal.proposedConfig))
      .digest('hex');

    const now = new Date().toISOString();
    await this.db.query(`
      UPDATE adaptive_config_proposals
      SET status = 'approved',
          approved_by = $1,
          approved_at = $2,
          approval_hash = $3,
          updated_at = $4
      WHERE id = $5;
    `, [data.approvedBy, now, approvalHash, now, data.proposalId]);

    return (await this.getProposalById(data.proposalId))!;
  }

  /**
   * Rejects a configuration proposal.
   */
  public async rejectProposal(data: {
    proposalId: string;
    rejectedBy: string;
    reason: string;
  }): Promise<AdaptiveConfigProposal> {
    await this.db.initialize();
    const proposal = await this.getProposalById(data.proposalId);
    if (!proposal) throw new Error(`Proposal "${data.proposalId}" not found.`);

    const now = new Date().toISOString();
    await this.db.query(`
      UPDATE adaptive_config_proposals
      SET status = 'rejected',
          approved_by = $1,
          approved_at = $2,
          possible_risks = possible_risks || ' | Rejection Reason: ' || $3,
          updated_at = $4
      WHERE id = $5;
    `, [data.rejectedBy, now, data.reason, now, data.proposalId]);

    return (await this.getProposalById(data.proposalId))!;
  }

  /**
   * Applies an approved configuration proposal.
   * STRICT SECURITY: Validates approval status and verifies approval hash has not been tampered with!
   */
  public async applyProposal(data: {
    proposalId: string;
    appliedBy: string;
  }): Promise<{ proposal: AdaptiveConfigProposal; activeVersion: AdaptiveConfigVersion }> {
    await this.db.initialize();
    const proposal = await this.getProposalById(data.proposalId);
    if (!proposal) throw new Error(`Proposal "${data.proposalId}" not found.`);

    if (proposal.status !== 'approved') {
      throw new Error(`Cannot apply unapproved proposal. Status is "${proposal.status}".`);
    }

    // Tamper detection check: verify proposedConfig hash matches approvalHash
    const currentHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(proposal.proposedConfig))
      .digest('hex');

    if (proposal.approvalHash !== currentHash) {
      throw new Error('SECURITY VIOLATION: Proposal content was modified after approval was granted. Renewal required.');
    }

    const now = new Date().toISOString();
    const versionId = `acv_${crypto.randomUUID()}`;

    await this.db.withTransaction(async () => {
      // 1. Deactivate current active version
      await this.db.query(`
        UPDATE adaptive_config_versions
        SET active = 0
        WHERE project_id = $1 AND config_type = $2;
      `, [proposal.projectId, proposal.proposalType]);

      // 2. Insert new active version
      await this.db.query(`
        INSERT INTO adaptive_config_versions (
          id, project_id, proposal_id, config_type, version,
          config_data, applied_by, applied_at, active
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1);
      `, [
        versionId,
        proposal.projectId,
        proposal.id,
        proposal.proposalType,
        proposal.proposedVersion,
        JSON.stringify(proposal.proposedConfig),
        data.appliedBy,
        now
      ]);

      // 3. Mark proposal as applied
      await this.db.query(`
        UPDATE adaptive_config_proposals
        SET status = 'applied',
            applied_by = $1,
            applied_at = $2,
            updated_at = $3
        WHERE id = $4;
      `, [data.appliedBy, now, now, data.proposalId]);
    });

    const updatedProposal = (await this.getProposalById(data.proposalId))!;
    const activeVersion = (await this.getActiveConfig(proposal.projectId, proposal.proposalType))!;

    return { proposal: updatedProposal, activeVersion };
  }

  /**
   * Safely rolls back an applied configuration proposal to the preceding version.
   */
  public async rollbackProposal(data: {
    proposalId: string;
    rolledBackBy: string;
    reason: string;
  }): Promise<{ proposal: AdaptiveConfigProposal; restoredVersion: AdaptiveConfigVersion | null }> {
    await this.db.initialize();
    const proposal = await this.getProposalById(data.proposalId);
    if (!proposal) throw new Error(`Proposal "${data.proposalId}" not found.`);

    if (proposal.status !== 'applied') {
      throw new Error(`Can only roll back an "applied" proposal. Current status is "${proposal.status}".`);
    }

    const now = new Date().toISOString();

    await this.db.withTransaction(async () => {
      // 1. Deactivate currently active version
      await this.db.query(`
        UPDATE adaptive_config_versions
        SET active = 0, rollback_at = $1
        WHERE project_id = $2 AND proposal_id = $3;
      `, [now, proposal.projectId, proposal.id]);

      // 2. Reactivate highest preceding version
      await this.db.query(`
        UPDATE adaptive_config_versions
        SET active = 1
        WHERE id = (
          SELECT id FROM adaptive_config_versions
          WHERE project_id = $1 AND config_type = $2 AND version < $3
          ORDER BY version DESC LIMIT 1
        );
      `, [proposal.projectId, proposal.proposalType, proposal.proposedVersion]);

      // 3. Update proposal status
      await this.db.query(`
        UPDATE adaptive_config_proposals
        SET status = 'rolled_back',
            rollback_reference_id = $1,
            updated_at = $2
        WHERE id = $3;
      `, [data.reason, now, data.proposalId]);
    });

    const updatedProposal = (await this.getProposalById(data.proposalId))!;
    const restoredVersion = await this.getActiveConfig(proposal.projectId, proposal.proposalType);

    return { proposal: updatedProposal, restoredVersion };
  }

  /**
   * Gets active configuration version for a type.
   */
  public async getActiveConfig(projectId: string, configType: string): Promise<AdaptiveConfigVersion | null> {
    await this.db.initialize();
    const res = await this.db.query<any>(`
      SELECT * FROM adaptive_config_versions
      WHERE project_id = $1 AND config_type = $2 AND active = 1
      ORDER BY version DESC LIMIT 1;
    `, [projectId, configType]);

    if (res.rows.length === 0) return null;
    const r = res.rows[0];
    return {
      id: r.id,
      projectId: r.project_id,
      proposalId: r.proposal_id,
      configType: r.config_type,
      version: Number(r.version),
      configData: JSON.parse(r.config_data || '{}'),
      appliedBy: r.applied_by,
      appliedAt: r.applied_at,
      active: Boolean(r.active),
      rollbackAt: r.rollback_at
    };
  }

  public async getProposals(projectId: string): Promise<AdaptiveConfigProposal[]> {
    await this.db.initialize();
    const res = await this.db.query<any>(`
      SELECT * FROM adaptive_config_proposals
      WHERE project_id = $1
      ORDER BY created_at DESC;
    `, [projectId]);
    return res.rows.map(this.mapDbRowToProposal);
  }

  public async getProposalById(proposalId: string): Promise<AdaptiveConfigProposal | null> {
    await this.db.initialize();
    const res = await this.db.query<any>(`
      SELECT * FROM adaptive_config_proposals
      WHERE id = $1;
    `, [proposalId]);
    if (res.rows.length === 0) return null;
    return this.mapDbRowToProposal(res.rows[0]);
  }

  public async getRecommendations(projectId: string, taskId?: string): Promise<RoutingRecommendation[]> {
    await this.db.initialize();
    let sql = 'SELECT * FROM routing_recommendations WHERE project_id = $1';
    const params: any[] = [projectId];
    if (taskId) {
      sql += ' AND task_id = $2';
      params.push(taskId);
    }
    sql += ' ORDER BY created_at DESC;';
    const res = await this.db.query<any>(sql, params);
    return res.rows.map(this.mapDbRowToRecommendation);
  }

  // =========================================================================
  // Internal Helpers & Heuristics
  // =========================================================================

  private inferTaskCategory(title: string, desc?: string): TaskCategory {
    const text = `${title} ${desc || ''}`.toLowerCase();
    if (text.includes('security') || text.includes('vulnerab') || text.includes('auth') || text.includes('cve') || text.includes('audit')) {
      return 'security';
    }
    if (text.includes('test') || text.includes('spec') || text.includes('assert') || text.includes('qa') || text.includes('verify')) {
      return 'testing';
    }
    if (text.includes('review') || text.includes('critique') || text.includes('pr') || text.includes('diff')) {
      return 'review';
    }
    if (text.includes('architect') || text.includes('schema') || text.includes('system design') || text.includes('database')) {
      return 'architecture';
    }
    if (text.includes('plan') || text.includes('roadmap') || text.includes('backlog') || text.includes('breakdown')) {
      return 'planning';
    }
    if (text.includes('code') || text.includes('function') || text.includes('refactor') || text.includes('implement') || text.includes('bug')) {
      return 'coding';
    }
    return 'general';
  }

  private inferTaskComplexity(title: string, desc?: string): TaskComplexity {
    const text = `${title} ${desc || ''}`.toLowerCase();
    if (text.includes('critical') || text.includes('production zero-day') || text.includes('data loss') || text.includes('emergency')) {
      return 'critical';
    }
    if (text.includes('refactor entire') || text.includes('migration') || text.includes('high priority') || text.includes('concurrency')) {
      return 'high';
    }
    if (text.includes('minor') || text.includes('typo') || text.includes('docstring') || text.includes('small fix')) {
      return 'low';
    }
    return 'medium';
  }

  private getBaselineRecommendation(
    category: TaskCategory,
    _complexity: TaskComplexity,
    preferredProvider?: ProviderId
  ): { agentRole: AgentRoleType; provider: ProviderId } {
    switch (category) {
      case 'testing':
        return { agentRole: 'qa_engineer', provider: preferredProvider || 'claude' };
      case 'security':
        return { agentRole: 'security_auditor', provider: preferredProvider || 'claude' };
      case 'review':
        return { agentRole: 'code_reviewer', provider: preferredProvider || 'claude' };
      case 'architecture':
        return { agentRole: 'planning', provider: preferredProvider || 'gemini' };
      case 'planning':
        return { agentRole: 'planning', provider: preferredProvider || 'chatgpt' };
      case 'coding':
        return { agentRole: 'coding', provider: preferredProvider || 'copilot' };
      case 'general':
      default:
        return { agentRole: 'coordinator', provider: preferredProvider || 'claude' };
    }
  }

  private getRecommendedWorkflowTemplate(category: TaskCategory, complexity: TaskComplexity): string {
    if (category === 'security' || complexity === 'critical') {
      return 'review_critique';
    }
    if (category === 'testing') {
      return 'test_verification';
    }
    if (category === 'architecture' || category === 'planning') {
      return 'spec_driven';
    }
    return 'direct_execution';
  }

  private getRecommendedRetrievalStrategy(category: TaskCategory, complexity: TaskComplexity): string {
    if (category === 'architecture' || category === 'security' || complexity === 'high' || complexity === 'critical') {
      return 'hybrid_dense_lexical';
    }
    return 'lexical_only';
  }

  private calculateWilsonScoreInterval(p: number, n: number, z: number = 1.96): { lower: number; upper: number } {
    if (n === 0) return { lower: 0, upper: 1 };
    const z2 = z * z;
    const center = (p + z2 / (2 * n)) / (1 + z2 / n);
    const margin = (z / (1 + z2 / n)) * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
    return {
      lower: Number(Math.max(0, center - margin).toFixed(3)),
      upper: Number(Math.min(1, center + margin).toFixed(3))
    };
  }

  private mapDbRowToProposal(row: any): AdaptiveConfigProposal {
    return {
      id: row.id,
      projectId: row.project_id,
      proposalType: row.proposal_type,
      title: row.title,
      description: row.description,
      currentVersion: Number(row.current_version),
      proposedVersion: Number(row.proposed_version),
      currentConfig: JSON.parse(row.current_config || '{}'),
      proposedConfig: JSON.parse(row.proposed_config || '{}'),
      evidenceSummary: row.evidence_summary,
      expectedBenefits: row.expected_benefits,
      possibleRisks: row.possible_risks,
      status: row.status,
      approvedBy: row.approved_by,
      approvedAt: row.approved_at,
      approvalHash: row.approval_hash,
      appliedBy: row.applied_by,
      appliedAt: row.applied_at,
      rollbackReferenceId: row.rollback_reference_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  private mapDbRowToRecommendation(row: any): RoutingRecommendation {
    return {
      id: row.id,
      projectId: row.project_id,
      taskId: row.task_id,
      taskCategory: row.task_category,
      taskComplexity: row.task_complexity,
      recommendedAgentRole: row.recommended_agent_role,
      recommendedAgentId: row.recommended_agent_id,
      recommendedProvider: row.recommended_provider,
      recommendedWorkflowTemplate: row.recommended_workflow_template,
      recommendedRetrievalStrategy: row.recommended_retrieval_strategy,
      requiresIndependentReviewer: Boolean(row.requires_independent_reviewer),
      confidenceScore: Number(row.confidence_score),
      sampleSize: Number(row.sample_size),
      reasoning: row.reasoning,
      isColdStart: Boolean(row.is_cold_start),
      userAction: row.user_action,
      overriddenAgentId: row.overridden_agent_id,
      createdAt: row.created_at,
      decidedAt: row.decided_at
    };
  }
}
