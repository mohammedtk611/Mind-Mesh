import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../state/AppContext';
import { ProjectPerformanceDashboard } from '../../../shared/types';
import {
  BarChart3,
  CheckCircle2,
  ShieldCheck,
  XCircle
} from 'lucide-react';

export const EvaluationDashboard: React.FC = () => {
  const { activeProjectId } = useApp();
  const [dashboard, setDashboard] = useState<ProjectPerformanceDashboard | null>(null);

  const loadDashboard = useCallback(async () => {
    if (!activeProjectId || !window.mindmeshApi) return;
    try {
      const data = await window.mindmeshApi.getProjectPerformanceDashboard(activeProjectId);
      setDashboard(data);
    } catch (err: any) {
      console.error('Failed to load performance dashboard:', err.message);
    }
  }, [activeProjectId]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header */}
      <div>
        <h2 style={{ fontSize: '18px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 4px 0' }}>
          Workflow Evaluation & Verification Dashboard
        </h2>
        <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: 0 }}>
          Rigorous quality measurement distinguishing LLM-reported claims from application-executed and test-verified results.
        </p>
      </div>

      {/* Principle Callout */}
      <div style={{
        padding: '14px 18px',
        background: 'rgba(59, 130, 246, 0.08)',
        border: '1px solid rgba(59, 130, 246, 0.25)',
        borderRadius: '8px',
        display: 'flex',
        alignItems: 'flex-start',
        gap: '12px'
      }}>
        <ShieldCheck size={20} color="#60a5fa" style={{ flexShrink: 0, marginTop: '2px' }} />
        <div>
          <div style={{ fontWeight: 600, fontSize: '13px', color: '#60a5fa' }}>
            Truthfulness & Anti-Inflation Principle
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
            MindMesh never inflates completion rates by counting unverified assistant statements as completed tasks.
            A task is only marked <strong>Test-Verified</strong> when the test suite has actually executed and returned exit code 0.
          </div>
        </div>
      </div>

      {/* KPI Cards Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Total Executions</div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px' }}>
            {dashboard?.totalExecutions ?? 0}
          </div>
        </div>

        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Claimed by LLM</div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: '#fbbf24', marginTop: '4px' }}>
            {dashboard?.claimedCompletions ?? 0}
          </div>
        </div>

        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>App Executed</div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: '#60a5fa', marginTop: '4px' }}>
            {dashboard?.applicationExecutedCompletions ?? 0}
          </div>
        </div>

        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Test Verified</div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: '#4ade80', marginTop: '4px' }}>
            {dashboard?.testVerifiedCompletions ?? 0}
          </div>
        </div>

        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Overall Verification Rate</div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: '#4ade80', marginTop: '4px' }}>
            {Math.round((dashboard?.overallVerifiedRate ?? 0) * 100)}%
          </div>
        </div>

        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '16px' }}>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Tool Failure Rate</div>
          <div style={{ fontSize: '26px', fontWeight: 700, color: (dashboard?.toolFailureRate ?? 0) > 0 ? '#f87171' : '#4ade80', marginTop: '4px' }}>
            {Math.round((dashboard?.toolFailureRate ?? 0) * 100)}%
          </div>
        </div>
      </div>

      {/* Recent Evaluations Table */}
      <div style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-subtle)',
        borderRadius: '8px',
        padding: '18px',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px'
      }}>
        <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-main)', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
          <BarChart3 size={18} style={{ color: 'var(--accent-blue)' }} /> Recent Workflow Evaluations & Verification Audits
        </h3>

        {(!dashboard || dashboard.recentEvaluations.length === 0) ? (
          <div style={{ padding: '30px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
            No evaluation records yet. Run agent tasks and automated tests to collect verification metrics.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', textAlign: 'left' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}>
                  <th style={{ padding: '10px 12px' }}>Evaluation ID</th>
                  <th style={{ padding: '10px 12px' }}>Completion Type</th>
                  <th style={{ padding: '10px 12px' }}>Verified Status</th>
                  <th style={{ padding: '10px 12px' }}>Steps</th>
                  <th style={{ padding: '10px 12px' }}>Duration</th>
                  <th style={{ padding: '10px 12px' }}>Evaluated At</th>
                </tr>
              </thead>
              <tbody>
                {dashboard.recentEvaluations.map(ev => (
                  <tr key={ev.id} style={{ borderBottom: '1px solid rgba(255, 255, 255, 0.03)' }}>
                    <td style={{ padding: '10px 12px', fontFamily: 'monospace', color: 'var(--accent-blue)' }}>{ev.id}</td>
                    <td style={{ padding: '10px 12px' }}>
                      <span style={{
                        padding: '2px 6px',
                        borderRadius: '4px',
                        background: 'rgba(255, 255, 255, 0.05)',
                        color: 'var(--text-main)',
                        fontWeight: 500
                      }}>
                        {ev.completionType}
                      </span>
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <span style={{
                        color: ev.isVerified ? '#4ade80' : '#f87171',
                        fontWeight: 600,
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px'
                      }}>
                        {ev.isVerified ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                        {ev.isVerified ? 'Verified' : 'Unverified'}
                      </span>
                    </td>
                    <td style={{ padding: '10px 12px', color: 'var(--text-main)' }}>{ev.stepsTaken}</td>
                    <td style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>{ev.durationMs}ms</td>
                    <td style={{ padding: '10px 12px', color: 'var(--text-muted)' }}>
                      {new Date(ev.evaluatedAt).toLocaleTimeString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
