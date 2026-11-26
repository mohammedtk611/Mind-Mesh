import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../state/AppContext';
import { Task, TaskStatus, TaskPriority } from '../../../shared/types';
import {
  Plus,
  AlertCircle,
  Clock,
  Trash2,
  Link2,
  User,
  Filter,
  RefreshCw,
  X
} from 'lucide-react';

const STATUS_OPTIONS: { id: TaskStatus; label: string; color: string }[] = [
  { id: 'backlog', label: 'Backlog', color: '#64748b' },
  { id: 'ready', label: 'Ready', color: '#38bdf8' },
  { id: 'in_progress', label: 'In Progress', color: '#3b82f6' },
  { id: 'blocked', label: 'Blocked', color: '#f43f5e' },
  { id: 'review', label: 'Review', color: '#a855f7' },
  { id: 'completed', label: 'Completed', color: '#10b981' },
  { id: 'cancelled', label: 'Cancelled', color: '#475569' }
];

const PRIORITY_OPTIONS: { id: TaskPriority; label: string; color: string }[] = [
  { id: 'low', label: 'Low', color: '#64748b' },
  { id: 'medium', label: 'Medium', color: '#38bdf8' },
  { id: 'high', label: 'High', color: '#f59e0b' },
  { id: 'urgent', label: 'Urgent', color: '#f43f5e' }
];

export const TaskBoard: React.FC = () => {
  const {
    activeProjectId,
    getTasks,
    createTask,
    updateTask,
    deleteTask,
    addTaskDependency,
    removeTaskDependency,
    dbProjectOverview
  } = useApp();

  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(false);
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [isCreating, setIsCreating] = useState(false);
  const [activeDependencyTask, setActiveDependencyTask] = useState<string | null>(null);
  const [selectedPrerequisite, setSelectedPrerequisite] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // New task form state
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPriority, setNewPriority] = useState<TaskPriority>('medium');
  const [newAssistantId, setNewAssistantId] = useState<string>('');

  const assistants = dbProjectOverview?.assistants || [];

  const loadTasks = useCallback(async () => {
    if (!activeProjectId) return;
    setLoading(true);
    try {
      const list = await getTasks();
      setTasks(list);
    } finally {
      setLoading(false);
    }
  }, [activeProjectId, getTasks]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;

    setErrorMsg(null);
    try {
      const res = await createTask({
        title: newTitle.trim(),
        description: newDesc.trim() || undefined,
        priority: newPriority,
        assignedAssistantId: newAssistantId || null
      });

      if (res) {
        setNewTitle('');
        setNewDesc('');
        setNewPriority('medium');
        setNewAssistantId('');
        setIsCreating(false);
        await loadTasks();
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create task');
    }
  };

  const handleStatusChange = async (taskId: string, newStatus: TaskStatus) => {
    try {
      await updateTask(taskId, { status: newStatus });
      await loadTasks();
    } catch (err) {
      console.error('Failed to update task status:', err);
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!confirm('Are you sure you want to delete this task?')) return;
    try {
      await deleteTask(taskId);
      await loadTasks();
    } catch (err) {
      console.error('Failed to delete task:', err);
    }
  };

  const handleAddDependency = async (taskId: string) => {
    if (!selectedPrerequisite) return;
    setErrorMsg(null);
    try {
      await addTaskDependency(taskId, selectedPrerequisite);
      setSelectedPrerequisite('');
      setActiveDependencyTask(null);
      await loadTasks();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add dependency (cycle detected or invalid)');
    }
  };

  const handleRemoveDependency = async (taskId: string, prereqId: string) => {
    try {
      await removeTaskDependency(taskId, prereqId);
      await loadTasks();
    } catch (err) {
      console.error('Failed to remove dependency:', err);
    }
  };

  const filteredTasks = tasks.filter((t) => {
    if (filterStatus === 'all') return true;
    return t.status === filterStatus;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Controls Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: '#94a3b8' }}>
            <Filter size={15} />
            <span>Filter Status:</span>
          </div>

          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
            <button
              className={`provider-pill ${filterStatus === 'all' ? 'active' : ''}`}
              onClick={() => setFilterStatus('all')}
              style={{ fontSize: '11px', padding: '4px 10px' }}
            >
              All ({tasks.length})
            </button>
            {STATUS_OPTIONS.map((opt) => {
              const count = tasks.filter((t) => t.status === opt.id).length;
              return (
                <button
                  key={opt.id}
                  className={`provider-pill ${filterStatus === opt.id ? 'active' : ''}`}
                  onClick={() => setFilterStatus(opt.id)}
                  style={{ fontSize: '11px', padding: '4px 10px' }}
                >
                  <span
                    style={{
                      width: '6px',
                      height: '6px',
                      borderRadius: '50%',
                      backgroundColor: opt.color
                    }}
                  />
                  <span>{opt.label}</span>
                  <span style={{ opacity: 0.6 }}>({count})</span>
                </button>
              );
            })}
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            className="btn-secondary"
            onClick={loadTasks}
            disabled={loading}
            style={{ padding: '6px 12px', fontSize: '12px', gap: '6px' }}
            title="Refresh Task List"
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
            <span>Refresh</span>
          </button>

          <button
            className="btn-primary"
            onClick={() => setIsCreating(!isCreating)}
            style={{ padding: '6px 14px', fontSize: '12px', gap: '6px' }}
          >
            <Plus size={14} />
            <span>New Task</span>
          </button>
        </div>
      </div>

      {/* Error Alert */}
      {errorMsg && (
        <div
          style={{
            background: 'rgba(244, 63, 94, 0.1)',
            border: '1px solid rgba(244, 63, 94, 0.3)',
            borderRadius: '8px',
            padding: '10px 14px',
            color: '#f43f5e',
            fontSize: '12px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}
        >
          <span>{errorMsg}</span>
          <button
            onClick={() => setErrorMsg(null)}
            style={{ background: 'transparent', border: 'none', color: '#f43f5e', cursor: 'pointer' }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* New Task Inline Modal/Form */}
      {isCreating && (
        <form
          onSubmit={handleCreateTask}
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-focus)',
            borderRadius: '10px',
            padding: '18px',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.3)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <h4 style={{ fontSize: '14px', fontWeight: 600, color: '#f8fafc' }}>
              Create New Project Task
            </h4>
            <button
              type="button"
              onClick={() => setIsCreating(false)}
              style={{ background: 'transparent', border: 'none', color: '#64748b', cursor: 'pointer' }}
            >
              <X size={16} />
            </button>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '12px', color: '#94a3b8', marginBottom: '4px' }}>
              Task Title *
            </label>
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="e.g. Design relational schema for project memory"
              required
              style={{
                width: '100%',
                padding: '8px 12px',
                background: 'var(--bg-app)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '6px',
                color: '#fff',
                fontSize: '13px'
              }}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '12px', color: '#94a3b8', marginBottom: '4px' }}>
              Description & Acceptance Criteria
            </label>
            <textarea
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Outline specific objectives, constraints, or deliverables for this task..."
              rows={3}
              style={{
                width: '100%',
                padding: '8px 12px',
                background: 'var(--bg-app)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '6px',
                color: '#fff',
                fontSize: '13px',
                resize: 'vertical'
              }}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '12px', color: '#94a3b8', marginBottom: '4px' }}>
                Priority
              </label>
              <select
                value={newPriority}
                onChange={(e) => setNewPriority(e.target.value as TaskPriority)}
                style={{
                  width: '100%',
                  padding: '8px 12px',
                  background: 'var(--bg-app)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '6px',
                  color: '#fff',
                  fontSize: '13px'
                }}
              >
                {PRIORITY_OPTIONS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label} Priority
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', color: '#94a3b8', marginBottom: '4px' }}>
                Assign Assistant
              </label>
              <select
                value={newAssistantId}
                onChange={(e) => setNewAssistantId(e.target.value)}
                style={{
                  width: '100%',
                  padding: '8px 12px',
                  background: 'var(--bg-app)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '6px',
                  color: '#fff',
                  fontSize: '13px'
                }}
              >
                <option value="">Unassigned (Open)</option>
                {assistants.map((ast) => (
                  <option key={ast.id} value={ast.id}>
                    {ast.displayName} ({ast.role || 'General'})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setIsCreating(false)}
              style={{ padding: '6px 14px', fontSize: '12px' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary"
              style={{ padding: '6px 16px', fontSize: '12px' }}
            >
              Save Task
            </button>
          </div>
        </form>
      )}

      {/* Task List */}
      {filteredTasks.length === 0 ? (
        <div
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '10px',
            padding: '40px 20px',
            textAlign: 'center',
            color: '#64748b'
          }}
        >
          <Clock size={28} style={{ opacity: 0.3, margin: '0 auto 12px' }} />
          <p style={{ fontSize: '14px', color: '#94a3b8', marginBottom: '4px' }}>
            No tasks found matching filter.
          </p>
          <p style={{ fontSize: '12px' }}>
            Create tasks to assign responsibilities to assistants and manage dependencies.
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {filteredTasks.map((task) => {
            const isBlocked = task.status === 'blocked';
            const priorityConfig = PRIORITY_OPTIONS.find((p) => p.id === task.priority);
            const statusConfig = STATUS_OPTIONS.find((s) => s.id === task.status);
            const isAddingDep = activeDependencyTask === task.id;

            // Find other tasks that could be prerequisites (excluding self and existing dependencies)
            const existingPrereqs = (task as any).dependencies || [];
            const availablePrereqs = tasks.filter(
              (t) => t.id !== task.id && !existingPrereqs.some((p: any) => p.dependsOnTaskId === t.id)
            );

            return (
              <div
                key={task.id}
                style={{
                  background: 'var(--bg-card)',
                  border: isBlocked ? '1px solid rgba(244, 63, 94, 0.4)' : '1px solid var(--border-subtle)',
                  borderRadius: '10px',
                  padding: '16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  transition: 'border-color 0.15s ease'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '16px' }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' }}>
                      {/* Blocked indicator */}
                      {isBlocked && (
                        <span
                          style={{
                            background: 'rgba(244, 63, 94, 0.15)',
                            color: '#f43f5e',
                            border: '1px solid rgba(244, 63, 94, 0.3)',
                            padding: '2px 8px',
                            borderRadius: '4px',
                            fontSize: '11px',
                            fontWeight: 700,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px'
                          }}
                        >
                          <AlertCircle size={12} />
                          <span>BLOCKED</span>
                        </span>
                      )}

                      <h4 style={{ fontSize: '15px', fontWeight: 600, color: '#f8fafc' }}>
                        {task.title}
                      </h4>

                      {/* Priority Badge */}
                      <span
                        style={{
                          fontSize: '10px',
                          padding: '2px 6px',
                          borderRadius: '4px',
                          fontWeight: 600,
                          textTransform: 'uppercase',
                          color: priorityConfig?.color || '#94a3b8',
                          background: `${priorityConfig?.color || '#94a3b8'}22`,
                          border: `1px solid ${priorityConfig?.color || '#94a3b8'}44`
                        }}
                      >
                        {task.priority}
                      </span>
                    </div>

                    {task.description && (
                      <p style={{ fontSize: '13px', color: '#94a3b8', lineHeight: 1.5, marginBottom: '8px' }}>
                        {task.description}
                      </p>
                    )}

                    {/* Metadata chips */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px', fontSize: '11px', color: '#64748b' }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <User size={12} />
                        <span>
                          {task.assignedAssistantName
                            ? `Assigned: ${task.assignedAssistantName}`
                            : 'Unassigned'}
                        </span>
                      </span>

                      <span>
                        Created: {new Date(task.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>

                  {/* Status Dropdown & Actions */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <select
                      value={task.status}
                      onChange={(e) => handleStatusChange(task.id, e.target.value as TaskStatus)}
                      style={{
                        padding: '5px 10px',
                        background: 'var(--bg-app)',
                        border: `1px solid ${statusConfig?.color || 'var(--border-subtle)'}`,
                        borderRadius: '6px',
                        color: statusConfig?.color || '#fff',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      {STATUS_OPTIONS.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.label}
                        </option>
                      ))}
                    </select>

                    <button
                      onClick={() => handleDeleteTask(task.id)}
                      title="Delete Task"
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: '#64748b',
                        padding: '6px',
                        borderRadius: '4px',
                        cursor: 'pointer'
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.color = '#f43f5e')}
                      onMouseLeave={(e) => (e.currentTarget.style.color = '#64748b')}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>

                {/* Dependencies Section */}
                <div
                  style={{
                    borderTop: '1px solid rgba(255, 255, 255, 0.04)',
                    paddingTop: '10px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '11px', color: '#64748b', display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}>
                      <Link2 size={12} />
                      <span>PREREQUISITE DEPENDENCIES ({existingPrereqs.length})</span>
                    </span>

                    {!isAddingDep && availablePrereqs.length > 0 && (
                      <button
                        onClick={() => setActiveDependencyTask(task.id)}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: '#38bdf8',
                          fontSize: '11px',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '2px'
                        }}
                      >
                        <Plus size={11} />
                        <span>Add Prerequisite</span>
                      </button>
                    )}
                  </div>

                  {/* Prerequisite chips */}
                  {existingPrereqs.length > 0 && (
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      {existingPrereqs.map((prereq: any) => {
                        const targetTask = tasks.find((t) => t.id === prereq.dependsOnTaskId);
                        const isDone = targetTask?.status === 'completed';

                        return (
                          <div
                            key={prereq.dependsOnTaskId}
                            style={{
                              background: isDone ? 'rgba(16, 185, 129, 0.1)' : 'rgba(244, 63, 94, 0.1)',
                              border: isDone ? '1px solid rgba(16, 185, 129, 0.25)' : '1px solid rgba(244, 63, 94, 0.25)',
                              borderRadius: '4px',
                              padding: '3px 8px',
                              fontSize: '11px',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '6px',
                              color: isDone ? '#10b981' : '#f43f5e'
                            }}
                          >
                            <span>{targetTask?.title || 'Unknown Task'}</span>
                            <span style={{ fontSize: '9px', opacity: 0.7 }}>
                              ({targetTask?.status || 'open'})
                            </span>
                            <button
                              onClick={() => handleRemoveDependency(task.id, prereq.dependsOnTaskId)}
                              title="Remove dependency"
                              style={{
                                background: 'transparent',
                                border: 'none',
                                color: 'inherit',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                padding: 0
                              }}
                            >
                              <X size={11} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Add Dependency Input Popover */}
                  {isAddingDep && (
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '4px' }}>
                      <select
                        value={selectedPrerequisite}
                        onChange={(e) => setSelectedPrerequisite(e.target.value)}
                        style={{
                          flex: 1,
                          padding: '6px 10px',
                          background: 'var(--bg-app)',
                          border: '1px solid var(--border-subtle)',
                          borderRadius: '6px',
                          color: '#fff',
                          fontSize: '12px'
                        }}
                      >
                        <option value="">Select prerequisite task...</option>
                        {availablePrereqs.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.title} ({t.status})
                          </option>
                        ))}
                      </select>

                      <button
                        className="btn-primary"
                        onClick={() => handleAddDependency(task.id)}
                        disabled={!selectedPrerequisite}
                        style={{ padding: '6px 12px', fontSize: '11px' }}
                      >
                        Confirm
                      </button>

                      <button
                        className="btn-secondary"
                        onClick={() => {
                          setActiveDependencyTask(null);
                          setSelectedPrerequisite('');
                        }}
                        style={{ padding: '6px 10px', fontSize: '11px' }}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
