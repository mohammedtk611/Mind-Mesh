import { SqliteDatabase } from '../db/sqliteConnection';
import { SearchResultItem } from '../../shared/types';

export class SearchService {
  private db: SqliteDatabase;

  constructor(db?: SqliteDatabase) {
    this.db = db || SqliteDatabase.getInstance();
  }

  /**
   * Search across projects, tasks, decisions, facts, and events using SQLite queries
   */
  public async search(projectId: string, queryText: string): Promise<SearchResultItem[]> {
    if (!queryText || queryText.trim().length === 0) {
      return [];
    }

    const pattern = `%${queryText.trim().toLowerCase()}%`;
    const results: SearchResultItem[] = [];

    // Search tasks
    const tasksRes = await this.db.query<{
      id: string;
      title: string;
      description: string;
      status: string;
      created_at: string;
    }>(`
      SELECT id, title, description, status, created_at
      FROM tasks
      WHERE project_id = $1 AND (LOWER(title) LIKE $2 OR LOWER(description) LIKE $2)
      ORDER BY created_at DESC
      LIMIT 10;
    `, [projectId, pattern]);

    for (const r of tasksRes.rows) {
      results.push({
        id: r.id,
        type: 'task',
        title: r.title,
        snippet: r.description || r.title,
        status: r.status,
        projectId,
        createdAt: r.created_at
      });
    }

    // Search decisions
    const decisionsRes = await this.db.query<{
      id: string;
      title: string;
      description: string;
      rationale: string;
      status: string;
      created_at: string;
    }>(`
      SELECT id, title, description, rationale, status, created_at
      FROM decisions
      WHERE project_id = $1 AND (LOWER(title) LIKE $2 OR LOWER(description) LIKE $2 OR LOWER(rationale) LIKE $2)
      ORDER BY created_at DESC
      LIMIT 10;
    `, [projectId, pattern]);

    for (const r of decisionsRes.rows) {
      results.push({
        id: r.id,
        type: 'decision',
        title: r.title,
        snippet: r.rationale ? `${r.description} (Rationale: ${r.rationale})` : r.description,
        status: r.status,
        projectId,
        createdAt: r.created_at
      });
    }

    // Search facts
    const factsRes = await this.db.query<{
      id: string;
      fact_type: string;
      content: string;
      status: string;
      created_at: string;
    }>(`
      SELECT id, fact_type, content, status, created_at
      FROM project_facts
      WHERE project_id = $1 AND LOWER(content) LIKE $2
      ORDER BY created_at DESC
      LIMIT 10;
    `, [projectId, pattern]);

    for (const r of factsRes.rows) {
      results.push({
        id: r.id,
        type: 'fact',
        title: `${r.fact_type.toUpperCase()}: ${r.content.substring(0, 50)}`,
        snippet: r.content,
        status: r.status,
        projectId,
        createdAt: r.created_at
      });
    }

    // Search events
    const eventsRes = await this.db.query<{
      id: string;
      event_type: string;
      summary: string;
      created_at: string;
    }>(`
      SELECT id, event_type, summary, created_at
      FROM events
      WHERE project_id = $1 AND LOWER(summary) LIKE $2
      ORDER BY created_at DESC
      LIMIT 10;
    `, [projectId, pattern]);

    for (const r of eventsRes.rows) {
      results.push({
        id: r.id,
        type: 'event',
        title: `Event: ${r.event_type}`,
        snippet: r.summary,
        projectId,
        createdAt: r.created_at
      });
    }

    return results;
  }
}
