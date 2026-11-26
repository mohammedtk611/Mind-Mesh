import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../state/AppContext';
import { Handoff, StructuredContextPackage } from '../../../shared/types';
import {
  Sparkles,
  ArrowRight,
  CheckCircle2,
  XCircle,
  Copy,
  Check,
  FileCode,
  RefreshCw,
  Plus
} from 'lucide-react';

export const HandoffView: React.FC = () => {
  const {
    activeProjectId,
    getHandoffs,
    prepareHandoff,
    approveHandoff,
    generateContextPackage,
    getTasks,
    dbProjectOverview
  } = useApp();

  const [handoffs, setHandoffs] = useState<Handoff[]>([]);
  const [loading, setLoading] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const [copiedHandoffId, setCopiedHandoffId] = useState<string | null>(null);

  // Preparation Form
  const [targetAssistantId, setTargetAssistantId] = useState('');
  const [sourceAssistantId, setSourceAssistantId] = useState('');
  const [purpose, setPurpose] = useState('');
  const [selectedTaskId, setSelectedTaskId] = useState('');
  const [customPrompt, setCustomPrompt] = useState('');

  // Context Package Preview
  const [previewPackage, setPreviewPackage] = useState<StructuredContextPackage | null>(null);
  const [generatingPreview, setGeneratingPreview] = useState(false);
  const [activeTab, setActiveTab] = useState<'prompt' | 'json'>('prompt');

  const [tasks, setTasks] = useState<{ id: string; title: string }[]>([]);
  const assistants = dbProjectOverview?.assistants || [];

  const loadHandoffs = useCallback(async () => {
    if (!activeProjectId) return;
    setLoading(true);
    try {
      const [hList, tList] = await Promise.all([
        getHandoffs(),
        getTasks()
      ]);
      setHandoffs(hList);
      setTasks(tList.map((t) => ({ id: t.id, title: t.title })));
    } finally {
      setLoading(false);
    }
  }, [activeProjectId, getHandoffs, getTasks]);

  useEffect(() => {
    loadHandoffs();
  }, [loadHandoffs]);

  // Handler to generate preview context package
  const handleGeneratePreview = async () => {
    setGeneratingPreview(true);
    try {
      const pkg = await generateContextPackage(selectedTaskId || undefined);
      if (pkg) {
        setPreviewPackage(pkg);
        if (!customPrompt) {
          const taskLine = pkg.current_task ? `\nTask in focus: ${pkg.current_task.title}` : '';
          const decisionsCount = pkg.approved_decisions.length;
          const factsCount = pkg.relevant_facts.length;

          setCustomPrompt(
            `You are taking over work on "${pkg.project.name}".\n` +
            `Project Goal: ${pkg.project.goal || 'See context package'}\n` +
            `${taskLine}\n\n` +
            `Active Context:\n` +
            `- Approved Decisions: ${decisionsCount} documented.\n` +
            `- Constraints & Facts: ${factsCount} verified.\n\n` +
            `Please review the assembled context and proceed with the assigned responsibility.`
          );
        }
      }
    } finally {
      setGeneratingPreview(false);
    }
  };

  const handleCreateHandoff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetAssistantId || !purpose.trim()) return;

    try {
      await prepareHandoff({
        targetAssistantId,
        sourceAssistantId: sourceAssistantId || undefined,
        taskId: selectedTaskId || undefined,
        purpose: purpose.trim(),
        customPrompt: customPrompt.trim() || undefined
      });

      setIsPreparing(false);
      setPurpose('');
      setCustomPrompt('');
      setPreviewPackage(null);
      await loadHandoffs();
    } catch (err) {
      console.error('Failed to prepare handoff:', err);
    }
  };

  const handleApproveHandoff = async (handoffId: string, promptText?: string) => {
    try {
      await approveHandoff(handoffId, promptText);
      await loadHandoffs();
    } catch (err) {
      console.error('Failed to approve handoff:', err);
    }
  };

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedHandoffId(id);
    setTimeout(() => setCopiedHandoffId(null), 2000);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Sparkles size={18} style={{ color: '#a855f7' }} />
            <span>Assistant-to-Assistant Context Handoffs</span>
          </h3>
          <p style={{ fontSize: '12px', color: '#94a3b8', marginTop: '2px' }}>
            Deterministically packages goals, constraints, approved decisions, and task dependencies into structured prompts for another assistant.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            className="btn-secondary"
            onClick={loadHandoffs}
            disabled={loading}
            style={{ padding: '6px 12px', fontSize: '12px', gap: '6px' }}
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
            <span>Refresh</span>
          </button>

          <button
            className="btn-primary"
            onClick={() => setIsPreparing(!isPreparing)}
            style={{ padding: '6px 14px', fontSize: '12px', gap: '6px' }}
          >
            <Plus size={14} />
            <span>Prepare New Handoff</span>
          </button>
        </div>
      </div>

      {/* Prepare Handoff Form */}
      {isPreparing && (
        <form
          onSubmit={handleCreateHandoff}
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-focus)',
            borderRadius: '10px',
            padding: '20px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.3)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <h4 style={{ fontSize: '14px', fontWeight: 600, color: '#f8fafc' }}>
              Assemble Context Package & Handoff Prompt
            </h4>
            <button
              type="button"
              onClick={() => setIsPreparing(false)}
              style={{ background: 'transparent', border: 'none', color: '#64748b', cursor: 'pointer' }}
            >
              <XCircle size={16} />
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '12px', color: '#94a3b8', marginBottom: '4px' }}>
                Source Assistant (Optional)
              </label>
              <select
                value={sourceAssistantId}
                onChange={(e) => setSourceAssistantId(e.target.value)}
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
                <option value="">User / Orchestrator</option>
                {assistants.map((ast) => (
                  <option key={ast.id} value={ast.id}>
                    {ast.displayName} ({ast.role || 'General'})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', color: '#94a3b8', marginBottom: '4px' }}>
                Target Receiving Assistant *
              </label>
              <select
                value={targetAssistantId}
                onChange={(e) => setTargetAssistantId(e.target.value)}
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
              >
                <option value="">Select receiving assistant...</option>
                {assistants.map((ast) => (
                  <option key={ast.id} value={ast.id}>
                    {ast.displayName} ({ast.role || 'General'})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '12px', color: '#94a3b8', marginBottom: '4px' }}>
                Purpose / Objective *
              </label>
              <input
                type="text"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                placeholder="e.g. Implement relational schema according to decision #1"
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
                Associated Project Task (Optional)
              </label>
              <select
                value={selectedTaskId}
                onChange={(e) => setSelectedTaskId(e.target.value)}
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
                <option value="">None (Project-wide context)</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Context Generation Button */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={handleGeneratePreview}
              disabled={generatingPreview}
              style={{ padding: '6px 14px', fontSize: '12px', gap: '6px' }}
            >
              <FileCode size={14} style={{ color: '#06b6d4' }} />
              <span>{generatingPreview ? 'Assembling Context...' : 'Assemble Context Package'}</span>
            </button>

            {previewPackage && (
              <span style={{ fontSize: '12px', color: '#10b981', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <CheckCircle2 size={13} />
                <span>Deterministic Context Package Ready (v{previewPackage.schema_version})</span>
              </span>
            )}
          </div>

          {/* Editable Prompt & Structured Context Viewer */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
              <label style={{ fontSize: '12px', color: '#94a3b8', fontWeight: 500 }}>
                Editable Prepared Prompt (User Verified)
              </label>

              {previewPackage && (
                <div style={{ display: 'flex', gap: '4px' }}>
                  <button
                    type="button"
                    onClick={() => setActiveTab('prompt')}
                    style={{
                      background: activeTab === 'prompt' ? 'rgba(255, 255, 255, 0.1)' : 'transparent',
                      border: 'none',
                      color: activeTab === 'prompt' ? '#fff' : '#64748b',
                      fontSize: '11px',
                      padding: '2px 8px',
                      borderRadius: '4px',
                      cursor: 'pointer'
                    }}
                  >
                    Prompt Text
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('json')}
                    style={{
                      background: activeTab === 'json' ? 'rgba(255, 255, 255, 0.1)' : 'transparent',
                      border: 'none',
                      color: activeTab === 'json' ? '#fff' : '#64748b',
                      fontSize: '11px',
                      padding: '2px 8px',
                      borderRadius: '4px',
                      cursor: 'pointer'
                    }}
                  >
                    Structured JSON
                  </button>
                </div>
              )}
            </div>

            {activeTab === 'prompt' || !previewPackage ? (
              <textarea
                value={customPrompt}
                onChange={(e) => setCustomPrompt(e.target.value)}
                placeholder="Click 'Assemble Context Package' above or write a customized instructions prompt..."
                rows={5}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  background: 'var(--bg-app)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '6px',
                  color: '#fff',
                  fontSize: '12px',
                  fontFamily: 'Consolas, monospace',
                  lineHeight: 1.5,
                  resize: 'vertical'
                }}
              />
            ) : (
              <div
                style={{
                  background: 'rgba(0, 0, 0, 0.35)',
                  borderRadius: '6px',
                  padding: '12px',
                  border: '1px solid var(--border-subtle)',
                  maxHeight: '180px',
                  overflowY: 'auto'
                }}
              >
                <pre style={{ fontSize: '11px', color: '#cbd5e1', margin: 0, fontFamily: 'Consolas, monospace' }}>
                  {JSON.stringify(previewPackage, null, 2)}
                </pre>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setIsPreparing(false)}
              style={{ padding: '6px 14px', fontSize: '12px' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary"
              style={{ padding: '6px 18px', fontSize: '12px' }}
            >
              Save Prepared Handoff
            </button>
          </div>
        </form>
      )}

      {/* Existing Handoffs List */}
      {handoffs.length === 0 ? (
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
          <Sparkles size={28} style={{ opacity: 0.3, margin: '0 auto 12px' }} />
          <p style={{ fontSize: '14px', color: '#94a3b8', marginBottom: '4px' }}>
            No handoffs prepared yet.
          </p>
          <p style={{ fontSize: '12px' }}>
            Prepare structured context packages when transferring tasks between assistants.
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {handoffs.map((handoff) => {
            const isApproved = handoff.status === 'approved';
            const isDraft = handoff.status === 'draft';
            const targetAssistant = assistants.find((a) => a.id === handoff.targetAssistantId);
            const sourceAssistant = assistants.find((a) => a.id === handoff.sourceAssistantId);

            return (
              <div
                key={handoff.id}
                style={{
                  background: 'var(--bg-card)',
                  border: isApproved ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid var(--border-subtle)',
                  borderRadius: '10px',
                  padding: '18px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '16px' }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
                      <span
                        style={{
                          fontSize: '10px',
                          padding: '2px 8px',
                          borderRadius: '4px',
                          fontWeight: 700,
                          textTransform: 'uppercase',
                          background: isApproved
                            ? 'rgba(16, 185, 129, 0.15)'
                            : isDraft
                            ? 'rgba(245, 158, 11, 0.15)'
                            : 'rgba(100, 116, 139, 0.15)',
                          color: isApproved ? '#10b981' : isDraft ? '#f59e0b' : '#94a3b8'
                        }}
                      >
                        {handoff.status}
                      </span>

                      <h4 style={{ fontSize: '15px', fontWeight: 600, color: '#f8fafc' }}>
                        {handoff.purpose}
                      </h4>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: '#cbd5e1', marginBottom: '8px' }}>
                      <span style={{ color: '#94a3b8' }}>
                        {sourceAssistant?.displayName || 'User'}
                      </span>
                      <ArrowRight size={13} style={{ color: '#38bdf8' }} />
                      <span style={{ color: '#38bdf8', fontWeight: 600 }}>
                        {targetAssistant?.displayName || 'Receiving Assistant'}
                      </span>
                    </div>

                    {/* Prepared Prompt Box */}
                    <div
                      style={{
                        background: 'rgba(0, 0, 0, 0.3)',
                        borderRadius: '6px',
                        padding: '10px 12px',
                        fontSize: '12px',
                        color: '#cbd5e1',
                        fontFamily: 'Consolas, monospace',
                        lineHeight: 1.5,
                        whiteSpace: 'pre-wrap',
                        borderLeft: '2px solid #a855f7',
                        marginBottom: '8px'
                      }}
                    >
                      {handoff.preparedPrompt}
                    </div>

                    <div style={{ display: 'flex', gap: '14px', fontSize: '11px', color: '#64748b' }}>
                      <span>Created: {new Date(handoff.createdAt).toLocaleString()}</span>
                      {handoff.approvedAt && (
                        <>
                          <span>•</span>
                          <span style={{ color: '#10b981' }}>
                            Approved: {new Date(handoff.approvedAt).toLocaleString()}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                    <button
                      className="btn-secondary"
                      onClick={() => copyToClipboard(handoff.preparedPrompt, handoff.id)}
                      style={{ padding: '6px 12px', fontSize: '11px', gap: '4px' }}
                      title="Copy prompt text to clipboard"
                    >
                      {copiedHandoffId === handoff.id ? (
                        <>
                          <Check size={12} style={{ color: '#10b981' }} />
                          <span style={{ color: '#10b981' }}>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy size={12} />
                          <span>Copy Prompt</span>
                        </>
                      )}
                    </button>

                    {!isApproved && (
                      <button
                        className="btn-primary"
                        onClick={() => handleApproveHandoff(handoff.id)}
                        style={{ padding: '6px 12px', fontSize: '11px', gap: '4px', background: '#10b981', borderColor: '#10b981' }}
                      >
                        <CheckCircle2 size={12} />
                        <span>Approve Handoff</span>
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
