import React, { useState, useEffect } from 'react';
import { useApp } from '../../state/AppContext';
import {
  ProjectRisk,
  ProjectRiskSummary,
  RiskSeverity,
  RiskStatusHistory,
  RiskEvaluationRun,
  RiskMitigationProposal
} from '../../../shared/types';
import {
  AlertTriangle,
  CheckCircle,
  RefreshCw,
  BarChart2,
  Filter
} from 'lucide-react';

export const ProjectRiskOverview: React.FC = () => {
  const { activeProjectId } = useApp();
  const [risks, setRisks] = useState<ProjectRisk[]>([]);
  const [summary, setSummary] = useState<ProjectRiskSummary | null>(null);
  const [evaluationRuns, setEvaluationRuns] = useState<RiskEvaluationRun[]>([]);
  const [selectedRisk, setSelectedRisk] = useState<ProjectRisk | null>(null);
  const [riskHistory, setRiskHistory] = useState<RiskStatusHistory[]>([]);
  const [riskMitigations, setRiskMitigations] = useState<RiskMitigationProposal[]>([]);
  const [activeSubTab, setActiveSubTab] = useState<'active' | 'dependencies' | 'history' | 'evaluation'>('active');
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [filterSeverity, setFilterSeverity] = useState<string>('all');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [dismissReason, setDismissReason] = useState<string>('');
  const [showDismissModal, setShowDismissModal] = useState<boolean>(false);
  const [riskToDismiss, setRiskToDismiss] = useState<ProjectRisk | null>(null);

  const loadData = async () => {
    if (!activeProjectId || !window.mindmeshApi?.riskGetForProject) return;
    setIsLoading(true);
    try {
      const [allRisks, sum, evals] = await Promise.all([
        window.mindmeshApi.riskGetForProject(activeProjectId),
        window.mindmeshApi.riskGetSummary(activeProjectId),
        window.mindmeshApi.riskGetEvaluationRuns(activeProjectId)
      ]);
      setRisks(allRisks);
      setSummary(sum);
      setEvaluationRuns(evals);
    } catch (err) {
      console.error('Failed to load project risks:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [activeProjectId]);

  const handleScanRisks = async () => {
    if (!activeProjectId || !window.mindmeshApi?.riskDetect) return;
    setIsLoading(true);
    try {
      await window.mindmeshApi.riskDetect(activeProjectId);
      await loadData();
    } catch (err) {
      console.error('Failed to scan project risks:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSelectRisk = async (risk: ProjectRisk) => {
    setSelectedRisk(risk);
    if (window.mindmeshApi?.riskGetHistory) {
      const hist = await window.mindmeshApi.riskGetHistory(risk.id);
      setRiskHistory(hist);
    }
    if (window.mindmeshApi?.riskGetMitigations) {
      const mits = await window.mindmeshApi.riskGetMitigations(risk.id);
      setRiskMitigations(mits);
    }
  };

  const handleAcknowledge = async (riskId: string) => {
    if (!window.mindmeshApi?.riskAcknowledge) return;
    try {
      await window.mindmeshApi.riskAcknowledge({ riskId, userId: 'current-user' });
      await loadData();
      if (selectedRisk?.id === riskId) {
        const updated = await window.mindmeshApi.riskGetById(riskId);
        setSelectedRisk(updated);
      }
    } catch (err) {
      console.error('Failed to acknowledge risk:', err);
    }
  };

  const handleOpenDismiss = (risk: ProjectRisk) => {
    setRiskToDismiss(risk);
    setDismissReason('');
    setShowDismissModal(true);
  };

  const handleConfirmDismiss = async () => {
    if (!riskToDismiss || !dismissReason.trim() || !window.mindmeshApi?.riskDismiss) return;
    try {
      await window.mindmeshApi.riskDismiss({
        riskId: riskToDismiss.id,
        userId: 'current-user',
        reason: dismissReason.trim()
      });
      setShowDismissModal(false);
      setRiskToDismiss(null);
      await loadData();
      if (selectedRisk?.id === riskToDismiss.id) {
        const updated = await window.mindmeshApi.riskGetById(riskToDismiss.id);
        setSelectedRisk(updated);
      }
    } catch (err) {
      console.error('Failed to dismiss risk:', err);
    }
  };

  const handleResolve = async (riskId: string) => {
    if (!window.mindmeshApi?.riskResolve) return;
    try {
      await window.mindmeshApi.riskResolve({
        riskId,
        resolvedBy: 'current-user',
        notes: 'Manually verified and resolved by user.'
      });
      await loadData();
      if (selectedRisk?.id === riskId) {
        const updated = await window.mindmeshApi.riskGetById(riskId);
        setSelectedRisk(updated);
      }
    } catch (err) {
      console.error('Failed to resolve risk:', err);
    }
  };

  const handleRunEvaluation = async () => {
    if (!activeProjectId || !window.mindmeshApi?.riskEvaluateHistorical) return;
    setIsLoading(true);
    try {
      await window.mindmeshApi.riskEvaluateHistorical(activeProjectId);
      await loadData();
    } catch (err) {
      console.error('Failed to run risk evaluation:', err);
    } finally {
      setIsLoading(false);
    }
  };

  // Filtered risks
  const activeRisks = risks.filter(r => !['resolved', 'dismissed', 'expired'].includes(r.status));
  const baseRisks = activeSubTab === 'history'
    ? risks
    : activeSubTab === 'dependencies'
    ? activeRisks.filter(r => r.riskCategory === 'dependency')
    : activeRisks;

  const filteredRisks = baseRisks.filter(r => {
    if (filterCategory !== 'all' && r.riskCategory !== filterCategory) return false;
    if (filterSeverity !== 'all' && r.severity !== filterSeverity) return false;
    return true;
  });

  const getSeverityBadge = (severity: RiskSeverity) => {
    switch (severity) {
      case 'critical':
        return <span style={{ padding: '2px 8px', borderRadius: 4, background: '#7f1d1d', color: '#fca5a5', fontSize: 11, fontWeight: 600 }}>CRITICAL</span>;
      case 'high':
        return <span style={{ padding: '2px 8px', borderRadius: 4, background: '#831843', color: '#fbcfe8', fontSize: 11, fontWeight: 600 }}>HIGH</span>;
      case 'medium':
        return <span style={{ padding: '2px 8px', borderRadius: 4, background: '#78350f', color: '#fde68a', fontSize: 11, fontWeight: 600 }}>MEDIUM</span>;
      case 'low':
        return <span style={{ padding: '2px 8px', borderRadius: 4, background: '#1e3a8a', color: '#bfdbfe', fontSize: 11, fontWeight: 600 }}>LOW</span>;
      default:
        return <span style={{ padding: '2px 8px', borderRadius: 4, background: '#374151', color: '#d1d5db', fontSize: 11, fontWeight: 600 }}>INFO</span>;
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: '20px', gap: '16px', overflowY: 'auto' }}>
      {/* Top Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, fontSize: 20 }}>
            <AlertTriangle style={{ color: '#f59e0b' }} size={22} />
            Predictive Project Intelligence & Risk Detection
          </h2>
          <p style={{ margin: '4px 0 0', color: '#9ca3af', fontSize: 13 }}>
            Continuous empirical analysis of deliverables, dependencies, workflows, and quality regressions.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            onClick={handleScanRisks}
            disabled={isLoading}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              background: '#2563eb',
              color: '#fff',
              border: 'none',
              borderRadius: 6,
              padding: '8px 14px',
              fontSize: 13,
              fontWeight: 500,
              cursor: isLoading ? 'not-allowed' : 'pointer'
            }}
          >
            <RefreshCw size={14} className={isLoading ? 'spin' : ''} />
            Scan Project Risks
          </button>
        </div>
      </div>

      {/* Summary Metrics Cards */}
      {summary && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 12 }}>
          <div style={{ background: '#181b20', border: '1px solid #2a2e39', borderRadius: 8, padding: 12 }}>
            <div style={{ fontSize: 12, color: '#9ca3af' }}>Active Risks</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#f3f4f6', marginTop: 4 }}>{summary.totalActiveRisks}</div>
          </div>
          <div style={{ background: '#181b20', border: '1px solid #2a2e39', borderRadius: 8, padding: 12 }}>
            <div style={{ fontSize: 12, color: '#fca5a5' }}>Critical / High</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#ef4444', marginTop: 4 }}>
              {summary.bySeverity.critical + summary.bySeverity.high}
            </div>
          </div>
          <div style={{ background: '#181b20', border: '1px solid #2a2e39', borderRadius: 8, padding: 12 }}>
            <div style={{ fontSize: 12, color: '#fde68a' }}>Medium Severity</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#f59e0b', marginTop: 4 }}>
              {summary.bySeverity.medium}
            </div>
          </div>
          <div style={{ background: '#181b20', border: '1px solid #2a2e39', borderRadius: 8, padding: 12 }}>
            <div style={{ fontSize: 12, color: '#93c5fd' }}>Pending Attention</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#3b82f6', marginTop: 4 }}>
              {summary.pendingUserAction}
            </div>
          </div>
          <div style={{ background: '#181b20', border: '1px solid #2a2e39', borderRadius: 8, padding: 12 }}>
            <div style={{ fontSize: 12, color: '#86efac' }}>Resolved Risks</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#10b981', marginTop: 4 }}>
              {summary.resolvedCount}
            </div>
          </div>
        </div>
      )}

      {/* Navigation Sub-Tabs & Filters */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #2a2e39', paddingBottom: 8 }}>
        <div style={{ display: 'flex', gap: 12 }}>
          <button
            onClick={() => setActiveSubTab('active')}
            style={{
              background: 'transparent',
              border: 'none',
              color: activeSubTab === 'active' ? '#38bdf8' : '#9ca3af',
              borderBottom: activeSubTab === 'active' ? '2px solid #38bdf8' : 'none',
              padding: '6px 12px',
              fontSize: 13,
              fontWeight: 500,
              cursor: 'pointer'
            }}
          >
            Active Risks ({activeRisks.length})
          </button>
          <button
            onClick={() => setActiveSubTab('dependencies')}
            style={{
              background: 'transparent',
              border: 'none',
              color: activeSubTab === 'dependencies' ? '#38bdf8' : '#9ca3af',
              borderBottom: activeSubTab === 'dependencies' ? '2px solid #38bdf8' : 'none',
              padding: '6px 12px',
              fontSize: 13,
              fontWeight: 500,
              cursor: 'pointer'
            }}
          >
            Dependency Bottlenecks ({activeRisks.filter(r => r.riskCategory === 'dependency').length})
          </button>
          <button
            onClick={() => setActiveSubTab('history')}
            style={{
              background: 'transparent',
              border: 'none',
              color: activeSubTab === 'history' ? '#38bdf8' : '#9ca3af',
              borderBottom: activeSubTab === 'history' ? '2px solid #38bdf8' : 'none',
              padding: '6px 12px',
              fontSize: 13,
              fontWeight: 500,
              cursor: 'pointer'
            }}
          >
            All History ({risks.length})
          </button>
          <button
            onClick={() => setActiveSubTab('evaluation')}
            style={{
              background: 'transparent',
              border: 'none',
              color: activeSubTab === 'evaluation' ? '#38bdf8' : '#9ca3af',
              borderBottom: activeSubTab === 'evaluation' ? '2px solid #38bdf8' : 'none',
              padding: '6px 12px',
              fontSize: 13,
              fontWeight: 500,
              cursor: 'pointer'
            }}
          >
            Predictive Accuracy & Evaluations ({evaluationRuns.length})
          </button>
        </div>

        {/* Filter Selects */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Filter size={14} style={{ color: '#9ca3af' }} />
          <select
            value={filterCategory}
            onChange={e => setFilterCategory(e.target.value)}
            style={{ background: '#20242c', border: '1px solid #2a2e39', color: '#e5e7eb', borderRadius: 4, padding: '4px 8px', fontSize: 11 }}
          >
            <option value="all">All Categories</option>
            <option value="task_delay">Task Delay</option>
            <option value="dependency">Dependency</option>
            <option value="workflow">Workflow</option>
            <option value="quality_regression">Quality Regression</option>
            <option value="decision_knowledge">Decision / Knowledge</option>
            <option value="resource_coordination">Resource Coordination</option>
          </select>
          <select
            value={filterSeverity}
            onChange={e => setFilterSeverity(e.target.value)}
            style={{ background: '#20242c', border: '1px solid #2a2e39', color: '#e5e7eb', borderRadius: 4, padding: '4px 8px', fontSize: 11 }}
          >
            <option value="all">All Severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>
      </div>

      {/* Subtab: Evaluation View */}
      {activeSubTab === 'evaluation' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>Time-Aware Predictive Evaluation Runs</h3>
              <p style={{ margin: '4px 0 0', color: '#9ca3af', fontSize: 13 }}>
                Evaluations strictly split historical data chronologically to prevent future-data leakage.
              </p>
            </div>
            <button
              onClick={handleRunEvaluation}
              disabled={isLoading}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                background: '#4f46e5',
                color: '#fff',
                border: 'none',
                borderRadius: 6,
                padding: '6px 12px',
                fontSize: 12,
                cursor: 'pointer'
              }}
            >
              <BarChart2 size={14} /> Run Time-Aware Evaluation
            </button>
          </div>

          {evaluationRuns.length === 0 ? (
            <div style={{ background: '#181b20', border: '1px solid #2a2e39', borderRadius: 8, padding: 24, textAlign: 'center', color: '#9ca3af' }}>
              No evaluation runs recorded yet. Click "Run Time-Aware Evaluation" to benchmark risk detection precision against actual historical events.
            </div>
          ) : (
            evaluationRuns.map(run => (
              <div key={run.id} style={{ background: '#181b20', border: '1px solid #2a2e39', borderRadius: 8, padding: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
                  <div>
                    <span style={{ fontWeight: 600, fontSize: 14 }}>Evaluation Run {run.id}</span>
                    <span style={{ marginLeft: 12, fontSize: 12, color: '#9ca3af' }}>
                      Split Cutoff: {new Date(run.evalSplitTimestamp).toLocaleString()}
                    </span>
                  </div>
                  <span style={{
                    padding: '2px 8px',
                    borderRadius: 4,
                    fontSize: 11,
                    fontWeight: 600,
                    background: run.sampleSizeSufficient ? '#065f46' : '#78350f',
                    color: run.sampleSizeSufficient ? '#6ee7b7' : '#fde68a'
                  }}>
                    {run.sampleSizeSufficient ? 'SAMPLE SUFFICIENT' : 'SMALL SAMPLE (UNVALIDATED)'}
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, marginBottom: 12 }}>
                  <div style={{ background: '#20242c', padding: 8, borderRadius: 6 }}>
                    <div style={{ fontSize: 11, color: '#9ca3af' }}>Evaluated Risks</div>
                    <div style={{ fontSize: 16, fontWeight: 700 }}>{run.totalRisksEvaluated}</div>
                  </div>
                  <div style={{ background: '#20242c', padding: 8, borderRadius: 6 }}>
                    <div style={{ fontSize: 11, color: '#9ca3af' }}>Precision Rate</div>
                    <div style={{ fontSize: 16, fontWeight: 700, color: '#10b981' }}>
                      {(run.precisionRate * 100).toFixed(1)}%
                    </div>
                  </div>
                  <div style={{ background: '#20242c', padding: 8, borderRadius: 6 }}>
                    <div style={{ fontSize: 11, color: '#9ca3af' }}>False Positive Rate</div>
                    <div style={{ fontSize: 16, fontWeight: 700, color: '#ef4444' }}>
                      {(run.falsePositiveRate * 100).toFixed(1)}%
                    </div>
                  </div>
                  <div style={{ background: '#20242c', padding: 8, borderRadius: 6 }}>
                    <div style={{ fontSize: 11, color: '#9ca3af' }}>Mitigated Before Failure</div>
                    <div style={{ fontSize: 16, fontWeight: 700, color: '#38bdf8' }}>{run.mitigatedCount}</div>
                  </div>
                </div>

                <div style={{ fontSize: 12, color: '#9ca3af', fontStyle: 'italic', borderTop: '1px solid #2a2e39', paddingTop: 8 }}>
                  Limitations Note: {run.limitationsNotes}
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        /* Standard Risk List & Details Layout */
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, flex: 1, minHeight: 0 }}>
          {/* Left Column: Risk Cards */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, overflowY: 'auto' }}>
            {filteredRisks.length === 0 ? (
              <div style={{ background: '#181b20', border: '1px solid #2a2e39', borderRadius: 8, padding: 32, textAlign: 'center', color: '#9ca3af' }}>
                <CheckCircle size={32} style={{ color: '#10b981', margin: '0 auto 8px' }} />
                No project risks detected in this view.
              </div>
            ) : (
              filteredRisks.map(risk => {
                const isSelected = selectedRisk?.id === risk.id;
                return (
                  <div
                    key={risk.id}
                    onClick={() => handleSelectRisk(risk)}
                    style={{
                      background: isSelected ? '#1f2937' : '#181b20',
                      border: `1px solid ${isSelected ? '#38bdf8' : '#2a2e39'}`,
                      borderRadius: 8,
                      padding: 14,
                      cursor: 'pointer',
                      transition: 'border-color 0.15s ease'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6 }}>
                      <span style={{ fontSize: 14, fontWeight: 600, color: '#f3f4f6' }}>{risk.title}</span>
                      {getSeverityBadge(risk.severity)}
                    </div>
                    <p style={{ margin: '0 0 10px', fontSize: 12, color: '#9ca3af', lineHeight: 1.4 }}>
                      {risk.description}
                    </p>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: '#6b7280' }}>
                      <span style={{ textTransform: 'capitalize' }}>Category: {risk.riskCategory.replace('_', ' ')}</span>
                      <span>Confidence: {(risk.confidence * 100).toFixed(0)}% ({risk.uncertainty} uncertainty)</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Right Column: Selected Risk Detail Drawer */}
          <div style={{ background: '#181b20', border: '1px solid #2a2e39', borderRadius: 8, padding: 16, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
            {selectedRisk ? (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid #2a2e39', paddingBottom: 12 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <h3 style={{ margin: 0, fontSize: 16, color: '#f3f4f6' }}>{selectedRisk.title}</h3>
                      {getSeverityBadge(selectedRisk.severity)}
                    </div>
                    <span style={{ fontSize: 11, color: '#9ca3af' }}>
                      ID: {selectedRisk.id} | Detection: {selectedRisk.detectionMethod} ({selectedRisk.detectionRuleVersion})
                    </span>
                  </div>
                  <span style={{
                    padding: '2px 8px',
                    borderRadius: 4,
                    fontSize: 11,
                    textTransform: 'uppercase',
                    fontWeight: 600,
                    background: selectedRisk.status === 'resolved' ? '#065f46' : '#374151',
                    color: selectedRisk.status === 'resolved' ? '#6ee7b7' : '#d1d5db'
                  }}>
                    {selectedRisk.status.replace('_', ' ')}
                  </span>
                </div>

                {/* Description */}
                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#d1d5db', marginBottom: 4 }}>Risk Explanation</div>
                  <div style={{ fontSize: 13, color: '#9ca3af', lineHeight: 1.5 }}>{selectedRisk.description}</div>
                </div>

                {/* Supporting Factual Evidence */}
                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#d1d5db', marginBottom: 4 }}>Supporting Evidence</div>
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: '#9ca3af', lineHeight: 1.5 }}>
                    {selectedRisk.supportingEvidence.map((ev, i) => (
                      <li key={i}>{ev}</li>
                    ))}
                  </ul>
                </div>

                {/* Affected Records */}
                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#d1d5db', marginBottom: 4 }}>Affected Project Records</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {selectedRisk.affectedRecords.map((rec, i) => (
                      <span key={i} style={{ background: '#20242c', border: '1px solid #2a2e39', borderRadius: 4, padding: '2px 8px', fontSize: 11, color: '#e5e7eb' }}>
                        {rec.entityType}: {rec.label || rec.entityId}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Recommended Mitigation */}
                {selectedRisk.recommendedMitigation && (
                  <div style={{ background: '#1c222c', border: '1px solid #2c3545', borderRadius: 6, padding: 12 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#38bdf8', marginBottom: 4 }}>
                      Recommended Mitigation
                    </div>
                    <div style={{ fontSize: 12, color: '#e5e7eb', marginBottom: 6 }}>
                      {selectedRisk.recommendedMitigation.action}
                    </div>
                    <div style={{ fontSize: 11, color: '#9ca3af' }}>
                      <strong>Expected Benefit:</strong> {selectedRisk.recommendedMitigation.expectedBenefit}
                    </div>
                    <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>
                      <strong>Potential Downside:</strong> {selectedRisk.recommendedMitigation.potentialDownside}
                    </div>
                  </div>
                )}

                {/* Mitigation Proposals */}
                {riskMitigations.length > 0 && (
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#d1d5db', marginBottom: 6 }}>Mitigation Proposals</div>
                    {riskMitigations.map(mit => (
                      <div key={mit.id} style={{ background: '#20242c', border: '1px solid #2a2e39', borderRadius: 6, padding: 8, marginBottom: 6, fontSize: 11 }}>
                        <div style={{ fontWeight: 600, color: '#f3f4f6' }}>{mit.title}</div>
                        <div style={{ color: '#9ca3af', marginTop: 2 }}>{mit.actionSummary}</div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: '#6b7280', marginTop: 4 }}>
                          <span>Status: {mit.status}</span>
                          <span>Permission: {mit.requiredPermission}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Status Audit History */}
                {riskHistory.length > 0 && (
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#d1d5db', marginBottom: 6 }}>Status Transition Audit History</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {riskHistory.map(h => (
                        <div key={h.id} style={{ fontSize: 11, color: '#9ca3af', background: '#14171c', padding: '6px 10px', borderRadius: 4 }}>
                          <span style={{ color: '#38bdf8', fontWeight: 600 }}>{h.newStatus.toUpperCase()}</span>
                          <span style={{ marginLeft: 6 }}>by {h.changedByType} ({h.changedById})</span>
                          <span style={{ marginLeft: 6, color: '#6b7280' }}>at {new Date(h.createdAt).toLocaleTimeString()}</span>
                          {h.reason && <div style={{ color: '#d1d5db', marginTop: 2 }}>Reason: {h.reason}</div>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* User Lifecycle Actions */}
                <div style={{ display: 'flex', gap: 8, marginTop: 'auto', borderTop: '1px solid #2a2e39', paddingTop: 12 }}>
                  {selectedRisk.status === 'detected' && (
                    <button
                      onClick={() => handleAcknowledge(selectedRisk.id)}
                      style={{ flex: 1, background: '#3b82f6', color: '#fff', border: 'none', borderRadius: 6, padding: '8px 12px', fontSize: 12, cursor: 'pointer' }}
                    >
                      Acknowledge Risk
                    </button>
                  )}
                  {selectedRisk.status !== 'resolved' && (
                    <button
                      onClick={() => handleResolve(selectedRisk.id)}
                      style={{ flex: 1, background: '#10b981', color: '#fff', border: 'none', borderRadius: 6, padding: '8px 12px', fontSize: 12, cursor: 'pointer' }}
                    >
                      Resolve Risk
                    </button>
                  )}
                  {selectedRisk.status !== 'dismissed' && (
                    <button
                      onClick={() => handleOpenDismiss(selectedRisk)}
                      style={{ background: '#374151', color: '#f87171', border: 'none', borderRadius: 6, padding: '8px 12px', fontSize: 12, cursor: 'pointer' }}
                    >
                      Dismiss
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#6b7280', fontSize: 13 }}>
                Select a risk from the left to view detailed explanation, grounded evidence, and mitigation proposals.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Dismiss Reason Modal */}
      {showDismissModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0,0,0,0.7)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999
        }}>
          <div style={{ background: '#181b20', border: '1px solid #2a2e39', borderRadius: 8, padding: 20, width: 440, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h3 style={{ margin: 0, fontSize: 16 }}>Dismiss Risk</h3>
            <p style={{ margin: 0, fontSize: 12, color: '#9ca3af' }}>
              Every dismissed risk must provide an explicit reason to maintain audit integrity and train future evaluations.
            </p>
            <textarea
              value={dismissReason}
              onChange={e => setDismissReason(e.target.value)}
              placeholder="e.g. Risk accepted by stakeholder; downstream task already postponed..."
              rows={3}
              style={{ background: '#111317', border: '1px solid #2a2e39', borderRadius: 6, padding: 8, color: '#fff', fontSize: 12, resize: 'vertical' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                onClick={() => setShowDismissModal(false)}
                style={{ background: '#374151', color: '#fff', border: 'none', borderRadius: 6, padding: '6px 12px', fontSize: 12, cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDismiss}
                disabled={!dismissReason.trim()}
                style={{ background: '#ef4444', color: '#fff', border: 'none', borderRadius: 6, padding: '6px 12px', fontSize: 12, cursor: dismissReason.trim() ? 'pointer' : 'not-allowed' }}
              >
                Confirm Dismissal
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
