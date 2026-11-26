import { SqliteDatabase } from '../db/sqliteConnection';
import { EventService } from './eventService';
import { ConflictService } from './conflictService';
import {
  AgentDelegation,
  CollaborationStrategy,
  CollaborationWorkflow,
  CollaborationWorkflowType,
  CollaborationWorkflowStatus,
  CollaborationFinding,
  FindingCategory,
  FindingType,
  FindingSeverity,
  FindingReviewStatus,
  CollaborationDisagreement,
  DisagreementCategory,
  DisagreementStatus,
  DisagreementResolution,
  CollaborationReview,
  ReviewVerdict
} from '../../shared/types';

export class MultiAgentCollaborationService {
  private db: SqliteDatabase;
  private eventService?: EventService;
  private conflictService?: ConflictService;
  private maxDelegationDepth = 3;

  constructor(db?: SqliteDatabase, eventService?: EventService, conflictService?: ConflictService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService;
    this.conflictService = conflictService;
  }

  // =========================================================================
  // 1. Persistent Subtask Delegation (SQLite-backed)
  // =========================================================================

  /**
   * Delegates a subtask from a coordinator agent to a specialist agent with depth and cycle checks.
   * Persists to SQLite table `agent_delegations`.
   */
  public async delegateSubtask(data: {
    projectId?: string;
    coordinatorAgentId: string;
    targetAgentId: string;
    taskId: string;
    objective: string;
    scope: string;
    requiredOutput: string;
    currentChain?: string[];
  }): Promise<AgentDelegation> {
    const chain = data.currentChain || [data.coordinatorAgentId];

    // 1. Circular delegation check
    if (chain.includes(data.targetAgentId)) {
      throw new Error(`Circular delegation detected: Agent "${data.targetAgentId}" is already present in delegation chain [${chain.join(' -> ')}]`);
    }

    // 2. Maximum depth check
    const currentDepth = chain.length;
    if (currentDepth > this.maxDelegationDepth) {
      throw new Error(`Maximum delegation depth (${this.maxDelegationDepth}) exceeded by chain [${chain.join(' -> ')} -> ${data.targetAgentId}]`);
    }

    const delegationId = `del-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const projectId = data.projectId || 'default-project';

    const delegation: AgentDelegation = {
      id: delegationId,
      projectId,
      coordinatorAgentId: data.coordinatorAgentId,
      targetAgentId: data.targetAgentId,
      taskId: data.taskId,
      objective: data.objective,
      scope: data.scope,
      requiredOutput: data.requiredOutput,
      depth: currentDepth,
      status: 'proposed',
      createdAt: now
    };

    await this.db.query(`
      INSERT INTO agent_delegations (
        id, project_id, coordinator_agent_id, target_agent_id, task_id,
        objective, scope, required_output, depth, status, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    `, [
      delegation.id,
      delegation.projectId,
      delegation.coordinatorAgentId,
      delegation.targetAgentId,
      delegation.taskId || null,
      delegation.objective,
      delegation.scope,
      delegation.requiredOutput,
      delegation.depth,
      delegation.status,
      delegation.createdAt
    ]);

    if (this.eventService) {
      await this.eventService.recordEvent({
        projectId,
        eventType: 'agent_delegated',
        actorType: 'assistant',
        actorId: data.coordinatorAgentId,
        taskId: data.taskId,
        summary: `Delegated subtask to ${data.targetAgentId} (depth ${currentDepth})`,
        details: {
          delegationId,
          coordinator: data.coordinatorAgentId,
          target: data.targetAgentId,
          objective: data.objective,
          depth: currentDepth
        },
        verificationStatus: 'unverified'
      });
    }

    return delegation;
  }

  /**
   * Retrieves all delegations for a project from SQLite.
   */
  public async getDelegations(projectId: string): Promise<AgentDelegation[]> {
    const res = await this.db.query(`
      SELECT * FROM agent_delegations
      WHERE project_id = $1
      ORDER BY created_at ASC
    `, [projectId]);

    return res.rows.map(r => ({
      id: r.id,
      projectId: r.project_id,
      coordinatorAgentId: r.coordinator_agent_id,
      targetAgentId: r.target_agent_id,
      taskId: r.task_id,
      objective: r.objective,
      scope: r.scope,
      requiredOutput: r.required_output,
      depth: r.depth,
      status: r.status,
      createdAt: r.created_at
    }));
  }

  // =========================================================================
  // 2. Collaboration Workflows Engine (Prompt 4)
  // =========================================================================

  /**
   * Creates a structured multi-agent collaboration workflow.
   * Supported types: independent_analysis, draft_and_critique, specialist_review, adversarial_review, consensus_escalation.
   */
  public async createWorkflow(data: {
    projectId: string;
    taskId?: string;
    title: string;
    workflowType: CollaborationWorkflowType;
    participatingAgents: string[];
    maxReviewRounds?: number;
    config?: Record<string, unknown>;
  }): Promise<CollaborationWorkflow> {
    if (!data.projectId) {
      throw new Error('Project ID is required to create a collaboration workflow.');
    }
    if (!data.title || data.title.trim() === '') {
      throw new Error('Workflow title is required.');
    }
    if (!data.participatingAgents || data.participatingAgents.length === 0) {
      throw new Error('At least one participating agent must be specified.');
    }

    const validTypes: CollaborationWorkflowType[] = [
      'independent_analysis',
      'draft_and_critique',
      'specialist_review',
      'adversarial_review',
      'consensus_escalation'
    ];
    if (!validTypes.includes(data.workflowType)) {
      throw new Error(`Invalid workflow type: "${data.workflowType}". Valid types: ${validTypes.join(', ')}`);
    }

    const workflowId = `collab-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const maxRounds = data.maxReviewRounds && data.maxReviewRounds > 0 ? data.maxReviewRounds : 3;
    const configStr = JSON.stringify(data.config || {});
    const agentsStr = JSON.stringify(data.participatingAgents);

    const workflow: CollaborationWorkflow = {
      id: workflowId,
      projectId: data.projectId,
      taskId: data.taskId || null,
      title: data.title,
      workflowType: data.workflowType,
      status: 'pending',
      participatingAgents: data.participatingAgents,
      maxReviewRounds: maxRounds,
      currentRound: 1,
      config: data.config || {},
      summary: `Initiated ${data.workflowType} workflow with ${data.participatingAgents.length} agents.`,
      createdAt: now,
      updatedAt: now
    };

    await this.db.query(`
      INSERT INTO collaboration_workflows (
        id, project_id, task_id, title, workflow_type, status,
        participating_agents, max_review_rounds, current_round, config, summary, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
    `, [
      workflow.id,
      workflow.projectId,
      workflow.taskId,
      workflow.title,
      workflow.workflowType,
      workflow.status,
      agentsStr,
      workflow.maxReviewRounds,
      workflow.currentRound,
      configStr,
      workflow.summary,
      workflow.createdAt,
      workflow.updatedAt
    ]);

    if (this.eventService) {
      await this.eventService.recordEvent({
        projectId: data.projectId,
        eventType: 'workflow_created',
        actorType: 'system',
        actorId: 'collaboration_engine',
        taskId: data.taskId,
        summary: `Created collaboration workflow: ${data.title} (${data.workflowType})`,
        details: {
          workflowId,
          type: data.workflowType,
          agents: data.participatingAgents,
          maxRounds
        }
      });
    }

    return workflow;
  }

  /**
   * Retrieves a collaboration workflow by ID.
   */
  public async getWorkflow(workflowId: string): Promise<CollaborationWorkflow | null> {
    const res = await this.db.query(`
      SELECT * FROM collaboration_workflows WHERE id = $1
    `, [workflowId]);

    if (res.rows.length === 0) return null;
    const r = res.rows[0];

    return {
      id: r.id,
      projectId: r.project_id,
      taskId: r.task_id,
      title: r.title,
      workflowType: r.workflow_type as CollaborationWorkflowType,
      status: r.status as CollaborationWorkflowStatus,
      participatingAgents: JSON.parse(r.participating_agents || '[]'),
      maxReviewRounds: r.max_review_rounds,
      currentRound: r.current_round,
      config: JSON.parse(r.config || '{}'),
      summary: r.summary,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  /**
   * Retrieves all collaboration workflows for a project.
   */
  public async getWorkflowsForProject(projectId: string): Promise<CollaborationWorkflow[]> {
    const res = await this.db.query(`
      SELECT * FROM collaboration_workflows
      WHERE project_id = $1
      ORDER BY created_at DESC
    `, [projectId]);

    return res.rows.map(r => ({
      id: r.id,
      projectId: r.project_id,
      taskId: r.task_id,
      title: r.title,
      workflowType: r.workflow_type as CollaborationWorkflowType,
      status: r.status as CollaborationWorkflowStatus,
      participatingAgents: JSON.parse(r.participating_agents || '[]'),
      maxReviewRounds: r.max_review_rounds,
      currentRound: r.current_round,
      config: JSON.parse(r.config || '{}'),
      summary: r.summary,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  // =========================================================================
  // 3. Structured Findings (`collaboration_findings`)
  // =========================================================================

  /**
   * Submits a structured finding from an agent participating in a collaboration workflow.
   */
  public async addFinding(data: {
    collaborationId: string;
    projectId: string;
    taskId?: string;
    agentId: string;
    agentRole: string;
    roundNumber?: number;
    findingCategory: FindingCategory;
    findingType: FindingType;
    claim: string;
    supportingEvidence?: string[];
    counterEvidence?: string[];
    confidence?: number;
    limitations?: string[];
    severity?: FindingSeverity;
  }): Promise<CollaborationFinding> {
    const workflow = await this.getWorkflow(data.collaborationId);
    if (!workflow) {
      throw new Error(`Collaboration workflow not found: ${data.collaborationId}`);
    }

    if (['completed', 'cancelled', 'failed'].includes(workflow.status)) {
      throw new Error(`Cannot add finding: workflow is currently "${workflow.status}".`);
    }

    const roundNum = data.roundNumber || workflow.currentRound;
    const findingId = `fnd-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const confidence = typeof data.confidence === 'number' ? Math.max(0, Math.min(1, data.confidence)) : 0.8;
    const severity: FindingSeverity = data.severity || 'info';

    const finding: CollaborationFinding = {
      id: findingId,
      collaborationId: data.collaborationId,
      projectId: data.projectId,
      taskId: data.taskId || workflow.taskId || null,
      agentId: data.agentId,
      agentRole: data.agentRole,
      roundNumber: roundNum,
      findingCategory: data.findingCategory,
      findingType: data.findingType,
      claim: data.claim,
      supportingEvidence: data.supportingEvidence || [],
      counterEvidence: data.counterEvidence || [],
      confidence,
      limitations: data.limitations || [],
      severity,
      reviewStatus: 'unreviewed',
      createdAt: now
    };

    await this.db.query(`
      INSERT INTO collaboration_findings (
        id, collaboration_id, project_id, task_id, agent_id, agent_role,
        round_number, finding_category, finding_type, claim,
        supporting_evidence, counter_evidence, confidence, limitations,
        severity, review_status, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
    `, [
      finding.id,
      finding.collaborationId,
      finding.projectId,
      finding.taskId,
      finding.agentId,
      finding.agentRole,
      finding.roundNumber,
      finding.findingCategory,
      finding.findingType,
      finding.claim,
      JSON.stringify(finding.supportingEvidence),
      JSON.stringify(finding.counterEvidence),
      finding.confidence,
      JSON.stringify(finding.limitations),
      finding.severity,
      finding.reviewStatus,
      finding.createdAt
    ]);

    // Advance workflow status from pending to running if needed
    if (workflow.status === 'pending') {
      await this.db.query(`
        UPDATE collaboration_workflows
        SET status = 'running', updated_at = $1
        WHERE id = $2
      `, [now, workflow.id]);
    }

    if (this.eventService) {
      await this.eventService.recordEvent({
        projectId: data.projectId,
        eventType: 'finding_recorded',
        actorType: 'assistant',
        actorId: data.agentId,
        taskId: data.taskId,
        summary: `Finding recorded by ${data.agentRole}: "${data.claim.substring(0, 80)}"`,
        details: {
          collaborationId: data.collaborationId,
          findingId,
          category: data.findingCategory,
          type: data.findingType,
          confidence
        }
      });
    }

    return finding;
  }

  /**
   * Retrieves findings for a collaboration workflow with optional filters.
   */
  public async getFindings(
    collaborationId: string,
    options?: { roundNumber?: number; agentId?: string }
  ): Promise<CollaborationFinding[]> {
    let sql = `SELECT * FROM collaboration_findings WHERE collaboration_id = $1`;
    const params: any[] = [collaborationId];

    if (options?.roundNumber !== undefined) {
      params.push(options.roundNumber);
      sql += ` AND round_number = $${params.length}`;
    }
    if (options?.agentId) {
      params.push(options.agentId);
      sql += ` AND agent_id = $${params.length}`;
    }

    sql += ` ORDER BY round_number ASC, created_at ASC`;

    const res = await this.db.query(sql, params);
    return res.rows.map(r => ({
      id: r.id,
      collaborationId: r.collaboration_id,
      projectId: r.project_id,
      taskId: r.task_id,
      agentId: r.agent_id,
      agentRole: r.agent_role,
      roundNumber: r.round_number,
      findingCategory: r.finding_category as FindingCategory,
      findingType: r.finding_type as FindingType,
      claim: r.claim,
      supportingEvidence: JSON.parse(r.supporting_evidence || '[]'),
      counterEvidence: JSON.parse(r.counter_evidence || '[]'),
      confidence: r.confidence,
      limitations: JSON.parse(r.limitations || '[]'),
      severity: r.severity as FindingSeverity,
      reviewStatus: r.review_status as FindingReviewStatus,
      createdAt: r.created_at
    }));
  }

  // =========================================================================
  // 4. Structured Evidence-Based Reviews (`collaboration_reviews`)
  // =========================================================================

  /**
   * Reviews a finding with a formal verdict and evidence critique.
   * Reviewer agent CANNOT be the same agent who authored the finding.
   */
  public async reviewFinding(data: {
    collaborationId: string;
    findingId: string;
    reviewerAgentId: string;
    reviewerRole: string;
    verdict: ReviewVerdict;
    critiqueNotes: string;
    missingEvidence?: string[];
    recommendedRevisions?: string[];
  }): Promise<CollaborationReview> {
    const findingRes = await this.db.query(`
      SELECT * FROM collaboration_findings WHERE id = $1 AND collaboration_id = $2
    `, [data.findingId, data.collaborationId]);

    if (findingRes.rows.length === 0) {
      throw new Error(`Finding not found: ${data.findingId} in workflow ${data.collaborationId}`);
    }
    const finding = findingRes.rows[0];

    // Independent review invariant: Agent cannot review their own finding
    if (finding.agent_id === data.reviewerAgentId) {
      throw new Error(`Independent peer review required: Agent "${data.reviewerAgentId}" cannot review their own finding.`);
    }

    const reviewId = `rev-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    const review: CollaborationReview = {
      id: reviewId,
      collaborationId: data.collaborationId,
      findingId: data.findingId,
      reviewerAgentId: data.reviewerAgentId,
      reviewerRole: data.reviewerRole,
      verdict: data.verdict,
      critiqueNotes: data.critiqueNotes,
      missingEvidence: data.missingEvidence || [],
      recommendedRevisions: data.recommendedRevisions || [],
      createdAt: now
    };

    await this.db.query(`
      INSERT INTO collaboration_reviews (
        id, collaboration_id, finding_id, reviewer_agent_id, reviewer_role,
        verdict, critique_notes, missing_evidence, recommended_revisions, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    `, [
      review.id,
      review.collaborationId,
      review.findingId,
      review.reviewerAgentId,
      review.reviewerRole,
      review.verdict,
      review.critiqueNotes,
      JSON.stringify(review.missingEvidence),
      JSON.stringify(review.recommendedRevisions),
      review.createdAt
    ]);

    // Update finding review status according to verdict
    let newStatus: FindingReviewStatus = 'unreviewed';
    if (data.verdict === 'verified') {
      newStatus = 'verified';
    } else if (data.verdict === 'disputed' || data.verdict === 'needs_evidence') {
      newStatus = 'challenged';
    } else if (data.verdict === 'rejected') {
      newStatus = 'rejected';
    }

    await this.db.query(`
      UPDATE collaboration_findings
      SET review_status = $1
      WHERE id = $2
    `, [newStatus, data.findingId]);

    if (this.eventService) {
      await this.eventService.recordEvent({
        projectId: finding.project_id,
        eventType: 'finding_reviewed',
        actorType: 'assistant',
        actorId: data.reviewerAgentId,
        taskId: finding.task_id,
        summary: `Review completed by ${data.reviewerRole}: verdict "${data.verdict}"`,
        details: {
          collaborationId: data.collaborationId,
          findingId: data.findingId,
          verdict: data.verdict,
          reviewer: data.reviewerAgentId
        }
      });
    }

    return review;
  }

  /**
   * Retrieves all reviews for a collaboration workflow or specific finding.
   */
  public async getReviews(collaborationId: string, findingId?: string): Promise<CollaborationReview[]> {
    let sql = `SELECT * FROM collaboration_reviews WHERE collaboration_id = $1`;
    const params: any[] = [collaborationId];

    if (findingId) {
      params.push(findingId);
      sql += ` AND finding_id = $${params.length}`;
    }
    sql += ` ORDER BY created_at ASC`;

    const res = await this.db.query(sql, params);
    return res.rows.map(r => ({
      id: r.id,
      collaborationId: r.collaboration_id,
      findingId: r.finding_id,
      reviewerAgentId: r.reviewer_agent_id,
      reviewerRole: r.reviewer_role,
      verdict: r.verdict as ReviewVerdict,
      critiqueNotes: r.critique_notes,
      missingEvidence: JSON.parse(r.missing_evidence || '[]'),
      recommendedRevisions: JSON.parse(r.recommended_revisions || '[]'),
      createdAt: r.created_at
    }));
  }

  // =========================================================================
  // 5. Disagreement Ledger (`collaboration_disagreements`)
  // =========================================================================

  /**
   * Records a structured disagreement between two agents' findings.
   * Invariant: The original finding is NOT overwritten or deleted.
   * Both claims remain documented with full provenance.
   */
  public async recordDisagreement(data: {
    collaborationId: string;
    projectId: string;
    originalFindingId: string;
    challengingFindingId: string;
    originalAgentId: string;
    challengingAgentId: string;
    disagreementCategory: DisagreementCategory;
    reason: string;
    impactAssessment: string;
  }): Promise<CollaborationDisagreement> {
    const origRes = await this.db.query(`SELECT * FROM collaboration_findings WHERE id = $1`, [data.originalFindingId]);
    const chalRes = await this.db.query(`SELECT * FROM collaboration_findings WHERE id = $1`, [data.challengingFindingId]);

    if (origRes.rows.length === 0) {
      throw new Error(`Original finding not found: ${data.originalFindingId}`);
    }
    if (chalRes.rows.length === 0) {
      throw new Error(`Challenging finding not found: ${data.challengingFindingId}`);
    }

    const disagreementId = `dis-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    const disagreement: CollaborationDisagreement = {
      id: disagreementId,
      collaborationId: data.collaborationId,
      projectId: data.projectId,
      originalFindingId: data.originalFindingId,
      challengingFindingId: data.challengingFindingId,
      originalAgentId: data.originalAgentId,
      challengingAgentId: data.challengingAgentId,
      disagreementCategory: data.disagreementCategory,
      reason: data.reason,
      impactAssessment: data.impactAssessment,
      status: 'open',
      createdAt: now
    };

    await this.db.query(`
      INSERT INTO collaboration_disagreements (
        id, collaboration_id, project_id, original_finding_id, challenging_finding_id,
        original_agent_id, challenging_agent_id, disagreement_category,
        reason, impact_assessment, status, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
    `, [
      disagreement.id,
      disagreement.collaborationId,
      disagreement.projectId,
      disagreement.originalFindingId,
      disagreement.challengingFindingId,
      disagreement.originalAgentId,
      disagreement.challengingAgentId,
      disagreement.disagreementCategory,
      disagreement.reason,
      disagreement.impactAssessment,
      disagreement.status,
      disagreement.createdAt
    ]);

    // Mark original finding review_status as 'challenged' without mutating claim text
    await this.db.query(`
      UPDATE collaboration_findings
      SET review_status = 'challenged'
      WHERE id = $1
    `, [data.originalFindingId]);

    if (this.eventService) {
      await this.eventService.recordEvent({
        projectId: data.projectId,
        eventType: 'disagreement_recorded',
        actorType: 'assistant',
        actorId: data.challengingAgentId,
        summary: `Disagreement recorded: ${data.disagreementCategory} by ${data.challengingAgentId}`,
        details: {
          collaborationId: data.collaborationId,
          disagreementId,
          category: data.disagreementCategory,
          originalFindingId: data.originalFindingId,
          challengingFindingId: data.challengingFindingId
        }
      });
    }

    return disagreement;
  }

  /**
   * Resolves a recorded disagreement with an explicit resolution decision.
   * The human user or authorized review coordinator acts as authority.
   */
  public async resolveDisagreement(data: {
    disagreementId: string;
    resolutionDecision: DisagreementResolution;
    resolutionNotes: string;
    resolvedBy: string;
  }): Promise<CollaborationDisagreement> {
    const res = await this.db.query(`
      SELECT * FROM collaboration_disagreements WHERE id = $1
    `, [data.disagreementId]);

    if (res.rows.length === 0) {
      throw new Error(`Disagreement not found: ${data.disagreementId}`);
    }
    const r = res.rows[0];

    const validDecisions: DisagreementResolution[] = [
      'accept_original',
      'accept_challenge',
      'compromise',
      'user_override',
      'unresolved'
    ];
    if (!validDecisions.includes(data.resolutionDecision)) {
      throw new Error(`Invalid resolution decision: "${data.resolutionDecision}". Valid decisions: ${validDecisions.join(', ')}`);
    }

    const now = new Date().toISOString();
    const newStatus: DisagreementStatus = data.resolutionDecision === 'unresolved' ? 'open' : 'resolved';

    await this.db.query(`
      UPDATE collaboration_disagreements
      SET status = $1,
          resolution_decision = $2,
          resolution_notes = $3,
          resolved_by = $4,
          resolved_at = $5
      WHERE id = $6
    `, [
      newStatus,
      data.resolutionDecision,
      data.resolutionNotes,
      data.resolvedBy,
      now,
      data.disagreementId
    ]);

    // Update associated finding statuses according to the decision
    if (data.resolutionDecision === 'accept_original') {
      await this.db.query(`UPDATE collaboration_findings SET review_status = 'accepted' WHERE id = $1`, [r.original_finding_id]);
      await this.db.query(`UPDATE collaboration_findings SET review_status = 'rejected' WHERE id = $1`, [r.challenging_finding_id]);
    } else if (data.resolutionDecision === 'accept_challenge') {
      await this.db.query(`UPDATE collaboration_findings SET review_status = 'rejected' WHERE id = $1`, [r.original_finding_id]);
      await this.db.query(`UPDATE collaboration_findings SET review_status = 'accepted' WHERE id = $1`, [r.challenging_finding_id]);
    } else if (data.resolutionDecision === 'compromise') {
      await this.db.query(`UPDATE collaboration_findings SET review_status = 'verified' WHERE id IN ($1, $2)`, [r.original_finding_id, r.challenging_finding_id]);
    } else if (data.resolutionDecision === 'user_override') {
      // User specified override: original marked accepted
      await this.db.query(`UPDATE collaboration_findings SET review_status = 'accepted' WHERE id = $1`, [r.original_finding_id]);
    }

    if (this.eventService) {
      await this.eventService.recordEvent({
        projectId: r.project_id,
        eventType: 'disagreement_resolved',
        actorType: 'user',
        actorId: data.resolvedBy,
        summary: `Disagreement ${data.disagreementId} resolved via ${data.resolutionDecision}`,
        details: {
          disagreementId: data.disagreementId,
          decision: data.resolutionDecision,
          resolvedBy: data.resolvedBy,
          notes: data.resolutionNotes
        }
      });
    }

    return {
      id: r.id,
      collaborationId: r.collaboration_id,
      projectId: r.project_id,
      originalFindingId: r.original_finding_id,
      challengingFindingId: r.challenging_finding_id,
      originalAgentId: r.original_agent_id,
      challengingAgentId: r.challenging_agent_id,
      disagreementCategory: r.disagreement_category as DisagreementCategory,
      reason: r.reason,
      impactAssessment: r.impact_assessment,
      status: newStatus,
      resolutionDecision: data.resolutionDecision,
      resolutionNotes: data.resolutionNotes,
      resolvedBy: data.resolvedBy,
      resolvedAt: now,
      createdAt: r.created_at
    };
  }

  /**
   * Retrieves disagreements for a collaboration workflow.
   */
  public async getDisagreements(
    collaborationId: string,
    options?: { status?: DisagreementStatus }
  ): Promise<CollaborationDisagreement[]> {
    let sql = `SELECT * FROM collaboration_disagreements WHERE collaboration_id = $1`;
    const params: any[] = [collaborationId];

    if (options?.status) {
      params.push(options.status);
      sql += ` AND status = $${params.length}`;
    }
    sql += ` ORDER BY created_at ASC`;

    const res = await this.db.query(sql, params);
    return res.rows.map(r => ({
      id: r.id,
      collaborationId: r.collaboration_id,
      projectId: r.project_id,
      originalFindingId: r.original_finding_id,
      challengingFindingId: r.challenging_finding_id,
      originalAgentId: r.original_agent_id,
      challengingAgentId: r.challenging_agent_id,
      disagreementCategory: r.disagreement_category as DisagreementCategory,
      reason: r.reason,
      impactAssessment: r.impact_assessment,
      status: r.status as DisagreementStatus,
      resolutionDecision: r.resolution_decision as DisagreementResolution | null,
      resolutionNotes: r.resolution_notes,
      resolvedBy: r.resolved_by,
      resolvedAt: r.resolved_at,
      createdAt: r.created_at
    }));
  }

  // =========================================================================
  // 6. Workflow Progression, Debate Limiter & Escalation
  // =========================================================================

  /**
   * Evaluates the current state of a collaboration workflow and advances it to the next round,
   * completes it, or escalates to the human user if debate limits are reached.
   */
  public async advanceWorkflow(workflowId: string): Promise<{
    workflow: CollaborationWorkflow;
    actionTaken: string;
    openDisagreements: number;
    escalatedToUser: boolean;
  }> {
    const workflow = await this.getWorkflow(workflowId);
    if (!workflow) {
      throw new Error(`Collaboration workflow not found: ${workflowId}`);
    }

    if (['completed', 'cancelled', 'failed'].includes(workflow.status)) {
      return {
        workflow,
        actionTaken: 'none_workflow_already_terminal',
        openDisagreements: 0,
        escalatedToUser: false
      };
    }

    // Check open disagreements
    const openDisRes = await this.db.query(`
      SELECT COUNT(*) as count FROM collaboration_disagreements
      WHERE collaboration_id = $1 AND status IN ('open', 'under_review')
    `, [workflowId]);
    const openCount = Number(openDisRes.rows[0]?.count || 0);

    const now = new Date().toISOString();

    // Invariant: If open disagreements exist and current round reached max review rounds,
    // ESCALATE to user. Never force artificial consensus.
    if (openCount > 0) {
      if (workflow.currentRound >= workflow.maxReviewRounds) {
        const summary = `Escalated to user: Max review rounds (${workflow.maxReviewRounds}) reached with ${openCount} unresolved disagreement(s). Human decision required.`;
        await this.db.query(`
          UPDATE collaboration_workflows
          SET status = 'escalated', summary = $1, updated_at = $2
          WHERE id = $3
        `, [summary, now, workflowId]);

        const updatedWorkflow = (await this.getWorkflow(workflowId))!;

        if (this.eventService) {
          await this.eventService.recordEvent({
            projectId: workflow.projectId,
            eventType: 'workflow_escalated',
            actorType: 'system',
            actorId: 'debate_limiter',
            summary,
            details: {
              workflowId,
              openDisagreements: openCount,
              currentRound: workflow.currentRound,
              maxRounds: workflow.maxReviewRounds
            }
          });
        }

        return {
          workflow: updatedWorkflow,
          actionTaken: 'escalated_to_user',
          openDisagreements: openCount,
          escalatedToUser: true
        };
      } else {
        // Advance to next review round
        const nextRound = workflow.currentRound + 1;
        const summary = `Advanced to round ${nextRound} of ${workflow.maxReviewRounds} to address ${openCount} open disagreement(s).`;
        await this.db.query(`
          UPDATE collaboration_workflows
          SET current_round = $1, status = 'waiting_for_review', summary = $2, updated_at = $3
          WHERE id = $4
        `, [nextRound, summary, now, workflowId]);

        const updatedWorkflow = (await this.getWorkflow(workflowId))!;
        return {
          workflow: updatedWorkflow,
          actionTaken: `advanced_to_round_${nextRound}`,
          openDisagreements: openCount,
          escalatedToUser: false
        };
      }
    }

    // Zero open disagreements: Check findings
    const findings = await this.getFindings(workflowId);
    const unreviewedCount = findings.filter(f => f.reviewStatus === 'unreviewed').length;

    if (unreviewedCount > 0) {
      // Findings still need review
      await this.db.query(`
        UPDATE collaboration_workflows
        SET status = 'waiting_for_review', updated_at = $1
        WHERE id = $2
      `, [now, workflowId]);

      const updatedWorkflow = (await this.getWorkflow(workflowId))!;
      return {
        workflow: updatedWorkflow,
        actionTaken: 'waiting_for_peer_reviews',
        openDisagreements: 0,
        escalatedToUser: false
      };
    }

    // All findings reviewed and zero open disagreements: Mark completed!
    const summary = `Collaboration workflow completed successfully. ${findings.length} finding(s) verified and zero open disagreements.`;
    await this.db.query(`
      UPDATE collaboration_workflows
      SET status = 'completed', summary = $1, updated_at = $2
      WHERE id = $3
    `, [summary, now, workflowId]);

    const updatedWorkflow = (await this.getWorkflow(workflowId))!;

    if (this.eventService) {
      await this.eventService.recordEvent({
        projectId: workflow.projectId,
        eventType: 'workflow_completed',
        actorType: 'system',
        actorId: 'collaboration_engine',
        summary,
        details: {
          workflowId,
          totalFindings: findings.length
        }
      });
    }

    return {
      workflow: updatedWorkflow,
      actionTaken: 'completed',
      openDisagreements: 0,
      escalatedToUser: false
    };
  }

  // =========================================================================
  // 7. Context Isolation for Independent Agents
  // =========================================================================

  /**
   * Delivers an isolated context package for an agent in a workflow.
   * For independent_analysis: in round 1, agents only receive the initial task description
   * and their OWN findings. Peer findings are withheld until cross-examination rounds.
   */
  public async getIsolatedContextForAgent(workflowId: string, agentId: string): Promise<{
    workflow: CollaborationWorkflow;
    allowedFindings: CollaborationFinding[];
    isolationEnforced: boolean;
    stage: 'independent_generation' | 'cross_examination' | 'escalation';
  }> {
    const workflow = await this.getWorkflow(workflowId);
    if (!workflow) {
      throw new Error(`Workflow not found: ${workflowId}`);
    }

    const allFindings = await this.getFindings(workflowId);

    if (workflow.workflowType === 'independent_analysis' && workflow.currentRound === 1 && workflow.status !== 'waiting_for_review') {
      // Strictly isolate: Agent can only see their own findings
      const agentFindings = allFindings.filter(f => f.agentId === agentId);
      return {
        workflow,
        allowedFindings: agentFindings,
        isolationEnforced: true,
        stage: 'independent_generation'
      };
    }

    // Review or cross-examination round: all findings accessible
    const isEscalation = workflow.status === 'escalated';
    return {
      workflow,
      allowedFindings: allFindings,
      isolationEnforced: false,
      stage: isEscalation ? 'escalation' : 'cross_examination'
    };
  }

  // =========================================================================
  // 8. Legacy Phase 4 Strategy Execution (Maintained for Backward Compatibility)
  // =========================================================================

  public async executeCoordinationStrategy(data: {
    projectId: string;
    strategy: CollaborationStrategy;
    agents: string[];
    taskId: string;
    topic: string;
  }): Promise<{
    strategy: CollaborationStrategy;
    participatingAgents: string[];
    steps: Array<{ agent: string; role: string; outputPreview: string }>;
    requiresUserEscalation: boolean;
    escalationReason?: string;
  }> {
    const steps: Array<{ agent: string; role: string; outputPreview: string }> = [];
    let requiresUserEscalation = false;
    let escalationReason: string | undefined;

    switch (data.strategy) {
      case 'sequential_delegation':
        for (let i = 0; i < data.agents.length; i++) {
          const agent = data.agents[i];
          steps.push({
            agent,
            role: i === 0 ? 'Lead Drafter' : `Refiner ${i}`,
            outputPreview: `Sequential processing stage ${i + 1} completed by ${agent}`
          });
        }
        break;

      case 'parallel_analysis':
        for (const agent of data.agents) {
          steps.push({
            agent,
            role: 'Independent Analyst',
            outputPreview: `Parallel independent analysis on "${data.topic}" by ${agent}`
          });
        }
        break;

      case 'draft_and_review':
        if (data.agents.length >= 2) {
          steps.push({ agent: data.agents[0], role: 'Author', outputPreview: `Initial draft produced on "${data.topic}"` });
          steps.push({ agent: data.agents[1], role: 'Independent Reviewer', outputPreview: `Critique and evidence verification findings recorded` });
        }
        break;

      case 'specialist_subtasks':
        for (let i = 0; i < data.agents.length; i++) {
          const agent = data.agents[i];
          const roles = ['Researcher', 'Architect', 'Implementer', 'QA Specialist'];
          steps.push({
            agent,
            role: roles[i % roles.length],
            outputPreview: `Specialist contribution on subtask: ${data.topic}`
          });
        }
        break;

      case 'user_escalation':
      default:
        requiresUserEscalation = true;
        escalationReason = `Disagreement between participating agents on claims regarding "${data.topic}". Human evaluation required.`;
        steps.push({ agent: data.agents[0] || 'AgentA', role: 'Claimant 1', outputPreview: 'Approach A advocated with evidence' });
        steps.push({ agent: data.agents[1] || 'AgentB', role: 'Claimant 2', outputPreview: 'Approach B advocated with evidence' });
        break;
    }

    return {
      strategy: data.strategy,
      participatingAgents: data.agents,
      steps,
      requiresUserEscalation,
      escalationReason
    };
  }
}
