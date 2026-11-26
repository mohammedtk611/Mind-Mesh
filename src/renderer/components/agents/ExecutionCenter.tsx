import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../state/AppContext';
import {
  Agent,
  AgentExecution,
  AgentExecutionStep,
  ApprovalRequest,
  ToolInvocationRecord
} from '../../../shared/types';
import {
  Play,
  Pause,
  StopCircle,
  XCircle,
  CheckCircle2,
  ShieldAlert,
  AlertTriangle,
  Bot,
  Terminal,
  ArrowRight
} from 'lucide-react';

export const ExecutionCenter: React.FC = () => {
  const { activeProjectId } = useApp();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [executions, setExecutions] = useState<AgentExecution[]>([]);
  const [selectedExecutionId, setSelectedExecutionId] = useState<string | null>(null);
  const [executionDetails, setExecutionDetails] = useState<{
    execution: AgentExecution;
    steps: AgentExecutionStep[];
    toolInvocations: ToolInvocationRecord[];
    approvals: ApprovalRequest[];
  } | null>(null);

  // Global Controls State
  const [isGlobalPaused, setIsGlobalPaused] = useState(false);
  const [isExecutingStep, setIsExecutingStep] = useState(false);

  // Quick Launch Form State
  const [showLaunchModal, setShowLaunchModal] = useState(false);
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [objective, setObjective] = useState('');

  const loadData = useCallback(async () => {
    if (!activeProjectId || !window.mindmeshApi) return;
    try {
      const [agentsList, execsList, globalStatus] = await Promise.all([
        window.mindmeshApi.getAgents(activeProjectId),
        window.mindmeshApi.getAgentExecutions(activeProjectId),
        window.mindmeshApi.getGlobalExecutionStatus()
      ]);
      setAgents(agentsList);
      setExecutions(execsList);
      setIsGlobalPaused(globalStatus.isPaused);

      if (execsList.length > 0 && !selectedExecutionId) {
        setSelectedExecutionId(execsList[0].id);
      }
    } catch (err: any) {
      console.error('Failed to load execution data:', err.message);
    }
  }, [activeProjectId, selectedExecutionId]);

  const loadDetails = useCallback(async (id: string) => {
    if (!window.mindmeshApi) return;
    try {
      const details = await window.mindmeshApi.getAgentExecutionDetails(id);
      setExecutionDetails(details);
    } catch (err: any) {
      console.error('Failed to load execution details:', err.message);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (selectedExecutionId) {
      loadDetails(selectedExecutionId);
    } else {
      setExecutionDetails(null);
    }
  }, [selectedExecutionId, loadDetails]);

  // Global Controls Handlers
  const handleToggleGlobalPause = async () => {
    if (!window.mindmeshApi) return;
    if (isGlobalPaused) {
      await window.mindmeshApi.resumeAllAgentExecutions();
      setIsGlobalPaused(false);
    } else {
      await window.mindmeshApi.pauseAllAgentExecutions();
      setIsGlobalPaused(true);
    }
    await loadData();
  };

  const handleEmergencyStop = async () => {
    if (!confirm('EMERGENCY ACTION: Stop all active agent executions and pause execution engine?')) return;
    if (!window.mindmeshApi) return;
    await window.mindmeshApi.emergencyStopAllExecutions();
    setIsGlobalPaused(true);
    await loadData();
    if (selectedExecutionId) await loadDetails(selectedExecutionId);
  };

  // Execution Step Progression
  const handleExecuteNextStep = async (executionId: string) => {
    if (!window.mindmeshApi) return;
    setIsExecutingStep(true);
    try {
      await window.mindmeshApi.executeNextStep(executionId);
      await loadData();
      await loadDetails(executionId);
    } catch (err: any) {
      alert(`Step execution failed: ${err.message}`);
    } finally {
      setIsExecutingStep(false);
    }
  };

  const handlePauseExecution = async (executionId: string) => {
    if (!window.mindmeshApi) return;
    await window.mindmeshApi.pauseAgentExecution(executionId);
    await loadData();
    await loadDetails(executionId);
  };

  const handleResumeExecution = async (executionId: string) => {
    if (!window.mindmeshApi) return;
    await window.mindmeshApi.resumeAgentExecution(executionId);
    await loadData();
    await loadDetails(executionId);
  };

  const handleCancelExecution = async (executionId: string) => {
    if (!confirm('Cancel this execution?')) return;
    if (!window.mindmeshApi) return;
    await window.mindmeshApi.cancelAgentExecution(executionId, 'User requested cancellation');
    await loadData();
    await loadDetails(executionId);
  };

  // Approval Gate Decision
  const handleDecideApproval = async (approvalId: string, decision: 'approved' | 'rejected') => {
    if (!window.mindmeshApi) return;
    try {
      await window.mindmeshApi.decideApproval({
        approvalId,
        decision,
        notes: `User ${decision} via Execution Center approval gate.`
      });
      await loadData();
      if (selectedExecutionId) await loadDetails(selectedExecutionId);
    } catch (err: any) {
      alert(`Failed to record approval: ${err.message}`);
    }
  };

  // Start Execution
  const handleStartExecution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProjectId || !selectedAgentId || !objective.trim() || !window.mindmeshApi) return;

    try {
      const exec = await window.mindmeshApi.startAgentExecution({
        projectId: activeProjectId,
        agentId: selectedAgentId,
        objective: objective.trim()
      });
      setShowLaunchModal(false);
      setObjective('');
      setSelectedExecutionId(exec.id);
      await loadData();
      await loadDetails(exec.id);
    } catch (err: any) {
      alert(`Failed to start execution: ${err.message}`);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Global Safety & Emergency Control Bar */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '12px 18px',
        background: isGlobalPaused ? 'rgba(239, 68, 68, 0.1)' : 'rgba(59, 130, 246, 0.08)',
        border: `1px solid ${isGlobalPaused ? 'rgba(239, 68, 68, 0.3)' : 'rgba(59, 130, 246, 0.2)'}`,
        borderRadius: '8px'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          {isGlobalPaused ? (
            <ShieldAlert size={20} color="#f87171" />
          ) : (
            <CheckCircle2 size={20} color="#60a5fa" />
          )}
          <div>
            <div style={{ fontWeight: 600, fontSize: '13px', color: 'var(--text-main)' }}>
              Execution Engine Status: {isGlobalPaused ? <span style={{ color: '#f87171' }}>PAUSED (All Agent Operations Halted)</span> : <span style={{ color: '#4ade80' }}>READY & ACTIVE</span>}
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              Total Executions: {executions.length} • Running: {executions.filter(e => e.status === 'running').length}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px' }}>
          <button
            onClick={handleToggleGlobalPause}
            className="btn btn-secondary"
            style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '6px 12px' }}
          >
            {isGlobalPaused ? <Play size={14} /> : <Pause size={14} />}
            {isGlobalPaused ? 'Resume Engine' : 'Pause All Agents'}
          </button>

          <button
            onClick={handleEmergencyStop}
            className="btn"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '12px',
              padding: '6px 12px',
              background: '#ef4444',
              color: '#fff',
              border: 'none',
              borderRadius: '6px',
              cursor: 'pointer',
              fontWeight: 600
            }}
          >
            <StopCircle size={14} /> EMERGENCY STOP
          </button>

          <button
            onClick={() => setShowLaunchModal(true)}
            className="btn btn-primary"
            style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '6px 14px' }}
          >
            <Play size={14} /> Launch Task
          </button>
        </div>
      </div>

      {/* Main Workspace Split: Executions List & Detail Inspector */}
      <div style={{ display: 'grid', gridTemplateColumns: '360px 1fr', gap: '20px', minHeight: '500px' }}>
        {/* Left Column: Executions List */}
        <div style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '8px',
          padding: '16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          overflowY: 'auto',
          maxHeight: '680px'
        }}>
          <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 6px 0' }}>
            Task Executions ({executions.length})
          </h3>

          {executions.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '30px 10px', color: 'var(--text-muted)', fontSize: '13px' }}>
              No executions yet. Click "Launch Task" to run an approved agent plan.
            </div>
          ) : (
            executions.map(exec => {
              const isSelected = exec.id === selectedExecutionId;
              let statusBg = 'rgba(255, 255, 255, 0.05)';
              let statusColor = 'var(--text-muted)';
              if (exec.status === 'running') { statusBg = 'rgba(59, 130, 246, 0.15)'; statusColor = '#60a5fa'; }
              if (exec.status === 'completed') { statusBg = 'rgba(34, 197, 94, 0.15)'; statusColor = '#4ade80'; }
              if (exec.status === 'failed' || exec.status === 'cancelled') { statusBg = 'rgba(239, 68, 68, 0.15)'; statusColor = '#f87171'; }
              if (exec.status === 'waiting_for_user') { statusBg = 'rgba(245, 158, 11, 0.15)'; statusColor = '#fbbf24'; }

              return (
                <div
                  key={exec.id}
                  onClick={() => setSelectedExecutionId(exec.id)}
                  style={{
                    padding: '12px',
                    borderRadius: '6px',
                    border: `1px solid ${isSelected ? 'var(--accent-blue)' : 'var(--border-subtle)'}`,
                    background: isSelected ? 'rgba(59, 130, 246, 0.08)' : 'var(--bg-app)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Bot size={14} style={{ color: 'var(--accent-blue)' }} />
                      <span style={{ fontWeight: 600, fontSize: '13px', color: 'var(--text-main)' }}>
                        {exec.agentName || 'Agent'}
                      </span>
                    </div>
                    <span style={{
                      fontSize: '11px',
                      padding: '2px 6px',
                      borderRadius: '4px',
                      background: statusBg,
                      color: statusColor,
                      fontWeight: 500
                    }}>
                      {exec.status}
                    </span>
                  </div>

                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {exec.plan?.objective || 'Task execution'}
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                    <span>Step: {exec.currentStepIndex} / {exec.maxSteps}</span>
                    <span>{new Date(exec.createdAt).toLocaleTimeString()}</span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Right Column: Execution Inspector */}
        <div style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '8px',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '18px',
          overflowY: 'auto',
          maxHeight: '680px'
        }}>
          {!executionDetails ? (
            <div style={{ textAlign: 'center', padding: '60px', color: 'var(--text-muted)' }}>
              Select an execution from the left pane to inspect step progression, tool calls, and approval gates.
            </div>
          ) : (
            <>
              {/* Top Execution Summary & Controls */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '16px' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <h2 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                      {executionDetails.execution.plan?.objective || 'Execution Inspection'}
                    </h2>
                    <span style={{
                      fontSize: '11px',
                      padding: '2px 8px',
                      borderRadius: '4px',
                      background: 'rgba(59, 130, 246, 0.15)',
                      color: '#60a5fa',
                      fontWeight: 500
                    }}>
                      {executionDetails.execution.status}
                    </span>
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                    Agent: <strong>{executionDetails.execution.agentName}</strong> • Execution ID: <code>{executionDetails.execution.id}</code>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '8px' }}>
                  {executionDetails.execution.status === 'running' && (
                    <>
                      <button
                        onClick={() => handleExecuteNextStep(executionDetails.execution.id)}
                        disabled={isExecutingStep}
                        className="btn btn-primary"
                        style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '6px 12px' }}
                      >
                        <ArrowRight size={14} /> {isExecutingStep ? 'Executing...' : 'Execute Step'}
                      </button>
                      <button
                        onClick={() => handlePauseExecution(executionDetails.execution.id)}
                        className="btn btn-secondary"
                        style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '6px 12px' }}
                      >
                        <Pause size={14} /> Pause
                      </button>
                    </>
                  )}

                  {executionDetails.execution.status === 'paused' && (
                    <button
                      onClick={() => handleResumeExecution(executionDetails.execution.id)}
                      className="btn btn-primary"
                      style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '6px 12px' }}
                    >
                      <Play size={14} /> Resume
                    </button>
                  )}

                  {executionDetails.execution.status !== 'completed' && executionDetails.execution.status !== 'cancelled' && (
                    <button
                      onClick={() => handleCancelExecution(executionDetails.execution.id)}
                      className="btn btn-secondary"
                      style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '6px 12px' }}
                    >
                      <XCircle size={14} /> Cancel
                    </button>
                  )}
                </div>
              </div>

              {/* Pending Human Approval Gates */}
              {executionDetails.approvals.filter(a => a.status === 'pending').length > 0 && (
                <div style={{
                  padding: '14px',
                  background: 'rgba(245, 158, 11, 0.1)',
                  border: '1px solid rgba(245, 158, 11, 0.3)',
                  borderRadius: '6px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#fbbf24', fontWeight: 600, fontSize: '13px' }}>
                    <AlertTriangle size={16} /> Human Approval Required
                  </div>
                  {executionDetails.approvals.filter(a => a.status === 'pending').map(appr => (
                    <div key={appr.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--bg-app)', padding: '10px', borderRadius: '6px' }}>
                      <div style={{ fontSize: '12px', color: 'var(--text-main)' }}>
                        <strong>{appr.requestType}</strong>: {appr.description}
                      </div>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                          onClick={() => handleDecideApproval(appr.id, 'approved')}
                          style={{ padding: '4px 10px', background: '#22c55e', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '11px', fontWeight: 600 }}
                        >
                          Approve Action
                        </button>
                        <button
                          onClick={() => handleDecideApproval(appr.id, 'rejected')}
                          style={{ padding: '4px 10px', background: '#ef4444', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '11px', fontWeight: 600 }}
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Steps Progression Pipeline */}
              <div>
                <h4 style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-muted)', margin: '0 0 10px 0' }}>
                  Execution Step Pipeline
                </h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {executionDetails.steps.map(step => (
                    <div
                      key={step.id}
                      style={{
                        padding: '12px',
                        background: 'var(--bg-app)',
                        border: '1px solid var(--border-subtle)',
                        borderRadius: '6px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontWeight: 600, fontSize: '13px', color: 'var(--text-main)' }}>
                          Step {step.stepIndex + 1}: {step.title}
                        </span>
                        <span style={{
                          fontSize: '11px',
                          padding: '2px 6px',
                          borderRadius: '4px',
                          background: step.status === 'completed' ? 'rgba(34, 197, 94, 0.15)' : 'rgba(255, 255, 255, 0.05)',
                          color: step.status === 'completed' ? '#4ade80' : 'var(--text-muted)'
                        }}>
                          {step.status}
                        </span>
                      </div>

                      <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                        {step.description}
                      </div>

                      {step.toolId && (
                        <div style={{ fontSize: '11px', color: 'var(--accent-blue)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <Terminal size={12} /> Tool: <code>{step.toolId}</code>
                        </div>
                      )}

                      {step.toolOutput && (
                        <div style={{
                          fontSize: '11px',
                          background: 'rgba(0, 0, 0, 0.3)',
                          padding: '6px 8px',
                          borderRadius: '4px',
                          color: '#e2e8f0',
                          fontFamily: 'monospace',
                          maxHeight: '80px',
                          overflowY: 'auto'
                        }}>
                          {step.toolOutput}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Tool Invocations Audit Log */}
              {executionDetails.toolInvocations.length > 0 && (
                <div>
                  <h4 style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-muted)', margin: '0 0 10px 0' }}>
                    Tool Invocations & Verification Evidence ({executionDetails.toolInvocations.length})
                  </h4>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {executionDetails.toolInvocations.map(inv => (
                      <div
                        key={inv.id}
                        style={{
                          padding: '8px 10px',
                          background: 'rgba(0, 0, 0, 0.2)',
                          border: '1px solid var(--border-subtle)',
                          borderRadius: '4px',
                          fontSize: '11px',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <Terminal size={12} color="#60a5fa" />
                          <strong style={{ color: 'var(--text-main)' }}>{inv.toolId}</strong>
                          <span style={{ color: 'var(--text-muted)' }}>({inv.durationMs}ms)</span>
                        </div>
                        <span style={{
                          color: inv.status === 'completed' ? '#4ade80' : '#f87171',
                          fontWeight: 500
                        }}>
                          {inv.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Launch Task Modal */}
      {showLaunchModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0, 0, 0, 0.7)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 999
        }}>
          <div style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '10px',
            width: '500px',
            padding: '24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px'
          }}>
            <h3 style={{ margin: 0, fontSize: '16px', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Play size={18} style={{ color: 'var(--accent-blue)' }} /> Launch Bounded Task Execution
            </h3>

            <form onSubmit={handleStartExecution} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px' }}>
                  Select Authorized Agent *
                </label>
                <select
                  required
                  value={selectedAgentId}
                  onChange={e => setSelectedAgentId(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    background: 'var(--bg-app)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '6px',
                    color: 'var(--text-main)',
                    fontSize: '13px'
                  }}
                >
                  <option value="">-- Choose an Agent --</option>
                  {agents.filter(a => a.enabled).map(a => (
                    <option key={a.id} value={a.id}>{a.name} ({a.roleType} - Level {a.permissionLevel})</option>
                  ))}
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px' }}>
                  Task Objective *
                </label>
                <textarea
                  required
                  rows={4}
                  placeholder="e.g. Inspect documentation and project facts, verify task dependencies, and compile a verified report."
                  value={objective}
                  onChange={e => setObjective(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    background: 'var(--bg-app)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '6px',
                    color: 'var(--text-main)',
                    fontSize: '13px',
                    resize: 'vertical'
                  }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => setShowLaunchModal(false)}
                  className="btn btn-secondary"
                  style={{ padding: '8px 16px' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ padding: '8px 16px' }}
                >
                  Start Execution
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
