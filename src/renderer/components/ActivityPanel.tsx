import React from 'react';
import { useApp } from '../state/AppContext';
import { X, Trash2, Clock, CheckCircle, AlertCircle, Info, LogOut } from 'lucide-react';
import { ActivityEventType } from '../../shared/types';

export const ActivityPanel: React.FC = () => {
  const { activities, isActivityPanelOpen, toggleActivityPanel, clearActivities } = useApp();

  if (!isActivityPanelOpen) return null;

  const getEventIcon = (type: ActivityEventType) => {
    switch (type) {
      case 'pane_nav_failed':
        return <AlertCircle size={13} style={{ color: '#f43f5e' }} />;
      case 'pane_navigated':
      case 'pane_opened':
        return <CheckCircle size={13} style={{ color: '#10b981' }} />;
      case 'session_cleared':
        return <LogOut size={13} style={{ color: '#f59e0b' }} />;
      default:
        return <Info size={13} style={{ color: '#38bdf8' }} />;
    }
  };

  const formatTimestamp = (ts: number) => {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  };

  return (
    <div className="activity-panel" aria-label="Activity History Panel">
      <div className="activity-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Clock size={16} style={{ color: '#06b6d4' }} />
          <h2 style={{ fontSize: '13px', fontWeight: 600 }}>System Activity Log</h2>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          {activities.length > 0 && (
            <button
              className="btn-icon"
              onClick={clearActivities}
              title="Clear activity log"
              aria-label="Clear activity log"
            >
              <Trash2 size={13} />
            </button>
          )}
          <button
            className="btn-icon"
            onClick={toggleActivityPanel}
            title="Close activity panel"
            aria-label="Close activity panel"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="activity-list" role="log">
        {activities.length === 0 ? (
          <div style={{ padding: '24px 12px', textAlign: 'center', color: '#64748b', fontSize: '12px' }}>
            No recent activity recorded.
          </div>
        ) : (
          activities.map((act) => (
            <div key={act.id} className="activity-item">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  {getEventIcon(act.type)}
                  <span style={{ fontSize: '11px', fontWeight: 600, color: '#94a3b8' }}>
                    {act.type.replace(/_/g, ' ').toUpperCase()}
                  </span>
                </div>
                <span className="activity-time">{formatTimestamp(act.timestamp)}</span>
              </div>
              <div className="activity-msg">{act.message}</div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
