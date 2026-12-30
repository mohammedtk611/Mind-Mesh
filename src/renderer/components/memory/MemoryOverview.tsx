import React, { useState } from 'react';
import { useApp } from '../../state/AppContext';
import { PROVIDERS } from '../../../shared/constants';
import {
  Target,
  CheckCircle2,
  AlertCircle,
  Clock,
  ArrowRight,
  Shield,
  Layers,
  Sparkles,
  GitCommit
} from 'lucide-react';

export const MemoryOverview: React.FC = () => {
  const {
    activeProject,
    dbProjectOverview,
    setMemoryTab,
    dbStatus
  } = useApp();

  const [editingAssistantRole, setEditingAssistantRole] = useState<string | null>(null);
  const [roleInput, setRoleInput] = useState('');

  if (!activeProject) {
    return (
      <div style={{ padding: '32px', textAlign: 'center', color: '#94a3b8' }}>
        No active project selected.
      </div>
    );
  }

  const overview = dbProjectOverview;
  const assistants = overview?.assistants || [];
  const recentDecisions = overview?.recentDecisions || [];
  const recentEvents = overview?.recentEvents || [];

  const handleSaveRole = async (assistantId: string) => {
    if (!window.mindmeshApi) return;
    try {
      await window.mindmeshApi.updateAssistantRole(assistantId, roleInput);
      setEditingAssistantRole(null);
    } catch (err) {
      console.error('Failed to update assistant role:', err);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Project Header Banner */}
      <div
        style={{
          background: 'linear-gradient(135deg, rgba(30, 41, 59, 0.7), rgba(15, 23, 42, 0.8))',
          border: '1px solid var(--border-subtle)',
          borderRadius: '12px',
          padding: '24px',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
          position: 'relative',
          overflow: 'hidden'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '16px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
              <h2 style={{ fontSize: '20px', fontWeight: 700, color: '#f8fafc', letterSpacing: '-0.02em' }}>
                {activeProject.name}
              </h2>
              <span
                style={{
                  background: 'rgba(16, 185, 129, 0.15)',
                  color: '#10b981',
                  border: '1px solid rgba(16, 185, 129, 0.3)',
                  padding: '2px 8px',
                  borderRadius: '12px',
                  fontSize: '11px',
                  fontWeight: 600,
                  textTransform: 'uppercase'
                }}
              >
                {overview?.project?.status || 'active'}
              </span>
            </div>

            {overview?.project?.goal ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#38bdf8', fontSize: '13px', fontWeight: 500 }}>
                <Target size={15} />
                <span>Goal: {overview.project.goal}</span>
              </div>
            ) : (
              <p style={{ fontSize: '13px', color: '#94a3b8' }}>
                No explicit goal defined. Set a project goal to ground assistant context assembly.
              </p>
            )}

            {overview?.project?.description && (
              <p style={{ fontSize: '13px', color: '#cbd5e1', marginTop: '6px', lineHeight: 1.5 }}>
                {overview.project.description}
              </p>
            )}
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              className="btn-primary"
              onClick={() => setMemoryTab('orchestration')}
              style={{ fontSize: '12px', padding: '6px 12px', gap: '6px' }}
            >
              <Sparkles size={14} />
              <span>Plan &amp; Execute Objective</span>
            </button>
            <button
              className="btn-secondary"
              onClick={() => setMemoryTab('handoffs')}
              style={{ fontSize: '12px', padding: '6px 12px', gap: '6px' }}
            >
              <Sparkles size={14} style={{ color: '#a855f7' }} />
              <span>Prepare Handoff</span>
            </button>
          </div>
        </div>

        {/* Database state indication */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTop: '1px solid rgba(255, 255, 255, 0.06)',
            paddingTop: '12px',
            fontSize: '11px',
            color: '#64748b'
          }}
        >
          <span>
            Storage: {dbStatus?.connected ? `PostgreSQL (${dbStatus.database})` : 'Local Fallback'}
          </span>
          <span>
            Updated: {overview?.project?.updatedAt ? new Date(overview.project.updatedAt).toLocaleString() : 'Just now'}
          </span>
        </div>
      </div>

      {/* KPI Metric Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: '16px'
        }}
      >
        {/* Active Tasks */}
        <div
          onClick={() => setMemoryTab('tasks')}
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '10px',
            padding: '16px',
            cursor: 'pointer',
            transition: 'all 0.15s ease'
          }}
          onMouseEnter={(e) => (e.currentTarget.style.borderColor = '#3b82f6')}
          onMouseLeave={(e) => (e.currentTarget.style.borderColor = 'var(--border-subtle)')}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
            <span style={{ fontSize: '12px', color: '#94a3b8', fontWeight: 500 }}>Active Tasks</span>
            <Layers size={16} style={{ color: '#3b82f6' }} />
          </div>
          <div style={{ fontSize: '24px', fontWeight: 700, color: '#f8fafc' }}>
            {overview?.activeTaskCount ?? 0}
          </div>
          <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
            In progress or ready
          </div>
        </div>

        {/* Blocked Tasks */}
        <div
          onClick={() => setMemoryTab('tasks')}
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '10px',
            padding: '16px',
            cursor: 'pointer',
            transition: 'all 0.15s ease'
          }}
          onMouseEnter={(e) => (e.currentTarget.style.borderColor = '#f43f5e')}
          onMouseLeave={(e) => (e.currentTarget.style.borderColor = 'var(--border-subtle)')}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
            <span style={{ fontSize: '12px', color: '#94a3b8', fontWeight: 500 }}>Blocked Tasks</span>
            <AlertCircle size={16} style={{ color: '#f43f5e' }} />
          </div>
          <div style={{ fontSize: '24px', fontWeight: 700, color: (overview?.blockedTaskCount ?? 0) > 0 ? '#f43f5e' : '#f8fafc' }}>
            {overview?.blockedTaskCount ?? 0}
          </div>
          <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
            Awaiting dependencies
          </div>
        </div>

        {/* Decisions */}
        <div
          onClick={() => setMemoryTab('decisions')}
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '10px',
            padding: '16px',
            cursor: 'pointer',
            transition: 'all 0.15s ease'
          }}
          onMouseEnter={(e) => (e.currentTarget.style.borderColor = '#10b981')}
          onMouseLeave={(e) => (e.currentTarget.style.borderColor = 'var(--border-subtle)')}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
            <span style={{ fontSize: '12px', color: '#94a3b8', fontWeight: 500 }}>Approved Decisions</span>
            <CheckCircle2 size={16} style={{ color: '#10b981' }} />
          </div>
          <div style={{ fontSize: '24px', fontWeight: 700, color: '#f8fafc' }}>
            {overview?.decisionCount ?? 0}
          </div>
          <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
            Recorded project truth
          </div>
        </div>

        {/* Project Facts & Constraints */}
        <div
          onClick={() => setMemoryTab('facts')}
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '10px',
            padding: '16px',
            cursor: 'pointer',
            transition: 'all 0.15s ease'
          }}
          onMouseEnter={(e) => (e.currentTarget.style.borderColor = '#06b6d4')}
          onMouseLeave={(e) => (e.currentTarget.style.borderColor = 'var(--border-subtle)')}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
            <span style={{ fontSize: '12px', color: '#94a3b8', fontWeight: 500 }}>Facts & Constraints</span>
            <Shield size={16} style={{ color: '#06b6d4' }} />
          </div>
          <div style={{ fontSize: '24px', fontWeight: 700, color: '#f8fafc' }}>
            {overview?.factCount ?? 0}
          </div>
          <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
            Ground truth & rules
          </div>
        </div>
      </div>

      {/* Participating Assistants & Roles */}
      <div
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '12px',
          padding: '20px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
          <div>
            <h3 style={{ fontSize: '15px', fontWeight: 600, color: '#f8fafc' }}>
              Project Assistants & Roles
            </h3>
            <p style={{ fontSize: '12px', color: '#94a3b8', marginTop: '2px' }}>
              Assign specific functional responsibilities to each AI assistant in this project.
            </p>
          </div>
        </div>

        {assistants.length === 0 ? (
          <div style={{ padding: '16px', textAlign: 'center', color: '#64748b', fontSize: '12px' }}>
            No assistants currently assigned. Select assistants in the topbar or workspace.
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '12px' }}>
            {assistants.map((ast) => {
              const provider = PROVIDERS[ast.provider];
              const isEditing = editingAssistantRole === ast.id;

              return (
                <div
                  key={ast.id}
                  style={{
                    background: 'rgba(255, 255, 255, 0.02)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '8px',
                    padding: '12px 14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span
                        style={{
                          width: '8px',
                          height: '8px',
                          borderRadius: '50%',
                          backgroundColor: provider?.badgeColor || '#3b82f6'
                        }}
                      />
                      <span style={{ fontSize: '13px', fontWeight: 600, color: '#f8fafc' }}>
                        {ast.displayName}
                      </span>
                    </div>

                    <span
                      style={{
                        fontSize: '10px',
                        padding: '2px 6px',
                        borderRadius: '4px',
                        background: ast.selected ? 'rgba(16, 185, 129, 0.15)' : 'rgba(100, 116, 139, 0.15)',
                        color: ast.selected ? '#10b981' : '#64748b'
                      }}
                    >
                      {ast.selected ? 'Active' : 'Inactive'}
                    </span>
                  </div>

                  {isEditing ? (
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <input
                        type="text"
                        value={roleInput}
                        onChange={(e) => setRoleInput(e.target.value)}
                        placeholder="e.g. Researcher, Implementer"
                        style={{
                          flex: 1,
                          fontSize: '12px',
                          padding: '4px 8px',
                          background: 'var(--bg-app)',
                          border: '1px solid var(--border-focus)',
                          borderRadius: '4px',
                          color: '#fff'
                        }}
                        autoFocus
                      />
                      <button
                        className="btn-primary"
                        onClick={() => handleSaveRole(ast.id)}
                        style={{ padding: '4px 8px', fontSize: '11px' }}
                      >
                        Save
                      </button>
                      <button
                        className="btn-secondary"
                        onClick={() => setEditingAssistantRole(null)}
                        style={{ padding: '4px 8px', fontSize: '11px' }}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: '12px', color: '#38bdf8', fontWeight: 500 }}>
                        Role: {ast.role || 'General Assistant'}
                      </span>
                      <button
                        onClick={() => {
                          setEditingAssistantRole(ast.id);
                          setRoleInput(ast.role || '');
                        }}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: '#64748b',
                          fontSize: '11px',
                          cursor: 'pointer',
                          padding: '2px 4px'
                        }}
                        onMouseEnter={(e) => (e.currentTarget.style.color = '#f1f5f9')}
                        onMouseLeave={(e) => (e.currentTarget.style.color = '#64748b')}
                      >
                        Edit
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent Decisions & Timeline Two-Column Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
        {/* Recent Decisions */}
        <div
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '12px',
            padding: '20px',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <h3 style={{ fontSize: '15px', fontWeight: 600, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <CheckCircle2 size={16} style={{ color: '#10b981' }} />
              <span>Recent Decisions</span>
            </h3>
            <button
              onClick={() => setMemoryTab('decisions')}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#38bdf8',
                fontSize: '12px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '4px'
              }}
            >
              <span>View All</span>
              <ArrowRight size={13} />
            </button>
          </div>

          {recentDecisions.length === 0 ? (
            <div style={{ padding: '24px 0', textAlign: 'center', color: '#64748b', fontSize: '12px' }}>
              No decisions recorded yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {recentDecisions.map((dec) => (
                <div
                  key={dec.id}
                  style={{
                    background: 'rgba(255, 255, 255, 0.02)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '8px',
                    padding: '12px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '13px', fontWeight: 600, color: '#f8fafc' }}>
                      {dec.title}
                    </span>
                    <span
                      style={{
                        fontSize: '10px',
                        padding: '2px 6px',
                        borderRadius: '4px',
                        textTransform: 'uppercase',
                        fontWeight: 600,
                        background:
                          dec.status === 'approved'
                            ? 'rgba(16, 185, 129, 0.15)'
                            : dec.status === 'proposed'
                            ? 'rgba(245, 158, 11, 0.15)'
                            : 'rgba(100, 116, 139, 0.15)',
                        color:
                          dec.status === 'approved'
                            ? '#10b981'
                            : dec.status === 'proposed'
                            ? '#f59e0b'
                            : '#94a3b8'
                      }}
                    >
                      {dec.status}
                    </span>
                  </div>

                  <p style={{ fontSize: '12px', color: '#94a3b8', lineHeight: 1.4 }}>
                    {dec.description}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Authoritative Activity */}
        <div
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '12px',
            padding: '20px',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <h3 style={{ fontSize: '15px', fontWeight: 600, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Clock size={16} style={{ color: '#06b6d4' }} />
              <span>Project Activity Timeline</span>
            </h3>
            <button
              onClick={() => setMemoryTab('timeline')}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#38bdf8',
                fontSize: '12px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '4px'
              }}
            >
              <span>Full Timeline</span>
              <ArrowRight size={13} />
            </button>
          </div>

          {recentEvents.length === 0 ? (
            <div style={{ padding: '24px 0', textAlign: 'center', color: '#64748b', fontSize: '12px' }}>
              No recorded events yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {recentEvents.map((evt) => (
                <div
                  key={evt.id}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '10px',
                    fontSize: '12px',
                    borderBottom: '1px solid rgba(255, 255, 255, 0.04)',
                    paddingBottom: '8px'
                  }}
                >
                  <GitCommit size={14} style={{ color: '#06b6d4', marginTop: '2px', flexShrink: 0 }} />
                  <div style={{ flex: 1 }}>
                    <span style={{ color: '#f1f5f9', fontWeight: 500 }}>{evt.summary}</span>
                    <div style={{ display: 'flex', gap: '8px', fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                      <span>Actor: {evt.actorType}</span>
                      <span>•</span>
                      <span>{new Date(evt.createdAt).toLocaleTimeString()}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
