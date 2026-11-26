import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../state/AppContext';
import { FileChangeHistoryRecord } from '../../../shared/types';
import {
  RotateCcw,
  FilePlus,
  FileEdit,
  Trash2
} from 'lucide-react';

export const FileChangeReview: React.FC = () => {
  const { activeProjectId } = useApp();
  const [history, setHistory] = useState<FileChangeHistoryRecord[]>([]);
  const [selectedRecord, setSelectedRecord] = useState<FileChangeHistoryRecord | null>(null);

  const loadHistory = useCallback(async () => {
    if (!activeProjectId || !window.mindmeshApi) return;
    try {
      const data = await window.mindmeshApi.getFileChangeHistory(activeProjectId);
      setHistory(data);
      if (data.length > 0 && !selectedRecord) {
        setSelectedRecord(data[0]);
      }
    } catch (err: any) {
      console.error('Failed to load file history:', err.message);
    }
  }, [activeProjectId, selectedRecord]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const handleRollback = async (record: FileChangeHistoryRecord) => {
    if (!confirm(`Are you sure you want to rollback changes made to "${record.filePath}"?`)) return;
    if (!window.mindmeshApi) return;
    try {
      const res = await window.mindmeshApi.rollbackFileChange(record.id);
      alert(res.message);
      await loadHistory();
    } catch (err: any) {
      alert(`Rollback failed: ${err.message}`);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header */}
      <div>
        <h2 style={{ fontSize: '18px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 4px 0' }}>
          File Change Review & Rollback Ledger
        </h2>
        <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: 0 }}>
          Inspect file modifications made by agents, verify unified diffs, SHA-256 hashes, and restore previous file states.
        </p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '360px 1fr', gap: '20px', minHeight: '520px' }}>
        {/* Left Column: Changes list */}
        <div style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '8px',
          padding: '16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          overflowY: 'auto',
          maxHeight: '680px'
        }}>
          <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 6px 0' }}>
            Change History ({history.length})
          </h3>

          {history.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '30px 10px', color: 'var(--text-muted)', fontSize: '13px' }}>
              No file modifications recorded yet.
            </div>
          ) : (
            history.map(rec => {
              const isSelected = selectedRecord?.id === rec.id;
              let icon = <FileEdit size={14} color="#60a5fa" />;
              if (rec.operation === 'create') icon = <FilePlus size={14} color="#4ade80" />;
              if (rec.operation === 'delete') icon = <Trash2 size={14} color="#f87171" />;

              return (
                <div
                  key={rec.id}
                  onClick={() => setSelectedRecord(rec)}
                  style={{
                    padding: '10px 12px',
                    borderRadius: '6px',
                    border: `1px solid ${isSelected ? 'var(--accent-blue)' : 'var(--border-subtle)'}`,
                    background: isSelected ? 'rgba(59, 130, 246, 0.08)' : 'var(--bg-app)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600, fontSize: '13px', color: 'var(--text-main)' }}>
                      {icon}
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '200px' }}>
                        {rec.filePath}
                      </span>
                    </div>
                    <span style={{
                      fontSize: '10px',
                      padding: '2px 5px',
                      borderRadius: '4px',
                      background: rec.rollbackStatus === 'rolled_back' ? 'rgba(239, 68, 68, 0.15)' : 'rgba(34, 197, 94, 0.15)',
                      color: rec.rollbackStatus === 'rolled_back' ? '#f87171' : '#4ade80',
                      fontWeight: 500
                    }}>
                      {rec.rollbackStatus === 'rolled_back' ? 'Rolled Back' : rec.operation}
                    </span>
                  </div>

                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    {rec.reason || 'Agent operation'}
                  </div>

                  <div style={{ fontSize: '10px', color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between', marginTop: '2px' }}>
                    <span>{new Date(rec.createdAt).toLocaleTimeString()}</span>
                    <span>Hash: <code>{(rec.afterHash || rec.beforeHash || '').slice(0, 8)}</code></span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Right Column: Diff & Detail Viewer */}
        <div style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '8px',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
          overflowY: 'auto',
          maxHeight: '680px'
        }}>
          {!selectedRecord ? (
            <div style={{ textAlign: 'center', padding: '60px', color: 'var(--text-muted)' }}>
              Select a file change from the left pane to view unified diffs and rollback controls.
            </div>
          ) : (
            <>
              {/* Top Meta Bar */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '14px' }}>
                <div>
                  <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                    {selectedRecord.filePath}
                  </h3>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                    Operation: <strong>{selectedRecord.operation.toUpperCase()}</strong> • Reason: <em>{selectedRecord.reason}</em>
                  </div>
                </div>

                {selectedRecord.rollbackStatus === 'available' && (
                  <button
                    onClick={() => handleRollback(selectedRecord)}
                    className="btn btn-secondary"
                    style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '6px 12px', color: '#f87171' }}
                  >
                    <RotateCcw size={14} /> Rollback File
                  </button>
                )}
              </div>

              {/* SHA-256 Hashes */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: '10px',
                padding: '10px 14px',
                background: 'rgba(0, 0, 0, 0.2)',
                borderRadius: '6px',
                fontSize: '11px',
                fontFamily: 'monospace'
              }}>
                <div>
                  <div style={{ color: 'var(--text-muted)', marginBottom: '2px' }}>Before SHA-256:</div>
                  <div style={{ color: 'var(--text-main)' }}>{selectedRecord.beforeHash || 'None (New File)'}</div>
                </div>
                <div>
                  <div style={{ color: 'var(--text-muted)', marginBottom: '2px' }}>After SHA-256:</div>
                  <div style={{ color: 'var(--text-main)' }}>{selectedRecord.afterHash || 'None (Deleted)'}</div>
                </div>
              </div>

              {/* Unified Diff View */}
              <div>
                <h4 style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-muted)', margin: '0 0 8px 0' }}>
                  Unified Diff Patch
                </h4>
                <div style={{
                  background: '#050811',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '6px',
                  padding: '12px',
                  fontFamily: 'monospace',
                  fontSize: '12px',
                  lineHeight: '1.5',
                  overflowX: 'auto',
                  maxHeight: '380px'
                }}>
                  {selectedRecord.diffPatch ? (
                    selectedRecord.diffPatch.split('\n').map((line, idx) => {
                      let color = '#94a3b8';
                      let bg = 'transparent';
                      if (line.startsWith('+') && !line.startsWith('+++')) {
                        color = '#4ade80';
                        bg = 'rgba(34, 197, 94, 0.1)';
                      } else if (line.startsWith('-') && !line.startsWith('---')) {
                        color = '#f87171';
                        bg = 'rgba(239, 68, 68, 0.1)';
                      } else if (line.startsWith('@@')) {
                        color = '#38bdf8';
                      }

                      return (
                        <div key={idx} style={{ color, background: bg, padding: '1px 4px', whiteSpace: 'pre' }}>
                          {line}
                        </div>
                      );
                    })
                  ) : (
                    <div style={{ color: 'var(--text-muted)' }}>No diff content available.</div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
