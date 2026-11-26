import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../state/AppContext';
import { ProjectFact, FactStatus, FactType } from '../../../shared/types';
import {
  Plus,
  ShieldCheck,
  AlertTriangle,
  Check,
  X,
  RefreshCw,
  Filter
} from 'lucide-react';

const FACT_TYPES: { id: FactType; label: string; color: string }[] = [
  { id: 'fact', label: 'Verified Fact', color: '#10b981' },
  { id: 'constraint', label: 'Hard Constraint', color: '#f43f5e' },
  { id: 'assumption', label: 'Assumption', color: '#f59e0b' },
  { id: 'requirement', label: 'Requirement', color: '#38bdf8' }
];

export const FactLedger: React.FC = () => {
  const {
    activeProjectId,
    getProjectFacts,
    createProjectFact,
    updateFactStatus
  } = useApp();

  const [facts, setFacts] = useState<ProjectFact[]>([]);
  const [loading, setLoading] = useState(false);
  const [filterType, setFilterType] = useState<string>('all');
  const [isAdding, setIsAdding] = useState(false);

  // Form state
  const [content, setContent] = useState('');
  const [factType, setFactType] = useState<FactType>('fact');

  const loadFacts = useCallback(async () => {
    if (!activeProjectId) return;
    setLoading(true);
    try {
      const list = await getProjectFacts();
      setFacts(list);
    } finally {
      setLoading(false);
    }
  }, [activeProjectId, getProjectFacts]);

  useEffect(() => {
    loadFacts();
  }, [loadFacts]);

  const handleAddFact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;

    try {
      await createProjectFact({
        factType,
        content: content.trim(),
        sourceType: 'user',
        confidence: 1.0
      });

      setContent('');
      setFactType('fact');
      setIsAdding(false);
      await loadFacts();
    } catch (err) {
      console.error('Failed to create project fact:', err);
    }
  };

  const handleStatusChange = async (factId: string, status: FactStatus) => {
    try {
      await updateFactStatus(factId, status);
      await loadFacts();
    } catch (err) {
      console.error('Failed to update fact status:', err);
    }
  };

  const filteredFacts = facts.filter((f) => {
    if (filterType === 'all') return true;
    return f.factType === filterType;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Controls Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <Filter size={15} style={{ color: '#94a3b8' }} />
          <button
            className={`provider-pill ${filterType === 'all' ? 'active' : ''}`}
            onClick={() => setFilterType('all')}
            style={{ fontSize: '11px', padding: '4px 10px' }}
          >
            All Facts & Constraints ({facts.length})
          </button>
          {FACT_TYPES.map((t) => {
            const count = facts.filter((f) => f.factType === t.id).length;
            return (
              <button
                key={t.id}
                className={`provider-pill ${filterType === t.id ? 'active' : ''}`}
                onClick={() => setFilterType(t.id)}
                style={{ fontSize: '11px', padding: '4px 10px' }}
              >
                <span
                  style={{
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    backgroundColor: t.color
                  }}
                />
                <span>{t.label}</span>
                <span style={{ opacity: 0.6 }}>({count})</span>
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            className="btn-secondary"
            onClick={loadFacts}
            disabled={loading}
            style={{ padding: '6px 12px', fontSize: '12px', gap: '6px' }}
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
            <span>Refresh</span>
          </button>

          <button
            className="btn-primary"
            onClick={() => setIsAdding(!isAdding)}
            style={{ padding: '6px 14px', fontSize: '12px', gap: '6px' }}
          >
            <Plus size={14} />
            <span>Add Fact / Constraint</span>
          </button>
        </div>
      </div>

      {/* Add Fact Form */}
      {isAdding && (
        <form
          onSubmit={handleAddFact}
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
              Record Project Fact, Constraint, or Assumption
            </h4>
            <button
              type="button"
              onClick={() => setIsAdding(false)}
              style={{ background: 'transparent', border: 'none', color: '#64748b', cursor: 'pointer' }}
            >
              <X size={16} />
            </button>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '12px', color: '#94a3b8', marginBottom: '4px' }}>
              Category
            </label>
            <select
              value={factType}
              onChange={(e) => setFactType(e.target.value as FactType)}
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
              {FACT_TYPES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '12px', color: '#94a3b8', marginBottom: '4px' }}>
              Content / Statement *
            </label>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="e.g. Application must function on Windows 10/11 without requiring internet access for database queries..."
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

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setIsAdding(false)}
              style={{ padding: '6px 14px', fontSize: '12px' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary"
              style={{ padding: '6px 16px', fontSize: '12px' }}
            >
              Save Fact
            </button>
          </div>
        </form>
      )}

      {/* Facts List */}
      {filteredFacts.length === 0 ? (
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
          <ShieldCheck size={28} style={{ opacity: 0.3, margin: '0 auto 12px' }} />
          <p style={{ fontSize: '14px', color: '#94a3b8', marginBottom: '4px' }}>
            No facts or constraints recorded.
          </p>
          <p style={{ fontSize: '12px' }}>
            Add technical constraints and verified facts to ground context packages.
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {filteredFacts.map((fact) => {
            const typeConfig = FACT_TYPES.find((t) => t.id === fact.factType);
            const isConfirmed = fact.status === 'confirmed';
            const isDisputed = fact.status === 'disputed';
            const isSuperseded = fact.status === 'superseded';

            return (
              <div
                key={fact.id}
                style={{
                  background: 'var(--bg-card)',
                  border: isConfirmed
                    ? '1px solid rgba(16, 185, 129, 0.3)'
                    : isDisputed
                    ? '1px solid rgba(244, 63, 94, 0.3)'
                    : '1px solid var(--border-subtle)',
                  borderRadius: '10px',
                  padding: '16px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: '16px'
                }}
              >
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                    <span
                      style={{
                        fontSize: '10px',
                        padding: '2px 8px',
                        borderRadius: '4px',
                        fontWeight: 700,
                        textTransform: 'uppercase',
                        color: typeConfig?.color || '#94a3b8',
                        background: `${typeConfig?.color || '#94a3b8'}22`,
                        border: `1px solid ${typeConfig?.color || '#94a3b8'}44`
                      }}
                    >
                      {typeConfig?.label || fact.factType}
                    </span>

                    <span
                      style={{
                        fontSize: '10px',
                        padding: '2px 6px',
                        borderRadius: '4px',
                        fontWeight: 600,
                        background: isConfirmed
                          ? 'rgba(16, 185, 129, 0.15)'
                          : isDisputed
                          ? 'rgba(244, 63, 94, 0.15)'
                          : 'rgba(100, 116, 139, 0.15)',
                        color: isConfirmed
                          ? '#10b981'
                          : isDisputed
                          ? '#f43f5e'
                          : '#94a3b8'
                      }}
                    >
                      {fact.status}
                    </span>
                  </div>

                  <p style={{ fontSize: '13px', color: '#f1f5f9', lineHeight: 1.5, marginBottom: '6px' }}>
                    {fact.content}
                  </p>

                  <div style={{ display: 'flex', gap: '12px', fontSize: '11px', color: '#64748b' }}>
                    <span>Source: {fact.sourceType}</span>
                    <span>•</span>
                    <span>Recorded: {new Date(fact.createdAt).toLocaleDateString()}</span>
                  </div>
                </div>

                {/* Status Toggles */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                  {!isConfirmed && (
                    <button
                      className="btn-secondary"
                      onClick={() => handleStatusChange(fact.id, 'confirmed')}
                      style={{ padding: '4px 8px', fontSize: '11px', gap: '4px' }}
                      title="Mark as Confirmed"
                    >
                      <Check size={12} style={{ color: '#10b981' }} />
                      <span>Confirm</span>
                    </button>
                  )}

                  {!isDisputed && (
                    <button
                      className="btn-secondary"
                      onClick={() => handleStatusChange(fact.id, 'disputed')}
                      style={{ padding: '4px 8px', fontSize: '11px', gap: '4px' }}
                      title="Mark as Disputed"
                    >
                      <AlertTriangle size={12} style={{ color: '#f59e0b' }} />
                      <span>Dispute</span>
                    </button>
                  )}

                  {!isSuperseded && (
                    <button
                      className="btn-secondary"
                      onClick={() => handleStatusChange(fact.id, 'superseded')}
                      style={{ padding: '4px 8px', fontSize: '11px', gap: '4px' }}
                      title="Mark as Superseded"
                    >
                      <span>Supersede</span>
                    </button>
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
