import { SqliteDatabase } from '../db/sqliteConnection';
import { Decision, DecisionStatus } from '../../shared/types';
import { EventService } from './eventService';
import { DocumentationService } from './documentationService';

export class DecisionService {
  private db: SqliteDatabase;
  private eventService: EventService;
  private docService: DocumentationService | null;

  constructor(db?: SqliteDatabase, eventService?: EventService, docService?: DocumentationService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService || new EventService(this.db);
    this.docService = docService || null;
  }

  /**
   * Get all decisions for a project
   */
  public async getDecisions(projectId: string): Promise<Decision[]> {
    const res = await this.db.query(`
      SELECT * FROM decisions 
      WHERE project_id = $1 
      ORDER BY 
        CASE status 
          WHEN 'proposed' THEN 1 
          WHEN 'approved' THEN 2 
          WHEN 'rejected' THEN 3 
          ELSE 4 
        END,
        created_at DESC;
    `, [projectId]);

    return res.rows.map(r => this.mapRowToDecision(r));
  }

  /**
   * Propose a new decision (initial status 'proposed')
   * LLM proposals are classified as llm_proposal and remain proposed until user approves
   */
  public async proposeDecision(data: {
    projectId: string;
    title: string;
    description: string;
    rationale?: string;
    proposedByType?: 'user' | 'assistant';
    proposedById?: string;
    evidence?: Record<string, unknown>;
    supersedesDecisionId?: string;
  }): Promise<Decision> {
    if (!data.title || data.title.trim().length === 0) {
      throw new Error('Decision title cannot be empty.');
    }

    const id = `dec-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const proposedByType = data.proposedByType || 'user';

    return await this.db.withTransaction(async (client?: any) => {
      const runner = client || this.db;
      const sql = `
        INSERT INTO decisions (
          id, project_id, title, description, rationale, proposed_by_type, proposed_by_id, 
          evidence, supersedes_decision_id, status, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'proposed', $10, $11)
        RETURNING *;
      `;

      const res = await runner.query(sql, [
        id,
        data.projectId,
        data.title.trim(),
        data.description || '',
        data.rationale || null,
        proposedByType,
        data.proposedById || null,
        JSON.stringify(data.evidence || {}),
        data.supersedesDecisionId || null,
        now,
        now
      ]);

      const decision = this.mapRowToDecision(res.rows[0]);

      await this.eventService.recordEvent({
        projectId: data.projectId,
        eventType: 'decision_proposed',
        actorType: proposedByType,
        actorCategory: proposedByType === 'assistant' ? 'llm_proposal' : 'user_action',
        actorId: data.proposedById || null,
        summary: `Proposed decision: "${decision.title}" by ${proposedByType}`,
        details: { decisionId: decision.id, status: decision.status }
      }, client);

      if (this.docService) {
        await this.docService.queueRevision(data.projectId);
      }

      return decision;
    });
  }

  /**
   * Update decision status (e.g. approve, reject, or supersede)
   * Only user actions can approve a decision
   */
  public async updateDecisionStatus(
    decisionId: string,
    status: DecisionStatus,
    rationale?: string
  ): Promise<Decision> {
    const now = new Date().toISOString();

    return await this.db.withTransaction(async (client?: any) => {
      const runner = client || this.db;
      const currentRes = await runner.query('SELECT * FROM decisions WHERE id = $1', [decisionId]);
      if (currentRes.rows.length === 0) {
        throw new Error(`Decision with id ${decisionId} not found.`);
      }
      const current = currentRes.rows[0];

      let approvedAtSql = '';
      if (status === 'approved') {
        approvedAtSql = `, approved_at = '${now}'`;
      } else if (status === 'rejected' || status === 'proposed') {
        approvedAtSql = ', approved_at = NULL';
      }

      const updateSql = `
        UPDATE decisions 
        SET status = $1, 
            rationale = COALESCE($2, rationale),
            updated_at = '${now}'
            ${approvedAtSql}
        WHERE id = $3
        RETURNING *;
      `;

      const res = await runner.query(updateSql, [status, rationale || null, decisionId]);
      const updated = this.mapRowToDecision(res.rows[0]);

      // If approved and it supersedes an older decision, mark the older one as superseded
      if (status === 'approved' && updated.supersedesDecisionId) {
        await runner.query(`
          UPDATE decisions 
          SET status = 'superseded', updated_at = '${now}' 
          WHERE id = $1 AND status != 'superseded';
        `, [updated.supersedesDecisionId]);

        await this.eventService.recordEvent({
          projectId: updated.projectId,
          eventType: 'decision_superseded',
          actorType: 'user',
          actorCategory: 'approved_decision',
          summary: `Decision "${updated.title}" superseded previous decision`,
          details: { newDecisionId: updated.id, supersededId: updated.supersedesDecisionId }
        }, client);
      }

      const eventType = status === 'approved' ? 'decision_approved' : status === 'rejected' ? 'decision_rejected' : 'decision_updated';
      await this.eventService.recordEvent({
        projectId: updated.projectId,
        eventType,
        actorType: 'user',
        actorCategory: status === 'approved' ? 'approved_decision' : 'user_action',
        summary: `${status === 'approved' ? 'Approved' : 'Updated'} decision: "${updated.title}"`,
        details: { decisionId: updated.id, fromStatus: current.status, toStatus: status }
      }, client);

      if (this.docService) {
        await this.docService.queueRevision(updated.projectId);
      }

      return updated;
    });
  }

  private mapRowToDecision(row: any): Decision {
    return {
      id: row.id,
      projectId: row.project_id,
      title: row.title,
      description: row.description,
      status: row.status as DecisionStatus,
      proposedByType: row.proposed_by_type,
      proposedById: row.proposed_by_id,
      rationale: row.rationale,
      evidence: typeof row.evidence === 'string' ? JSON.parse(row.evidence) : row.evidence || {},
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      approvedAt: row.approved_at || null,
      supersedesDecisionId: row.supersedes_decision_id
    };
  }
}
