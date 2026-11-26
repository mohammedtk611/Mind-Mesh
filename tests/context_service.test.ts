import { describe, it, expect, vi } from 'vitest';
import { ContextService } from '../src/main/services/contextService';

describe('ContextService - Deterministic Context Assembly & Handoffs', () => {
  it('generates a deterministic StructuredContextPackage with schema_version 1', async () => {
    const mockDb: any = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes('FROM projects WHERE id = $1')) {
          return Promise.resolve({
            rows: [
              {
                id: 'proj-1',
                name: 'MindMesh',
                goal: 'Multi-assistant desktop application',
                status: 'active'
              }
            ]
          });
        }
        if (sql.includes('FROM decisions')) {
          if (sql.includes("status = 'approved'")) {
            return Promise.resolve({
              rows: [
                {
                  id: 'dec-1',
                  title: 'Use PostgreSQL',
                  description: 'ACID relational storage',
                  rationale: 'Reliability',
                  status: 'approved',
                  approved_at: '2026-10-23T10:00:00Z'
                }
              ]
            });
          }
          if (sql.includes("status = 'proposed'")) {
            return Promise.resolve({
              rows: [
                {
                  id: 'dec-2',
                  title: 'Use Vector Database',
                  description: 'For semantic embeddings',
                  rationale: 'Exploration',
                  status: 'proposed'
                }
              ]
            });
          }
        }
        if (sql.includes('FROM project_facts')) {
          return Promise.resolve({
            rows: [
              {
                id: 'fact-1',
                fact_type: 'constraint',
                content: 'No external paid AI API dependencies',
                status: 'confirmed',
                source_type: 'user'
              },
              {
                id: 'fact-2',
                fact_type: 'fact',
                content: 'PostgreSQL runs locally on Windows',
                status: 'confirmed',
                source_type: 'user'
              }
            ]
          });
        }
        if (sql.includes('FROM task_dependencies td')) {
          return Promise.resolve({
            rows: [
              {
                task_id: 'task-2',
                task_title: 'Implement Handoffs',
                depends_on_task_id: 'task-1',
                depends_on_title: 'Implement Schema',
                depends_on_status: 'completed'
              }
            ]
          });
        }
        if (sql.includes('FROM events')) {
          return Promise.resolve({
            rows: [
              {
                id: 'evt-1',
                event_type: 'decision_approved',
                actor_type: 'user',
                summary: 'Approved PostgreSQL decision',
                created_at: '2026-10-23T10:00:00Z'
              }
            ]
          });
        }
        if (sql.includes('FROM artifacts')) {
          return Promise.resolve({
            rows: [
              {
                id: 'art-1',
                name: '001_initial_schema.sql',
                artifact_type: 'code',
                storage_location: 'migrations/001_initial_schema.sql'
              }
            ]
          });
        }
        return Promise.resolve({ rows: [] });
      })
    };

    const contextService = new ContextService(mockDb);
    const pkg = await contextService.generateContextPackage('proj-1');

    expect(pkg.schema_version).toBe(1);
    expect(pkg.project.name).toBe('MindMesh');
    expect(pkg.project.goal).toBe('Multi-assistant desktop application');

    // CRITICAL: Unapproved proposals must NOT be included in approved_decisions!
    expect(pkg.approved_decisions.length).toBe(1);
    expect(pkg.approved_decisions[0].id).toBe('dec-1');
    expect(pkg.approved_decisions[0].title).toBe('Use PostgreSQL');

    // Unapproved proposal dec-2 must be listed under open questions
    expect(pkg.open_questions.some((q) => q.includes('Use Vector Database'))).toBe(true);

    // Hard constraints extracted
    expect(pkg.constraints).toContain('No external paid AI API dependencies');

    // Dependencies and satisfaction checked
    expect(pkg.dependencies.length).toBe(1);
    expect(pkg.dependencies[0].is_satisfied).toBe(true);

    // Artifacts present
    expect(pkg.artifacts.length).toBe(1);
    expect(pkg.artifacts[0].name).toBe('001_initial_schema.sql');
  });

  it('prepares a handoff with structured context and editable prompt', async () => {
    const mockDb: any = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes('FROM projects WHERE id = $1')) {
          return Promise.resolve({
            rows: [{ id: 'proj-1', name: 'MindMesh', goal: 'Build desktop app', status: 'active' }]
          });
        }
        if (sql.includes('FROM project_assistants WHERE id IN')) {
          return Promise.resolve({
            rows: [
              { id: 'ast-1', display_name: 'Claude 3.5 Sonnet', role: 'Architect' },
              { id: 'ast-2', display_name: 'ChatGPT-4o', role: 'Implementer' }
            ]
          });
        }
        return Promise.resolve({ rows: [] });
      }),
      withTransaction: vi.fn().mockImplementation(async (cb) => {
        const client = {
          query: vi.fn().mockResolvedValue({
            rows: [
              {
                id: 'handoff-1',
                project_id: 'proj-1',
                task_id: null,
                source_assistant_id: 'ast-1',
                target_assistant_id: 'ast-2',
                status: 'ready',
                purpose: 'Review schema migration',
                context_package: { schema_version: 1 },
                prepared_prompt: 'Custom prompt text',
                created_at: new Date().toISOString(),
                approved_at: null,
                completed_at: null
              }
            ]
          })
        };
        return cb(client);
      })
    };

    const mockEventService: any = {
      recordEvent: vi.fn().mockResolvedValue({ id: 'evt-1' })
    };

    const contextService = new ContextService(mockDb, mockEventService);

    const handoff = await contextService.prepareHandoff({
      projectId: 'proj-1',
      targetAssistantId: 'ast-2',
      sourceAssistantId: 'ast-1',
      purpose: 'Review schema migration',
      customPrompt: 'Custom prompt text'
    });

    expect(handoff.id).toBe('handoff-1');
    expect(handoff.status).toBe('ready');
    expect(handoff.preparedPrompt).toBe('Custom prompt text');
    expect(mockEventService.recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'handoff_prepared'
      }),
      expect.anything()
    );
  });
});
