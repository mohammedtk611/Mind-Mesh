import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../state/AppContext';
import {
  Agent,
  AgentRoleType,
  PermissionLevel,
  ProviderId
} from '../../../shared/types';
import { PROVIDER_LIST } from '../../../shared/constants';
import {
  Bot,
  Plus,
  Shield,
  Trash2,
  CheckCircle2,
  XCircle
} from 'lucide-react';

export const AgentManager: React.FC = () => {
  const { activeProjectId } = useApp();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);

  // Form State
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [roleType, setRoleType] = useState<AgentRoleType>('research');
  const [assignedProvider, setAssignedProvider] = useState<ProviderId>('chatgpt');
  const [roleInstructions, setRoleInstructions] = useState('');
  const [permissionLevel, setPermissionLevel] = useState<PermissionLevel>(1);
  const [maxExecutionSteps, setMaxExecutionSteps] = useState(10);
  const [timeoutSeconds, setTimeoutSeconds] = useState(180);
  const [selectedTools, setSelectedTools] = useState<string[]>(['fs_read_file', 'fs_search_files', 'db_query_tasks', 'db_query_decisions']);

  const loadAgents = useCallback(async () => {
    if (!activeProjectId || !window.mindmeshApi) return;
    setIsLoading(true);
    try {
      const data = await window.mindmeshApi.getAgents(activeProjectId);
      setAgents(data);
    } catch (err: any) {
      console.error('Failed to load agents:', err.message);
    } finally {
      setIsLoading(false);
    }
  }, [activeProjectId]);

  useEffect(() => {
    loadAgents();
  }, [loadAgents]);

  const handleCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !activeProjectId || !window.mindmeshApi) return;

    try {
      await window.mindmeshApi.createAgent({
        projectId: activeProjectId,
        name: name.trim(),
        description: description.trim(),
        roleType,
        assignedProvider,
        roleInstructions: roleInstructions.trim() || `You are an automated ${roleType} agent. Adhere strictly to configured tool permissions and project boundaries.`,
        permissionLevel,
        allowedTools: selectedTools,
        maxExecutionSteps,
        timeoutSeconds
      });

      setShowCreateModal(false);
      resetForm();
      await loadAgents();
    } catch (err: any) {
      alert(`Failed to create agent: ${err.message}`);
    }
  };

  const handleDeleteAgent = async (agentId: string) => {
    if (!confirm('Are you sure you want to delete this agent?')) return;
    if (!window.mindmeshApi) return;
    try {
      await window.mindmeshApi.deleteAgent(agentId);
      await loadAgents();
    } catch (err: any) {
      alert(`Failed to delete agent: ${err.message}`);
    }
  };

  const handleToggleEnabled = async (agent: Agent) => {
    if (!window.mindmeshApi) return;
    try {
      await window.mindmeshApi.updateAgent(agent.id, { enabled: !agent.enabled });
      await loadAgents();
    } catch (err: any) {
      alert(`Failed to update agent: ${err.message}`);
    }
  };

  const handleCreateSpecialist = async (roleType: 'code_reviewer' | 'qa_engineer' | 'security_auditor' | 'release_coordinator') => {
    if (!activeProjectId || !window.mindmeshApi) return;
    try {
      await window.mindmeshApi.createSpecialistAgent(activeProjectId, roleType);
      await loadAgents();
    } catch (err: any) {
      alert(`Failed to create specialist agent: ${err.message}`);
    }
  };

  const resetForm = () => {
    setName('');
    setDescription('');
    setRoleType('research');
    setAssignedProvider('chatgpt');
    setRoleInstructions('');
    setPermissionLevel(1);
    setMaxExecutionSteps(10);
    setTimeoutSeconds(180);
    setSelectedTools(['fs_read_file', 'fs_search_files', 'db_query_tasks', 'db_query_decisions']);
  };

  const toggleTool = (toolId: string) => {
    setSelectedTools(prev =>
      prev.includes(toolId) ? prev.filter(t => t !== toolId) : [...prev, toolId]
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ fontSize: '18px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 4px 0' }}>
            Agent Management & Configurations
          </h2>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: 0 }}>
            Configure execution roles, bounded toolsets, explicit permission profiles (Levels 1–3), and approval gates.
          </p>
        </div>
        <button
          onClick={() => { resetForm(); setShowCreateModal(true); }}
          className="btn btn-primary"
          style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 16px' }}
        >
          <Plus size={16} /> New Agent
        </button>
      </div>

      {/* Specialist Quick Deployment Bar */}
      <div style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-subtle)',
        borderRadius: '8px',
        padding: '12px 16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '10px'
      }}>
        <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
          <strong style={{ color: 'var(--text-main)' }}>Specialist Roles:</strong> One-click deploy pre-configured specialist agents with verified least-privilege toolsets.
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            onClick={() => handleCreateSpecialist('code_reviewer')}
            className="btn btn-secondary"
            style={{ fontSize: '12px', padding: '6px 12px' }}
          >
            + Code Reviewer (L1)
          </button>
          <button
            onClick={() => handleCreateSpecialist('qa_engineer')}
            className="btn btn-secondary"
            style={{ fontSize: '12px', padding: '6px 12px' }}
          >
            + QA Engineer (L2)
          </button>
          <button
            onClick={() => handleCreateSpecialist('security_auditor')}
            className="btn btn-secondary"
            style={{ fontSize: '12px', padding: '6px 12px' }}
          >
            + Security Auditor (L1)
          </button>
          <button
            onClick={() => handleCreateSpecialist('release_coordinator')}
            className="btn btn-secondary"
            style={{ fontSize: '12px', padding: '6px 12px' }}
          >
            + Release Coordinator (L3)
          </button>
        </div>
      </div>

      {/* Agents grid */}
      {isLoading ? (
        <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading agents...</div>
      ) : agents.length === 0 ? (
        <div style={{
          padding: '48px',
          textAlign: 'center',
          background: 'rgba(255, 255, 255, 0.02)',
          border: '1px dashed var(--border-subtle)',
          borderRadius: '8px'
        }}>
          <Bot size={40} style={{ color: 'var(--text-muted)', marginBottom: '12px', opacity: 0.5 }} />
          <h3 style={{ fontSize: '15px', color: 'var(--text-main)', margin: '0 0 6px 0' }}>No Agents Configured</h3>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', maxWidth: '400px', margin: '0 auto 16px auto' }}>
            Create bounded execution agents (Research, Coding, Testing, QA, Review, Coordinator) with explicit permission profiles.
          </p>
          <button
            onClick={() => { resetForm(); setShowCreateModal(true); }}
            className="btn btn-primary"
          >
            Create Your First Agent
          </button>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: '16px' }}>
          {agents.map(agent => (
            <div
              key={agent.id}
              style={{
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '8px',
                padding: '18px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                    <Bot size={18} style={{ color: 'var(--accent-blue)' }} />
                    <span style={{ fontWeight: 600, color: 'var(--text-main)', fontSize: '15px' }}>{agent.name}</span>
                    <span style={{
                      fontSize: '11px',
                      padding: '2px 6px',
                      borderRadius: '4px',
                      background: agent.enabled ? 'rgba(34, 197, 94, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                      color: agent.enabled ? '#4ade80' : '#f87171',
                      fontWeight: 500
                    }}>
                      {agent.enabled ? 'Active' : 'Disabled'}
                    </span>
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    Role: <strong style={{ color: 'var(--text-main)' }}>{agent.roleType}</strong> • Provider: <strong style={{ color: 'var(--text-main)' }}>{agent.assignedProvider}</strong>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    onClick={() => handleToggleEnabled(agent)}
                    title={agent.enabled ? 'Disable Agent' : 'Enable Agent'}
                    style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
                  >
                    {agent.enabled ? <CheckCircle2 size={16} color="#4ade80" /> : <XCircle size={16} color="#f87171" />}
                  </button>
                  <button
                    onClick={() => handleDeleteAgent(agent.id)}
                    title="Delete Agent"
                    style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>

              {agent.description && (
                <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: 0 }}>
                  {agent.description}
                </p>
              )}

              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                fontSize: '12px',
                padding: '8px 10px',
                background: 'rgba(255, 255, 255, 0.02)',
                borderRadius: '6px'
              }}>
                <Shield size={14} style={{ color: 'var(--accent-amber)' }} />
                <span>Permission: <strong>Level {agent.permissionLevel}</strong> ({
                  agent.permissionLevel === 1 ? 'Read-only' : agent.permissionLevel === 2 ? 'Reversible Local' : 'Consequential'
                })</span>
                <span style={{ color: 'var(--border-subtle)' }}>|</span>
                <span>Max Steps: <strong>{agent.maxExecutionSteps}</strong></span>
              </div>

              <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Allowed Tools ({agent.allowedTools.length}):
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '6px' }}>
                  {agent.allowedTools.map(tool => (
                    <span
                      key={tool}
                      style={{
                        fontSize: '11px',
                        background: 'rgba(59, 130, 246, 0.1)',
                        color: 'var(--accent-blue)',
                        padding: '2px 6px',
                        borderRadius: '4px'
                      }}
                    >
                      {tool}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create Agent Modal */}
      {showCreateModal && (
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
            width: '560px',
            maxHeight: '90vh',
            overflowY: 'auto',
            padding: '24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: '16px', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Bot size={18} style={{ color: 'var(--accent-blue)' }} /> Configure New Execution Agent
              </h3>
              <button
                onClick={() => setShowCreateModal(false)}
                style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '18px' }}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateAgent} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px' }}>
                  Agent Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Lead Research Analyst"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    background: 'var(--bg-app)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '6px',
                    color: 'var(--text-main)',
                    fontSize: '13px'
                  }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px' }}>
                    Role Classification
                  </label>
                  <select
                    value={roleType}
                    onChange={e => setRoleType(e.target.value as AgentRoleType)}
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
                    <option value="research">Research Agent</option>
                    <option value="planning">Planning Agent</option>
                    <option value="coding">Coding Agent</option>
                    <option value="testing">Testing Agent</option>
                    <option value="documentation">Documentation Agent</option>
                    <option value="review">Review Agent</option>
                    <option value="coordinator">Project Coordinator</option>
                    <option value="code_reviewer">Code Reviewer (Specialist - L1)</option>
                    <option value="qa_engineer">QA / Test Engineer (Specialist - L2)</option>
                    <option value="security_auditor">Security & Dependency Auditor (Specialist - L1)</option>
                    <option value="release_coordinator">Release Coordinator (Specialist - L3)</option>
                    <option value="custom">Custom Agent</option>
                  </select>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px' }}>
                    Assigned Provider
                  </label>
                  <select
                    value={assignedProvider}
                    onChange={e => setAssignedProvider(e.target.value as ProviderId)}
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
                    {PROVIDER_LIST.map(p => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px' }}>
                  Permission Profile Level *
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
                  {[
                    { level: 1, name: 'Level 1: Read-Only', desc: 'Inspects files & DB' },
                    { level: 2, name: 'Level 2: Reversible', desc: 'Create drafts, reports' },
                    { level: 3, name: 'Level 3: Consequential', desc: 'Edit files, run tests' }
                  ].map(p => (
                    <button
                      key={p.level}
                      type="button"
                      onClick={() => setPermissionLevel(p.level as PermissionLevel)}
                      style={{
                        padding: '10px',
                        borderRadius: '6px',
                        border: permissionLevel === p.level ? '1px solid var(--accent-blue)' : '1px solid var(--border-subtle)',
                        background: permissionLevel === p.level ? 'rgba(59, 130, 246, 0.15)' : 'var(--bg-app)',
                        color: permissionLevel === p.level ? 'var(--accent-blue)' : 'var(--text-main)',
                        textAlign: 'left',
                        cursor: 'pointer'
                      }}
                    >
                      <div style={{ fontWeight: 600, fontSize: '12px' }}>{p.name}</div>
                      <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '2px' }}>{p.desc}</div>
                    </button>
                  ))}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '6px' }}>
                  ℹ️ <em>Level 4 (Arbitrary shell execution, credentials access) is permanently prohibited for AI agents.</em>
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px' }}>
                  Permitted Tools White-List
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                  {[
                    { id: 'fs_read_file', label: 'Read Workspace Files (L1)' },
                    { id: 'fs_search_files', label: 'Search Workspace Files (L1)' },
                    { id: 'db_query_tasks', label: 'Query Tasks & Status (L1)' },
                    { id: 'db_query_decisions', label: 'Query Decisions & Facts (L1)' },
                    { id: 'fs_create_file', label: 'Create New Files (L2)' },
                    { id: 'propose_task', label: 'Propose New Tasks (L2)' },
                    { id: 'fs_edit_file', label: 'Modify Existing Files (L3)' },
                    { id: 'exec_run_tests', label: 'Run Automated Tests (L3)' },
                    { id: 'git_commit', label: 'Prepare Git Commits (L3)' }
                  ].map(t => (
                    <label
                      key={t.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: '12px',
                        color: 'var(--text-main)',
                        cursor: 'pointer'
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={selectedTools.includes(t.id)}
                        onChange={() => toggleTool(t.id)}
                      />
                      {t.label}
                    </label>
                  ))}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px' }}>
                    Max Execution Steps (Loop Limit)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="30"
                    value={maxExecutionSteps}
                    onChange={e => setMaxExecutionSteps(parseInt(e.target.value, 10) || 10)}
                    style={{
                      width: '100%',
                      padding: '8px 10px',
                      background: 'var(--bg-app)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: '6px',
                      color: 'var(--text-main)',
                      fontSize: '13px'
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px' }}>
                    Step Timeout (Seconds)
                  </label>
                  <input
                    type="number"
                    min="10"
                    max="600"
                    value={timeoutSeconds}
                    onChange={e => setTimeoutSeconds(parseInt(e.target.value, 10) || 180)}
                    style={{
                      width: '100%',
                      padding: '8px 10px',
                      background: 'var(--bg-app)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: '6px',
                      color: 'var(--text-main)',
                      fontSize: '13px'
                    }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px' }}>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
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
                  Save Agent
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
