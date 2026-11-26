import { SqliteDatabase } from '../db/sqliteConnection';
import { ProjectFact, FactType, FactStatus } from '../../shared/types';
import { EventService } from './eventService';
import { DocumentationService } from './documentationService';

export class FactService {
  private db: SqliteDatabase;
  private eventService: EventService;
  private docService: DocumentationService | null;

  constructor(db?: SqliteDatabase, eventService?: EventService, docService?: DocumentationService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService || new EventService(this.db);
    this.docService = docService || null;
  }

  /**
   * Get all facts for a project
   */
  public async getFacts(projectId: string): Promise<ProjectFact[]> {
    const res = await this.db.query(`
      SELECT * FROM project_facts 
      WHERE project_id = $1 
      ORDER BY 
        CASE status 
          WHEN 'confirmed' THEN 1 
          WHEN 'disputed' THEN 2 
          ELSE 3 
        END,
        created_at DESC;
    `, [projectId]);

    return res.rows.map(r => this.mapRowToFact(r));
  }

  /**
   * Create a new project fact / constraint / assumption
   * Enforces: Assistant claims default to 'disputed' / 'unverified' unless user confirms
   */
  public async createFact(data: {
    projectId: string;
    factType: FactType;
    content: string;
    sourceType?: 'user' | 'assistant' | 'external_doc';
    sourceId?: string;
    confidence?: number;
    status?: FactStatus;
  }): Promise<ProjectFact> {
    if (!data.content || data.content.trim().length === 0) {
      throw new Error('Fact content cannot be empty.');
    }

    const id = `fact-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const sourceType = data.sourceType || 'user';
    // Assistant claims can NEVER be automatically confirmed
    const initialStatus: FactStatus = data.status || (sourceType === 'assistant' ? 'disputed' : 'confirmed');

    return await this.db.withTransaction(async () => {
      const sql = `
        INSERT INTO project_facts (
          id, project_id, fact_type, content, source_type, source_id, confidence, status, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        RETURNING *;
      `;

      const res = await this.db.query(sql, [
        id,
        data.projectId,
        data.factType || 'fact',
        data.content.trim(),
        sourceType,
        data.sourceId || null,
        data.confidence ?? 1.0,
        initialStatus,
        now,
        now
      ]);

      const fact = this.mapRowToFact(res.rows[0]);

      await this.eventService.recordEvent({
        projectId: data.projectId,
        eventType: 'fact_created',
        actorType: sourceType === 'assistant' ? 'assistant' : 'user',
        actorCategory: sourceType === 'assistant' ? 'llm_claim' : 'user_action',
        summary: `Recorded ${fact.factType}: "${fact.content.substring(0, 80)}${fact.content.length > 80 ? '...' : ''}"`,
        details: { factId: fact.id, factType: fact.factType, status: fact.status, sourceType }
      });

      if (this.docService) {
        await this.docService.queueRevision(data.projectId);
      }

      return fact;
    });
  }

  /**
   * Update fact status (e.g. confirm, dispute, reject, or supersede)
   */
  public async updateFactStatus(factId: string, status: FactStatus): Promise<ProjectFact> {
    const now = new Date().toISOString();

    return await this.db.withTransaction(async () => {
      const currentRes = await this.db.query('SELECT * FROM project_facts WHERE id = $1', [factId]);
      if (currentRes.rows.length === 0) {
        throw new Error(`Fact with id ${factId} not found.`);
      }
      const current = currentRes.rows[0];

      const sql = `
        UPDATE project_facts 
        SET status = $1, updated_at = '${now}' 
        WHERE id = $2 
        RETURNING *;
      `;
      const res = await this.db.query(sql, [status, factId]);
      const updated = this.mapRowToFact(res.rows[0]);

      await this.eventService.recordEvent({
        projectId: updated.projectId,
        eventType: 'fact_status_changed',
        actorType: 'user',
        actorCategory: status === 'confirmed' ? 'verified_external_outcome' : 'user_action',
        summary: `Marked ${updated.factType} as "${status}"`,
        details: { factId: updated.id, fromStatus: current.status, toStatus: status }
      });

      if (this.docService) {
        await this.docService.queueRevision(updated.projectId);
      }

      return updated;
    });
  }

  private mapRowToFact(row: any): ProjectFact {
    return {
      id: row.id,
      projectId: row.project_id,
      factType: row.fact_type,
      content: row.content,
      sourceType: row.source_type,
      sourceId: row.source_id,
      confidence: row.confidence,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }
}
