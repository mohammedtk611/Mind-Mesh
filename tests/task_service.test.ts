import { describe, it, expect, vi } from 'vitest';
import { TaskService } from '../src/main/services/taskService';

describe('TaskService - Dependency & Integrity Rules', () => {
  it('rejects self-dependencies explicitly', async () => {
    const mockDb: any = {
      query: vi.fn(),
      withTransaction: vi.fn()
    };
    const taskService = new TaskService(mockDb);

    await expect(taskService.addDependency('task-1', 'task-1')).rejects.toThrow(
      'A task cannot depend on itself.'
    );
  });

  it('rejects cross-project dependencies', async () => {
    const mockDb: any = {
      query: vi.fn().mockResolvedValue({
        rows: [
          { id: 'task-1', project_id: 'project-A', title: 'Task 1' },
          { id: 'task-2', project_id: 'project-B', title: 'Task 2' }
        ]
      }),
      withTransaction: vi.fn()
    };
    const taskService = new TaskService(mockDb);

    await expect(taskService.addDependency('task-1', 'task-2')).rejects.toThrow(
      'Task dependencies cannot cross between different projects.'
    );
  });

  it('detects direct dependency cycles (A -> B -> A)', async () => {
    const mockDb: any = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes('WHERE id IN ($1, $2)')) {
          return Promise.resolve({
            rows: [
              { id: 'task-1', project_id: 'project-A', title: 'Task 1' },
              { id: 'task-2', project_id: 'project-A', title: 'Task 2' }
            ]
          });
        }
        if (sql.includes('FROM task_dependencies td')) {
          // B currently depends on A
          return Promise.resolve({
            rows: [
              { task_id: 'task-2', depends_on_task_id: 'task-1' }
            ]
          });
        }
        return Promise.resolve({ rows: [] });
      }),
      withTransaction: vi.fn()
    };
    const taskService = new TaskService(mockDb);

    // Trying to make A depend on B would create A -> B -> A
    await expect(taskService.addDependency('task-1', 'task-2')).rejects.toThrow(
      'Dependency cycle detected'
    );
  });

  it('detects indirect multi-hop dependency cycles (A -> B -> C -> A)', async () => {
    const mockDb: any = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes('WHERE id IN ($1, $2)')) {
          return Promise.resolve({
            rows: [
              { id: 'task-1', project_id: 'project-A', title: 'Task 1' },
              { id: 'task-3', project_id: 'project-A', title: 'Task 3' }
            ]
          });
        }
        if (sql.includes('FROM task_dependencies td')) {
          // Graph: 3 depends on 2, and 2 depends on 1
          return Promise.resolve({
            rows: [
              { task_id: 'task-3', depends_on_task_id: 'task-2' },
              { task_id: 'task-2', depends_on_task_id: 'task-1' }
            ]
          });
        }
        return Promise.resolve({ rows: [] });
      }),
      withTransaction: vi.fn()
    };
    const taskService = new TaskService(mockDb);

    // Trying to make 1 depend on 3 would create 1 -> 3 -> 2 -> 1
    await expect(taskService.addDependency('task-1', 'task-3')).rejects.toThrow(
      'Dependency cycle detected'
    );
  });

  it('marks tasks as blocked if any prerequisite is incomplete', async () => {
    const mockDb: any = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes('FROM tasks t') && sql.includes('ORDER BY')) {
          return Promise.resolve({
            rows: [
              {
                id: 'task-2',
                project_id: 'project-A',
                title: 'Downstream Task',
                description: 'Needs task 1',
                status: 'ready',
                priority: 'medium',
                assigned_assistant_id: null,
                assigned_assistant_name: null,
                created_by: 'user',
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
              }
            ]
          });
        }
        if (sql.includes('FROM task_dependencies td')) {
          return Promise.resolve({
            rows: [
              {
                task_id: 'task-2',
                depends_on_task_id: 'task-1',
                depends_on_title: 'Prerequisite Task',
                depends_on_status: 'in_progress' // Not completed!
              }
            ]
          });
        }
        return Promise.resolve({ rows: [] });
      })
    };
    const taskService = new TaskService(mockDb);

    const tasks = await taskService.getTasks('project-A');
    expect(tasks.length).toBe(1);
    expect(tasks[0].status).toBe('blocked');
    expect((tasks[0] as any).blockedBy.length).toBe(1);
    expect((tasks[0] as any).blockedBy[0].id).toBe('task-1');
  });
});
