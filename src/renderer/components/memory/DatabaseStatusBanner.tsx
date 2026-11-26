import React, { useState } from 'react';
import { useApp } from '../../state/AppContext';
import { Database, AlertTriangle, RefreshCw, Terminal } from 'lucide-react';

export const DatabaseStatusBanner: React.FC = () => {
  const { dbStatus, retryDbConnection, runDbMigrations } = useApp();
  const [isRetrying, setIsRetrying] = useState(false);
  const [isMigrating, setIsMigrating] = useState(false);
  const [migrationResult, setMigrationResult] = useState<string | null>(null);

  if (!dbStatus) return null;

  const handleRetry = async () => {
    setIsRetrying(true);
    try {
      await retryDbConnection();
    } finally {
      setIsRetrying(false);
    }
  };

  const handleMigrate = async () => {
    setIsMigrating(true);
    setMigrationResult(null);
    try {
      const res = await runDbMigrations();
      if (res.success) {
        setMigrationResult(`Applied ${res.applied.length} migration(s) successfully.`);
      } else {
        setMigrationResult('Migration failed. Check terminal logs.');
      }
    } finally {
      setIsMigrating(false);
    }
  };

  // Connected and healthy
  if (dbStatus.connected) {
    const unappliedCount = (dbStatus.migrationStatus || []).filter((m) => !m.applied).length;

    if (unappliedCount > 0) {
      return (
        <div
          style={{
            background: 'rgba(245, 158, 11, 0.1)',
            border: '1px solid rgba(245, 158, 11, 0.3)',
            borderRadius: '8px',
            padding: '10px 16px',
            marginBottom: '16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <AlertTriangle size={18} style={{ color: '#f59e0b' }} />
            <div>
              <span style={{ fontSize: '13px', fontWeight: 600, color: '#f8fafc' }}>
                Pending Database Migrations ({unappliedCount})
              </span>
              <p style={{ fontSize: '11px', color: '#cbd5e1', marginTop: '2px' }}>
                SQLite is active at <code>{dbStatus.database}</code>, but {unappliedCount} schema migration(s) are pending.
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {migrationResult && (
              <span style={{ fontSize: '11px', color: '#10b981' }}>{migrationResult}</span>
            )}
            <button
              className="btn-primary"
              onClick={handleMigrate}
              disabled={isMigrating}
              style={{ padding: '5px 12px', fontSize: '11px', gap: '6px' }}
            >
              <RefreshCw size={12} className={isMigrating ? 'spin' : ''} />
              <span>{isMigrating ? 'Applying...' : 'Apply Migrations'}</span>
            </button>
          </div>
        </div>
      );
    }

    return null;
  }

  // Disconnected / Initialization Error
  return (
    <div
      style={{
        background: 'rgba(244, 63, 94, 0.08)',
        border: '1px solid rgba(244, 63, 94, 0.25)',
        borderRadius: '10px',
        padding: '14px 18px',
        marginBottom: '20px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px'
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
          <div
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              background: 'rgba(244, 63, 94, 0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#f43f5e',
              flexShrink: 0
            }}
          >
            <Database size={18} />
          </div>

          <div>
            <h4 style={{ fontSize: '14px', fontWeight: 600, color: '#f8fafc', marginBottom: '4px' }}>
              SQLite Local Database Initialization Issue
            </h4>
            <p style={{ fontSize: '12px', color: '#cbd5e1', lineHeight: 1.5 }}>
              Could not open local SQLite database at <code>{dbStatus.database || 'mindmesh.sqlite'}</code>.
              {dbStatus.error ? ` Error: ${dbStatus.error}` : ' The database file may be locked or restricted.'}
            </p>
          </div>
        </div>

        <button
          className="btn-secondary"
          onClick={handleRetry}
          disabled={isRetrying}
          style={{
            padding: '6px 14px',
            fontSize: '12px',
            gap: '6px',
            flexShrink: 0,
            borderColor: 'rgba(244, 63, 94, 0.4)'
          }}
        >
          <RefreshCw size={13} className={isRetrying ? 'spin' : ''} />
          <span>{isRetrying ? 'Retrying...' : 'Retry Initialization'}</span>
        </button>
      </div>

      <div
        style={{
          background: 'rgba(0, 0, 0, 0.3)',
          borderRadius: '6px',
          padding: '8px 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: '11px',
          color: '#94a3b8'
        }}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Terminal size={13} style={{ color: '#38bdf8' }} />
          <span>Troubleshooting: Ensure MindMesh has write permissions to its user data directory and no other instance is locking the file.</span>
        </span>
        <span style={{ color: '#64748b' }}>
          Engine: SQLite 3 WASM
        </span>
      </div>
    </div>
  );
};
