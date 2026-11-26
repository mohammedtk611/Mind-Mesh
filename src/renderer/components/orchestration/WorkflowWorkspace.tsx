import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../state/AppContext';
import {
  WorkflowTemplateType,
  WorkflowRun,
  WorkflowStep,
  AssistantResponse,
  Review,
  Conflict,
  ContextRetrievalPackage,
  ProviderId,
  FactType,
  ArtifactType
} from '../../../shared/types';
import { PROVIDER_LIST } from '../../../shared/constants';
import {
  GitBranch,
  Play,
  Pause,
  RotateCw,
  XCircle,
  CheckCircle2,
  AlertTriangle,
  FileText,
  Layers,
  Sparkles,
  Copy,
  Check,
  Plus,
  RefreshCw,
  UserCheck,
  Eye,
  Database
} from 'lucide-react';
import { PromptPlanner } from './PromptPlanner';

type OrchestrationSubTab = 'planner' | 'runs' | 'builder' | 'inspector' | 'review' | 'conflicts';

const WORKFLOW_TEMPLATES: Array<{
  id: WorkflowTemplateType;
  name: string;
  description: string;
  icon: string;
  badge: string;
}> = [
  {
    id: 'single_assistant',
    name: 'Single Assistant Task',
    description: 'One assistant receives the task, tailored project context, and structured output contract.',
    icon: '⚡',
    badge: '1 Assistant'
  },
  {
    id: 'independent_comparison',
    name: 'Independent Comparison',
    description: 'Two or more assistants receive identical context independently. Compare approaches and trade-offs side by side.',
    icon: '⚖️',
    badge: 'Multi-Assistant'
  },
  {
    id: 'draft_and_critique',
    name: 'Draft & Critique',
    description: 'First assistant produces a solution; second assistant reviews against project acceptance criteria.',
    icon: '🔍',
    badge: '2 Assistants'
  },
  {
    id: 'draft_critique_revision',
    name: 'Draft, Critique & Revision',
    description: 'Assistant A drafts, Assistant B critiques weaknesses/assumptions, Assistant A (or C) produces revised output.',
    icon: '🔄',
    badge: '3 Steps'
  },
  {
    id: 'specialist_collaboration',
    name: 'Specialist Collaboration',
    description: 'Decompose task across domain roles (e.g., Architect, Security, QA) with dependency-ordered execution.',
    icon: '👥',
    badge: 'Multi-Role'
  },
  {
    id: 'custom',
    name: 'User-Defined Workflow',
    description: 'Configure an ordered sequence of custom steps, review gates, and explicit human approval conditions.',
    icon: '🛠️',
    badge: 'Custom'
  }
];

export const WorkflowWorkspace: React.FC = () => {
  const {
    activeProjectId,
    getTasks,
    retrieveProjectContext,
    getWorkflowRuns,
    getWorkflowRunDetails,
    createWorkflowRun,
    startWorkflowRun,
    pauseWorkflowRun,
    resumeWorkflowRun,
    cancelWorkflowRun,
    retryWorkflowStep,
    captureAssistantResponse,
    getAssistantResponses,
    createReview,
    getReviews,
    recordHumanReviewDecision,
    getConflicts,
    resolveConflict,
    commitResponseToMemory
  } = useApp();

  const [activeSubTab, setActiveSubTab] = useState<OrchestrationSubTab>('planner');
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedRunDetails, setSelectedRunDetails] = useState<{
    run: WorkflowRun;
    steps: WorkflowStep[];
    responses: AssistantResponse[];
    reviews: Review[];
  } | null>(null);

  const [tasks, setTasks] = useState<Array<{ id: string; title: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Builder State
  const [selectedTemplate, setSelectedTemplate] = useState<WorkflowTemplateType>('draft_and_critique');
  const [builderTaskId, setBuilderTaskId] = useState<string>('');
  const [builderTitle, setBuilderTitle] = useState<string>('');
  const [assistant1, setAssistant1] = useState<ProviderId>('chatgpt');
  const [assistant2, setAssistant2] = useState<ProviderId>('claude');
  const [assistant3, setAssistant3] = useState<ProviderId>('gemini');
  const [requireApproval, setRequireApproval] = useState<boolean>(true);

  // Inspector State
  const [inspectorTaskId, setInspectorTaskId] = useState<string>('');
  const [tokenBudget, setTokenBudget] = useState<number>(3000);
  const [retrievalPkg, setRetrievalPkg] = useState<ContextRetrievalPackage | null>(null);
  const [inspecting, setInspecting] = useState(false);

  // Response Capture & Manual Import Modal State
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importStepId, setImportStepId] = useState<string>('');
  const [importProvider, setImportProvider] = useState<ProviderId>('chatgpt');
  const [importContent, setImportContent] = useState<string>('');

  // Review & Comparison State
  const [allResponses, setAllResponses] = useState<AssistantResponse[]>([]);
  const [selectedResponseId, setSelectedResponseId] = useState<string | null>(null);
  const [activeReviews, setActiveReviews] = useState<Review[]>([]);
  const [critiqueModalOpen, setCritiqueModalOpen] = useState(false);
  const [critiqueReviewer, setCritiqueReviewer] = useState<ProviderId>('claude');
  const [critiqueText, setCritiqueText] = useState<string>('');

  // Controlled Memory Commit Modal State
  const [commitModalOpen, setCommitModalOpen] = useState(false);
  const [commitCandidateFacts, setCommitCandidateFacts] = useState<Array<{ content: string; factType: FactType; selected: boolean }>>([]);
  const [commitCandidateDecisions, setCommitCandidateDecisions] = useState<Array<{ title: string; description: string; rationale: string; selected: boolean }>>([]);
  const [commitCreateArtifact, setCommitCreateArtifact] = useState<boolean>(true);
  const [commitArtifactName, setCommitArtifactName] = useState<string>('');

  // Conflicts State
  const [conflicts, setConflicts] = useState<Conflict[]>([]);

  // Load project runs, tasks, responses, and conflicts
  const loadData = useCallback(async () => {
    if (!activeProjectId) return;
    setLoading(true);
    try {
      const [runList, taskList, respList, confList] = await Promise.all([
        getWorkflowRuns(),
        getTasks(),
        getAssistantResponses(),
        getConflicts()
      ]);
      setRuns(runList);
      setTasks(taskList.map(t => ({ id: t.id, title: t.title })));
      setAllResponses(respList);
      setConflicts(confList);

      if (runList.length > 0 && !selectedRunId) {
        setSelectedRunId(runList[0].id);
      }
    } finally {
      setLoading(false);
    }
  }, [activeProjectId, getWorkflowRuns, getTasks, getAssistantResponses, getConflicts, selectedRunId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Load selected run details
  useEffect(() => {
    if (!selectedRunId) {
      setSelectedRunDetails(null);
      return;
    }
    getWorkflowRunDetails(selectedRunId).then(details => {
      setSelectedRunDetails(details);
    });
  }, [selectedRunId, getWorkflowRunDetails]);

  // Handle Copy Prompt
  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Launch Workflow from Builder
  const handleCreateAndStartRun = async () => {
    if (!activeProjectId) return;
    const assignments: Record<string, string> = {
      primary: assistant1,
      reviewer: assistant2,
      specialist: assistant3
    };

    const taskTitle = tasks.find(t => t.id === builderTaskId)?.title || '';
    const runName = builderTitle.trim() || `${WORKFLOW_TEMPLATES.find(t => t.id === selectedTemplate)?.name} - ${taskTitle || 'Project'}`;

    const newRun = await createWorkflowRun({
      templateType: selectedTemplate,
      taskId: builderTaskId || undefined,
      name: runName,
      assistantAssignments: assignments,
      customConfig: { requireHumanApproval: requireApproval }
    });

    if (newRun) {
      const started = await startWorkflowRun(newRun.id);
      await loadData();
      setSelectedRunId(started?.id || newRun.id);
      setActiveSubTab('runs');
    }
  };

  // Run Context Retrieval in Inspector
  const handleRunInspector = async () => {
    setInspecting(true);
    try {
      const pkg = await retrieveProjectContext(inspectorTaskId || undefined, tokenBudget);
      setRetrievalPkg(pkg);
    } finally {
      setInspecting(false);
    }
  };

  // Submit Manual Response Import
  const handleSaveImportedResponse = async () => {
    if (!importContent.trim()) return;
    await captureAssistantResponse({
      workflowStepId: importStepId || undefined,
      taskId: selectedRunDetails?.run.taskId || undefined,
      workflowRunId: selectedRunDetails?.run.id || undefined,
      provider: importProvider,
      captureMethod: 'user_import',
      rawContent: importContent.trim()
    });

    setImportModalOpen(false);
    setImportContent('');
    await loadData();
    if (selectedRunId) {
      const details = await getWorkflowRunDetails(selectedRunId);
      setSelectedRunDetails(details);
    }
  };

  // Submit Review Critique
  const handleSubmitCritique = async () => {
    if (!selectedResponseId || !critiqueText.trim()) return;
    await createReview({
      responseId: selectedResponseId,
      reviewerProvider: critiqueReviewer,
      rawCritique: critiqueText.trim()
    });
    setCritiqueModalOpen(false);
    setCritiqueText('');
    const updated = await getReviews(selectedResponseId);
    setActiveReviews(updated);
    await loadData();
  };

  // Open Controlled Memory Commit Modal
  const handleOpenCommitModal = (resp: AssistantResponse) => {
    setSelectedResponseId(resp.id);
    const parsed = resp.structuredOutput;
    const facts = (parsed?.assumptions || []).map((a: string) => ({
      content: a,
      factType: 'assumption' as FactType,
      selected: true
    }));

    const decisions = parsed?.proposed_result
      ? [{
          title: `Result from ${resp.provider}`,
          description: parsed.proposed_result,
          rationale: parsed.summary || 'Extracted from assistant response',
          selected: true
        }]
      : [];

    setCommitCandidateFacts(facts);
    setCommitCandidateDecisions(decisions);
    setCommitArtifactName(`Artifact-${resp.provider}-${new Date().toLocaleDateString()}`);
    setCommitModalOpen(true);
  };

  // Commit Response to Memory
  const handleExecuteCommit = async () => {
    if (!selectedResponseId) return;
    const selectedFacts = commitCandidateFacts
      .filter(f => f.selected)
      .map(f => ({ content: f.content, factType: f.factType }));

    const selectedDecs = commitCandidateDecisions
      .filter(d => d.selected)
      .map(d => ({ title: d.title, description: d.description, rationale: d.rationale }));

    await commitResponseToMemory({
      responseId: selectedResponseId,
      approvedFacts: selectedFacts,
      approvedDecisions: selectedDecs,
      createArtifact: commitCreateArtifact
        ? {
            name: commitArtifactName || 'Workflow Output Deliverable',
            contentText: commitCandidateDecisions[0]?.description || 'Workflow Deliverable',
            artifactType: 'document' as ArtifactType
          }
        : undefined
    });

    setCommitModalOpen(false);
    await loadData();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', height: '100%' }}>
      {/* Top Header & Sub-Navigation */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: 'var(--bg-card)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '12px',
          padding: '14px 20px',
          flexWrap: 'wrap',
          gap: '12px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            style={{
              width: '40px',
              height: '40px',
              borderRadius: '10px',
              background: 'linear-gradient(135deg, rgba(56, 189, 248, 0.2), rgba(168, 85, 247, 0.2))',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#38bdf8'
            }}
          >
            <GitBranch size={22} />
          </div>
          <div>
            <h2 style={{ fontSize: '18px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
              Multi-LLM Orchestration & Context Hub
            </h2>
            <p style={{ fontSize: '12px', color: '#94a3b8', margin: '2px 0 0 0' }}>
              Phase 3 • Deterministic Context Retrieval • 6 Workflow Templates • Evidence-Based Review
            </p>
          </div>
        </div>

        {/* Sub-tabs */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          {[
            { id: 'planner', label: 'Prompt Planner', icon: Sparkles, badge: 'Stage D' },
            { id: 'runs', label: 'Execution Monitor', icon: Play, badge: runs.length },
            { id: 'builder', label: 'Workflow Builder', icon: Plus },
            { id: 'inspector', label: 'Context Inspector', icon: Eye },
            { id: 'review', label: 'Review & Critique', icon: UserCheck, badge: allResponses.length },
            { id: 'conflicts', label: 'Conflict Center', icon: AlertTriangle, badge: conflicts.filter(c => c.status === 'open').length }
          ].map(tab => {
            const Icon = tab.icon;
            const isActive = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveSubTab(tab.id as OrchestrationSubTab)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '8px 14px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: isActive ? 600 : 500,
                  cursor: 'pointer',
                  background: isActive ? '#0284c7' : 'rgba(255, 255, 255, 0.04)',
                  border: isActive ? '1px solid #38bdf8' : '1px solid var(--border-subtle)',
                  color: isActive ? '#ffffff' : '#94a3b8',
                  transition: 'all 0.15s ease'
                }}
              >
                <Icon size={14} />
                <span>{tab.label}</span>
                {tab.badge !== undefined && (
                  <span
                    style={{
                      background: isActive ? 'rgba(255, 255, 255, 0.25)' : 'rgba(56, 189, 248, 0.2)',
                      color: isActive ? '#fff' : '#38bdf8',
                      borderRadius: '10px',
                      padding: '1px 6px',
                      fontSize: '11px',
                      fontWeight: 600
                    }}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* ============================================================== */}
      {/* SUB-VIEW 0: PROMPT-DRIVEN PLANNING & TASK DECOMPOSITION (STAGE D) */}
      {/* ============================================================== */}
      {activeSubTab === 'planner' && (
        <PromptPlanner />
      )}

      {/* ============================================================== */}
      {/* SUB-VIEW 1: EXECUTION MONITOR & RUNS                          */}
      {/* ============================================================== */}
      {activeSubTab === 'runs' && (
        <div style={{ display: 'grid', gridTemplateColumns: '320px 1fr', gap: '20px', flex: 1 }}>
          {/* Left: Workflow Run History List */}
          <div
            style={{
              background: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '12px',
              padding: '16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              overflowY: 'auto'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: '13px', fontWeight: 600, color: '#e2e8f0' }}>Workflow Runs</span>
              <button
                onClick={loadData}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#64748b',
                  cursor: 'pointer',
                  padding: '4px'
                }}
                title="Refresh runs"
              >
                <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
              </button>
            </div>

            {runs.length === 0 ? (
              <div style={{ padding: '30px 10px', textAlign: 'center', color: '#64748b', fontSize: '13px' }}>
                <p>No workflow runs yet.</p>
                <button
                  onClick={() => setActiveSubTab('builder')}
                  style={{
                    background: '#0284c7',
                    border: 'none',
                    color: '#fff',
                    borderRadius: '6px',
                    padding: '6px 12px',
                    fontSize: '12px',
                    cursor: 'pointer',
                    marginTop: '8px'
                  }}
                >
                  Create Your First Workflow
                </button>
              </div>
            ) : (
              runs.map(r => {
                const isSelected = selectedRunId === r.id;
                const statusColor =
                  r.status === 'completed'
                    ? '#10b981'
                    : r.status === 'running'
                    ? '#38bdf8'
                    : r.status === 'failed'
                    ? '#ef4444'
                    : r.status === 'cancelled'
                    ? '#64748b'
                    : '#f59e0b';

                return (
                  <div
                    key={r.id}
                    onClick={() => setSelectedRunId(r.id)}
                    style={{
                      background: isSelected ? 'rgba(56, 189, 248, 0.1)' : 'rgba(255, 255, 255, 0.02)',
                      border: isSelected ? '1px solid #38bdf8' : '1px solid var(--border-subtle)',
                      borderRadius: '8px',
                      padding: '12px',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                      <span style={{ fontSize: '13px', fontWeight: 600, color: '#f8fafc' }}>{r.name}</span>
                      <span
                        style={{
                          fontSize: '10px',
                          textTransform: 'uppercase',
                          fontWeight: 700,
                          padding: '2px 6px',
                          borderRadius: '4px',
                          background: `${statusColor}20`,
                          color: statusColor
                        }}
                      >
                        {r.status}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11px', color: '#64748b' }}>
                      <span>Template: {r.templateType}</span>
                      <span>{new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Right: Selected Run Details & Execution Graph */}
          <div
            style={{
              background: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '12px',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
              overflowY: 'auto'
            }}
          >
            {selectedRunDetails ? (
              <>
                {/* Header Controls */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '14px' }}>
                  <div>
                    <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                      {selectedRunDetails.run.name}
                    </h3>
                    <p style={{ fontSize: '12px', color: '#94a3b8', margin: '4px 0 0 0' }}>
                      Run ID: <code>{selectedRunDetails.run.id}</code> • Template: <b>{selectedRunDetails.run.templateType}</b> • Status: <b style={{ color: '#38bdf8' }}>{selectedRunDetails.run.status}</b>
                    </p>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    {selectedRunDetails.run.status === 'ready' && (
                      <button
                        onClick={async () => {
                          await startWorkflowRun(selectedRunDetails.run.id);
                          await loadData();
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          background: '#10b981',
                          border: 'none',
                          color: '#fff',
                          borderRadius: '6px',
                          padding: '8px 14px',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        <Play size={14} /> Start Execution
                      </button>
                    )}

                    {selectedRunDetails.run.status === 'paused' && (
                      <button
                        onClick={async () => {
                          await resumeWorkflowRun(selectedRunDetails.run.id);
                          await loadData();
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          background: '#0284c7',
                          border: 'none',
                          color: '#fff',
                          borderRadius: '6px',
                          padding: '8px 14px',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        <Play size={14} /> Resume Execution
                      </button>
                    )}

                    {['running', 'waiting_for_assistant'].includes(selectedRunDetails.run.status) && (
                      <button
                        onClick={async () => {
                          await pauseWorkflowRun(selectedRunDetails.run.id, 'User paused run');
                          await loadData();
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          background: 'rgba(245, 158, 11, 0.2)',
                          border: '1px solid #f59e0b',
                          color: '#f59e0b',
                          borderRadius: '6px',
                          padding: '8px 14px',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        <Pause size={14} /> Pause Run
                      </button>
                    )}

                    {['running', 'waiting_for_assistant', 'paused'].includes(selectedRunDetails.run.status) && (
                      <button
                        onClick={async () => {
                          await cancelWorkflowRun(selectedRunDetails.run.id);
                          await loadData();
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          background: 'rgba(239, 68, 68, 0.2)',
                          border: '1px solid #ef4444',
                          color: '#ef4444',
                          borderRadius: '6px',
                          padding: '8px 14px',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        <XCircle size={14} /> Cancel Run
                      </button>
                    )}
                  </div>
                </div>

                {/* Steps Timeline / Sequence */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  <h4 style={{ fontSize: '13px', fontWeight: 600, color: '#cbd5e1', margin: 0 }}>
                    Workflow Execution Steps ({selectedRunDetails.steps.length})
                  </h4>

                  {selectedRunDetails.steps.map((step, idx) => {
                    const stepResp = selectedRunDetails.responses.find(r => r.workflowStepId === step.id);
                    const isStepActive = step.status === 'in_progress' || step.status === 'awaiting_input' || step.status === 'claimed';
                    const stepStatusColor =
                      step.status === 'completed'
                        ? '#10b981'
                        : step.status === 'claimed'
                        ? '#a855f7'
                        : isStepActive
                        ? '#38bdf8'
                        : step.status === 'failed'
                        ? '#ef4444'
                        : '#64748b';

                    return (
                      <div
                        key={step.id}
                        style={{
                          background: isStepActive ? 'rgba(56, 189, 248, 0.05)' : 'rgba(255, 255, 255, 0.02)',
                          border: isStepActive ? '1px solid #38bdf8' : '1px solid var(--border-subtle)',
                          borderRadius: '10px',
                          padding: '16px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '12px'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <div
                              style={{
                                width: '26px',
                                height: '26px',
                                borderRadius: '50%',
                                background: `${stepStatusColor}20`,
                                color: stepStatusColor,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: '12px',
                                fontWeight: 700
                              }}
                            >
                              {idx + 1}
                            </div>
                            <div>
                              <span style={{ fontSize: '14px', fontWeight: 600, color: '#f8fafc' }}>
                                {step.name}
                              </span>
                              <span style={{ fontSize: '12px', color: '#94a3b8', marginLeft: '10px' }}>
                                Assigned: <b>{step.assignedAssistantId || 'User'}</b>
                              </span>
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span
                              style={{
                                fontSize: '11px',
                                fontWeight: 600,
                                textTransform: 'uppercase',
                                padding: '3px 8px',
                                borderRadius: '4px',
                                background: `${stepStatusColor}20`,
                                color: stepStatusColor
                              }}
                            >
                              {step.status}
                            </span>

                            {step.status === 'failed' && (
                              <button
                                onClick={async () => {
                                  await retryWorkflowStep(step.id);
                                  await loadData();
                                }}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  background: '#f59e0b',
                                  border: 'none',
                                  color: '#000',
                                  borderRadius: '4px',
                                  padding: '4px 8px',
                                  fontSize: '11px',
                                  fontWeight: 600,
                                  cursor: 'pointer'
                                }}
                              >
                                <RotateCw size={12} /> Retry Step ({step.attemptCount}/{step.maxAttempts})
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Step Instructions & Prompt Snapshot */}
                        {step.promptPrepared && (
                          <div
                            style={{
                              background: '#090d16',
                              border: '1px solid rgba(255, 255, 255, 0.08)',
                              borderRadius: '8px',
                              padding: '12px'
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                              <span style={{ fontSize: '12px', fontWeight: 600, color: '#38bdf8', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <FileText size={13} /> Prepared Prompt for {step.assignedAssistantId}
                              </span>
                              <button
                                onClick={() => handleCopy(step.id, step.promptPrepared)}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  background: 'rgba(56, 189, 248, 0.15)',
                                  border: '1px solid #38bdf8',
                                  color: '#38bdf8',
                                  borderRadius: '4px',
                                  padding: '4px 8px',
                                  fontSize: '11px',
                                  fontWeight: 600,
                                  cursor: 'pointer'
                                }}
                              >
                                {copiedId === step.id ? <Check size={12} /> : <Copy size={12} />}
                                {copiedId === step.id ? 'Copied!' : 'Copy Prompt'}
                              </button>
                            </div>
                            <pre
                              style={{
                                margin: 0,
                                fontSize: '11px',
                                color: '#94a3b8',
                                whiteSpace: 'pre-wrap',
                                wordBreak: 'break-word',
                                maxHeight: '160px',
                                overflowY: 'auto'
                              }}
                            >
                              {step.promptPrepared}
                            </pre>
                          </div>
                        )}

                        {/* Response Capture or Import Button */}
                        {isStepActive && (
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              background: 'rgba(2, 132, 199, 0.08)',
                              border: '1px dashed #0284c7',
                              borderRadius: '8px',
                              padding: '10px 14px'
                            }}
                          >
                            <span style={{ fontSize: '12px', color: '#cbd5e1' }}>
                              💡 <b>Handoff Instruction</b>: Copy the prompt above into your active <b>{step.assignedAssistantId}</b> pane, then import its response.
                            </span>

                            <button
                              onClick={() => {
                                setImportStepId(step.id);
                                setImportProvider((step.assignedAssistantId as ProviderId) || 'chatgpt');
                                setImportModalOpen(true);
                              }}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                background: '#0284c7',
                                border: 'none',
                                color: '#fff',
                                borderRadius: '6px',
                                padding: '6px 12px',
                                fontSize: '12px',
                                fontWeight: 600,
                                cursor: 'pointer'
                              }}
                            >
                              <Sparkles size={14} /> Import Assistant Response
                            </button>
                          </div>
                        )}

                        {/* If Output is already captured */}
                        {stepResp && (
                          <div
                            style={{
                              background: 'rgba(16, 185, 129, 0.05)',
                              border: '1px solid rgba(16, 185, 129, 0.2)',
                              borderRadius: '8px',
                              padding: '12px'
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                              <span style={{ fontSize: '12px', fontWeight: 600, color: '#10b981', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <CheckCircle2 size={13} /> Captured Response from {stepResp.provider} ({stepResp.captureMethod})
                              </span>
                              <div style={{ display: 'flex', gap: '6px' }}>
                                <button
                                  onClick={() => handleOpenCommitModal(stepResp)}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    background: 'rgba(16, 185, 129, 0.2)',
                                    border: '1px solid #10b981',
                                    color: '#10b981',
                                    borderRadius: '4px',
                                    padding: '4px 8px',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    cursor: 'pointer'
                                  }}
                                >
                                  <Database size={12} /> Commit to Memory
                                </button>
                              </div>
                            </div>
                            <p style={{ fontSize: '12px', color: '#cbd5e1', margin: 0, whiteSpace: 'pre-wrap', maxHeight: '120px', overflowY: 'auto' }}>
                              {stepResp.rawContent}
                            </p>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <div style={{ textAlign: 'center', padding: '60px 20px', color: '#64748b' }}>
                <Layers size={32} style={{ marginBottom: '10px', opacity: 0.5 }} />
                <p>Select a workflow run on the left or create a new workflow.</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* SUB-VIEW 2: WORKFLOW BUILDER                                  */}
      {/* ============================================================== */}
      {activeSubTab === 'builder' && (
        <div
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '12px',
            padding: '24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '24px',
            maxWidth: '1000px',
            margin: '0 auto',
            width: '100%',
            overflowY: 'auto'
          }}
        >
          <div>
            <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
              1. Choose a Multi-LLM Workflow Template
            </h3>
            <p style={{ fontSize: '12px', color: '#94a3b8', margin: '4px 0 16px 0' }}>
              Select a pre-engineered coordination pattern or build a custom sequence.
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '14px' }}>
              {WORKFLOW_TEMPLATES.map(tmpl => {
                const isSelected = selectedTemplate === tmpl.id;
                return (
                  <div
                    key={tmpl.id}
                    onClick={() => setSelectedTemplate(tmpl.id)}
                    style={{
                      background: isSelected ? 'rgba(56, 189, 248, 0.1)' : 'rgba(255, 255, 255, 0.02)',
                      border: isSelected ? '2px solid #38bdf8' : '1px solid var(--border-subtle)',
                      borderRadius: '10px',
                      padding: '16px',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <span style={{ fontSize: '20px' }}>{tmpl.icon}</span>
                        <span
                          style={{
                            fontSize: '10px',
                            fontWeight: 700,
                            padding: '2px 8px',
                            borderRadius: '10px',
                            background: isSelected ? '#38bdf8' : 'rgba(255, 255, 255, 0.06)',
                            color: isSelected ? '#000' : '#94a3b8'
                          }}
                        >
                          {tmpl.badge}
                        </span>
                      </div>
                      <h4 style={{ fontSize: '14px', fontWeight: 600, color: '#f8fafc', margin: '0 0 6px 0' }}>
                        {tmpl.name}
                      </h4>
                      <p style={{ fontSize: '12px', color: '#94a3b8', margin: 0, lineHeight: 1.4 }}>
                        {tmpl.description}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Configuration Fields */}
          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '20px', display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
              2. Configure Task & Assistant Assignments
            </h3>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#cbd5e1', marginBottom: '6px' }}>
                  Target Project Task (Optional)
                </label>
                <select
                  value={builderTaskId}
                  onChange={e => setBuilderTaskId(e.target.value)}
                  style={{
                    width: '100%',
                    background: '#090d16',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '8px',
                    padding: '8px 12px',
                    color: '#fff',
                    fontSize: '13px'
                  }}
                >
                  <option value="">-- No specific task (Whole project scope) --</option>
                  {tasks.map(t => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#cbd5e1', marginBottom: '6px' }}>
                  Workflow Run Title
                </label>
                <input
                  type="text"
                  placeholder="e.g., Auth Architecture Evaluation"
                  value={builderTitle}
                  onChange={e => setBuilderTitle(e.target.value)}
                  style={{
                    width: '100%',
                    background: '#090d16',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '8px',
                    padding: '8px 12px',
                    color: '#fff',
                    fontSize: '13px'
                  }}
                />
              </div>
            </div>

            {/* Assistant Selectors */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#cbd5e1', marginBottom: '6px' }}>
                  Primary Assistant (Draft/Lead)
                </label>
                <select
                  value={assistant1}
                  onChange={e => setAssistant1(e.target.value as ProviderId)}
                  style={{
                    width: '100%',
                    background: '#090d16',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '8px',
                    padding: '8px 12px',
                    color: '#fff',
                    fontSize: '13px'
                  }}
                >
                  {PROVIDER_LIST.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {['draft_and_critique', 'draft_critique_revision', 'independent_comparison'].includes(selectedTemplate) && (
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#cbd5e1', marginBottom: '6px' }}>
                    Reviewer / Secondary Assistant
                  </label>
                  <select
                    value={assistant2}
                    onChange={e => setAssistant2(e.target.value as ProviderId)}
                    style={{
                      width: '100%',
                      background: '#090d16',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: '8px',
                      padding: '8px 12px',
                      color: '#fff',
                      fontSize: '13px'
                    }}
                  >
                    {PROVIDER_LIST.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {['draft_critique_revision', 'specialist_collaboration'].includes(selectedTemplate) && (
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#cbd5e1', marginBottom: '6px' }}>
                    Reviser / Specialist Assistant
                  </label>
                  <select
                    value={assistant3}
                    onChange={e => setAssistant3(e.target.value as ProviderId)}
                    style={{
                      width: '100%',
                      background: '#090d16',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: '8px',
                      padding: '8px 12px',
                      color: '#fff',
                      fontSize: '13px'
                    }}
                  >
                    {PROVIDER_LIST.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Approval Gate Checkbox */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <input
                type="checkbox"
                id="reqApproval"
                checked={requireApproval}
                onChange={e => setRequireApproval(e.target.checked)}
                style={{ cursor: 'pointer' }}
              />
              <label htmlFor="reqApproval" style={{ fontSize: '12px', color: '#cbd5e1', cursor: 'pointer' }}>
                Require explicit human review approval before completing the workflow
              </label>
            </div>

            {/* Launch Button */}
            <div style={{ marginTop: '10px' }}>
              <button
                onClick={handleCreateAndStartRun}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  background: '#0284c7',
                  border: 'none',
                  color: '#fff',
                  borderRadius: '8px',
                  padding: '12px 24px',
                  fontSize: '14px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                <Play size={16} /> Create & Initialize Workflow
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* SUB-VIEW 3: CONTEXT INSPECTOR                                 */}
      {/* ============================================================== */}
      {activeSubTab === 'inspector' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', overflowY: 'auto' }}>
          {/* Controls Bar */}
          <div
            style={{
              background: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '12px',
              padding: '16px 20px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '16px',
              flexWrap: 'wrap'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <select
                value={inspectorTaskId}
                onChange={e => setInspectorTaskId(e.target.value)}
                style={{
                  background: '#090d16',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '8px',
                  padding: '8px 12px',
                  color: '#fff',
                  fontSize: '13px',
                  minWidth: '220px'
                }}
              >
                <option value="">-- All Project Context --</option>
                {tasks.map(t => (
                  <option key={t.id} value={t.id}>
                    Task: {t.title}
                  </option>
                ))}
              </select>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '12px', color: '#94a3b8' }}>Token Budget:</span>
                <input
                  type="range"
                  min="1000"
                  max="8000"
                  step="500"
                  value={tokenBudget}
                  onChange={e => setTokenBudget(Number(e.target.value))}
                  style={{ width: '120px' }}
                />
                <span style={{ fontSize: '12px', fontWeight: 600, color: '#38bdf8' }}>{tokenBudget} tokens</span>
              </div>
            </div>

            <button
              onClick={handleRunInspector}
              disabled={inspecting}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                background: '#0284c7',
                border: 'none',
                color: '#fff',
                borderRadius: '8px',
                padding: '8px 16px',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <Eye size={14} /> Run Context Retrieval
            </button>
          </div>

          {/* Results Area */}
          {retrievalPkg ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
              {/* Left Column: Retrieved Records List */}
              <div
                style={{
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '12px',
                  padding: '18px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <h4 style={{ fontSize: '14px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                    Retrieved Project Records ({retrievalPkg.items.length})
                  </h4>
                  <span style={{ fontSize: '12px', color: '#94a3b8' }}>
                    Est. Tokens: <b>{retrievalPkg.totalTokenEstimate}</b> / {retrievalPkg.maxTokenBudget}
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '520px', overflowY: 'auto' }}>
                  {retrievalPkg.items.map(item => (
                    <div
                      key={item.recordId}
                      style={{
                        background: 'rgba(255, 255, 255, 0.02)',
                        border: '1px solid var(--border-subtle)',
                        borderRadius: '8px',
                        padding: '12px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span
                          style={{
                            fontSize: '10px',
                            fontWeight: 700,
                            textTransform: 'uppercase',
                            padding: '2px 6px',
                            borderRadius: '4px',
                            background: 'rgba(56, 189, 248, 0.15)',
                            color: '#38bdf8'
                          }}
                        >
                          {item.entityType}
                        </span>
                        <span style={{ fontSize: '11px', color: '#10b981', fontWeight: 600 }}>
                          Score: {item.relevanceScore} pts
                        </span>
                      </div>
                      <span style={{ fontSize: '13px', fontWeight: 600, color: '#f8fafc' }}>{item.title}</span>
                      <p style={{ fontSize: '11px', color: '#94a3b8', margin: 0 }}>
                        <b>Inclusion Reason:</b> {item.inclusionReason}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Right Column: Final Compiled Prompt Preview */}
              <div
                style={{
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '12px',
                  padding: '18px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <h4 style={{ fontSize: '14px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                    Compiled Prompt Preview
                  </h4>
                  <button
                    onClick={() => handleCopy('inspector_prompt', retrievalPkg.compiledPrompt)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      background: 'rgba(56, 189, 248, 0.15)',
                      border: '1px solid #38bdf8',
                      color: '#38bdf8',
                      borderRadius: '4px',
                      padding: '4px 8px',
                      fontSize: '11px',
                      fontWeight: 600,
                      cursor: 'pointer'
                    }}
                  >
                    {copiedId === 'inspector_prompt' ? <Check size={12} /> : <Copy size={12} />}
                    {copiedId === 'inspector_prompt' ? 'Copied!' : 'Copy Entire Prompt'}
                  </button>
                </div>

                <pre
                  style={{
                    background: '#090d16',
                    border: '1px solid rgba(255, 255, 255, 0.08)',
                    borderRadius: '8px',
                    padding: '14px',
                    fontSize: '11px',
                    color: '#94a3b8',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    maxHeight: '520px',
                    overflowY: 'auto',
                    margin: 0
                  }}
                >
                  {retrievalPkg.compiledPrompt}
                </pre>
              </div>
            </div>
          ) : (
            <div style={{ textAlign: 'center', padding: '60px 20px', color: '#64748b' }}>
              <Eye size={36} style={{ marginBottom: '10px', opacity: 0.5 }} />
              <p>Click "Run Context Retrieval" to inspect the deterministically ranked context package.</p>
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* SUB-VIEW 4: EVIDENCE-BASED REVIEW & CRITIQUE                   */}
      {/* ============================================================== */}
      {activeSubTab === 'review' && (
        <div style={{ display: 'grid', gridTemplateColumns: '340px 1fr', gap: '20px', flex: 1 }}>
          {/* Left: Captured Responses List */}
          <div
            style={{
              background: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '12px',
              padding: '16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              overflowY: 'auto'
            }}
          >
            <span style={{ fontSize: '13px', fontWeight: 600, color: '#e2e8f0' }}>Captured LLM Responses</span>

            {allResponses.length === 0 ? (
              <div style={{ padding: '30px 10px', textAlign: 'center', color: '#64748b', fontSize: '13px' }}>
                <p>No captured responses yet.</p>
              </div>
            ) : (
              allResponses.map(resp => {
                const isSelected = selectedResponseId === resp.id;
                return (
                  <div
                    key={resp.id}
                    onClick={async () => {
                      setSelectedResponseId(resp.id);
                      const revs = await getReviews(resp.id);
                      setActiveReviews(revs);
                    }}
                    style={{
                      background: isSelected ? 'rgba(56, 189, 248, 0.1)' : 'rgba(255, 255, 255, 0.02)',
                      border: isSelected ? '1px solid #38bdf8' : '1px solid var(--border-subtle)',
                      borderRadius: '8px',
                      padding: '12px',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                      <span style={{ fontSize: '13px', fontWeight: 600, color: '#f8fafc' }}>{resp.provider}</span>
                      <span
                        style={{
                          fontSize: '10px',
                          textTransform: 'uppercase',
                          fontWeight: 700,
                          padding: '2px 6px',
                          borderRadius: '4px',
                          background: 'rgba(245, 158, 11, 0.2)',
                          color: '#f59e0b'
                        }}
                      >
                        {resp.verificationStatus}
                      </span>
                    </div>
                    <p style={{ fontSize: '11px', color: '#94a3b8', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {resp.rawContent}
                    </p>
                  </div>
                );
              })
            )}
          </div>

          {/* Right: Response Deep-Dive & Critique Panel */}
          <div
            style={{
              background: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '12px',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
              overflowY: 'auto'
            }}
          >
            {selectedResponseId ? (
              (() => {
                const activeResp = allResponses.find(r => r.id === selectedResponseId);
                if (!activeResp) return null;

                return (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '12px' }}>
                      <div>
                        <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                          Response from {activeResp.provider}
                        </h3>
                        <p style={{ fontSize: '12px', color: '#94a3b8', margin: '4px 0 0 0' }}>
                          Capture Method: <b>{activeResp.captureMethod}</b> • Status: <b style={{ color: '#f59e0b' }}>{activeResp.verificationStatus}</b>
                        </p>
                      </div>

                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                          onClick={() => setCritiqueModalOpen(true)}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            background: '#0284c7',
                            border: 'none',
                            color: '#fff',
                            borderRadius: '6px',
                            padding: '6px 12px',
                            fontSize: '12px',
                            fontWeight: 600,
                            cursor: 'pointer'
                          }}
                        >
                          <UserCheck size={14} /> Run Cross-Assistant Critique
                        </button>

                        <button
                          onClick={() => handleOpenCommitModal(activeResp)}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            background: '#10b981',
                            border: 'none',
                            color: '#fff',
                            borderRadius: '6px',
                            padding: '6px 12px',
                            fontSize: '12px',
                            fontWeight: 600,
                            cursor: 'pointer'
                          }}
                        >
                          <Database size={14} /> Commit to Project Memory
                        </button>
                      </div>
                    </div>

                    {/* Raw Content / Parsed Sections */}
                    <div style={{ background: '#090d16', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '14px' }}>
                      <span style={{ fontSize: '12px', fontWeight: 600, color: '#38bdf8', display: 'block', marginBottom: '8px' }}>
                        Captured Assistant Output
                      </span>
                      <pre style={{ margin: 0, fontSize: '12px', color: '#cbd5e1', whiteSpace: 'pre-wrap', maxHeight: '200px', overflowY: 'auto' }}>
                        {activeResp.rawContent}
                      </pre>
                    </div>

                    {/* Existing Reviews & Findings */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                      <h4 style={{ fontSize: '14px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                        Review Findings & Critique Results ({activeReviews.length})
                      </h4>

                      {activeReviews.length === 0 ? (
                        <p style={{ fontSize: '12px', color: '#64748b' }}>No critiques logged yet. Run a cross-assistant review to verify claims.</p>
                      ) : (
                        activeReviews.map(rev => (
                          <div
                            key={rev.id}
                            style={{
                              background: 'rgba(255, 255, 255, 0.02)',
                              border: '1px solid var(--border-subtle)',
                              borderRadius: '8px',
                              padding: '14px',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '10px'
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                              <span style={{ fontSize: '13px', fontWeight: 600, color: '#f8fafc' }}>
                                Reviewer: {rev.reviewerProvider}
                              </span>
                              <span
                                style={{
                                  fontSize: '10px',
                                  textTransform: 'uppercase',
                                  fontWeight: 700,
                                  padding: '2px 8px',
                                  borderRadius: '4px',
                                  background: rev.status === 'passed' ? 'rgba(16, 185, 129, 0.2)' : 'rgba(239, 68, 68, 0.2)',
                                  color: rev.status === 'passed' ? '#10b981' : '#ef4444'
                                }}
                              >
                                {rev.status}
                              </span>
                            </div>

                            {/* Findings list */}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                              {rev.findings.map((f, i) => (
                                <div key={i} style={{ fontSize: '12px', color: '#cbd5e1' }}>
                                  • <b style={{ color: f.severity === 'critical' ? '#ef4444' : '#f59e0b' }}>[{f.severity.toUpperCase()}]</b> {f.description}
                                </div>
                              ))}
                            </div>

                            {/* Human Decision Controls */}
                            {rev.humanApprovalStatus === 'pending' && (
                              <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
                                <button
                                  onClick={async () => {
                                    await recordHumanReviewDecision(rev.id, { status: 'approved' });
                                    const updated = await getReviews(activeResp.id);
                                    setActiveReviews(updated);
                                  }}
                                  style={{
                                    background: '#10b981',
                                    border: 'none',
                                    color: '#fff',
                                    borderRadius: '4px',
                                    padding: '4px 8px',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    cursor: 'pointer'
                                  }}
                                >
                                  Human: Approve Result
                                </button>
                                <button
                                  onClick={async () => {
                                    await recordHumanReviewDecision(rev.id, { status: 'rejected' });
                                    const updated = await getReviews(activeResp.id);
                                    setActiveReviews(updated);
                                  }}
                                  style={{
                                    background: '#ef4444',
                                    border: 'none',
                                    color: '#fff',
                                    borderRadius: '4px',
                                    padding: '4px 8px',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    cursor: 'pointer'
                                  }}
                                >
                                  Human: Reject Result
                                </button>
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </>
                );
              })()
            ) : (
              <div style={{ textAlign: 'center', padding: '60px 20px', color: '#64748b' }}>
                <UserCheck size={36} style={{ marginBottom: '10px', opacity: 0.5 }} />
                <p>Select a captured assistant response on the left to inspect findings and run critiques.</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* SUB-VIEW 5: CONFLICT RESOLUTION CENTER                        */}
      {/* ============================================================== */}
      {activeSubTab === 'conflicts' && (
        <div
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '12px',
            padding: '20px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
            overflowY: 'auto'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '12px' }}>
            <div>
              <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                Detected Claim & Decision Conflicts
              </h3>
              <p style={{ fontSize: '12px', color: '#94a3b8', margin: '4px 0 0 0' }}>
                Surfaces contradictions between new assistant claims, approved decisions, and confirmed project facts.
              </p>
            </div>
          </div>

          {conflicts.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '60px 20px', color: '#64748b' }}>
              <CheckCircle2 size={36} style={{ color: '#10b981', marginBottom: '10px' }} />
              <p>No active or unaddressed conflicts detected across project memory.</p>
            </div>
          ) : (
            conflicts.map(c => (
              <div
                key={c.id}
                style={{
                  background: 'rgba(255, 255, 255, 0.02)',
                  border: c.status === 'open' ? '1px solid #ef4444' : '1px solid var(--border-subtle)',
                  borderRadius: '10px',
                  padding: '16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      padding: '2px 8px',
                      borderRadius: '4px',
                      background: c.severity === 'critical' ? 'rgba(239, 68, 68, 0.2)' : 'rgba(245, 158, 11, 0.2)',
                      color: c.severity === 'critical' ? '#ef4444' : '#f59e0b'
                    }}
                  >
                    {c.severity} • {c.status}
                  </span>

                  {c.status === 'open' && (
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button
                        onClick={async () => {
                          await resolveConflict(c.id, { status: 'resolved', notes: 'Accepted existing approved decision' });
                          await loadData();
                        }}
                        style={{
                          background: '#0284c7',
                          border: 'none',
                          color: '#fff',
                          borderRadius: '4px',
                          padding: '4px 8px',
                          fontSize: '11px',
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        Accept Existing
                      </button>
                      <button
                        onClick={async () => {
                          await resolveConflict(c.id, { status: 'resolved', notes: 'Superseded by new recommendation' });
                          await loadData();
                        }}
                        style={{
                          background: '#10b981',
                          border: 'none',
                          color: '#fff',
                          borderRadius: '4px',
                          padding: '4px 8px',
                          fontSize: '11px',
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        Accept New
                      </button>
                    </div>
                  )}
                </div>

                <p style={{ fontSize: '13px', color: '#f8fafc', margin: 0, fontWeight: 500 }}>
                  {c.description}
                </p>

                {c.resolution && (
                  <p style={{ fontSize: '12px', color: '#10b981', margin: 0 }}>
                    <b>Resolution:</b> {c.resolution}
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL 1: MANUAL RESPONSE IMPORT MODAL                         */}
      {/* ============================================================== */}
      {importModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.75)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 5000,
            padding: '20px'
          }}
        >
          <div
            style={{
              background: '#0f172a',
              border: '1px solid var(--border-subtle)',
              borderRadius: '12px',
              padding: '24px',
              width: '100%',
              maxWidth: '650px',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                Import Assistant Response
              </h3>
              <button
                onClick={() => setImportModalOpen(false)}
                style={{ background: 'transparent', border: 'none', color: '#64748b', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <p style={{ fontSize: '12px', color: '#94a3b8', margin: 0 }}>
              Paste the text returned by <b>{importProvider}</b>. The response will be captured with audit classification <code>llm_claim</code> and will not alter confirmed facts without your approval.
            </p>

            <textarea
              placeholder="Paste raw response here..."
              value={importContent}
              onChange={e => setImportContent(e.target.value)}
              rows={10}
              style={{
                width: '100%',
                background: '#090d16',
                border: '1px solid var(--border-subtle)',
                borderRadius: '8px',
                padding: '12px',
                color: '#fff',
                fontSize: '12px',
                resize: 'vertical'
              }}
            />

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                onClick={() => setImportModalOpen(false)}
                style={{
                  background: 'transparent',
                  border: '1px solid var(--border-subtle)',
                  color: '#94a3b8',
                  borderRadius: '6px',
                  padding: '8px 16px',
                  fontSize: '13px',
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleSaveImportedResponse}
                disabled={!importContent.trim()}
                style={{
                  background: '#0284c7',
                  border: 'none',
                  color: '#fff',
                  borderRadius: '6px',
                  padding: '8px 16px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Save & Advance Step
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL 2: CROSS-ASSISTANT CRITIQUE MODAL                       */}
      {/* ============================================================== */}
      {critiqueModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.75)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 5000,
            padding: '20px'
          }}
        >
          <div
            style={{
              background: '#0f172a',
              border: '1px solid var(--border-subtle)',
              borderRadius: '12px',
              padding: '24px',
              width: '100%',
              maxWidth: '650px',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                Run Cross-Assistant Critique
              </h3>
              <button
                onClick={() => setCritiqueModalOpen(false)}
                style={{ background: 'transparent', border: 'none', color: '#64748b', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#cbd5e1', marginBottom: '6px' }}>
                Reviewer Assistant
              </label>
              <select
                value={critiqueReviewer}
                onChange={e => setCritiqueReviewer(e.target.value as ProviderId)}
                style={{
                  width: '100%',
                  background: '#090d16',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '8px',
                  padding: '8px 12px',
                  color: '#fff',
                  fontSize: '13px'
                }}
              >
                {PROVIDER_LIST.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#cbd5e1', marginBottom: '6px' }}>
                Critique / Review Notes
              </label>
              <textarea
                placeholder="Paste critique findings or manual assessment against acceptance criteria..."
                value={critiqueText}
                onChange={e => setCritiqueText(e.target.value)}
                rows={8}
                style={{
                  width: '100%',
                  background: '#090d16',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '8px',
                  padding: '12px',
                  color: '#fff',
                  fontSize: '12px',
                  resize: 'vertical'
                }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                onClick={() => setCritiqueModalOpen(false)}
                style={{
                  background: 'transparent',
                  border: '1px solid var(--border-subtle)',
                  color: '#94a3b8',
                  borderRadius: '6px',
                  padding: '8px 16px',
                  fontSize: '13px',
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleSubmitCritique}
                disabled={!critiqueText.trim()}
                style={{
                  background: '#0284c7',
                  border: 'none',
                  color: '#fff',
                  borderRadius: '6px',
                  padding: '8px 16px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Save Critique
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL 3: CONTROLLED MEMORY COMMIT MODAL                       */}
      {/* ============================================================== */}
      {commitModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.75)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 5000,
            padding: '20px'
          }}
        >
          <div
            style={{
              background: '#0f172a',
              border: '1px solid var(--border-subtle)',
              borderRadius: '12px',
              padding: '24px',
              width: '100%',
              maxWidth: '650px',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                Controlled Project Memory Commit
              </h3>
              <button
                onClick={() => setCommitModalOpen(false)}
                style={{ background: 'transparent', border: 'none', color: '#64748b', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <p style={{ fontSize: '12px', color: '#94a3b8', margin: 0 }}>
              Select which proposed items you approve to enter persistent project memory. Confirmed facts and approved decisions will be tagged with your explicit approval.
            </p>

            {/* Candidate Facts */}
            {commitCandidateFacts.length > 0 && (
              <div>
                <span style={{ fontSize: '12px', fontWeight: 600, color: '#cbd5e1', display: 'block', marginBottom: '6px' }}>
                  Extracted Project Facts & Constraints:
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {commitCandidateFacts.map((fact, idx) => (
                    <label key={idx} style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12px', color: '#e2e8f0', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={fact.selected}
                        onChange={e => {
                          const updated = [...commitCandidateFacts];
                          updated[idx].selected = e.target.checked;
                          setCommitCandidateFacts(updated);
                        }}
                      />
                      <span>{fact.content}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Candidate Decisions */}
            {commitCandidateDecisions.length > 0 && (
              <div>
                <span style={{ fontSize: '12px', fontWeight: 600, color: '#cbd5e1', display: 'block', marginBottom: '6px' }}>
                  Extracted Architectural & Product Decisions:
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {commitCandidateDecisions.map((dec, idx) => (
                    <label key={idx} style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12px', color: '#e2e8f0', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={dec.selected}
                        onChange={e => {
                          const updated = [...commitCandidateDecisions];
                          updated[idx].selected = e.target.checked;
                          setCommitCandidateDecisions(updated);
                        }}
                      />
                      <span><b>{dec.title}</b>: {dec.description}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Save as Artifact Checkbox */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <input
                type="checkbox"
                id="createArt"
                checked={commitCreateArtifact}
                onChange={e => setCommitCreateArtifact(e.target.checked)}
                style={{ cursor: 'pointer' }}
              />
              <label htmlFor="createArt" style={{ fontSize: '12px', color: '#cbd5e1', cursor: 'pointer' }}>
                Save full output as a tracked Project Artifact
              </label>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                onClick={() => setCommitModalOpen(false)}
                style={{
                  background: 'transparent',
                  border: '1px solid var(--border-subtle)',
                  color: '#94a3b8',
                  borderRadius: '6px',
                  padding: '8px 16px',
                  fontSize: '13px',
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleExecuteCommit}
                style={{
                  background: '#10b981',
                  border: 'none',
                  color: '#fff',
                  borderRadius: '6px',
                  padding: '8px 16px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Approve & Commit to Memory
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
