import { SqliteDatabase } from '../db/sqliteConnection';
import {
  Review,
  ReviewFinding,
  ReviewStatus,
  ProviderId
} from '../../shared/types';
import { EventService } from './eventService';
import { DocumentationService } from './documentationService';

export class ReviewService {
  private db: SqliteDatabase;
  private eventService: EventService;
  private docService: DocumentationService | null;

  constructor(db?: SqliteDatabase, eventService?: EventService, docService?: DocumentationService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService || new EventService(this.db);
    this.docService = docService || null;
  }

  /**
   * Create a structured critique review for an assistant response
   */
  public async createReview(data: {
    projectId: string;
    workflowRunId?: string;
    workflowStepId?: string;
    responseId: string;
    reviewerProvider: ProviderId;
    reviewerAssistantId?: string;
    rawCritique?: string;
  }): Promise<Review> {
    const id = `rev-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    // 1. Fetch the target response
    const respRes = await this.db.query('SELECT * FROM assistant_responses WHERE id = $1;', [data.responseId]);
    if (respRes.rows.length === 0) {
      throw new Error(`Target assistant response ${data.responseId} not found.`);
    }
    const response = respRes.rows[0];

    // 2. Fetch project constraints and approved decisions for compliance checking
    const constraintsRes = await this.db.query<{ content: string }>(`
      SELECT content FROM project_facts WHERE project_id = $1 AND fact_type = 'constraint' AND status = 'confirmed';
    `, [data.projectId]);
    const constraints = constraintsRes.rows.map(r => r.content);

    const decisionsRes = await this.db.query<{ title: string; description: string }>(`
      SELECT title, description FROM decisions WHERE project_id = $1 AND status = 'approved';
    `, [data.projectId]);
    const decisions = decisionsRes.rows;

    // 3. Parse findings and unsupported claims from raw critique or evaluate against constraints
    const findings: ReviewFinding[] = [];
    const unsupportedClaims: string[] = [];

    if (data.rawCritique) {
      const parsed = this.parseCritiqueFindings(data.rawCritique);
      findings.push(...parsed.findings);
      unsupportedClaims.push(...parsed.unsupportedClaims);
    }

    // Automated baseline checks against confirmed constraints
    const contentLower = (response.raw_content || '').toLowerCase();
    for (const c of constraints) {
      const constraintLower = c.toLowerCase();
      // Check for direct contradiction keywords (e.g. requires postgres vs local sqlite)
      if (constraintLower.includes('sqlite') && contentLower.includes('requires postgresql')) {
        findings.push({
          id: `find-${Date.now()}-1`,
          dimension: 'constraint_compliance',
          severity: 'critical',
          description: 'Violates confirmed project constraint: MindMesh must be local SQLite-first without mandatory PostgreSQL.',
          evidence: 'Response claims PostgreSQL is required.',
          suggestedCorrection: 'Use local SQLite persistence.'
        });
        unsupportedClaims.push('PostgreSQL is mandatory for running locally.');
      }
    }

    // Determine initial review status
    let status: ReviewStatus = 'passed';
    if (findings.some(f => f.severity === 'critical')) {
      status = 'failed';
    } else if (unsupportedClaims.length > 0) {
      status = 'needs_human_review';
    } else if (findings.some(f => f.severity === 'warning')) {
      status = 'passed_with_warnings';
    }

    return await this.db.withTransaction(async (client) => {
      const runner = client || this.db;

      await runner.query(`
        INSERT INTO reviews (
          id, project_id, workflow_run_id, workflow_step_id, response_id, reviewer_assistant_id,
          reviewer_provider, criteria_version, status, findings, unsupported_claims, conflict_ids,
          human_approval_status, human_notes, reviewed_at, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, '1.0', $8, $9, $10, '[]', 'pending', NULL, $11, $11);
      `, [
        id,
        data.projectId,
        data.workflowRunId || null,
        data.workflowStepId || null,
        data.responseId,
        data.reviewerAssistantId || null,
        data.reviewerProvider,
        status,
        JSON.stringify(findings),
        JSON.stringify(unsupportedClaims),
        now
      ]);

      // Update response review status
      await runner.query(`
        UPDATE assistant_responses
        SET review_status = $1
        WHERE id = $2;
      `, [status, data.responseId]);

      await this.eventService.recordEvent({
        projectId: data.projectId,
        eventType: 'review_completed',
        actorType: 'assistant',
        actorCategory: 'llm_claim',
        assistantId: data.reviewerAssistantId || data.reviewerProvider,
        summary: `Review completed by ${data.reviewerProvider} (Status: ${status}, Findings: ${findings.length})`,
        details: {
          reviewId: id,
          responseId: data.responseId,
          findingsCount: findings.length,
          unsupportedClaimsCount: unsupportedClaims.length
        }
      }, client);

      if (this.docService) {
        await this.docService.queueRevision(data.projectId);
      }

      const res = await runner.query('SELECT * FROM reviews WHERE id = $1;', [id]);
      return this.mapRowToReview(res.rows[0]);
    });
  }

  /**
   * Record explicit human approval or rejection of a review and its findings
   */
  public async recordHumanDecision(
    reviewId: string,
    decision: { status: 'approved' | 'rejected' | 'modified'; notes?: string }
  ): Promise<Review> {
    const now = new Date().toISOString();

    return await this.db.withTransaction(async (client) => {
      const runner = client || this.db;

      await runner.query(`
        UPDATE reviews
        SET human_approval_status = $1, human_notes = $2
        WHERE id = $3;
      `, [decision.status, decision.notes || null, reviewId]);

      const revRes = await runner.query('SELECT * FROM reviews WHERE id = $1;', [reviewId]);
      if (revRes.rows.length === 0) throw new Error(`Review ${reviewId} not found.`);
      const review = this.mapRowToReview(revRes.rows[0]);

      await this.eventService.recordEvent({
        projectId: review.projectId,
        eventType: 'review_human_decision',
        actorType: 'user',
        actorCategory: 'approved_decision',
        summary: `User recorded ${decision.status.toUpperCase()} decision on review ${review.id}`,
        details: { reviewId, status: decision.status, notes: decision.notes }
      }, client);

      if (this.docService) {
        await this.docService.queueRevision(review.projectId);
      }

      return review;
    });
  }

  public async getReviews(projectId: string, responseId?: string): Promise<Review[]> {
    let query = 'SELECT * FROM reviews WHERE project_id = $1';
    const params: any[] = [projectId];
    if (responseId) {
      query += ' AND response_id = $2';
      params.push(responseId);
    }
    query += ' ORDER BY created_at DESC;';

    const res = await this.db.query(query, params);
    return res.rows.map(r => this.mapRowToReview(r));
  }

  /**
   * Parse findings from a critique text block
   */
  private parseCritiqueFindings(critique: string): { findings: ReviewFinding[]; unsupportedClaims: string[] } {
    const findings: ReviewFinding[] = [];
    const unsupportedClaims: string[] = [];

    const lines = critique.split('\n');
    let currentDim: ReviewFinding['dimension'] = 'requirements_coverage';

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      if (
        line.toLowerCase().includes('unsupported') ||
        line.toLowerCase().includes('hallucination') ||
        line.toLowerCase().includes('incorrect')
      ) {
        const claimText = line.replace(/^[-*•\d.]+\s*/, '');
        unsupportedClaims.push(claimText);
        findings.push({
          id: `find-auto-${i}`,
          dimension: 'unsupported_claim',
          severity: 'warning',
          description: claimText,
          suggestedCorrection: 'Verify claim against source documentation or remove.'
        });
      } else if (line.toLowerCase().includes('critical') || line.toLowerCase().includes('error')) {
        findings.push({
          id: `find-auto-${i}`,
          dimension: 'decision_consistency',
          severity: 'critical',
          description: line.replace(/^[-*•\d.]+\s*/, '')
        });
      } else if (line.toLowerCase().includes('warning') || line.toLowerCase().includes('gap') || line.toLowerCase().includes('missing')) {
        findings.push({
          id: `find-auto-${i}`,
          dimension: 'requirements_coverage',
          severity: 'warning',
          description: line.replace(/^[-*•\d.]+\s*/, '')
        });
      }
    }

    return { findings, unsupportedClaims };
  }

  private mapRowToReview(row: any): Review {
    return {
      id: row.id,
      projectId: row.project_id,
      workflowRunId: row.workflow_run_id,
      workflowStepId: row.workflow_step_id,
      responseId: row.response_id,
      reviewerAssistantId: row.reviewer_assistant_id,
      reviewerProvider: row.reviewer_provider as ProviderId,
      criteriaVersion: row.criteria_version,
      status: row.status as ReviewStatus,
      findings: typeof row.findings === 'string' ? JSON.parse(row.findings) : row.findings || [],
      unsupportedClaims: typeof row.unsupported_claims === 'string' ? JSON.parse(row.unsupported_claims) : row.unsupported_claims || [],
      conflictIds: typeof row.conflict_ids === 'string' ? JSON.parse(row.conflict_ids) : row.conflict_ids || [],
      humanApprovalStatus: row.human_approval_status,
      humanNotes: row.human_notes,
      reviewedAt: row.reviewed_at,
      createdAt: row.created_at
    };
  }
}
