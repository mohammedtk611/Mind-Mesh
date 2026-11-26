import { SqliteDatabase } from '../db/sqliteConnection';
import { Artifact, ArtifactType } from '../../shared/types';
import { EventService } from './eventService';
import { DocumentationService } from './documentationService';

export class ArtifactService {
  private db: SqliteDatabase;
  private eventService: EventService;
  private docService: DocumentationService | null;

  constructor(db?: SqliteDatabase, eventService?: EventService, docService?: DocumentationService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService || new EventService(this.db);
    this.docService = docService || null;
  }

  public async getArtifacts(projectId: string): Promise<Artifact[]> {
    const res = await this.db.query(`
      SELECT * FROM artifacts 
      WHERE project_id = $1 
      ORDER BY created_at DESC;
    `, [projectId]);

    return res.rows.map(r => this.mapRowToArtifact(r));
  }

  public async createArtifact(data: {
    projectId: string;
    name: string;
    artifactType: ArtifactType;
    description?: string;
    storageLocation?: string;
    contentText?: string;
    taskId?: string;
    metadata?: Record<string, unknown>;
    createdByType?: 'user' | 'assistant';
    createdById?: string;
  }): Promise<Artifact> {
    if (!data.name || data.name.trim().length === 0) {
      throw new Error('Artifact name cannot be empty.');
    }

    const id = `art-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const createdByType = data.createdByType || 'user';

    return await this.db.withTransaction(async () => {
      const sql = `
        INSERT INTO artifacts (
          id, project_id, task_id, name, description, artifact_type, storage_location, 
          content_text, metadata, created_by_type, created_by_id, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        RETURNING *;
      `;

      const res = await this.db.query(sql, [
        id,
        data.projectId,
        data.taskId || null,
        data.name.trim(),
        data.description || null,
        data.artifactType || 'note',
        data.storageLocation || null,
        data.contentText || null,
        JSON.stringify(data.metadata || {}),
        createdByType,
        data.createdById || null,
        now
      ]);

      const artifact = this.mapRowToArtifact(res.rows[0]);

      await this.eventService.recordEvent({
        projectId: data.projectId,
        eventType: 'artifact_recorded',
        actorType: createdByType,
        actorCategory: createdByType === 'assistant' ? 'llm_claim' : 'user_action',
        taskId: data.taskId,
        summary: `Recorded artifact "${artifact.name}" (${artifact.artifactType})`,
        details: { artifactId: artifact.id, artifactType: artifact.artifactType }
      });

      if (this.docService) {
        await this.docService.queueRevision(data.projectId);
      }

      return artifact;
    });
  }

  private mapRowToArtifact(row: any): Artifact {
    return {
      id: row.id,
      projectId: row.project_id,
      taskId: row.task_id,
      name: row.name,
      description: row.description,
      artifactType: row.artifact_type,
      storageLocation: row.storage_location,
      contentText: row.content_text,
      metadata: typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata || {},
      createdByType: row.created_by_type,
      createdById: row.created_by_id,
      createdAt: row.created_at
    };
  }
}
