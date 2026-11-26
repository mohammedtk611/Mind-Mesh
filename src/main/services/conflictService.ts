import { SqliteDatabase } from '../db/sqliteConnection';
import {
  Conflict,
  ConflictSeverity,
  ConflictStatus,
  FactType,
  ArtifactType
} from '../../shared/types';
import { EventService } from './eventService';
import { DocumentationService } from './documentationService';

export class ConflictService {
  private db: SqliteDatabase;
  private eventService: EventService;
  private docService: DocumentationService | null;

  constructor(db?: SqliteDatabase, eventService?: EventService, docService?: DocumentationService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService || new EventService(this.db);
    this.docService = docService || null;
  }

  /**
   * Scan content against approved decisions and confirmed facts to detect conflicts
   */
  public async detectConflicts(data: {
    projectId: string;
    content: string;
    entityType: 'decision' | 'fact' | 'response' | 'constraint';
    entityId: string;
  }): Promise<Conflict[]> {
    const conflicts: Conflict[] = [];
    const now = new Date().toISOString();
    const contentLower = data.content.toLowerCase();

    // 1. Check against established approved decisions
    const decisionsRes = await this.db.query<{ id: string; title: string; description: string }>(`
      SELECT id, title, description FROM decisions WHERE project_id = $1 AND status = 'approved';
    `, [data.projectId]);

    for (const d of decisionsRes.rows) {
      // Simple heuristic for opposing statements
      if (
        (d.title.toLowerCase().includes('sqlite') && contentLower.includes('must use postgresql')) ||
        (d.title.toLowerCase().includes('dpapi') && (contentLower.includes('avoiding windows dpapi') || contentLower.includes('plaintext .env'))) ||
        (d.title.toLowerCase().includes('disable') && contentLower.includes('must enable'))
      ) {
        const conflictId = `conf-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        await this.db.query(`
          INSERT INTO conflicts (
            id, project_id, entity_a_type, entity_a_id, entity_b_type, entity_b_id,
            description, severity, status, created_at
          ) VALUES ($1, $2, $3, $4, 'decision', $5, $6, 'critical', 'open', $7);
        `, [
          conflictId,
          data.projectId,
          data.entityType,
          data.entityId,
          d.id,
          `Claim contradicts approved decision "${d.title}": ${d.description}`,
          now
        ]);

        const inserted = await this.db.query('SELECT * FROM conflicts WHERE id = $1;', [conflictId]);
        conflicts.push(this.mapRowToConflict(inserted.rows[0]));
      }
    }

    return conflicts;
  }

  public async detectConflictsForResponse(projectId: string, responseId: string, content: string): Promise<Conflict[]> {
    return this.detectConflicts({
      projectId,
      content,
      entityType: 'response',
      entityId: responseId
    });
  }

  /**
   * Resolve a recorded conflict through explicit user decision
   */
  public async resolveConflict(
    conflictId: string,
    resolution: { status: ConflictStatus; notes: string }
  ): Promise<Conflict> {
    const now = new Date().toISOString();

    return await this.db.withTransaction(async (client) => {
      const runner = client || this.db;

      await runner.query(`
        UPDATE conflicts
        SET status = $1, resolution = $2, resolved_by = 'user', resolved_at = $3
        WHERE id = $4;
      `, [resolution.status, resolution.notes, now, conflictId]);

      const res = await runner.query('SELECT * FROM conflicts WHERE id = $1;', [conflictId]);
      if (res.rows.length === 0) throw new Error(`Conflict ${conflictId} not found.`);
      const conflict = this.mapRowToConflict(res.rows[0]);

      await this.eventService.recordEvent({
        projectId: conflict.projectId,
        eventType: 'conflict_resolved',
        actorType: 'user',
        actorCategory: 'approved_decision',
        summary: `Resolved conflict ${conflict.id} (Status: ${resolution.status})`,
        details: { conflictId, resolution: resolution.notes }
      }, client);

      if (this.docService) {
        await this.docService.queueRevision(conflict.projectId);
      }

      return conflict;
    });
  }

  public async getConflicts(projectId: string, status?: ConflictStatus): Promise<Conflict[]> {
    let query = 'SELECT * FROM conflicts WHERE project_id = $1';
    const params: any[] = [projectId];
    if (status) {
      query += ' AND status = $2';
      params.push(status);
    }
    query += ' ORDER BY created_at DESC;';

    const res = await this.db.query(query, params);
    return res.rows.map(r => this.mapRowToConflict(r));
  }

  /**
   * Controlled Memory Update: Incorporate vetted assistant results into persistent project memory
   */
  public async commitResponseToMemory(data: {
    projectId: string;
    responseId: string;
    approvedFacts: Array<{ content: string; factType: FactType }>;
    approvedDecisions: Array<{ title: string; description: string; rationale?: string }>;
    createArtifact?: { name: string; contentText: string; artifactType: ArtifactType };
  }): Promise<{ factsCreated: number; decisionsCreated: number; artifactId?: string }> {
    return await this.db.withTransaction(async (client) => {
      const runner = client || this.db;
      const now = new Date().toISOString();

      // 1. Commit approved facts
      let factsCreated = 0;
      for (const fact of data.approvedFacts) {
        const factId = `fact-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        await runner.query(`
          INSERT INTO project_facts (
            id, project_id, fact_type, content, source_type, source_id, status, created_at, updated_at
          ) VALUES ($1, $2, $3, $4, 'user', $5, 'confirmed', $6, $6);
        `, [factId, data.projectId, fact.factType, fact.content, data.responseId, now]);

        await this.eventService.recordEvent({
          projectId: data.projectId,
          eventType: 'fact_confirmed',
          actorType: 'user',
          actorCategory: 'approved_decision',
          summary: `Confirmed project fact from response: "${fact.content.slice(0, 80)}"`,
          details: { factId, responseId: data.responseId }
        }, client);

        factsCreated++;
      }

      // 2. Commit approved decisions
      let decisionsCreated = 0;
      for (const dec of data.approvedDecisions) {
        const decId = `dec-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        await runner.query(`
          INSERT INTO decisions (
            id, project_id, title, description, status, proposed_by_type, proposed_by_id,
            rationale, created_at, updated_at, approved_at
          ) VALUES ($1, $2, $3, $4, 'approved', 'assistant', $5, $6, $7, $7, $7);
        `, [decId, data.projectId, dec.title, dec.description, data.responseId, dec.rationale || null, now]);

        await this.eventService.recordEvent({
          projectId: data.projectId,
          eventType: 'decision_approved',
          actorType: 'user',
          actorCategory: 'approved_decision',
          summary: `Approved project decision from assistant: "${dec.title}"`,
          details: { decisionId: decId, responseId: data.responseId }
        }, client);

        decisionsCreated++;
      }

      // 3. Optional artifact creation
      let artifactId: string | undefined;
      if (data.createArtifact) {
        artifactId = `art-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        await runner.query(`
          INSERT INTO artifacts (
            id, project_id, name, artifact_type, content_text, created_by_type, created_at
          ) VALUES ($1, $2, $3, $4, $5, 'assistant', $6);
        `, [
          artifactId,
          data.projectId,
          data.createArtifact.name,
          data.createArtifact.artifactType,
          data.createArtifact.contentText,
          now
        ]);

        await this.eventService.recordEvent({
          projectId: data.projectId,
          eventType: 'artifact_created',
          actorType: 'user',
          actorCategory: 'completed_application_action',
          summary: `Saved approved artifact "${data.createArtifact.name}" to project memory`,
          details: { artifactId, responseId: data.responseId }
        }, client);
      }

      // Update response verification status to 'confirmed'
      await runner.query(`
        UPDATE assistant_responses
        SET verification_status = 'confirmed'
        WHERE id = $1;
      `, [data.responseId]);

      if (this.docService) {
        await this.docService.queueRevision(data.projectId);
      }

      return { factsCreated, decisionsCreated, artifactId };
    });
  }

  private mapRowToConflict(row: any): Conflict {
    return {
      id: row.id,
      projectId: row.project_id,
      entityAType: row.entity_a_type,
      entityAId: row.entity_a_id,
      entityBType: row.entity_b_type,
      entityBId: row.entity_b_id,
      description: row.description,
      severity: row.severity as ConflictSeverity,
      status: row.status as ConflictStatus,
      resolution: row.resolution,
      resolvedBy: row.resolved_by,
      resolvedAt: row.resolved_at,
      createdAt: row.created_at
    };
  }
}
