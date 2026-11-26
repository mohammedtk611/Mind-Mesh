import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../state/AppContext';
import { Decision, DecisionStatus } from '../../../shared/types';
import {
  Plus,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Filter,
  RefreshCw,
  X
} from 'lucide-react';

const STATUS_FILTERS: { id: string; label: string; color: string }[] = [
  { id: 'all', label: 'All', color: '#94a3b8' },
  { id: 'approved', label: 'Approved (Truth)', color: '#10b981' },
  { id: 'proposed', label: 'Proposed', color: '#f59e0b' },
  { id: 'superseded', label: 'Superseded', color: '#6366f1' },
  { id: 'rejected', label: 'Rejected', color: '#f43f5e' }
];

export const DecisionLedger: React.FC = () => {
  const {
    activeProjectId,
    getDecisions,
    proposeDecision,
    updateDecisionStatus
  } = useApp();

  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('all');
  const [isProposing, setIsProposing] = useState(false);
  const [supersedingDecisionId, setSupersedingDecisionId] = useState<string | null>(null);

  // Form state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [rationale, setRationale] = useState('');
  const [supersedesId, setSupersedesId] = useState('');

  const loadDecisions = useCallback(async () => {
    if (!activeProjectId) return;
    setLoading(true);
    try {
      const list = await getDecisions();
      setDecisions(list);
    } finally {
      setLoading(false);
    }
  }, [activeProjectId, getDecisions]);

  useEffect(() => {
    loadDecisions();
  }, [loadDecisions]);

  const handlePropose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !description.trim()) return;

    try {
      await proposeDecision({
        title: title.trim(),
        description: description.trim(),
        rationale: rationale.trim() || undefined,
        supersedesDecisionId: supersedesId || undefined
      });

      setTitle('');
      setDescription('');
      setRationale('');
      setSupersedesId('');
      setIsProposing(false);
      setSupersedingDecisionId(null);
      await loadDecisions();
    } catch (err) {
      console.error('Failed to propose decision:', err);
    }
  };

  const handleStatusChange = async (decisionId: string, status: DecisionStatus) => {
    try {
      await updateDecisionStatus(decisionId, status);
      await loadDecisions();
    } catch (err) {
      console.error('Failed to update decision status:', err);
    }
  };

  const handleStartSupersede = (dec: Decision) => {
    setSupersedingDecisionId(dec.id);
    setSupersedesId(dec.id);
    setTitle(`Update: ${dec.title}`);
    setDescription('');
    setRationale(`Supersedes decision "${dec.title}" because `);
    setIsProposing(true);
  };

  const filteredDecisions = decisions.filter((d) => {
    if (filter === 'all') return true;
    return d.status === filter;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header & Controls */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <Filter size={15} style={{ color: '#94a3b8' }} />
          {STATUS_FILTERS.map((s) => {
            const count =
              s.id === 'all'
                ? decisions.length
                : decisions.filter((d) => d.status === s.id).length;

            return (
              <button
                key={s.id}
                className={`provider-pill ${filter === s.id ? 'active' : ''}`}
                onClick={() => setFilter(s.id)}
                style={{ fontSize: '11px', padding: '4px 10px' }}
              >
                <span
                  style={{
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    backgroundColor: s.color
                  }}
                />
                <span>{s.label}</span>
                <span style={{ opacity: 0.6 }}>({count})</span>
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            className="btn-secondary"
            onClick={loadDecisions}
            disabled={loading}
            style={{ padding: '6px 12px', fontSize: '12px', gap: '6px' }}
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
            <span>Refresh</span>
          </button>

          <button
            className="btn-primary"
            onClick={() => {
              setIsProposing(!isProposing);
              setSupersedingDecisionId(null);
              setSupersedesId('');
            }}
            style={{ padding: '6px 14px', fontSize: '12px', gap: '6px' }}
          >
            <Plus size={14} />
            <span>Propose Decision</span>
          </button>
        </div>
      </div>

      {/* Propose / Supersede Form */}
      {isProposing && (
        <form
          onSubmit={handlePropose}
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
              {supersedingDecisionId ? 'Propose Superseding Decision' : 'Propose New Project Decision'}
            </h4>
            <button
              type="button"
              onClick={() => {
                setIsProposing(false);
                setSupersedingDecisionId(null);
              }}
              style={{ background: 'transparent', border: 'none', color: '#64748b', cursor: 'pointer' }}
            >
              <X size={16} />
            </button>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '12px', color: '#94a3b8', marginBottom: '4px' }}>
              Decision Title *
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Use PostgreSQL for relational project memory"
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
              Description & Decision Details *
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Explain exactly what was decided, constraints, and scope..."
              required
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

          <div>
            <label style={{ display: 'block', fontSize: '12px', color: '#94a3b8', marginBottom: '4px' }}>
              Rationale & Justification
            </label>
            <input
              type="text"
              value={rationale}
              onChange={(e) => setRationale(e.target.value)}
              placeholder="Why this decision was chosen over alternatives..."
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

          {decisions.length > 0 && !supersedingDecisionId && (
            <div>
              <label style={{ display: 'block', fontSize: '12px', color: '#94a3b8', marginBottom: '4px' }}>
                Supersedes Prior Decision (Optional)
              </label>
              <select
                value={supersedesId}
                onChange={(e) => setSupersedesId(e.target.value)}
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
                <option value="">None (Standalone decision)</option>
                {decisions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} ({d.status})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setIsProposing(false);
                setSupersedingDecisionId(null);
              }}
              style={{ padding: '6px 14px', fontSize: '12px' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary"
              style={{ padding: '6px 16px', fontSize: '12px' }}
            >
              Submit Proposal
            </button>
          </div>
        </form>
      )}

      {/* Decision List */}
      {filteredDecisions.length === 0 ? (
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
          <CheckCircle2 size={28} style={{ opacity: 0.3, margin: '0 auto 12px' }} />
          <p style={{ fontSize: '14px', color: '#94a3b8', marginBottom: '4px' }}>
            No decisions recorded.
          </p>
          <p style={{ fontSize: '12px' }}>
            Propose and approve decisions to build verified project truth.
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {filteredDecisions.map((dec) => {
            const isApproved = dec.status === 'approved';
            const isProposed = dec.status === 'proposed';
            const isSuperseded = dec.status === 'superseded';

            return (
              <div
                key={dec.id}
                style={{
                  background: 'var(--bg-card)',
                  border: isApproved
                    ? '1px solid rgba(16, 185, 129, 0.4)'
                    : isProposed
                    ? '1px solid rgba(245, 158, 11, 0.4)'
                    : '1px solid var(--border-subtle)',
                  borderRadius: '10px',
                  padding: '18px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  position: 'relative'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '16px' }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
                      {/* Prominent Status Pill */}
                      <span
                        style={{
                          fontSize: '11px',
                          padding: '3px 8px',
                          borderRadius: '4px',
                          fontWeight: 700,
                          textTransform: 'uppercase',
                          background: isApproved
                            ? 'rgba(16, 185, 129, 0.15)'
                            : isProposed
                            ? 'rgba(245, 158, 11, 0.15)'
                            : isSuperseded
                            ? 'rgba(99, 102, 241, 0.15)'
                            : 'rgba(244, 63, 94, 0.15)',
                          color: isApproved
                            ? '#10b981'
                            : isProposed
                            ? '#f59e0b'
                            : isSuperseded
                            ? '#818cf8'
                            : '#f43f5e',
                          border: `1px solid ${
                            isApproved
                              ? 'rgba(16, 185, 129, 0.3)'
                              : isProposed
                              ? 'rgba(245, 158, 11, 0.3)'
                              : 'rgba(255, 255, 255, 0.1)'
                          }`
                        }}
                      >
                        {isProposed ? 'Proposal (Unapproved)' : dec.status}
                      </span>

                      <h4 style={{ fontSize: '15px', fontWeight: 600, color: '#f8fafc' }}>
                        {dec.title}
                      </h4>
                    </div>

                    <p style={{ fontSize: '13px', color: '#cbd5e1', lineHeight: 1.5, marginBottom: '8px' }}>
                      {dec.description}
                    </p>

                    {dec.rationale && (
                      <div
                        style={{
                          background: 'rgba(0, 0, 0, 0.25)',
                          borderRadius: '6px',
                          padding: '8px 12px',
                          fontSize: '12px',
                          color: '#94a3b8',
                          marginBottom: '8px',
                          borderLeft: '2px solid #3b82f6'
                        }}
                      >
                        <span style={{ color: '#38bdf8', fontWeight: 600 }}>Rationale: </span>
                        {dec.rationale}
                      </div>
                    )}

                    {/* Metadata & Lineage */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px', fontSize: '11px', color: '#64748b' }}>
                      <span>Proposed by: {dec.proposedByType}</span>
                      <span>•</span>
                      <span>Created: {new Date(dec.createdAt).toLocaleDateString()}</span>
                      {dec.approvedAt && (
                        <>
                          <span>•</span>
                          <span style={{ color: '#10b981' }}>
                            Approved: {new Date(dec.approvedAt).toLocaleDateString()}
                          </span>
                        </>
                      )}
                      {dec.supersedesDecisionId && (
                        <>
                          <span>•</span>
                          <span style={{ color: '#818cf8' }}>
                            Supersedes earlier decision
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                    {isProposed && (
                      <>
                        <button
                          className="btn-primary"
                          onClick={() => handleStatusChange(dec.id, 'approved')}
                          style={{
                            padding: '6px 12px',
                            fontSize: '11px',
                            gap: '4px',
                            background: '#10b981',
                            borderColor: '#10b981'
                          }}
                        >
                          <CheckCircle2 size={13} />
                          <span>Approve</span>
                        </button>

                        <button
                          className="btn-secondary"
                          onClick={() => handleStatusChange(dec.id, 'rejected')}
                          style={{ padding: '6px 10px', fontSize: '11px', gap: '4px' }}
                        >
                          <XCircle size={13} style={{ color: '#f43f5e' }} />
                          <span>Reject</span>
                        </button>
                      </>
                    )}

                    {isApproved && (
                      <button
                        className="btn-secondary"
                        onClick={() => handleStartSupersede(dec)}
                        style={{ padding: '6px 12px', fontSize: '11px', gap: '4px' }}
                        title="Supersede this decision with a newer approved direction"
                      >
                        <RotateCcw size={13} />
                        <span>Supersede</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
