import React, { useState } from 'react';
import { useApp } from '../state/AppContext';
import { PROVIDERS } from '../../shared/constants';
import {
  Layout,
  Columns,
  Activity,
  Plus,
  X,
  Bot,
  Database,
  Layers
} from 'lucide-react';

export const Topbar: React.FC = () => {
  const {
    activeProject,
    removeProvider,
    setPaneLayout,
    isActivityPanelOpen,
    toggleActivityPanel,
    openAssistantPicker,
    activities,
    activeView,
    setActiveView,
    dbStatus,
    retryDbConnection,
    dbProjectOverview
  } = useApp();

  const [isRetryingDb, setIsRetryingDb] = useState(false);

  if (!activeProject) return null;

  const selectedProviders = activeProject.selectedProviders || [];

  const handleDbClick = async () => {
    if (!dbStatus?.connected) {
      setIsRetryingDb(true);
      try {
        await retryDbConnection();
      } finally {
        setIsRetryingDb(false);
      }
    }
  };

  return (
    <header className="topbar" aria-label="Application Topbar">
      <div className="topbar-left">
        <div className="current-project-title">
          <span>Project:</span>
          <span style={{ color: '#fff', fontWeight: 700 }}>{activeProject.name}</span>
        </div>

        {/* View Switcher: Panes vs Project Memory */}
        <div
          style={{
            display: 'flex',
            background: 'var(--bg-app)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '8px',
            padding: '3px',
            gap: '2px',
            marginLeft: '8px'
          }}
        >
          <button
            onClick={() => setActiveView('workspace')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 10px',
              borderRadius: '6px',
              fontSize: '12px',
              fontWeight: activeView === 'workspace' ? 600 : 500,
              cursor: 'pointer',
              background: activeView === 'workspace' ? 'var(--bg-card)' : 'transparent',
              border: 'none',
              color: activeView === 'workspace' ? '#f8fafc' : '#94a3b8',
              transition: 'all 0.15s ease'
            }}
          >
            <Bot size={13} style={{ color: activeView === 'workspace' ? '#38bdf8' : '#64748b' }} />
            <span>Assistant Panes</span>
          </button>

          <button
            onClick={() => setActiveView('memory')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 10px',
              borderRadius: '6px',
              fontSize: '12px',
              fontWeight: activeView === 'memory' ? 600 : 500,
              cursor: 'pointer',
              background: activeView === 'memory' ? 'var(--bg-card)' : 'transparent',
              border: 'none',
              color: activeView === 'memory' ? '#f8fafc' : '#94a3b8',
              transition: 'all 0.15s ease'
            }}
          >
            <Layers size={13} style={{ color: activeView === 'memory' ? '#a855f7' : '#64748b' }} />
            <span>Project Memory</span>
            {dbProjectOverview && (
              <span
                style={{
                  background: 'rgba(168, 85, 247, 0.2)',
                  color: '#c084fc',
                  padding: '1px 5px',
                  borderRadius: '10px',
                  fontSize: '10px',
                  fontWeight: 600
                }}
              >
                {dbProjectOverview.activeTaskCount + dbProjectOverview.decisionCount}
              </span>
            )}
          </button>
        </div>
      </div>

      <div className="topbar-center">
        {/* Only show Assistant Pills & Layout selector when in Workspace view */}
        {activeView === 'workspace' && (
          <>
            {/* Active Assistant Pills with quick close */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {selectedProviders.map((providerId) => {
                const provider = PROVIDERS[providerId];
                if (!provider) return null;

                return (
                  <div
                    key={providerId}
                    className="provider-pill active"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '5px 10px',
                      background: 'var(--bg-card)',
                      borderColor: 'var(--border-subtle)'
                    }}
                  >
                    <span
                      className="provider-dot"
                      style={{ backgroundColor: provider.badgeColor, opacity: 1 }}
                    />
                    <span style={{ fontSize: '12px', fontWeight: 600 }}>{provider.name}</span>
                    <button
                      onClick={() => removeProvider(providerId)}
                      title={`Close ${provider.name} pane`}
                      style={{
                        color: '#64748b',
                        padding: '2px',
                        borderRadius: '4px',
                        display: 'flex',
                        alignItems: 'center',
                        marginLeft: '2px'
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.color = '#f43f5e')}
                      onMouseLeave={(e) => (e.currentTarget.style.color = '#64748b')}
                    >
                      <X size={12} />
                    </button>
                  </div>
                );
              })}

              {/* Add Assistant Button */}
              {selectedProviders.length < 3 && (
                <button
                  className={selectedProviders.length === 0 ? 'btn-primary' : 'btn-secondary'}
                  onClick={openAssistantPicker}
                  style={{ padding: '6px 12px', fontSize: '12px', gap: '6px', position: 'relative', zIndex: 2 }}
                  title="Add an AI assistant to your workspace"
                >
                  <Plus size={14} />
                  <span>{selectedProviders.length === 0 ? 'Choose Assistants' : 'Add Assistant'}</span>
                  <span
                    style={{
                      background: 'rgba(255, 255, 255, 0.15)',
                      padding: '1px 5px',
                      borderRadius: '10px',
                      fontSize: '10px'
                    }}
                  >
                    {selectedProviders.length}/3
                  </span>
                </button>
              )}

              {selectedProviders.length >= 3 && (
                <button
                  className="btn-secondary"
                  onClick={openAssistantPicker}
                  style={{ padding: '6px 10px', fontSize: '12px', gap: '6px', position: 'relative', zIndex: 2 }}
                  title="Manage active assistants"
                >
                  <Bot size={14} style={{ color: '#a855f7' }} />
                  <span>Manage (3/3)</span>
                </button>
              )}
            </div>

            {/* Layout Mode Selector (when at least 1 pane is active) */}
            {selectedProviders.length > 0 && (
              <div className="provider-pills" role="group" aria-label="Pane Layout Controls" style={{ marginLeft: '8px' }}>
                <button
                  className={`provider-pill ${activeProject.paneLayout === 'single' ? 'active' : ''}`}
                  onClick={() => setPaneLayout('single')}
                  title="Single Pane Mode"
                  aria-label="1 Pane Layout"
                >
                  <span>1</span>
                </button>
                <button
                  className={`provider-pill ${activeProject.paneLayout === 'split-2' ? 'active' : ''}`}
                  onClick={() => setPaneLayout('split-2')}
                  title="Two Panes Side-by-Side"
                  aria-label="2 Panes Layout"
                >
                  <Columns size={13} />
                  <span>2</span>
                </button>
                <button
                  className={`provider-pill ${activeProject.paneLayout === 'split-3' ? 'active' : ''}`}
                  onClick={() => setPaneLayout('split-3')}
                  title="Three Panes Side-by-Side"
                  aria-label="3 Panes Layout"
                >
                  <Layout size={13} />
                  <span>3</span>
                </button>
              </div>
            )}
          </>
        )}
      </div>

      <div className="topbar-right" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        {/* PostgreSQL Database Health Indicator */}
        <div
          onClick={handleDbClick}
          title={
            dbStatus?.connected
              ? `PostgreSQL Connected: ${dbStatus.database}@${dbStatus.host}:${dbStatus.port}`
              : `PostgreSQL Offline: Click to retry connection to ${dbStatus?.host || 'localhost'}:${dbStatus?.port || 5432}`
          }
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '5px 10px',
            borderRadius: '6px',
            background: 'var(--bg-card)',
            border: `1px solid ${dbStatus?.connected ? 'rgba(16, 185, 129, 0.3)' : 'rgba(244, 63, 94, 0.4)'}`,
            cursor: dbStatus?.connected ? 'default' : 'pointer',
            fontSize: '11px',
            color: dbStatus?.connected ? '#10b981' : '#f43f5e'
          }}
        >
          <Database size={13} className={isRetryingDb ? 'spin' : ''} />
          <span
            style={{
              width: '6px',
              height: '6px',
              borderRadius: '50%',
              backgroundColor: dbStatus?.connected ? '#10b981' : '#f43f5e',
              boxShadow: `0 0 6px ${dbStatus?.connected ? '#10b981' : '#f43f5e'}`
            }}
          />
          <span style={{ fontWeight: 600 }}>
            {dbStatus?.connected ? 'Postgres' : 'DB Offline'}
          </span>
        </div>

        {/* Activity Panel Toggle */}
        <button
          className={`btn-secondary ${isActivityPanelOpen ? 'active' : ''}`}
          onClick={toggleActivityPanel}
          title="Toggle Activity Feed"
          aria-label="Toggle Activity Feed"
          style={{ padding: '6px 12px', fontSize: '12px' }}
        >
          <Activity size={14} style={{ color: '#06b6d4' }} />
          <span>Activity</span>
          {activities.length > 0 && (
            <span
              style={{
                background: '#1e293b',
                color: '#94a3b8',
                borderRadius: '10px',
                padding: '2px 6px',
                fontSize: '10px',
                fontWeight: 600
              }}
            >
              {activities.length}
            </span>
          )}
        </button>
      </div>
    </header>
  );
};

