import { SqliteDatabase } from '../db/sqliteConnection';
import { ProjectEvent, ActorType, ActorCategory } from '../../shared/types';

export interface TimelineFilter {
  eventType?: string;
  actorType?: ActorType;
  actorCategory?: ActorCategory;
  assistantId?: string;
  taskId?: string;
  limit?: number;
  offset?: number;
}

export class EventService {
  private db: SqliteDatabase;

  constructor(db?: SqliteDatabase) {
    this.db = db || SqliteDatabase.getInstance();
  }

  /**
   * Append a new chronological event to the append-only audit trail
   */
  public async recordEvent(data: {
    projectId: string;
    eventType: string;
    summary: string;
    actorType?: ActorType;
    actorCategory?: ActorCategory;
    actorId?: string | null;
    taskId?: string | null;
    assistantId?: string | null;
    source?: string | null;
    correlationId?: string | null;
    verificationStatus?: string | null;
    details?: Record<string, unknown>;
  }, client?: any): Promise<ProjectEvent> {
    const id = `evt-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    const sql = `
      INSERT INTO events (
        id, project_id, event_type, actor_type, actor_id, task_id, assistant_id, 
        summary, details, source, correlation_id, verification_status, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      RETURNING *;
    `;

    const runner = client || this.db;
    const res = await runner.query(sql, [
      id,
      data.projectId,
      data.eventType,
      data.actorType || 'user',
      data.actorId || null,
      data.taskId || null,
      data.assistantId || null,
      data.summary,
      JSON.stringify(data.details || {}),
      data.source || (data.actorCategory || 'user_action'),
      data.correlationId || null,
      data.verificationStatus || (data.actorType === 'assistant' ? 'unverified' : 'confirmed'),
      now
    ]);

    return this.mapRowToEvent(res.rows[0]);
  }

  /**
   * Retrieve chronological project timeline with optional filters and pagination
   */
  public async getTimeline(projectId: string, filters: TimelineFilter = {}): Promise<{ events: ProjectEvent[]; total: number }> {
    const conditions: string[] = ['project_id = $1'];
    const params: any[] = [projectId];
    let idx = 2;

    if (filters.eventType) {
      conditions.push(`event_type = $${idx++}`);
      params.push(filters.eventType);
    }
    if (filters.actorType) {
      conditions.push(`actor_type = $${idx++}`);
      params.push(filters.actorType);
    }
    if (filters.assistantId) {
      conditions.push(`assistant_id = $${idx++}`);
      params.push(filters.assistantId);
    }
    if (filters.taskId) {
      conditions.push(`task_id = $${idx++}`);
      params.push(filters.taskId);
    }

    const whereClause = conditions.join(' AND ');

    // Total count
    const countRes = await this.db.query(`SELECT COUNT(*) as total FROM events WHERE ${whereClause}`, params);
    const total = parseInt(String(countRes.rows[0]?.total || '0'), 10);

    // Filtered query
    const limit = Math.min(Math.max(filters.limit || 50, 1), 200);
    const offset = Math.max(filters.offset || 0, 0);

    const queryParams = [...params, limit, offset];
    const dataSql = `
      SELECT * FROM events 
      WHERE ${whereClause} 
      ORDER BY created_at DESC 
      LIMIT $${idx++} OFFSET $${idx++}
    `;

    const res = await this.db.query(dataSql, queryParams);
    return {
      events: res.rows.map(r => this.mapRowToEvent(r)),
      total
    };
  }

  private mapRowToEvent(row: any): ProjectEvent {
    return {
      id: row.id,
      projectId: row.project_id,
      eventType: row.event_type,
      actorType: row.actor_type as ActorType,
      actorCategory: (row.source as ActorCategory) || (row.actor_type === 'assistant' ? 'llm_claim' : 'user_action'),
      actorId: row.actor_id,
      taskId: row.task_id,
      assistantId: row.assistant_id,
      summary: row.summary,
      details: typeof row.details === 'string' ? JSON.parse(row.details) : row.details || {},
      source: row.source,
      correlationId: row.correlation_id,
      verificationStatus: row.verification_status,
      createdAt: row.created_at
    };
  }
}
