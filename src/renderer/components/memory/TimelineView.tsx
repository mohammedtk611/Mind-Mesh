import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../state/AppContext';
import { ProjectEvent, ActorType } from '../../../shared/types';
import {
  Clock,
  Search,
  ChevronDown,
  ChevronUp,
  User,
  Bot,
  Terminal,
  RefreshCw
} from 'lucide-react';

export const TimelineView: React.FC = () => {
  const { activeProjectId, getProjectTimeline } = useApp();

  const [events, setEvents] = useState<ProjectEvent[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);

  // Filters
  const [selectedActor, setSelectedActor] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const limit = 50;

  const loadTimeline = useCallback(async () => {
    if (!activeProjectId) return;
    setLoading(true);
    try {
      const filters: any = { limit };
      if (selectedActor !== 'all') {
        filters.actorType = selectedActor as ActorType;
      }

      const res = await getProjectTimeline(filters);
      setEvents(res.events);
      setTotalCount(res.total);
    } finally {
      setLoading(false);
    }
  }, [activeProjectId, getProjectTimeline, selectedActor, limit]);

  useEffect(() => {
    loadTimeline();
  }, [loadTimeline]);

  const toggleExpand = (id: string) => {
    setExpandedEventId((prev) => (prev === id ? null : id));
  };

  const filteredEvents = searchQuery.trim()
    ? events.filter(
        (e) =>
          e.summary.toLowerCase().includes(searchQuery.toLowerCase()) ||
          e.eventType.toLowerCase().includes(searchQuery.toLowerCase())
      )
    : events;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Controls */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          {/* Search in Timeline */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              background: 'var(--bg-app)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '6px',
              padding: '6px 10px',
              width: '260px'
            }}
          >
            <Search size={14} style={{ color: '#64748b' }} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search timeline events..."
              style={{
                background: 'transparent',
                border: 'none',
                color: '#fff',
                fontSize: '12px',
                outline: 'none',
                width: '100%'
              }}
            />
          </div>

          {/* Actor Filter */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontSize: '12px', color: '#64748b' }}>Actor:</span>
            <select
              value={selectedActor}
              onChange={(e) => setSelectedActor(e.target.value)}
              style={{
                background: 'var(--bg-app)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '6px',
                color: '#fff',
                fontSize: '12px',
                padding: '6px 10px'
              }}
            >
              <option value="all">All Actors</option>
              <option value="user">User</option>
              <option value="assistant">Assistant</option>
              <option value="system">System</option>
            </select>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontSize: '12px', color: '#64748b' }}>
            Showing {filteredEvents.length} of {totalCount} events
          </span>

          <button
            className="btn-secondary"
            onClick={loadTimeline}
            disabled={loading}
            style={{ padding: '6px 12px', fontSize: '12px', gap: '6px' }}
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Chronological Stream */}
      {filteredEvents.length === 0 ? (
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
            No timeline events recorded.
          </p>
          <p style={{ fontSize: '12px' }}>
            Project creation, task operations, and decisions are automatically recorded here.
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {filteredEvents.map((evt) => {
            const isExpanded = expandedEventId === evt.id;
            const hasDetails = evt.details && Object.keys(evt.details).length > 0;

            const actorIcon =
              evt.actorType === 'user' ? (
                <User size={13} style={{ color: '#38bdf8' }} />
              ) : evt.actorType === 'assistant' ? (
                <Bot size={13} style={{ color: '#a855f7' }} />
              ) : (
                <Terminal size={13} style={{ color: '#10b981' }} />
              );

            return (
              <div
                key={evt.id}
                style={{
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '8px',
                  padding: '12px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  transition: 'background 0.15s ease'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: 1 }}>
                    <div
                      style={{
                        width: '26px',
                        height: '26px',
                        borderRadius: '6px',
                        background: 'rgba(255, 255, 255, 0.04)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0
                      }}
                    >
                      {actorIcon}
                    </div>

                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '13px', fontWeight: 600, color: '#f8fafc' }}>
                          {evt.summary}
                        </span>
                        <span
                          style={{
                            fontSize: '10px',
                            padding: '1px 6px',
                            borderRadius: '4px',
                            background: 'rgba(255, 255, 255, 0.04)',
                            color: '#94a3b8',
                            border: '1px solid rgba(255, 255, 255, 0.06)'
                          }}
                        >
                          {evt.eventType}
                        </span>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '11px', color: '#64748b', marginTop: '3px' }}>
                        <span>Actor: {evt.actorType}</span>
                        <span>•</span>
                        <span>{new Date(evt.createdAt).toLocaleString()}</span>
                      </div>
                    </div>
                  </div>

                  {hasDetails && (
                    <button
                      onClick={() => toggleExpand(evt.id)}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: '#64748b',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                        fontSize: '11px',
                        cursor: 'pointer',
                        padding: '4px 6px',
                        borderRadius: '4px'
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.color = '#f1f5f9')}
                      onMouseLeave={(e) => (e.currentTarget.style.color = '#64748b')}
                    >
                      <span>{isExpanded ? 'Hide' : 'Details'}</span>
                      {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                    </button>
                  )}
                </div>

                {isExpanded && hasDetails && (
                  <div
                    style={{
                      background: 'rgba(0, 0, 0, 0.35)',
                      borderRadius: '6px',
                      padding: '10px',
                      border: '1px solid rgba(255, 255, 255, 0.05)',
                      marginTop: '4px'
                    }}
                  >
                    <pre
                      style={{
                        fontSize: '11px',
                        color: '#cbd5e1',
                        fontFamily: 'Consolas, monospace',
                        overflowX: 'auto',
                        margin: 0
                      }}
                    >
                      {JSON.stringify(evt.details, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
