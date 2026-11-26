import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../state/AppContext';
import {
  AuthorizedWorkspace,
  ToolDeclaration,
  ScheduledOperation
} from '../../../shared/types';
import {
  FolderPlus,
  Trash2,
  Lock,
  Clock,
  Folder,
  Terminal
} from 'lucide-react';

export const PermissionCenter: React.FC = () => {
  const { activeProjectId } = useApp();
  const [workspaces, setWorkspaces] = useState<AuthorizedWorkspace[]>([]);
  const [tools, setTools] = useState<ToolDeclaration[]>([]);
  const [schedules, setSchedules] = useState<ScheduledOperation[]>([]);

  // New Workspace Form
  const [wsName, setWsName] = useState('');
  const [wsPath, setWsPath] = useState('');
  const [wsPerm, setWsPerm] = useState<'readonly' | 'readwrite'>('readonly');
  const [showAddWs, setShowAddWs] = useState(false);

  // New Schedule Form
  const [schedName, setSchedName] = useState('');
  const [schedType, setSchedType] = useState<ScheduledOperation['operationType']>('health_check');
  const [schedInterval, setSchedInterval] = useState(3600);
  const [showAddSched, setShowAddSched] = useState(false);

  const loadData = useCallback(async () => {
    if (!activeProjectId || !window.mindmeshApi) return;
    try {
      const [wsList, toolsList, schedList] = await Promise.all([
        window.mindmeshApi.getAuthorizedWorkspaces(activeProjectId),
        window.mindmeshApi.getRegisteredTools(),
        window.mindmeshApi.getScheduledOperations(activeProjectId)
      ]);
      setWorkspaces(wsList);
      setTools(toolsList);
      setSchedules(schedList);
    } catch (err: any) {
      console.error('Failed to load permission center data:', err.message);
    }
  }, [activeProjectId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleAddWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProjectId || !wsName.trim() || !wsPath.trim() || !window.mindmeshApi) return;

    try {
      await window.mindmeshApi.addAuthorizedWorkspace({
        projectId: activeProjectId,
        name: wsName.trim(),
        workspacePath: wsPath.trim(),
        permissionLevel: wsPerm
      });
      setShowAddWs(false);
      setWsName('');
      setWsPath('');
      await loadData();
    } catch (err: any) {
      alert(`Failed to authorize workspace: ${err.message}`);
    }
  };

  const handleRemoveWorkspace = async (workspaceId: string) => {
    if (!confirm('Revoke access to this workspace directory?')) return;
    if (!window.mindmeshApi) return;
    try {
      await window.mindmeshApi.removeAuthorizedWorkspace(workspaceId);
      await loadData();
    } catch (err: any) {
      alert(`Failed to remove workspace: ${err.message}`);
    }
  };

  const handleAddSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProjectId || !schedName.trim() || !window.mindmeshApi) return;

    try {
      await window.mindmeshApi.createScheduledOperation({
        projectId: activeProjectId,
        name: schedName.trim(),
        operationType: schedType,
        intervalSeconds: schedInterval
      });
      setShowAddSched(false);
      setSchedName('');
      await loadData();
    } catch (err: any) {
      alert(`Failed to create schedule: ${err.message}`);
    }
  };

  const handleToggleSchedule = async (sched: ScheduledOperation) => {
    if (!window.mindmeshApi) return;
    const nextStatus = sched.status === 'active' ? 'paused' : 'active';
    try {
      await window.mindmeshApi.updateScheduledOperationStatus(sched.id, nextStatus);
      await loadData();
    } catch (err: any) {
      alert(`Failed to update schedule: ${err.message}`);
    }
  };

  const handleRunScheduleNow = async (schedId: string) => {
    if (!window.mindmeshApi) return;
    try {
      const res = await window.mindmeshApi.runScheduledOperationNow(schedId);
      alert(res.message);
      await loadData();
    } catch (err: any) {
      alert(`Execution error: ${err.message}`);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header */}
      <div>
        <h2 style={{ fontSize: '18px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 4px 0' }}>
          Permission Center & Execution Boundaries
        </h2>
        <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: 0 }}>
          Manage filesystem workspace boundaries, tool security tiers, scheduled automations, and restricted operations.
        </p>
      </div>

      {/* Permanently Blocked Level 4 Operations Alert */}
      <div style={{
        padding: '14px 18px',
        background: 'rgba(239, 68, 68, 0.08)',
        border: '1px solid rgba(239, 68, 68, 0.25)',
        borderRadius: '8px',
        display: 'flex',
        alignItems: 'flex-start',
        gap: '12px'
      }}>
        <Lock size={20} color="#f87171" style={{ flexShrink: 0, marginTop: '2px' }} />
        <div>
          <div style={{ fontWeight: 600, fontSize: '13px', color: '#f87171' }}>
            Level 4 Operations Are Permanently Prohibited
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
            To protect host system integrity, AI agents can never invoke unrestricted operating-system shell commands,
            access host credentials, delete the SQLite database, or bypass human approval mechanisms.
          </div>
        </div>
      </div>

      {/* Authorized Project Workspaces */}
      <div style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-subtle)',
        borderRadius: '8px',
        padding: '18px',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-main)', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Folder size={18} style={{ color: 'var(--accent-blue)' }} /> Authorized Filesystem Workspaces
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '2px 0 0 0' }}>
              Agents are strictly locked to these directory boundaries. Path traversal outside authorized workspaces is rejected.
            </p>
          </div>
          <button
            onClick={() => setShowAddWs(true)}
            className="btn btn-primary"
            style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '6px 12px' }}
          >
            <FolderPlus size={14} /> Authorize Directory
          </button>
        </div>

        {workspaces.length === 0 ? (
          <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
            No authorized workspaces configured for this project yet. Add a directory to allow agents to read or create files.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {workspaces.map(ws => (
              <div
                key={ws.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '12px 14px',
                  background: 'var(--bg-app)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '6px'
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, fontSize: '13px', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    {ws.name}
                    <span style={{
                      fontSize: '11px',
                      padding: '2px 6px',
                      borderRadius: '4px',
                      background: ws.permissionLevel === 'readwrite' ? 'rgba(59, 130, 246, 0.15)' : 'rgba(255, 255, 255, 0.05)',
                      color: ws.permissionLevel === 'readwrite' ? 'var(--accent-blue)' : 'var(--text-muted)'
                    }}>
                      {ws.permissionLevel.toUpperCase()}
                    </span>
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontFamily: 'monospace', marginTop: '2px' }}>
                    {ws.workspacePath}
                  </div>
                </div>

                <button
                  onClick={() => handleRemoveWorkspace(ws.id)}
                  title="Revoke Workspace Authorization"
                  style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Tool Registry Overview */}
      <div style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-subtle)',
        borderRadius: '8px',
        padding: '18px',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px'
      }}>
        <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-main)', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Terminal size={18} style={{ color: 'var(--accent-blue)' }} /> Registered Capabilities & Security Profiles
        </h3>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '10px' }}>
          {tools.map(tool => {
            let levelColor = '#4ade80';
            if (tool.requiredPermissionLevel === 2) levelColor = '#60a5fa';
            if (tool.requiredPermissionLevel === 3) levelColor = '#fbbf24';
            if (tool.requiredPermissionLevel === 4) levelColor = '#f87171';

            return (
              <div
                key={tool.id}
                style={{
                  padding: '12px',
                  background: 'var(--bg-app)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '6px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600, fontSize: '13px', color: 'var(--text-main)' }}>{tool.name}</span>
                  <span style={{
                    fontSize: '11px',
                    padding: '2px 6px',
                    borderRadius: '4px',
                    background: 'rgba(255, 255, 255, 0.05)',
                    color: levelColor,
                    fontWeight: 600
                  }}>
                    Level {tool.requiredPermissionLevel}
                  </span>
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  <code>{tool.id}</code> (v{tool.version}) • Risk: <strong>{tool.riskLevel}</strong>
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  {tool.description}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Scheduled Continuous Operations */}
      <div style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-subtle)',
        borderRadius: '8px',
        padding: '18px',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-main)', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Clock size={18} style={{ color: 'var(--accent-blue)' }} /> Scheduled Operations & Continuous Health
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '2px 0 0 0' }}>
              Bounded periodic operations with execution windows, iteration caps, and manual trigger controls.
            </p>
          </div>
          <button
            onClick={() => setShowAddSched(true)}
            className="btn btn-secondary"
            style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '6px 12px' }}
          >
            <Clock size={14} /> New Schedule
          </button>
        </div>

        {schedules.length === 0 ? (
          <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
            No scheduled continuous operations configured.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {schedules.map(sched => (
              <div
                key={sched.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '12px 14px',
                  background: 'var(--bg-app)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '6px'
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, fontSize: '13px', color: 'var(--text-main)' }}>
                    {sched.name} <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>({sched.operationType})</span>
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    Interval: {sched.intervalSeconds}s • Next Run: {new Date(sched.nextRunAt).toLocaleTimeString()} • Status: <strong style={{ color: sched.status === 'active' ? '#4ade80' : '#f87171' }}>{sched.status}</strong>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    onClick={() => handleRunScheduleNow(sched.id)}
                    className="btn btn-secondary"
                    style={{ fontSize: '11px', padding: '4px 8px' }}
                  >
                    Run Now
                  </button>
                  <button
                    onClick={() => handleToggleSchedule(sched)}
                    className="btn btn-secondary"
                    style={{ fontSize: '11px', padding: '4px 8px' }}
                  >
                    {sched.status === 'active' ? 'Pause' : 'Activate'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add Workspace Modal */}
      {showAddWs && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0, 0, 0, 0.7)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 999
        }}>
          <div style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '10px',
            width: '480px',
            padding: '24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px'
          }}>
            <h3 style={{ margin: 0, fontSize: '16px', color: 'var(--text-main)' }}>Authorize Workspace Directory</h3>
            <form onSubmit={handleAddWorkspace} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px' }}>
                  Workspace Label *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Project Root"
                  value={wsName}
                  onChange={e => setWsName(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', background: 'var(--bg-app)', border: '1px solid var(--border-subtle)', borderRadius: '6px', color: 'var(--text-main)', fontSize: '13px' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px' }}>
                  Absolute Filesystem Directory Path *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. C:\Documents\MyProject"
                  value={wsPath}
                  onChange={e => setWsPath(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', background: 'var(--bg-app)', border: '1px solid var(--border-subtle)', borderRadius: '6px', color: 'var(--text-main)', fontSize: '13px' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px' }}>
                  Permission Mode
                </label>
                <select
                  value={wsPerm}
                  onChange={e => setWsPerm(e.target.value as any)}
                  style={{ width: '100%', padding: '8px 10px', background: 'var(--bg-app)', border: '1px solid var(--border-subtle)', borderRadius: '6px', color: 'var(--text-main)', fontSize: '13px' }}
                >
                  <option value="readonly">Read-Only (Inspection only)</option>
                  <option value="readwrite">Read-Write (File modifications allowed with diff approval)</option>
                </select>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" onClick={() => setShowAddWs(false)} className="btn btn-secondary" style={{ padding: '8px 16px' }}>Cancel</button>
                <button type="submit" className="btn btn-primary" style={{ padding: '8px 16px' }}>Authorize</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Schedule Modal */}
      {showAddSched && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0, 0, 0, 0.7)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 999
        }}>
          <div style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '10px',
            width: '480px',
            padding: '24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px'
          }}>
            <h3 style={{ margin: 0, fontSize: '16px', color: 'var(--text-main)' }}>Create Scheduled Operation</h3>
            <form onSubmit={handleAddSchedule} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px' }}>
                  Operation Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Hourly Documentation Sync"
                  value={schedName}
                  onChange={e => setSchedName(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', background: 'var(--bg-app)', border: '1px solid var(--border-subtle)', borderRadius: '6px', color: 'var(--text-main)', fontSize: '13px' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px' }}>
                  Operation Type
                </label>
                <select
                  value={schedType}
                  onChange={e => setSchedType(e.target.value as any)}
                  style={{ width: '100%', padding: '8px 10px', background: 'var(--bg-app)', border: '1px solid var(--border-subtle)', borderRadius: '6px', color: 'var(--text-main)', fontSize: '13px' }}
                >
                  <option value="health_check">Database Health Check</option>
                  <option value="regenerate_docs">Regenerate Living Documentation</option>
                  <option value="rebuild_index">Refresh Local Semantic Index</option>
                  <option value="create_backup">Automated Backup Snapshot</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px' }}>
                  Interval (Seconds)
                </label>
                <input
                  type="number"
                  min="60"
                  value={schedInterval}
                  onChange={e => setSchedInterval(parseInt(e.target.value, 10) || 3600)}
                  style={{ width: '100%', padding: '8px 10px', background: 'var(--bg-app)', border: '1px solid var(--border-subtle)', borderRadius: '6px', color: 'var(--text-main)', fontSize: '13px' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" onClick={() => setShowAddSched(false)} className="btn btn-secondary" style={{ padding: '8px 16px' }}>Cancel</button>
                <button type="submit" className="btn btn-primary" style={{ padding: '8px 16px' }}>Save Schedule</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
