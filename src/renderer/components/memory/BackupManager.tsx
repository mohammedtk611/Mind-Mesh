import React, { useState, useEffect } from 'react';
import { useApp } from '../../state/AppContext';
import { BackupItem } from '../../../shared/types';
import {
  HardDrive,
  RefreshCw,
  Plus,
  RotateCcw,
  ShieldCheck,
  AlertTriangle,
  Database,
  Calendar,
  CheckCircle2
} from 'lucide-react';

export const BackupManager: React.FC = () => {
  const {
    dbStatus,
    backups,
    refreshBackups,
    createBackup,
    restoreBackup,
    openConfirmModal
  } = useApp();

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isCreating, setIsCreating] = useState<boolean>(false);
  const [isRestoring, setIsRestoring] = useState<boolean>(false);
  const [customLabel, setCustomLabel] = useState<string>('');
  const [showCreateInput, setShowCreateInput] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);

  const loadList = async () => {
    setIsLoading(true);
    try {
      await refreshBackups();
    } catch (err: any) {
      console.error('Failed to load backups:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadList();
  }, []);

  const handleCreate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setIsCreating(true);
    setStatusMessage(null);
    try {
      const item = await createBackup(customLabel.trim() || undefined);
      if (item) {
        setStatusMessage({
          text: `Backup snapshot "${item.filename}" created successfully (${(item.sizeBytes / 1024).toFixed(1)} KB).`,
          type: 'success'
        });
        setCustomLabel('');
        setShowCreateInput(false);
        await loadList();
      } else {
        setStatusMessage({ text: 'Failed to create backup snapshot.', type: 'error' });
      }
    } catch (err: any) {
      setStatusMessage({ text: `Error: ${err.message || 'Unknown error'}`, type: 'error' });
    } finally {
      setIsCreating(false);
    }
  };

  const handleRestore = (item: BackupItem) => {
    openConfirmModal({
      title: `Restore Backup Snapshot: ${item.filename}?`,
      description: `Restoring this snapshot will roll back the SQLite database to this point in time (${new Date(item.createdAt).toLocaleString()}). MindMesh will automatically create a pre-restore safety backup and reconcile documentation.md immediately.`,
      confirmText: 'Confirm & Restore Snapshot',
      isDanger: true,
      onConfirm: async () => {
        setIsRestoring(true);
        setStatusMessage({ text: `Restoring snapshot ${item.filename}...`, type: 'info' });
        try {
          const res = await restoreBackup(item.filePath);
          if (res.success) {
            setStatusMessage({
              text: `Database successfully restored from ${item.filename}. Living documentation and memory re-synchronized!`,
              type: 'success'
            });
            await loadList();
          } else {
            setStatusMessage({
              text: `Restore failed: ${res.message}`,
              type: 'error'
            });
          }
        } catch (err: any) {
          setStatusMessage({
            text: `Restore exception: ${err.message || 'Unknown error'}`,
            type: 'error'
          });
        } finally {
          setIsRestoring(false);
        }
      }
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Overview Card */}
      <div
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '12px',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '14px' }}>
            <div
              style={{
                width: '42px',
                height: '42px',
                borderRadius: '10px',
                background: 'rgba(16, 185, 129, 0.12)',
                border: '1px solid rgba(16, 185, 129, 0.25)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#10b981',
                flexShrink: 0
              }}
            >
              <HardDrive size={22} />
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <h3 style={{ fontSize: '18px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                  SQLite Local-First Backup & Recovery
                </h3>
                <span
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '11px',
                    padding: '2px 8px',
                    borderRadius: '12px',
                    background: 'rgba(16, 185, 129, 0.15)',
                    border: '1px solid rgba(16, 185, 129, 0.3)',
                    color: '#34d399',
                    fontWeight: 600
                  }}
                >
                  <ShieldCheck size={12} />
                  Safe Point-in-Time Recovery
                </span>
              </div>

              <p style={{ fontSize: '13px', color: '#94a3b8', marginTop: '6px', lineHeight: 1.4, maxWidth: '750px' }}>
                MindMesh writes local SQLite binary snapshots into the application user-data directory.
                Every snapshot is validated with magic byte checks. Restoring a snapshot automatically triggers an immediate safety backup and reconciles <code>documentation.md</code>.
              </p>

              <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginTop: '8px', fontSize: '12px', color: '#64748b', flexWrap: 'wrap' }}>
                <span>
                  Active Database:{' '}
                  <code style={{ color: '#cbd5e1', fontSize: '11px' }}>{dbStatus?.database || 'mindmesh.sqlite'}</code>
                </span>
                <span>•</span>
                <span>
                  Retention Policy:{' '}
                  <strong style={{ color: '#cbd5e1' }}>10 latest snapshots (automatic pruning)</strong>
                </span>
              </div>
            </div>
          </div>

          {/* Action buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              onClick={loadList}
              disabled={isLoading}
              className="btn-secondary"
              style={{ padding: '8px 14px', fontSize: '12px', gap: '6px' }}
            >
              <RefreshCw size={14} className={isLoading ? 'spin' : ''} />
              <span>Refresh</span>
            </button>

            <button
              onClick={() => setShowCreateInput(!showCreateInput)}
              className="btn-primary"
              style={{ padding: '8px 16px', fontSize: '12px', gap: '6px' }}
            >
              <Plus size={14} />
              <span>Create Snapshot</span>
            </button>
          </div>
        </div>

        {/* Create Input Box */}
        {showCreateInput && (
          <form
            onSubmit={handleCreate}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '12px',
              borderRadius: '8px',
              background: 'rgba(255, 255, 255, 0.03)',
              border: '1px solid var(--border-subtle)'
            }}
          >
            <input
              type="text"
              placeholder="Snapshot label (e.g., before-major-refactor, sprint-1-milestone)..."
              value={customLabel}
              onChange={(e) => setCustomLabel(e.target.value)}
              autoFocus
              style={{
                flex: 1,
                background: 'var(--bg-app)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '6px',
                padding: '8px 12px',
                color: '#fff',
                fontSize: '13px',
                outline: 'none'
              }}
            />
            <button
              type="submit"
              disabled={isCreating}
              className="btn-primary"
              style={{ padding: '8px 16px', fontSize: '12px' }}
            >
              {isCreating ? 'Saving...' : 'Save Snapshot'}
            </button>
            <button
              type="button"
              onClick={() => setShowCreateInput(false)}
              className="btn-secondary"
              style={{ padding: '8px 12px', fontSize: '12px' }}
            >
              Cancel
            </button>
          </form>
        )}

        {/* Status Message */}
        {statusMessage && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: '6px',
              background:
                statusMessage.type === 'success'
                  ? 'rgba(16, 185, 129, 0.15)'
                  : statusMessage.type === 'error'
                  ? 'rgba(244, 63, 94, 0.15)'
                  : 'rgba(56, 189, 248, 0.15)',
              border: `1px solid ${
                statusMessage.type === 'success'
                  ? 'rgba(16, 185, 129, 0.3)'
                  : statusMessage.type === 'error'
                  ? 'rgba(244, 63, 94, 0.3)'
                  : 'rgba(56, 189, 248, 0.3)'
              }`,
              color:
                statusMessage.type === 'success'
                  ? '#34d399'
                  : statusMessage.type === 'error'
                  ? '#f43f5e'
                  : '#38bdf8',
              fontSize: '13px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px'
            }}
          >
            {statusMessage.type === 'success' ? (
              <CheckCircle2 size={16} />
            ) : (
              <AlertTriangle size={16} />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}
      </div>

      {/* Backups List Card */}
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
          <h4 style={{ fontSize: '15px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
            Stored Snapshots ({backups.length})
          </h4>
          <span style={{ fontSize: '12px', color: '#64748b' }}>
            Sorted newest first
          </span>
        </div>

        {isLoading ? (
          <div style={{ textAlign: 'center', padding: '40px 20px', color: '#64748b' }}>
            <RefreshCw size={20} className="spin" style={{ margin: '0 auto 10px', color: '#10b981' }} />
            <p style={{ fontSize: '13px', color: '#94a3b8' }}>Loading backup snapshots...</p>
          </div>
        ) : backups.length === 0 ? (
          <div
            style={{
              padding: '40px 20px',
              textAlign: 'center',
              border: '1px dashed var(--border-subtle)',
              borderRadius: '8px',
              color: '#64748b'
            }}
          >
            <Database size={32} style={{ opacity: 0.3, margin: '0 auto 12px' }} />
            <p style={{ fontSize: '14px', color: '#94a3b8', margin: '0 0 6px 0' }}>
              No backup snapshots found yet.
            </p>
            <p style={{ fontSize: '12px', color: '#64748b', margin: 0 }}>
              Click <strong>"Create Snapshot"</strong> above to record your first local database milestone.
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {backups.map((item) => {
              const isSafetySnapshot = item.label?.includes('pre_restore_safety') || item.filename.includes('pre_restore');

              return (
                <div
                  key={item.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '12px 16px',
                    borderRadius: '8px',
                    background: 'rgba(255, 255, 255, 0.02)',
                    border: '1px solid var(--border-subtle)',
                    transition: 'all 0.15s ease'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                    <div
                      style={{
                        width: '34px',
                        height: '34px',
                        borderRadius: '6px',
                        background: isSafetySnapshot ? 'rgba(245, 158, 11, 0.12)' : 'rgba(56, 189, 248, 0.12)',
                        color: isSafetySnapshot ? '#fbbf24' : '#38bdf8',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      <Database size={16} />
                    </div>

                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '13px', fontWeight: 600, color: '#f8fafc', fontFamily: 'monospace' }}>
                          {item.filename}
                        </span>

                        {item.label && (
                          <span
                            style={{
                              fontSize: '10px',
                              padding: '2px 6px',
                              borderRadius: '4px',
                              background: isSafetySnapshot ? 'rgba(245, 158, 11, 0.2)' : 'rgba(56, 189, 248, 0.15)',
                              color: isSafetySnapshot ? '#fbbf24' : '#38bdf8',
                              fontWeight: 600
                            }}
                          >
                            {item.label}
                          </span>
                        )}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '4px', fontSize: '11px', color: '#64748b' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <Calendar size={12} />
                          {new Date(item.createdAt).toLocaleString()}
                        </span>
                        <span>•</span>
                        <span>{(item.sizeBytes / 1024).toFixed(1)} KB</span>
                        <span>•</span>
                        <span style={{ fontFamily: 'monospace', maxWidth: '300px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.filePath}
                        </span>
                      </div>
                    </div>
                  </div>

                  <button
                    onClick={() => handleRestore(item)}
                    disabled={isRestoring}
                    className="btn-secondary"
                    style={{
                      padding: '6px 12px',
                      fontSize: '11px',
                      gap: '6px',
                      borderColor: 'rgba(245, 158, 11, 0.3)',
                      color: '#fbbf24'
                    }}
                    title="Restore database to this snapshot"
                  >
                    <RotateCcw size={12} />
                    <span>Restore</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
