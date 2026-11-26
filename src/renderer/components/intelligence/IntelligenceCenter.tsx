import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../state/AppContext';
import {
  TimeRangePreset,
  IntelligenceOverviewData,
  RetrievalAnalyticsData,
  AgentPerformanceAnalyticsData,
  AdaptiveRoutingAnalyticsData,
  CollaborationPerformanceAnalyticsData,
  PredictiveRiskAnalyticsData,
  WorkflowPerformanceAnalyticsData,
  ToolSecurityAnalyticsData,
  SystemHealthAnalyticsData,
  PerformanceMetricDefinition
} from '../../../shared/types';
import {
  LayoutDashboard,
  Search,
  Bot,
  ArrowRightLeft,
  Users,
  AlertTriangle,
  GitBranch,
  Shield,
  Activity,
  BookOpen,
  RefreshCw,
  ShieldCheck,
  Clock,
  Database,
  X
} from 'lucide-react';

type IntelTab =
  | 'overview'
  | 'retrieval'
  | 'agents'
  | 'routing'
  | 'collaboration'
  | 'predictive'
  | 'workflows'
  | 'security'
  | 'system'
  | 'definitions';

export const IntelligenceCenter: React.FC = () => {
  const { activeProjectId } = useApp();
  const [activeTab, setActiveTab] = useState<IntelTab>('overview');
  const [timePreset, setTimePreset] = useState<TimeRangePreset>('30d');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Data states
  const [overview, setOverview] = useState<IntelligenceOverviewData | null>(null);
  const [retrievalData, setRetrievalData] = useState<RetrievalAnalyticsData | null>(null);
  const [agentData, setAgentData] = useState<AgentPerformanceAnalyticsData | null>(null);
  const [routingData, setRoutingData] = useState<AdaptiveRoutingAnalyticsData | null>(null);
  const [collabData, setCollabData] = useState<CollaborationPerformanceAnalyticsData | null>(null);
  const [riskData, setRiskData] = useState<PredictiveRiskAnalyticsData | null>(null);
  const [workflowData, setWorkflowData] = useState<WorkflowPerformanceAnalyticsData | null>(null);
  const [securityData, setSecurityData] = useState<ToolSecurityAnalyticsData | null>(null);
  const [healthData, setHealthData] = useState<SystemHealthAnalyticsData | null>(null);
  const [metricDefs, setMetricDefs] = useState<PerformanceMetricDefinition[]>([]);

  // Inspect drawer state
  const [selectedMetric, setSelectedMetric] = useState<PerformanceMetricDefinition | null>(null);

  const loadData = useCallback(async () => {
    if (!activeProjectId || !window.mindmeshApi) return;
    setIsLoading(true);
    setErrorMessage(null);

    try {
      const filter = { preset: timePreset };
      const [
        ov,
        ret,
        ag,
        rt,
        col,
        rk,
        wf,
        sec,
        hlth,
        defs
      ] = await Promise.all([
        window.mindmeshApi.intelGetOverview(activeProjectId, filter),
        window.mindmeshApi.intelGetRetrievalAnalytics(activeProjectId, filter),
        window.mindmeshApi.intelGetAgentAnalytics(activeProjectId, filter),
        window.mindmeshApi.intelGetAdaptiveRoutingAnalytics(activeProjectId, filter),
        window.mindmeshApi.intelGetCollaborationAnalytics(activeProjectId, filter),
        window.mindmeshApi.intelGetPredictiveRiskAnalytics(activeProjectId, filter),
        window.mindmeshApi.intelGetWorkflowAnalytics(activeProjectId, filter),
        window.mindmeshApi.intelGetToolSecurityAnalytics(activeProjectId, filter),
        window.mindmeshApi.intelGetSystemHealth(activeProjectId),
        window.mindmeshApi.intelGetMetricDefinitions()
      ]);

      setOverview(ov);
      setRetrievalData(ret);
      setAgentData(ag);
      setRoutingData(rt);
      setCollabData(col);
      setRiskData(rk);
      setWorkflowData(wf);
      setSecurityData(sec);
      setHealthData(hlth);
      setMetricDefs(defs || []);
    } catch (err: any) {
      console.error('Failed to load intelligence metrics:', err.message);
      setErrorMessage(err.message || 'Failed to load intelligence metrics');
    } finally {
      setIsLoading(false);
    }
  }, [activeProjectId, timePreset]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleRunBenchmark = async () => {
    if (!activeProjectId || !window.mindmeshApi) return;
    setIsLoading(true);
    try {
      await window.mindmeshApi.intelRunRetrievalBenchmark({
        projectId: activeProjectId,
        datasetVersion: 'v1.0-benchmark'
      });
      await loadData();
    } catch (err: any) {
      alert(`Benchmark execution failed: ${err.message}`);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', width: '100%' }}>
      {/* Header & Controls */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        flexWrap: 'wrap',
        gap: '16px',
        borderBottom: '1px solid var(--border-subtle)',
        paddingBottom: '16px'
      }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <h2 style={{ fontSize: '20px', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Intelligence & Performance Center
            </h2>
            <span style={{
              fontSize: '11px',
              padding: '2px 8px',
              borderRadius: '12px',
              background: 'rgba(56, 189, 248, 0.15)',
              color: '#38bdf8',
              fontWeight: 600
            }}>
              Operational Monitoring & Verification
            </span>
          </div>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '4px 0 0 0' }}>
            Real-time telemetry, 5-tier evidence trust accounting, and grounded metrics for MindMesh.
          </p>
        </div>

        {/* Action Controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          {/* Time range preset selector */}
          <div style={{
            display: 'flex',
            background: 'var(--bg-app)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '6px',
            padding: '2px',
            gap: '2px'
          }}>
            {(['24h', '7d', '30d', 'all'] as TimeRangePreset[]).map(preset => (
              <button
                key={preset}
                onClick={() => setTimePreset(preset)}
                style={{
                  padding: '4px 10px',
                  fontSize: '12px',
                  fontWeight: timePreset === preset ? 600 : 500,
                  color: timePreset === preset ? '#f8fafc' : 'var(--text-muted)',
                  background: timePreset === preset ? 'var(--bg-card)' : 'transparent',
                  border: 'none',
                  borderRadius: '4px',
                  cursor: 'pointer'
                }}
              >
                {preset === '24h' ? '24h' : preset === '7d' ? '7d' : preset === '30d' ? '30d' : 'All'}
              </button>
            ))}
          </div>

          <button
            onClick={loadData}
            disabled={isLoading}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '6px',
              color: 'var(--text-main)',
              fontSize: '12px',
              cursor: isLoading ? 'not-allowed' : 'pointer'
            }}
          >
            <RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Trust & Anti-Inflation Warning Callout */}
      <div style={{
        padding: '12px 16px',
        background: 'rgba(59, 130, 246, 0.08)',
        border: '1px solid rgba(59, 130, 246, 0.25)',
        borderRadius: '8px',
        display: 'flex',
        alignItems: 'flex-start',
        gap: '12px'
      }}>
        <ShieldCheck size={20} color="#60a5fa" style={{ flexShrink: 0, marginTop: '2px' }} />
        <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
          <strong style={{ color: '#60a5fa' }}>Fundamental Measurement Standard: </strong>
          MindMesh distinguishes 5 evidence trust tiers (Assistant-Reported $\neq$ Application-Executed $\neq$ Test-Verified $\neq$ User-Approved $\neq$ Externally-Verified).
          Every displayed metric is traceable to actual SQLite records and never derived from unsubstantiated LLM self-evaluations.
        </div>
      </div>

      {/* Navigation Sub-Tabs */}
      <div style={{
        display: 'flex',
        borderBottom: '1px solid var(--border-subtle)',
        gap: '4px',
        overflowX: 'auto',
        paddingBottom: '2px'
      }}>
        {[
          { id: 'overview', label: 'Overview', icon: LayoutDashboard },
          { id: 'retrieval', label: 'Retrieval & Search', icon: Search },
          { id: 'agents', label: 'Agent Performance', icon: Bot },
          { id: 'routing', label: 'Adaptive Routing', icon: ArrowRightLeft },
          { id: 'collaboration', label: 'Collaboration', icon: Users },
          { id: 'predictive', label: 'Predictive Risks', icon: AlertTriangle },
          { id: 'workflows', label: 'Workflows & Steps', icon: GitBranch },
          { id: 'security', label: 'Security & Tools', icon: Shield },
          { id: 'system', label: 'System Health', icon: Activity },
          { id: 'definitions', label: 'Metric Definitions', icon: BookOpen }
        ].map(tab => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as IntelTab)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 14px',
                background: isActive ? 'var(--bg-card)' : 'transparent',
                border: 'none',
                borderBottom: isActive ? '2px solid #38bdf8' : '2px solid transparent',
                color: isActive ? '#f8fafc' : 'var(--text-muted)',
                fontWeight: isActive ? 600 : 500,
                fontSize: '13px',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                transition: 'all 0.15s ease'
              }}
            >
              <Icon size={14} style={{ color: isActive ? '#38bdf8' : 'currentColor' }} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {errorMessage && (
        <div style={{
          padding: '12px',
          background: 'rgba(239, 68, 68, 0.1)',
          border: '1px solid rgba(239, 68, 68, 0.3)',
          borderRadius: '6px',
          color: '#f87171',
          fontSize: '13px'
        }}>
          {errorMessage}
        </div>
      )}

      {/* Main Tab Content */}
      <div style={{ minHeight: '400px' }}>
        {/* TAB 1: OVERVIEW */}
        {activeTab === 'overview' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px' }}>
              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Active Projects</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px' }}>
                  {overview?.activeProjectsCount ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>Authoritative local projects</div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Active Workflows</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: '#38bdf8', marginTop: '4px' }}>
                  {overview?.activeWorkflowsCount ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>Currently executing workflows</div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Agent Runs (Total)</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px' }}>
                  {overview?.agentRunsCount ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#4ade80', marginTop: '4px' }}>
                  {overview?.completedRunsCount ?? 0} completed, {overview?.failedRunsCount ?? 0} failed
                </div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Active Project Risks</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: (overview?.activeRisksCount ?? 0) > 0 ? '#f87171' : '#4ade80', marginTop: '4px' }}>
                  {overview?.activeRisksCount ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                  {overview?.criticalRisksCount ?? 0} critical risks flagged
                </div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Pending Approvals & Reviews</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: '#fbbf24', marginTop: '4px' }}>
                  {overview?.pendingReviewsCount ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>Human gatekeepers required</div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Avg Retrieval Latency</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px' }}>
                  {overview?.avgRetrievalLatencyMs ?? 0} <span style={{ fontSize: '14px', fontWeight: 400 }}>ms</span>
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                  {overview?.retrievalActivityCount ?? 0} context requests
                </div>
              </div>
            </div>

            {/* Operational Status Summary */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 12px 0' }}>
                  Subsystem Health & Status
                </h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '13px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Scheduler Subsystem:</span>
                    <span style={{ color: overview?.schedulerHealth.isHealthy ? '#4ade80' : '#f87171', fontWeight: 600 }}>
                      {overview?.schedulerHealth.isHealthy ? 'Healthy (No Failing Jobs)' : `${overview?.schedulerHealth.failingJobsCount} Failing Jobs`}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Local Semantic Index:</span>
                    <span style={{ color: '#38bdf8', fontWeight: 600 }}>
                      {overview?.indexingStatus.indexedRecordsCount ?? 0} records indexed
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Unresolved Disagreements:</span>
                    <span style={{ color: (overview?.unresolvedDisagreementsCount ?? 0) > 0 ? '#fbbf24' : 'var(--text-main)', fontWeight: 600 }}>
                      {overview?.unresolvedDisagreementsCount ?? 0} open
                    </span>
                  </div>
                </div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 12px 0' }}>
                  Recent Application Errors ({overview?.recentErrorsCount ?? 0})
                </h3>
                {(!overview?.recentErrors || overview.recentErrors.length === 0) ? (
                  <div style={{ fontSize: '13px', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                    No system errors recorded in selected time window.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {overview.recentErrors.map(err => (
                      <div key={err.id} style={{ fontSize: '12px', background: 'rgba(239, 68, 68, 0.08)', padding: '8px 10px', borderRadius: '4px', border: '1px solid rgba(239, 68, 68, 0.2)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: '#f87171', fontWeight: 600 }}>
                          <span>[{err.source}]</span>
                          <span style={{ fontSize: '10px', color: '#64748b' }}>{new Date(err.timestamp).toLocaleTimeString()}</span>
                        </div>
                        <div style={{ color: 'var(--text-main)', marginTop: '2px' }}>{err.message}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: RETRIEVAL ANALYTICS */}
        {activeTab === 'retrieval' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Retrieval Queries</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px' }}>
                  {retrievalData?.requestCount ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>Context constructions</div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Avg Latency (P95)</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px' }}>
                  {retrievalData?.avgLatencyMs ?? 0} <span style={{ fontSize: '14px', fontWeight: 400 }}>({retrievalData?.p95LatencyMs ?? 0} ms)</span>
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>Duration per retrieval</div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Avg Context Size</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: '#38bdf8', marginTop: '4px' }}>
                  {retrievalData?.avgContextTokens ?? 0} <span style={{ fontSize: '14px', fontWeight: 400 }}>tokens</span>
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>Budget limit: 3000 tokens</div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Cross-Project Inclusions</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: '#a855f7', marginTop: '4px' }}>
                  {retrievalData?.crossProjectRetrievalCount ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>Approved shared patterns</div>
              </div>
            </div>

            {/* Benchmark Section */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                <div>
                  <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                    Ground-Truth Retrieval Benchmarks (Precision@K & Recall@K)
                  </h3>
                  <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '2px 0 0 0' }}>
                    Measured against labeled ground-truth relevance sets. Not derived from raw volume.
                  </p>
                </div>
                <button
                  onClick={handleRunBenchmark}
                  disabled={isLoading}
                  style={{
                    padding: '6px 12px',
                    background: '#38bdf8',
                    color: '#0b0f19',
                    fontWeight: 600,
                    fontSize: '12px',
                    border: 'none',
                    borderRadius: '6px',
                    cursor: isLoading ? 'not-allowed' : 'pointer'
                  }}
                >
                  Run Benchmark Evaluation
                </button>
              </div>

              {(!retrievalData?.benchmarkEvaluations || retrievalData.benchmarkEvaluations.length === 0) ? (
                <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
                  No benchmark evaluations recorded yet. Click &quot;Run Benchmark Evaluation&quot; to test ranking accuracy.
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' }}>
                  {retrievalData.benchmarkEvaluations.map(ev => (
                    <div key={ev.id} style={{ background: 'var(--bg-app)', border: '1px solid var(--border-subtle)', borderRadius: '6px', padding: '12px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: 600, color: 'var(--text-main)' }}>
                        <span>Dataset: {ev.datasetVersion}</span>
                        <span style={{ color: '#38bdf8' }}>K = {ev.kValue}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '8px', fontSize: '13px' }}>
                        <span style={{ color: 'var(--text-muted)' }}>Precision@{ev.kValue}:</span>
                        <strong style={{ color: '#4ade80' }}>{Math.round(ev.precisionAtK * 100)}%</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '4px', fontSize: '13px' }}>
                        <span style={{ color: 'var(--text-muted)' }}>Recall@{ev.kValue}:</span>
                        <strong style={{ color: '#38bdf8' }}>{Math.round(ev.recallAtK * 100)}%</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '4px', fontSize: '13px' }}>
                        <span style={{ color: 'var(--text-muted)' }}>NDCG@{ev.kValue}:</span>
                        <strong style={{ color: '#a855f7' }}>{Math.round(ev.ndcgAtK * 100)}%</strong>
                      </div>
                      <div style={{ fontSize: '11px', color: '#64748b', marginTop: '8px', fontStyle: 'italic' }}>
                        {ev.evaluationNotes}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Recent Query Logs */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
              <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 12px 0' }}>
                Recent Retrieval Queries & Token Accounting
              </h3>
              {(!retrievalData?.recentQueries || retrievalData.recentQueries.length === 0) ? (
                <div style={{ fontSize: '13px', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                  No retrieval query logs recorded for this project yet.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {retrievalData.recentQueries.map(q => (
                    <div key={q.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', background: 'var(--bg-app)', borderRadius: '6px', fontSize: '12px' }}>
                      <div>
                        <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>{q.queryTerms || 'Project Context Retrieval'}</div>
                        <div style={{ color: 'var(--text-muted)', fontSize: '11px', marginTop: '2px' }}>
                          Method: <code>{q.retrievalMethod}</code> | Included: {q.itemsIncludedCount} | Excluded: {q.itemsExcludedCount}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ color: '#38bdf8', fontWeight: 600 }}>{q.totalTokenEstimate} / {q.tokenBudget} tok</div>
                        <div style={{ color: '#64748b', fontSize: '11px' }}>{q.durationMs} ms</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: AGENT PERFORMANCE */}
        {activeTab === 'agents' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            {/* 5 Evidence Tiers */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
              <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 4px 0' }}>
                5-Tier Ground-Truth Evidence Accounting
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '0 0 16px 0' }}>
                Strictly separated completion levels. MindMesh never combines assistant claims with test-verified outcomes.
              </p>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                <div style={{ background: 'var(--bg-app)', border: '1px solid var(--border-subtle)', borderRadius: '6px', padding: '12px' }}>
                  <div style={{ fontSize: '11px', color: '#fbbf24', fontWeight: 600 }}>Tier 1: Assistant-Reported</div>
                  <div style={{ fontSize: '24px', fontWeight: 700, color: '#fbbf24', marginTop: '4px' }}>
                    {agentData?.evidenceBreakdown.claimed ?? 0}
                  </div>
                  <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>Unverified LLM statements</div>
                </div>

                <div style={{ background: 'var(--bg-app)', border: '1px solid var(--border-subtle)', borderRadius: '6px', padding: '12px' }}>
                  <div style={{ fontSize: '11px', color: '#60a5fa', fontWeight: 600 }}>Tier 2: App-Executed</div>
                  <div style={{ fontSize: '24px', fontWeight: 700, color: '#60a5fa', marginTop: '4px' }}>
                    {agentData?.evidenceBreakdown.applicationExecuted ?? 0}
                  </div>
                  <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>Tool operations logged</div>
                </div>

                <div style={{ background: 'var(--bg-app)', border: '1px solid rgba(74, 222, 128, 0.3)', borderRadius: '6px', padding: '12px' }}>
                  <div style={{ fontSize: '11px', color: '#4ade80', fontWeight: 600 }}>Tier 3: Test-Verified</div>
                  <div style={{ fontSize: '24px', fontWeight: 700, color: '#4ade80', marginTop: '4px' }}>
                    {agentData?.evidenceBreakdown.testVerified ?? 0}
                  </div>
                  <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>Exit code 0 test proof</div>
                </div>

                <div style={{ background: 'var(--bg-app)', border: '1px solid var(--border-subtle)', borderRadius: '6px', padding: '12px' }}>
                  <div style={{ fontSize: '11px', color: '#c084fc', fontWeight: 600 }}>Tier 4: User-Approved</div>
                  <div style={{ fontSize: '24px', fontWeight: 700, color: '#c084fc', marginTop: '4px' }}>
                    {agentData?.evidenceBreakdown.userApproved ?? 0}
                  </div>
                  <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>Explicit human sign-off</div>
                </div>

                <div style={{ background: 'var(--bg-app)', border: '1px solid var(--border-subtle)', borderRadius: '6px', padding: '12px' }}>
                  <div style={{ fontSize: '11px', color: '#38bdf8', fontWeight: 600 }}>Tier 5: Externally-Verified</div>
                  <div style={{ fontSize: '24px', fontWeight: 700, color: '#38bdf8', marginTop: '4px' }}>
                    {agentData?.evidenceBreakdown.externallyVerified ?? 0}
                  </div>
                  <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>External linter / build proof</div>
                </div>
              </div>

              {!agentData?.sampleSizeSufficient && (
                <div style={{ marginTop: '14px', fontSize: '12px', color: '#fbbf24', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <AlertTriangle size={14} />
                  <span>Insufficient sample size (N &lt; 3); verification rates should be treated as preliminary.</span>
                </div>
              )}
            </div>

            {/* Breakdown by Role */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
              <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 12px 0' }}>
                Agent Performance by Role Type
              </h3>
              {(!agentData?.byRole || Object.keys(agentData.byRole).length === 0) ? (
                <div style={{ fontSize: '13px', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                  No agent executions recorded yet.
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                  {Object.entries(agentData.byRole).map(([role, stats]) => (
                    <div key={role} style={{ background: 'var(--bg-app)', border: '1px solid var(--border-subtle)', borderRadius: '6px', padding: '12px' }}>
                      <div style={{ fontWeight: 600, fontSize: '13px', color: 'var(--text-main)', textTransform: 'capitalize' }}>
                        {role.replace('_', ' ')}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginTop: '6px' }}>
                        <span style={{ color: 'var(--text-muted)' }}>Executions:</span>
                        <strong style={{ color: 'var(--text-main)' }}>{stats.total}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginTop: '4px' }}>
                        <span style={{ color: 'var(--text-muted)' }}>Completed:</span>
                        <strong style={{ color: '#4ade80' }}>{stats.verified}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginTop: '4px' }}>
                        <span style={{ color: 'var(--text-muted)' }}>Failed:</span>
                        <strong style={{ color: stats.failed > 0 ? '#f87171' : 'var(--text-muted)' }}>{stats.failed}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginTop: '4px' }}>
                        <span style={{ color: 'var(--text-muted)' }}>Avg Duration:</span>
                        <span style={{ color: '#64748b' }}>{stats.avgDurationMs} ms</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: ADAPTIVE ROUTING */}
        {activeTab === 'routing' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Total Routing Events</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px' }}>
                  {routingData?.totalRoutingEvents ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>Specialist recommendations</div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Adaptive vs Baseline</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: '#38bdf8', marginTop: '4px' }}>
                  {routingData?.adaptiveUsageCount ?? 0} / {routingData?.baselineUsageCount ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>Adaptive / Cold-Start</div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>User Acceptance Rate</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: '#4ade80', marginTop: '4px' }}>
                  {routingData?.totalRoutingEvents ? Math.round((routingData.acceptedRecommendationsCount / routingData.totalRoutingEvents) * 100) : 0}%
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                  {routingData?.acceptedRecommendationsCount ?? 0} accepted, {routingData?.userOverridesCount ?? 0} overrides
                </div>
              </div>
            </div>

            {/* Improvement Evaluation */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
              <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 8px 0' }}>
                Empirical Evaluation: Adaptive Routing vs Deterministic Baseline
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '0 0 14px 0' }}>
                Compares the test-verified outcome rate of adaptively routed tasks against the static baseline.
              </p>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                <div style={{ background: 'var(--bg-app)', padding: '14px', borderRadius: '6px' }}>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Adaptive Verified Rate</div>
                  <div style={{ fontSize: '22px', fontWeight: 700, color: '#4ade80', marginTop: '4px' }}>
                    {Math.round((routingData?.adaptiveVsBaselineImprovement.adaptiveVerifiedRate ?? 0) * 100)}%
                  </div>
                </div>
                <div style={{ background: 'var(--bg-app)', padding: '14px', borderRadius: '6px' }}>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Deterministic Baseline Rate</div>
                  <div style={{ fontSize: '22px', fontWeight: 700, color: '#64748b', marginTop: '4px' }}>
                    {Math.round((routingData?.adaptiveVsBaselineImprovement.baselineVerifiedRate ?? 0) * 100)}%
                  </div>
                </div>
              </div>

              <div style={{ marginTop: '12px', fontSize: '12px', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                Note: {routingData?.adaptiveVsBaselineImprovement.notes}
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: COLLABORATION */}
        {activeTab === 'collaboration' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Collaboration Workflows</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px' }}>
                  {collabData?.totalWorkflows ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>5 supported archetypes</div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Findings Produced</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: '#38bdf8', marginTop: '4px' }}>
                  {collabData?.findingsProducedCount ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                  {collabData?.unsupportedClaimsCount ?? 0} unsupported claims caught
                </div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Disagreements & Disputes</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: (collabData?.unresolvedDisagreementsCount ?? 0) > 0 ? '#fbbf24' : 'var(--text-main)', marginTop: '4px' }}>
                  {collabData?.disagreementsDetectedCount ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                  {collabData?.disagreementsResolvedCount ?? 0} resolved, {collabData?.unresolvedDisagreementsCount ?? 0} open
                </div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Human Interventions</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: '#c084fc', marginTop: '4px' }}>
                  {collabData?.humanInterventionsCount ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>Escalated user resolutions</div>
              </div>
            </div>

            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
              <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 10px 0' }}>
                Disagreement & Review Invariants
              </h3>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', lineHeight: '1.6' }}>
                - Disagreements are <strong>not negative signals</strong>; they represent active peer review and adversarial defect detection.
                <br />
                - Agent consensus is <strong>never treated as proof of correctness</strong>.
                <br />
                - When debate rounds exceed limits ($R \ge 3$), disputes automatically escalate to human decision authority.
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: PREDICTIVE RISKS */}
        {activeTab === 'predictive' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Active Risks</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: (riskData?.activeRisksCount ?? 0) > 0 ? '#f87171' : '#4ade80', marginTop: '4px' }}>
                  {riskData?.activeRisksCount ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                  {riskData?.newlyDetectedCount ?? 0} detected in last 24h
                </div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Mitigations Proposed</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: '#fbbf24', marginTop: '4px' }}>
                  {riskData?.mitigationProposalsCount ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                  {riskData?.mitigationsAcceptedCount ?? 0} accepted by user
                </div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Resolved Risks</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: '#4ade80', marginTop: '4px' }}>
                  {riskData?.resolvedCount ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>Auto-reconciled & mitigated</div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Backtesting Precision</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: '#38bdf8', marginTop: '4px' }}>
                  {Math.round((riskData?.evaluationMetrics.precisionRate ?? 0) * 100)}%
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                  Sample size: N = {riskData?.evaluationMetrics.sampleSize ?? 0}
                </div>
              </div>
            </div>

            {/* Risk Category Breakdown */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
              <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 12px 0' }}>
                Risks by Grounded Category
              </h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
                {Object.entries(riskData?.byCategory || {}).map(([cat, count]) => (
                  <div key={cat} style={{ background: 'var(--bg-app)', padding: '10px 14px', borderRadius: '6px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '12px', color: 'var(--text-muted)', textTransform: 'capitalize' }}>
                      {cat.replace('_', ' ')}
                    </span>
                    <strong style={{ fontSize: '14px', color: count > 0 ? '#fbbf24' : 'var(--text-main)' }}>{count}</strong>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 7: WORKFLOWS */}
        {activeTab === 'workflows' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Workflow Executions</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px' }}>
                  {workflowData?.totalExecutions ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>Total initiated runs</div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Completion Rate</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: '#4ade80', marginTop: '4px' }}>
                  {Math.round((workflowData?.completionRate ?? 0) * 100)}%
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                  Failure rate: {Math.round((workflowData?.failureRate ?? 0) * 100)}%
                </div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Avg Duration (P90)</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px' }}>
                  {workflowData?.avgDurationMs ?? 0} <span style={{ fontSize: '14px', fontWeight: 400 }}>({workflowData?.p90DurationMs ?? 0} ms)</span>
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>Execution duration</div>
              </div>
            </div>

            {/* Bottleneck Steps */}
            <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
              <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 10px 0' }}>
                Bottleneck Steps & Failure Points
              </h3>
              {(!workflowData?.bottleneckSteps || workflowData.bottleneckSteps.length === 0) ? (
                <div style={{ fontSize: '13px', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                  No step bottlenecks recorded in current execution history.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {workflowData.bottleneckSteps.map((st, i) => (
                    <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', background: 'var(--bg-app)', borderRadius: '6px', fontSize: '12px' }}>
                      <span style={{ fontWeight: 600, color: 'var(--text-main)' }}>{st.stepTitle}</span>
                      <div style={{ display: 'flex', gap: '16px' }}>
                        <span style={{ color: 'var(--text-muted)' }}>Avg: {st.avgDurationMs} ms</span>
                        <span style={{ color: st.failureCount > 0 ? '#f87171' : '#4ade80' }}>
                          {st.failureCount} failures
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 8: SECURITY & TOOLS */}
        {activeTab === 'security' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Tool Invocations</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px' }}>
                  {securityData?.totalInvocations ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#4ade80', marginTop: '4px' }}>
                  {securityData?.successfulInvocations ?? 0} successful
                </div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Permission Denials</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: (securityData?.permissionDenialsCount ?? 0) > 0 ? '#f87171' : '#4ade80', marginTop: '4px' }}>
                  {securityData?.permissionDenialsCount ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>Unauthorized tool calls blocked</div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Approval Requests</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: '#fbbf24', marginTop: '4px' }}>
                  {securityData?.approvalRequests.pending ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                  {securityData?.approvalRequests.approved ?? 0} approved, {securityData?.approvalRequests.rejected ?? 0} rejected
                </div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>File & Git Changes</div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px' }}>
                  {(securityData?.fileOperationsCount ?? 0) + (securityData?.gitOperationsCount ?? 0)}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                  {securityData?.fileOperationsCount ?? 0} file diffs, {securityData?.gitOperationsCount ?? 0} git commits
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 9: SYSTEM HEALTH */}
        {activeTab === 'system' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px' }}>
              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Database size={16} color="#38bdf8" />
                  <h4 style={{ margin: 0, fontSize: '14px', color: 'var(--text-main)' }}>SQLite Database</h4>
                </div>
                <div style={{ marginTop: '12px', fontSize: '13px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Connection:</span>
                    <strong style={{ color: '#4ade80' }}>Connected</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Applied Migrations:</span>
                    <strong style={{ color: 'var(--text-main)' }}>{healthData?.database.appliedMigrationsCount ?? 0}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Storage Location:</span>
                    <span style={{ color: '#64748b', fontSize: '11px' }}>Local SQLite WASM</span>
                  </div>
                </div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Clock size={16} color="#fbbf24" />
                  <h4 style={{ margin: 0, fontSize: '14px', color: 'var(--text-main)' }}>Background Scheduler</h4>
                </div>
                <div style={{ marginTop: '12px', fontSize: '13px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Active Jobs:</span>
                    <strong style={{ color: 'var(--text-main)' }}>{healthData?.scheduler.activeJobsCount ?? 0}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Healthy Jobs:</span>
                    <strong style={{ color: '#4ade80' }}>{healthData?.scheduler.healthyJobsCount ?? 0}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Consecutive Failures:</span>
                    <strong style={{ color: (healthData?.scheduler.consecutiveFailuresCount ?? 0) > 0 ? '#f87171' : 'var(--text-main)' }}>
                      {healthData?.scheduler.consecutiveFailuresCount ?? 0}
                    </strong>
                  </div>
                </div>
              </div>

              <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <BookOpen size={16} color="#a855f7" />
                  <h4 style={{ margin: 0, fontSize: '14px', color: 'var(--text-main)' }}>Living Documentation</h4>
                </div>
                <div style={{ marginTop: '12px', fontSize: '13px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Sync Status:</span>
                    <strong style={{ color: healthData?.documentationSync.isSynced ? '#4ade80' : '#fbbf24' }}>
                      {healthData?.documentationSync.isSynced ? 'Synchronized' : 'Revisions Pending'}
                    </strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Published Version:</span>
                    <strong style={{ color: 'var(--text-main)' }}>v{healthData?.documentationSync.currentVersion ?? 1}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Queue Depth:</span>
                    <strong style={{ color: 'var(--text-main)' }}>{healthData?.documentationSync.queueDepth ?? 0}</strong>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 10: METRIC DEFINITIONS & TRUST */}
        {activeTab === 'definitions' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div>
              <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 4px 0' }}>
                Authoritative Metric Definitions & Trust Catalog
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: 0 }}>
                Every metric in MindMesh is formally cataloged with calculation method, data source, and known limitations.
              </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '12px' }}>
              {metricDefs.map(def => (
                <div
                  key={def.id}
                  onClick={() => setSelectedMetric(def)}
                  style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '8px',
                    padding: '14px',
                    cursor: 'pointer',
                    transition: 'border-color 0.15s ease'
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#38bdf8'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'var(--border-subtle)'; }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <h4 style={{ margin: 0, fontSize: '13px', fontWeight: 600, color: 'var(--text-main)' }}>
                      {def.name}
                    </h4>
                    <span style={{
                      fontSize: '10px',
                      padding: '2px 6px',
                      borderRadius: '4px',
                      background: def.trustTier === 'test_verified' ? 'rgba(74, 222, 128, 0.15)' : 'rgba(56, 189, 248, 0.15)',
                      color: def.trustTier === 'test_verified' ? '#4ade80' : '#38bdf8',
                      fontWeight: 600
                    }}>
                      {def.trustTier}
                    </span>
                  </div>
                  <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '6px 0 10px 0' }}>
                    {def.description}
                  </p>
                  <div style={{ fontSize: '11px', color: '#64748b' }}>
                    Source: <code>{def.dataSource}</code>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Metric Detail Drawer / Modal */}
      {selectedMetric && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0,0,0,0.6)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 1000,
          padding: '20px'
        }}>
          <div style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '10px',
            maxWidth: '600px',
            width: '100%',
            padding: '24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
            maxHeight: '90vh',
            overflowY: 'auto'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: '16px', color: 'var(--text-main)' }}>
                {selectedMetric.name}
              </h3>
              <button
                onClick={() => setSelectedMetric(null)}
                style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ fontSize: '13px', color: 'var(--text-main)' }}>
              {selectedMetric.description}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12px' }}>
              <div>
                <strong style={{ color: 'var(--text-muted)' }}>Calculation Method: </strong>
                <code>{selectedMetric.calculationMethod}</code>
              </div>
              <div>
                <strong style={{ color: 'var(--text-muted)' }}>Data Source: </strong>
                <code>{selectedMetric.dataSource}</code>
              </div>
              <div>
                <strong style={{ color: 'var(--text-muted)' }}>Trust Classification: </strong>
                <span style={{ color: '#4ade80', fontWeight: 600 }}>{selectedMetric.trustTier}</span>
              </div>
              <div>
                <strong style={{ color: 'var(--text-muted)' }}>Exclusion Rules: </strong>
                <span>{selectedMetric.exclusionRules || 'None'}</span>
              </div>
              <div>
                <strong style={{ color: 'var(--text-muted)' }}>Known Limitations: </strong>
                <span style={{ color: '#fbbf24' }}>{selectedMetric.knownLimitations || 'None'}</span>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '12px' }}>
              <button
                onClick={() => setSelectedMetric(null)}
                style={{
                  padding: '6px 14px',
                  background: 'var(--bg-app)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '6px',
                  color: 'var(--text-main)',
                  cursor: 'pointer'
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
