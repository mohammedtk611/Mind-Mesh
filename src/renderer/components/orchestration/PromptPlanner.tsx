import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../state/AppContext';
import {
  ExecutionPlanProposal,
  ExecutionPlanSnapshot,
  PlannedTaskProposal,
  PlanValidationResult,
  PlanningPreferences,
  AgentRoleType,
  ProviderId,
  PermissionLevel,
  ModelSelectionMode,
  TaskMutationOperation
} from '../../../shared/types';
import { PROVIDERS } from '../../../shared/constants';
import {
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Save,
  RotateCw,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Eye,
  Lock,
  Check,
  ChevronDown,
  ChevronUp,
  History,
  Shield,
  HelpCircle,
  X
} from 'lucide-react';

const VALID_ROLES: { id: AgentRoleType; label: string; isReadOnly: boolean }[] = [
  { id: 'research', label: 'Research Specialist (Read-Only)', isReadOnly: true },
  { id: 'planning', label: 'Planning Specialist', isReadOnly: false },
  { id: 'coding', label: 'Software Engineer', isReadOnly: false },
  { id: 'testing', label: 'QA Engineer', isReadOnly: false },
  { id: 'documentation', label: 'Technical Writer', isReadOnly: false },
  { id: 'review', label: 'Reviewer (Read-Only)', isReadOnly: true },
  { id: 'coordinator', label: 'Coordinator', isReadOnly: false },
  { id: 'code_reviewer', label: 'Code Reviewer (Read-Only)', isReadOnly: true },
  { id: 'qa_engineer', label: 'QA Verification Engineer', isReadOnly: false },
  { id: 'security_auditor', label: 'Security Auditor (Read-Only)', isReadOnly: true },
  { id: 'release_coordinator', label: 'Release Coordinator', isReadOnly: false },
  { id: 'custom', label: 'Custom Specialist', isReadOnly: false }
];

interface PromptPlannerProps {
  onCompiledWorkflow?: (workflowRunId: string) => void;
}

export const PromptPlanner: React.FC<PromptPlannerProps> = ({ onCompiledWorkflow }) => {
  const { activeProjectId } = useApp();

  // Prompt input state
  const [prompt, setPrompt] = useState<string>('');
  const [preferencesOpen, setPreferencesOpen] = useState<boolean>(false);
  const [preferredProvider, setPreferredProvider] = useState<ProviderId>('chatgpt');
  const [preferredExecutionMode, setPreferredExecutionMode] = useState<'sequential' | 'parallel'>('sequential');
  const [maxTasks, setMaxTasks] = useState<number>(5);
  const [mandateReviewer, setMandateReviewer] = useState<boolean>(false);

  // Operation state
  const [generating, setGenerating] = useState<boolean>(false);
  const [validating, setValidating] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [approving, setApproving] = useState<boolean>(false);
  const [revising, setRevising] = useState<boolean>(false);
  const [compiling, setCompiling] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Saved plans list
  const [savedPlans, setSavedPlans] = useState<ExecutionPlanProposal[]>([]);

  // Active plan & draft state
  const [plan, setPlan] = useState<ExecutionPlanProposal | null>(null);
  const [draftTitle, setDraftTitle] = useState<string>('');
  const [draftTasks, setDraftTasks] = useState<PlannedTaskProposal[]>([]);
  const [changeSummary, setChangeSummary] = useState<string>('');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);

  // Validation & Snapshots
  const [validationResult, setValidationResult] = useState<PlanValidationResult | null>(null);
  const [snapshots, setSnapshots] = useState<ExecutionPlanSnapshot[]>([]);
  const [snapshotsDrawerOpen, setSnapshotsDrawerOpen] = useState<boolean>(false);
  const [selectedSnapshot, setSelectedSnapshot] = useState<ExecutionPlanSnapshot | null>(null);
  const [contextDrawerOpen, setContextDrawerOpen] = useState<boolean>(false);

  // Auto-dismiss transient messages
  useEffect(() => {
    if (successMessage) {
      const timer = setTimeout(() => setSuccessMessage(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [successMessage]);

  // Load snapshots when plan is set
  const loadSnapshots = useCallback(async (planId: string) => {
    if (!activeProjectId || !window.mindmeshApi) return;
    try {
      const res = await window.mindmeshApi.planningListPlanSnapshots(planId, activeProjectId);
      if (res.ok) {
        setSnapshots(res.data);
      }
    } catch (err) {
      console.error('Failed to load snapshots:', err);
    }
  }, [activeProjectId]);

  // Load persisted plans for active project
  const loadSavedPlans = useCallback(async () => {
    if (!activeProjectId || !window.mindmeshApi) {
      setSavedPlans([]);
      return;
    }
    try {
      const res = await window.mindmeshApi.planningListPlans(activeProjectId);
      if (res.ok) {
        setSavedPlans(res.data);
        setPlan(prev => {
          if (prev && prev.projectId === activeProjectId) return prev;
          if (res.data.length > 0) {
            const latest = res.data[0];
            setDraftTitle(latest.title);
            setDraftTasks(latest.tasks);
            setValidationResult(latest.validation);
            setHasUnsavedChanges(false);
            loadSnapshots(latest.id);
            return latest;
          }
          setDraftTitle('');
          setDraftTasks([]);
          setValidationResult(null);
          return null;
        });
      }
    } catch (err) {
      console.error('Failed to load saved plans:', err);
    }
  }, [activeProjectId, loadSnapshots]);

  useEffect(() => {
    loadSavedPlans();
  }, [loadSavedPlans]);

  const handleSelectSavedPlan = async (planId: string) => {
    const chosen = savedPlans.find(p => p.id === planId);
    if (!chosen) return;
    setPlan(chosen);
    setDraftTitle(chosen.title);
    setDraftTasks(chosen.tasks);
    setValidationResult(chosen.validation);
    setHasUnsavedChanges(false);
    setErrorMessage(null);
    await loadSnapshots(chosen.id);
  };

  // 7. Compile Approved Plan into Executable Workflow Run
  const handleCompileApprovedPlan = async () => {
    if (!plan || !activeProjectId || !window.mindmeshApi) return;
    if (plan.status !== 'approved') {
      setErrorMessage('Approve the plan before compiling it into an executable workflow.');
      return;
    }
    setCompiling(true);
    setErrorMessage(null);
    try {
      const res = await window.mindmeshApi.planningCompileApprovedPlan(plan.id, activeProjectId);
      if (res.ok) {
        setPlan(prev => prev ? { ...prev, workflowRunId: res.data.workflowRunId } : null);
        setSuccessMessage(
          `Compiled approved plan (v${res.data.version}) into workflow "${res.data.workflowRunId}" (${res.data.stepCount} step(s), ${res.data.dependencyCount} dependency edge(s)).`
        );
        await loadSavedPlans();
        if (onCompiledWorkflow) {
          onCompiledWorkflow(res.data.workflowRunId);
        }
      } else {
        setErrorMessage(`Compilation failed: ${res.error.message}`);
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setCompiling(false);
    }
  };

  // Track unsaved changes
  useEffect(() => {
    if (!plan) {
      setHasUnsavedChanges(false);
      return;
    }
    const titleChanged = draftTitle.trim() !== plan.title;
    const tasksChanged = JSON.stringify(draftTasks) !== JSON.stringify(plan.tasks);
    setHasUnsavedChanges(titleChanged || tasksChanged);
  }, [draftTitle, draftTasks, plan]);

  // 1. Generate & Persist Plan Draft
  const handleGeneratePlan = async () => {
    if (!activeProjectId || !window.mindmeshApi) return;
    const trimmed = prompt.trim();
    if (trimmed.length < 5) {
      setErrorMessage('Please enter a descriptive prompt with at least 5 characters.');
      return;
    }
    if (trimmed.length > 10000) {
      setErrorMessage('Prompt exceeds maximum length of 10,000 characters.');
      return;
    }

    setGenerating(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const prefs: PlanningPreferences = {
        preferredProvider,
        preferredExecutionMode,
        maxTasks: Number(maxTasks) || 5,
        mandateReviewer
      };

      const res = await window.mindmeshApi.planningGeneratePlan(activeProjectId, trimmed, prefs);
      if (res.ok) {
        setPlan(res.data);
        setDraftTitle(res.data.title);
        setDraftTasks(res.data.tasks);
        setValidationResult(res.data.validation);
        setHasUnsavedChanges(false);
        setSuccessMessage(`Plan draft created and persisted (v${res.data.version}).`);
        await loadSnapshots(res.data.id);
        await loadSavedPlans();
      } else {
        setErrorMessage(res.error.message);
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  // 2. Batch Save Draft Changes
  const handleSaveDraftChanges = async () => {
    if (!plan || !activeProjectId || !window.mindmeshApi) return;
    if (!draftTitle.trim()) {
      setErrorMessage('Plan title cannot be empty.');
      return;
    }

    setSaving(true);
    setErrorMessage(null);
    try {
      // Build explicit task mutation operations
      const operations: TaskMutationOperation[] = [];
      const originalIds = new Set(plan.tasks.map(t => t.id));

      // 1. Removals: tasks that were in plan.tasks but are missing in draftTasks
      for (const orig of plan.tasks) {
        if (!draftTasks.some(t => t.id === orig.id)) {
          operations.push({ type: 'remove', taskId: orig.id });
        }
      }

      // 2. Updates & Adds
      for (const dt of draftTasks) {
        if (originalIds.has(dt.id)) {
          // Existing task: emit update operation
          operations.push({
            type: 'update',
            taskId: dt.id,
            changes: {
              title: dt.title,
              description: dt.description,
              expectedOutput: dt.expectedOutput,
              acceptanceCriteria: dt.acceptanceCriteria,
              dependencies: dt.dependencies,
              requiredCapabilities: dt.requiredCapabilities,
              suggestedAgentRole: dt.suggestedAgentRole,
              recommendedProvider: dt.recommendedProvider,
              recommendedModel: dt.recommendedModel,
              riskLevel: dt.riskLevel,
              permissionLevel: dt.permissionLevel,
              executionMode: dt.executionMode,
              reviewerRequired: dt.reviewerRequired
            }
          });
        } else {
          // New task: emit add operation without client-supplied ID
          const { id, isModelVerified, modelSelectionMode, modelNotes, ...cleanTask } = dt;
          operations.push({
            type: 'add',
            task: cleanTask
          });
        }
      }

      const res = await window.mindmeshApi.planningUpdatePlanDraft(
        plan.id,
        activeProjectId,
        {
          title: draftTitle.trim(),
          taskOperations: operations,
          changeSummary: changeSummary.trim() || undefined
        },
        plan.version
      );

      if (res.ok) {
        setPlan(res.data);
        setDraftTitle(res.data.title);
        setDraftTasks(res.data.tasks);
        setValidationResult(res.data.validation);
        setChangeSummary('');
        setHasUnsavedChanges(false);
        setSuccessMessage(`Draft successfully saved and updated to version ${res.data.version}.`);
      } else {
        setErrorMessage(`Failed to save draft: ${res.error.message}`);
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  // 3. Discard local draft edits
  const handleDiscardChanges = () => {
    if (!plan) return;
    setDraftTitle(plan.title);
    setDraftTasks(plan.tasks);
    setHasUnsavedChanges(false);
    setSuccessMessage('Local edits discarded; restored to persisted draft.');
  };

  // 4. Validate Persisted Plan
  const handleValidatePersistedPlan = async () => {
    if (!plan || !activeProjectId || !window.mindmeshApi) return;
    if (hasUnsavedChanges) {
      setErrorMessage('You have unsaved changes. Save changes to draft before validating persisted plan.');
      return;
    }

    setValidating(true);
    setErrorMessage(null);
    try {
      const res = await window.mindmeshApi.planningValidatePlan(plan.id, activeProjectId, plan.version);
      if (res.ok) {
        setValidationResult(res.data);
        if (res.data.isValid) {
          setSuccessMessage(`Plan v${plan.version} validated successfully with 0 errors.`);
        } else {
          setErrorMessage(`Validation found ${res.data.errors.length} issue(s). Check the validation report below.`);
        }
      } else {
        setErrorMessage(res.error.message);
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setValidating(false);
    }
  };

  // 5. Explicitly Approve Plan
  const handleApprovePlan = async () => {
    if (!plan || !activeProjectId || !window.mindmeshApi) return;
    if (hasUnsavedChanges) {
      setErrorMessage('Cannot approve plan with unsaved edits. Save your changes first.');
      return;
    }
    if (plan.analysis.clarificationNeeded) {
      setErrorMessage('Approval blocked: unresolved clarification questions must be addressed first.');
      return;
    }
    if (validationResult && !validationResult.isValid) {
      setErrorMessage('Approval blocked: resolve all validation errors before approval.');
      return;
    }

    setApproving(true);
    setErrorMessage(null);
    try {
      const res = await window.mindmeshApi.planningApprovePlan(
        plan.id,
        activeProjectId,
        plan.version,
        changeSummary.trim() || undefined
      );

      if (res.ok) {
        const snap = res.data;
        setPlan(prev => prev ? {
          ...prev,
          status: 'approved',
          approvedVersion: snap.version,
          approvedBy: snap.approvedBy,
          approvedAt: snap.approvedAt
        } : null);
        setSuccessMessage('Plan approved and immutable snapshot created. Ready to compile into an executable workflow.');
        await loadSnapshots(plan.id);
        await loadSavedPlans();
      } else {
        setErrorMessage(`Approval failed: ${res.error.message}`);
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setApproving(false);
    }
  };

  // 6. Create Revision Draft from Approved Plan
  const handleCreateRevisionDraft = async () => {
    if (!plan || !activeProjectId || !window.mindmeshApi) return;
    setRevising(true);
    setErrorMessage(null);
    try {
      const res = await window.mindmeshApi.planningCreateRevisionDraft(plan.id, activeProjectId, plan.version);
      if (res.ok) {
        setPlan(res.data);
        setDraftTitle(res.data.title);
        setDraftTasks(res.data.tasks);
        setValidationResult(res.data.validation);
        setHasUnsavedChanges(false);
        setSuccessMessage(`New editable draft revision created (v${res.data.version}). Previous snapshot preserved.`);
        await loadSnapshots(res.data.id);
      } else {
        setErrorMessage(`Failed to create revision: ${res.error.message}`);
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setRevising(false);
    }
  };

  // Task mutation helpers
  const updateTaskField = (taskIndex: number, field: keyof PlannedTaskProposal, value: unknown) => {
    if (plan?.status === 'approved') return;
    setDraftTasks(prev => {
      const copy = [...prev];
      const task = { ...copy[taskIndex], [field]: value };

      // Enforce read-only role constraints
      if (field === 'suggestedAgentRole') {
        const roleDef = VALID_ROLES.find(r => r.id === value);
        if (roleDef?.isReadOnly) {
          task.permissionLevel = 1;
        }
      }
      copy[taskIndex] = task;
      return copy;
    });
  };

  const addTask = () => {
    if (plan?.status === 'approved') return;
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newTask: PlannedTaskProposal = {
      id: tempId,
      title: 'New Planned Task',
      description: 'Describe the task deliverable and execution expectations',
      expectedOutput: 'Structured artifact or verified outcome',
      acceptanceCriteria: ['Task deliverable satisfies acceptance constraints.'],
      dependencies: draftTasks.length > 0 ? [draftTasks[draftTasks.length - 1].id] : [],
      requiredCapabilities: ['reasoning'],
      suggestedAgentRole: 'coding',
      recommendedProvider: 'chatgpt',
      recommendedModel: 'gpt-4o',
      modelSelectionMode: 'manual_web_ui',
      isModelVerified: true,
      riskLevel: 'medium',
      permissionLevel: 2,
      executionMode: 'sequential',
      reviewerRequired: false
    };
    setDraftTasks(prev => [...prev, newTask]);
    setHasUnsavedChanges(true);
  };

  const removeTask = (index: number) => {
    if (plan?.status === 'approved' || draftTasks.length <= 1) return;
    const targetId = draftTasks[index].id;

    // Reject removal if remaining tasks depend on it (prevent silent deletion)
    const dependentTasks = draftTasks.filter((t, i) => i !== index && (t.dependencies || []).includes(targetId));
    if (dependentTasks.length > 0) {
      setErrorMessage(
        `Cannot remove task "${targetId}": task(s) ${dependentTasks.map(d => `"${d.title || d.id}"`).join(', ')} depend on it. Please update their dependencies first.`
      );
      return;
    }

    setDraftTasks(prev => prev.filter((_, i) => i !== index));
  };

  const moveTask = (index: number, direction: 'up' | 'down') => {
    if (plan?.status === 'approved') return;
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= draftTasks.length) return;
    setDraftTasks(prev => {
      const copy = [...prev];
      const temp = copy[index];
      copy[index] = copy[targetIndex];
      copy[targetIndex] = temp;
      return copy;
    });
  };

  const addAcceptanceCriterion = (taskIndex: number) => {
    if (plan?.status === 'approved') return;
    setDraftTasks(prev => {
      const copy = [...prev];
      const task = { ...copy[taskIndex] };
      task.acceptanceCriteria = [...(task.acceptanceCriteria || []), 'New verification criterion'];
      copy[taskIndex] = task;
      return copy;
    });
  };

  const updateAcceptanceCriterion = (taskIndex: number, critIndex: number, text: string) => {
    if (plan?.status === 'approved') return;
    setDraftTasks(prev => {
      const copy = [...prev];
      const task = { ...copy[taskIndex] };
      const crits = [...(task.acceptanceCriteria || [])];
      crits[critIndex] = text;
      task.acceptanceCriteria = crits;
      copy[taskIndex] = task;
      return copy;
    });
  };

  const removeAcceptanceCriterion = (taskIndex: number, critIndex: number) => {
    if (plan?.status === 'approved') return;
    setDraftTasks(prev => {
      const copy = [...prev];
      const task = { ...copy[taskIndex] };
      task.acceptanceCriteria = (task.acceptanceCriteria || []).filter((_, i) => i !== critIndex);
      copy[taskIndex] = task;
      return copy;
    });
  };

  // Model capability tag formatter
  const renderModelCapabilityTag = (mode: ModelSelectionMode) => {
    if (mode === 'in_app_automated') {
      return (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            fontSize: '11px',
            fontWeight: 600,
            padding: '2px 8px',
            borderRadius: '6px',
            background: 'rgba(6, 182, 212, 0.15)',
            color: '#38bdf8',
            border: '1px solid rgba(56, 189, 248, 0.3)'
          }}
        >
          <Sparkles size={11} />
          Direct Local HTTP (Ollama) — Manual Handoff Also Available
        </span>
      );
    }
    if (mode === 'manual_web_ui') {
      return (
        <div style={{ display: 'inline-flex', flexDirection: 'column', gap: '2px' }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '11px',
              fontWeight: 600,
              padding: '2px 8px',
              borderRadius: '6px',
              background: 'rgba(245, 158, 11, 0.15)',
              color: '#fbbf24',
              border: '1px solid rgba(245, 158, 11, 0.3)'
            }}
          >
            <Eye size={11} />
            Manual Provider Website Selection Required
          </span>
          <span style={{ fontSize: '10px', color: '#94a3b8', fontStyle: 'italic' }}>
            Availability subject to user's provider account tier
          </span>
        </div>
      );
    }
    return (
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          fontSize: '11px',
          fontWeight: 500,
          padding: '2px 8px',
          borderRadius: '6px',
          background: 'rgba(148, 163, 184, 0.15)',
          color: '#cbd5e1',
          border: '1px solid rgba(148, 163, 184, 0.3)'
        }}
      >
        <HelpCircle size={11} />
        Unverified Recommendation
      </span>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', flex: 1, paddingBottom: '40px' }}>
      {/* Execution Pipeline Status Banner */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '10px 16px',
          background: 'rgba(30, 41, 59, 0.7)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '10px',
          fontSize: '12px',
          color: '#94a3b8'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Shield size={16} color="#38bdf8" />
          <span>
            <strong style={{ color: '#f8fafc' }}>Execution Pipeline Active:</strong> Plan objectives → Review &amp; approve → Compile to DAG workflow → Execute via manual assistant handoff &amp; import response (cloud auto-submit is not enabled).
          </span>
        </div>
        <span
          style={{
            background: 'rgba(16, 185, 129, 0.15)',
            color: '#6ee7b7',
            padding: '2px 8px',
            borderRadius: '4px',
            fontSize: '11px',
            fontWeight: 600
          }}
        >
          E.3.1 Integrity Active
        </span>
      </div>

      {/* Saved Plans Selector Bar */}
      {savedPlans.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            padding: '10px 16px',
            background: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '10px',
            flexWrap: 'wrap'
          }}
        >
          <span style={{ fontSize: '12px', fontWeight: 600, color: '#cbd5e1' }}>
            Saved Project Plans ({savedPlans.length}):
          </span>
          <select
            value={plan?.id || ''}
            onChange={e => handleSelectSavedPlan(e.target.value)}
            style={{
              flex: 1,
              minWidth: '240px',
              padding: '6px 10px',
              borderRadius: '6px',
              background: '#090d16',
              border: '1px solid var(--border-subtle)',
              color: '#f8fafc',
              fontSize: '12px'
            }}
          >
            {savedPlans.map(sp => (
              <option key={sp.id} value={sp.id}>
                [{sp.status.toUpperCase()} v{sp.version}] {sp.title}{sp.workflowRunId ? ' (Compiled)' : ''}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Alerts & Notifications */}
      {errorMessage && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 16px',
            background: 'rgba(239, 68, 68, 0.15)',
            border: '1px solid #ef4444',
            borderRadius: '10px',
            color: '#fca5a5',
            fontSize: '13px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <AlertTriangle size={18} />
            <span>{errorMessage}</span>
          </div>
          <button
            onClick={() => setErrorMessage(null)}
            style={{ background: 'transparent', border: 'none', color: '#fca5a5', cursor: 'pointer' }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {successMessage && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 16px',
            background: 'rgba(16, 185, 129, 0.15)',
            border: '1px solid #10b981',
            borderRadius: '10px',
            color: '#6ee7b7',
            fontSize: '13px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <CheckCircle2 size={18} />
            <span>{successMessage}</span>
          </div>
          <button
            onClick={() => setSuccessMessage(null)}
            style={{ background: 'transparent', border: 'none', color: '#6ee7b7', cursor: 'pointer' }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* SECTION 1: PROMPT INPUT & GENERATION CONTROLS */}
      <div
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '12px',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
              Natural-Language Project Prompt
            </h3>
            <p style={{ fontSize: '12px', color: '#94a3b8', margin: '4px 0 0 0' }}>
              Enter high-level requirements. MindMesh retrieves project memory, decomposes tasks, and recommends suitable LLMs.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPreferencesOpen(prev => !prev)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              background: 'rgba(255, 255, 255, 0.05)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '6px',
              color: '#94a3b8',
              fontSize: '12px',
              cursor: 'pointer'
            }}
          >
            <span>Planning Preferences</span>
            {preferencesOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>

        {/* Optional Preferences Drawer */}
        {preferencesOpen && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
              gap: '12px',
              padding: '12px',
              background: 'rgba(15, 23, 42, 0.6)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '8px'
            }}
          >
            <div>
              <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>
                Preferred Provider
              </label>
              <select
                value={preferredProvider}
                onChange={e => setPreferredProvider(e.target.value as ProviderId)}
                style={{
                  width: '100%',
                  padding: '6px 10px',
                  borderRadius: '6px',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  color: '#f8fafc',
                  fontSize: '12px'
                }}
              >
                {Object.keys(PROVIDERS).map(p => (
                  <option key={p} value={p}>{PROVIDERS[p as ProviderId].name}</option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>
                Execution Mode
              </label>
              <select
                value={preferredExecutionMode}
                onChange={e => setPreferredExecutionMode(e.target.value as 'sequential' | 'parallel')}
                style={{
                  width: '100%',
                  padding: '6px 10px',
                  borderRadius: '6px',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  color: '#f8fafc',
                  fontSize: '12px'
                }}
              >
                <option value="sequential">Sequential (Ordered DAG)</option>
                <option value="parallel">Parallel (Independent)</option>
              </select>
            </div>

            <div>
              <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>
                Max Planned Tasks
              </label>
              <input
                type="number"
                min={1}
                max={15}
                value={maxTasks}
                onChange={e => setMaxTasks(Math.max(1, Math.min(15, parseInt(e.target.value, 10) || 5)))}
                style={{
                  width: '100%',
                  padding: '6px 10px',
                  borderRadius: '6px',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  color: '#f8fafc',
                  fontSize: '12px'
                }}
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', paddingTop: '18px' }}>
              <input
                type="checkbox"
                id="mandateReviewer"
                checked={mandateReviewer}
                onChange={e => setMandateReviewer(e.target.checked)}
                style={{ accentColor: '#0284c7' }}
              />
              <label htmlFor="mandateReviewer" style={{ fontSize: '12px', color: '#e2e8f0', cursor: 'pointer' }}>
                Mandate Reviewer on Tasks
              </label>
            </div>
          </div>
        )}

        {/* Textarea & Submission Controls */}
        <div style={{ position: 'relative' }}>
          <textarea
            value={prompt}
            onChange={e => setPrompt(e.target.value)}
            disabled={generating}
            rows={4}
            placeholder="E.g., Implement an end-to-end user authentication flow with JWT tokens, refresh token rotation, bcrypt password hashing, and rate limiting..."
            style={{
              width: '100%',
              padding: '12px',
              borderRadius: '8px',
              background: 'rgba(15, 23, 42, 0.7)',
              border: '1px solid var(--border-subtle)',
              color: '#f8fafc',
              fontSize: '13px',
              lineHeight: '1.5',
              resize: 'vertical',
              boxSizing: 'border-box'
            }}
          />
          <div
            style={{
              position: 'absolute',
              right: '12px',
              bottom: '12px',
              fontSize: '11px',
              color: prompt.length > 9000 ? '#ef4444' : '#64748b'
            }}
          >
            {prompt.length.toLocaleString()} / 10,000 chars
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: '11px', color: '#64748b' }}>
            Minimum 5 characters • Deterministic grounding via RetrievalService
          </span>

          <button
            type="button"
            onClick={handleGeneratePlan}
            disabled={generating || prompt.trim().length < 5 || prompt.length > 10000}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 20px',
              borderRadius: '8px',
              background: generating || prompt.trim().length < 5 ? 'rgba(2, 132, 199, 0.4)' : '#0284c7',
              border: 'none',
              color: '#ffffff',
              fontSize: '13px',
              fontWeight: 600,
              cursor: generating || prompt.trim().length < 5 ? 'not-allowed' : 'pointer',
              transition: 'all 0.15s ease'
            }}
          >
            {generating ? (
              <>
                <RotateCw size={16} className="animate-spin" />
                <span>Analyzing & Decomposing...</span>
              </>
            ) : (
              <>
                <Sparkles size={16} />
                <span>Generate Plan Proposal</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* SECTION 2: ACTIVE PLAN DISPLAY & EDITOR */}
      {plan && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {/* Approved Snapshot Banner */}
          {plan.status === 'approved' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '16px 20px',
                background: 'rgba(16, 185, 129, 0.15)',
                border: '1px solid #10b981',
                borderRadius: '12px',
                flexWrap: 'wrap',
                gap: '12px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                <CheckCircle2 size={24} color="#10b981" style={{ marginTop: '2px' }} />
                <div>
                  <h4 style={{ fontSize: '15px', fontWeight: 600, color: '#6ee7b7', margin: 0 }}>
                    {plan.workflowRunId
                      ? 'Approved plan snapshot compiled to executable workflow.'
                      : 'Approved plan snapshot saved. Ready to compile and execute.'}
                  </h4>
                  <p style={{ fontSize: '12px', color: '#cbd5e1', margin: '4px 0 0 0' }}>
                    Approved by <strong style={{ color: '#fff' }}>{plan.approvedBy || 'local_desktop_user'}</strong> at {plan.approvedAt ? new Date(plan.approvedAt).toLocaleString() : 'just now'}. Immutable at version {plan.approvedVersion || plan.version}.
                    {plan.workflowRunId && (
                      <> • Run ID: <code>{plan.workflowRunId}</code></>
                    )}
                  </p>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={handleCompileApprovedPlan}
                  disabled={compiling}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 16px',
                    borderRadius: '6px',
                    background: '#0284c7',
                    border: 'none',
                    color: '#ffffff',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: compiling ? 'not-allowed' : 'pointer'
                  }}
                >
                  {compiling ? <RotateCw size={14} className="animate-spin" /> : <Sparkles size={14} />}
                  <span>{plan.workflowRunId ? 'Open Compiled Workflow' : 'Compile & Open Workflow'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleCreateRevisionDraft}
                  disabled={revising}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 16px',
                    borderRadius: '6px',
                    background: 'rgba(255, 255, 255, 0.1)',
                    border: '1px solid rgba(255, 255, 255, 0.2)',
                    color: '#ffffff',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: revising ? 'not-allowed' : 'pointer'
                  }}
                >
                  {revising ? <RotateCw size={14} className="animate-spin" /> : <Plus size={14} />}
                  <span>Create New Revision Draft</span>
                </button>
              </div>
            </div>
          )}

          {/* Unsaved Changes Indicator Banner */}
          {hasUnsavedChanges && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '12px 16px',
                background: 'rgba(245, 158, 11, 0.15)',
                border: '1px solid #f59e0b',
                borderRadius: '10px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#fbbf24', fontSize: '13px' }}>
                <AlertTriangle size={18} />
                <span>
                  <strong>Unsaved Changes:</strong> You have pending edits in this draft. Save changes to persist draft before approval.
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button
                  type="button"
                  onClick={handleDiscardChanges}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '6px',
                    background: 'transparent',
                    border: '1px solid rgba(245, 158, 11, 0.4)',
                    color: '#fbbf24',
                    fontSize: '12px',
                    cursor: 'pointer'
                  }}
                >
                  Discard
                </button>
                <button
                  type="button"
                  onClick={handleSaveDraftChanges}
                  disabled={saving}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '6px 14px',
                    borderRadius: '6px',
                    background: '#f59e0b',
                    border: 'none',
                    color: '#000000',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: saving ? 'not-allowed' : 'pointer'
                  }}
                >
                  {saving ? <RotateCw size={14} className="animate-spin" /> : <Save size={14} />}
                  <span>Save Changes</span>
                </button>
              </div>
            </div>
          )}

          {/* Clarification Alert Banner */}
          {plan.analysis.clarificationNeeded && (
            <div
              style={{
                padding: '16px',
                background: 'rgba(245, 158, 11, 0.15)',
                border: '1px solid #f59e0b',
                borderRadius: '12px',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#fbbf24' }}>
                <AlertTriangle size={20} />
                <span style={{ fontSize: '14px', fontWeight: 600 }}>
                  Requirements Clarification Required
                </span>
              </div>
              <p style={{ fontSize: '13px', color: '#fde68a', margin: 0 }}>
                {plan.analysis.clarificationQuestion || 'The prompt contains ambiguous or incomplete specifications.'}
              </p>
              <div style={{ fontSize: '11px', color: '#fbbf24', fontStyle: 'italic', marginTop: '4px' }}>
                * Explicit plan approval is blocked until requirements clarification is addressed.
              </div>
            </div>
          )}

          {/* Plan Header & Metadata Overview */}
          <div
            style={{
              background: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '12px',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
              <div style={{ flex: 1, minWidth: '280px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                  <span
                    style={{
                      background: plan.status === 'approved' ? '#10b981' : plan.status === 'validated' ? '#0284c7' : '#64748b',
                      color: '#ffffff',
                      padding: '2px 8px',
                      borderRadius: '4px',
                      fontSize: '11px',
                      fontWeight: 600,
                      textTransform: 'uppercase'
                    }}
                  >
                    {plan.status}
                  </span>
                  <span
                    style={{
                      background: 'rgba(255, 255, 255, 0.1)',
                      color: '#e2e8f0',
                      padding: '2px 8px',
                      borderRadius: '4px',
                      fontSize: '11px',
                      fontWeight: 600
                    }}
                  >
                    Version {plan.version}
                  </span>
                  <span style={{ fontSize: '11px', color: '#64748b' }}>
                    Plan ID: {plan.id}
                  </span>
                </div>

                {/* Editable Plan Title */}
                {plan.status !== 'approved' ? (
                  <input
                    type="text"
                    value={draftTitle}
                    onChange={e => setDraftTitle(e.target.value)}
                    placeholder="Plan Title"
                    style={{
                      width: '100%',
                      fontSize: '18px',
                      fontWeight: 600,
                      color: '#f8fafc',
                      background: 'rgba(15, 23, 42, 0.6)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: '6px',
                      padding: '8px 12px',
                      boxSizing: 'border-box'
                    }}
                  />
                ) : (
                  <h3 style={{ fontSize: '18px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                    {plan.title}
                  </h3>
                )}
              </div>

              {/* Action Toolbar */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => setContextDrawerOpen(prev => !prev)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 12px',
                    borderRadius: '6px',
                    background: 'rgba(255, 255, 255, 0.05)',
                    border: '1px solid var(--border-subtle)',
                    color: '#94a3b8',
                    fontSize: '12px',
                    cursor: 'pointer'
                  }}
                >
                  <Eye size={14} />
                  <span>Inspect Context</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSnapshotsDrawerOpen(prev => !prev)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 12px',
                    borderRadius: '6px',
                    background: 'rgba(255, 255, 255, 0.05)',
                    border: '1px solid var(--border-subtle)',
                    color: '#94a3b8',
                    fontSize: '12px',
                    cursor: 'pointer'
                  }}
                >
                  <History size={14} />
                  <span>Snapshots ({snapshots.length})</span>
                </button>

                <button
                  type="button"
                  onClick={handleValidatePersistedPlan}
                  disabled={validating || hasUnsavedChanges}
                  title={hasUnsavedChanges ? 'Save changes to draft before validating persisted plan' : undefined}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 14px',
                    borderRadius: '6px',
                    background: 'rgba(56, 189, 248, 0.1)',
                    border: '1px solid rgba(56, 189, 248, 0.3)',
                    color: '#38bdf8',
                    fontSize: '12px',
                    fontWeight: 500,
                    cursor: validating || hasUnsavedChanges ? 'not-allowed' : 'pointer'
                  }}
                >
                  {validating ? <RotateCw size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  <span>Validate Plan</span>
                </button>

                {plan.status !== 'approved' && (
                  <button
                    type="button"
                    onClick={handleApprovePlan}
                    disabled={
                      approving ||
                      hasUnsavedChanges ||
                      plan.analysis.clarificationNeeded ||
                      (validationResult !== null && !validationResult.isValid)
                    }
                    title={
                      hasUnsavedChanges
                        ? 'Save draft changes before approving'
                        : plan.analysis.clarificationNeeded
                        ? 'Unresolved clarification required'
                        : validationResult && !validationResult.isValid
                        ? 'Resolve validation errors before approving'
                        : undefined
                    }
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '8px 16px',
                      borderRadius: '6px',
                      background:
                        approving ||
                        hasUnsavedChanges ||
                        plan.analysis.clarificationNeeded ||
                        (validationResult !== null && !validationResult.isValid)
                          ? 'rgba(16, 185, 129, 0.3)'
                          : '#10b981',
                      border: 'none',
                      color: '#ffffff',
                      fontSize: '12px',
                      fontWeight: 600,
                      cursor:
                        approving ||
                        hasUnsavedChanges ||
                        plan.analysis.clarificationNeeded ||
                        (validationResult !== null && !validationResult.isValid)
                          ? 'not-allowed'
                          : 'pointer'
                    }}
                  >
                    {approving ? <RotateCw size={14} className="animate-spin" /> : <Check size={14} />}
                    <span>Approve Plan (v{plan.version})</span>
                  </button>
                )}
              </div>
            </div>

            {/* Read-only Original Prompt Display */}
            <div
              style={{
                padding: '12px',
                background: 'rgba(15, 23, 42, 0.4)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '8px'
              }}
            >
              <div style={{ fontSize: '11px', fontWeight: 600, color: '#94a3b8', marginBottom: '4px' }}>
                ORIGINAL PROMPT (PROVENANCE RECORD)
              </div>
              <p style={{ fontSize: '13px', color: '#cbd5e1', margin: 0, fontStyle: 'italic', lineHeight: '1.4' }}>
                "{plan.prompt}"
              </p>
            </div>

            {/* Plan Analysis Summary Cards */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '12px' }}>
              <div style={{ padding: '12px', background: 'rgba(15, 23, 42, 0.5)', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}>
                <span style={{ fontSize: '11px', fontWeight: 600, color: '#38bdf8' }}>OBJECTIVE</span>
                <p style={{ fontSize: '13px', color: '#e2e8f0', margin: '4px 0 0 0' }}>{plan.analysis.objective}</p>
              </div>

              <div style={{ padding: '12px', background: 'rgba(15, 23, 42, 0.5)', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}>
                <span style={{ fontSize: '11px', fontWeight: 600, color: '#38bdf8' }}>DELIVERABLES ({plan.analysis.deliverables.length})</span>
                <ul style={{ margin: '4px 0 0 0', paddingLeft: '16px', fontSize: '12px', color: '#cbd5e1' }}>
                  {plan.analysis.deliverables.map((d, i) => <li key={i}>{d}</li>)}
                </ul>
              </div>

              <div style={{ padding: '12px', background: 'rgba(15, 23, 42, 0.5)', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}>
                <span style={{ fontSize: '11px', fontWeight: 600, color: '#f59e0b' }}>CONSTRAINTS & ASSUMPTIONS</span>
                <div style={{ fontSize: '12px', color: '#cbd5e1', marginTop: '4px' }}>
                  {plan.analysis.constraints.length > 0 && (
                    <div>Constraints: {plan.analysis.constraints.join('; ')}</div>
                  )}
                  {plan.analysis.assumptions.length > 0 && (
                    <div style={{ marginTop: '2px' }}>Assumptions: {plan.analysis.assumptions.join('; ')}</div>
                  )}
                  {plan.analysis.constraints.length === 0 && plan.analysis.assumptions.length === 0 && (
                    <span style={{ color: '#64748b' }}>None identified</span>
                  )}
                </div>
              </div>

              <div style={{ padding: '12px', background: 'rgba(15, 23, 42, 0.5)', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}>
                <span style={{ fontSize: '11px', fontWeight: 600, color: '#ef4444' }}>IDENTIFIED RISKS ({plan.analysis.risks.length})</span>
                <ul style={{ margin: '4px 0 0 0', paddingLeft: '16px', fontSize: '12px', color: '#fca5a5' }}>
                  {plan.analysis.risks.map((r, i) => <li key={i}>{r}</li>)}
                </ul>
              </div>
            </div>
          </div>

          {/* Validation Report Panel */}
          {validationResult && (
            <div
              style={{
                background: 'var(--bg-card)',
                border: validationResult.isValid ? '1px solid rgba(16, 185, 129, 0.4)' : '1px solid rgba(239, 68, 68, 0.4)',
                borderRadius: '12px',
                padding: '16px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {validationResult.isValid ? (
                    <CheckCircle2 size={18} color="#10b981" />
                  ) : (
                    <AlertTriangle size={18} color="#ef4444" />
                  )}
                  <span style={{ fontSize: '14px', fontWeight: 600, color: validationResult.isValid ? '#6ee7b7' : '#fca5a5' }}>
                    {validationResult.isValid
                      ? 'Plan is Structurally and Logically Valid'
                      : `Validation Failed (${validationResult.errors.length} error(s))`}
                  </span>
                </div>
                <span style={{ fontSize: '11px', color: '#64748b' }}>
                  Validated against version {plan.version}
                </span>
              </div>

              {validationResult.errors.length > 0 && (
                <div style={{ marginTop: '8px' }}>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: '#ef4444', marginBottom: '4px' }}>Errors:</div>
                  <ul style={{ margin: 0, paddingLeft: '20px', color: '#fca5a5', fontSize: '12px' }}>
                    {validationResult.errors.map((e, i) => <li key={i}>{e}</li>)}
                  </ul>
                </div>
              )}

              {validationResult.hasCycles && validationResult.cycleNodes && (
                <div style={{ marginTop: '8px', padding: '8px', background: 'rgba(239, 68, 68, 0.1)', borderRadius: '6px' }}>
                  <span style={{ fontSize: '12px', fontWeight: 600, color: '#fca5a5' }}>Cyclic Dependency: </span>
                  <span style={{ fontSize: '12px', color: '#fca5a5', fontFamily: 'monospace' }}>
                    {validationResult.cycleNodes.join(' ➔ ')}
                  </span>
                </div>
              )}

              {validationResult.warnings.length > 0 && (
                <div style={{ marginTop: '8px' }}>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: '#f59e0b', marginBottom: '4px' }}>Warnings:</div>
                  <ul style={{ margin: 0, paddingLeft: '20px', color: '#fde68a', fontSize: '12px' }}>
                    {validationResult.warnings.map((w, i) => <li key={i}>{w}</li>)}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* SECTION 3: PLANNED TASK DECOMPOSITION & EDITABLE CARDS */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                  Planned Tasks ({draftTasks.length})
                </h3>
                <p style={{ fontSize: '12px', color: '#94a3b8', margin: '2px 0 0 0' }}>
                  Review and edit task decomposition, LLM recommendations, and permission levels.
                </p>
              </div>

              {plan.status !== 'approved' && (
                <button
                  type="button"
                  onClick={addTask}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 14px',
                    borderRadius: '6px',
                    background: 'rgba(255, 255, 255, 0.05)',
                    border: '1px solid var(--border-subtle)',
                    color: '#e2e8f0',
                    fontSize: '12px',
                    fontWeight: 500,
                    cursor: 'pointer'
                  }}
                >
                  <Plus size={14} />
                  <span>Add Task</span>
                </button>
              )}
            </div>

            {/* Task Cards List */}
            {draftTasks.map((task, idx) => {
              const roleDef = VALID_ROLES.find(r => r.id === task.suggestedAgentRole);
              const isReadOnlyRole = roleDef?.isReadOnly || false;

              return (
                <div
                  key={task.id || idx}
                  style={{
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '12px',
                    padding: '18px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '14px'
                  }}
                >
                  {/* Task Card Header */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <span
                        style={{
                          background: '#0284c7',
                          color: '#ffffff',
                          padding: '2px 8px',
                          borderRadius: '6px',
                          fontSize: '11px',
                          fontWeight: 700
                        }}
                      >
                        {task.id}
                      </span>
                      <span style={{ fontSize: '12px', color: '#64748b' }}>
                        Step {idx + 1} of {draftTasks.length}
                      </span>
                    </div>

                    {/* Task Reordering and Deletion */}
                    {plan.status !== 'approved' && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <button
                          type="button"
                          onClick={() => moveTask(idx, 'up')}
                          disabled={idx === 0}
                          title="Move task up"
                          style={{
                            padding: '4px',
                            background: 'transparent',
                            border: 'none',
                            color: idx === 0 ? '#475569' : '#94a3b8',
                            cursor: idx === 0 ? 'not-allowed' : 'pointer'
                          }}
                        >
                          <ArrowUp size={16} />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveTask(idx, 'down')}
                          disabled={idx === draftTasks.length - 1}
                          title="Move task down"
                          style={{
                            padding: '4px',
                            background: 'transparent',
                            border: 'none',
                            color: idx === draftTasks.length - 1 ? '#475569' : '#94a3b8',
                            cursor: idx === draftTasks.length - 1 ? 'not-allowed' : 'pointer'
                          }}
                        >
                          <ArrowDown size={16} />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeTask(idx)}
                          disabled={draftTasks.length <= 1}
                          title="Remove task"
                          style={{
                            padding: '4px',
                            background: 'transparent',
                            border: 'none',
                            color: draftTasks.length <= 1 ? '#475569' : '#fca5a5',
                            cursor: draftTasks.length <= 1 ? 'not-allowed' : 'pointer',
                            marginLeft: '6px'
                          }}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Task Title & Description Input */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '10px' }}>
                    <div>
                      <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>
                        Task Title
                      </label>
                      <input
                        type="text"
                        value={task.title}
                        disabled={plan.status === 'approved'}
                        onChange={e => updateTaskField(idx, 'title', e.target.value)}
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          borderRadius: '6px',
                          background: 'rgba(15, 23, 42, 0.6)',
                          border: '1px solid var(--border-subtle)',
                          color: '#f8fafc',
                          fontSize: '13px',
                          fontWeight: 500,
                          boxSizing: 'border-box'
                        }}
                      />
                    </div>

                    <div>
                      <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>
                        Description
                      </label>
                      <textarea
                        value={task.description}
                        disabled={plan.status === 'approved'}
                        rows={2}
                        onChange={e => updateTaskField(idx, 'description', e.target.value)}
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          borderRadius: '6px',
                          background: 'rgba(15, 23, 42, 0.6)',
                          border: '1px solid var(--border-subtle)',
                          color: '#f8fafc',
                          fontSize: '12px',
                          boxSizing: 'border-box'
                        }}
                      />
                    </div>

                    <div>
                      <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>
                        Expected Output
                      </label>
                      <input
                        type="text"
                        value={task.expectedOutput}
                        disabled={plan.status === 'approved'}
                        onChange={e => updateTaskField(idx, 'expectedOutput', e.target.value)}
                        style={{
                          width: '100%',
                          padding: '6px 12px',
                          borderRadius: '6px',
                          background: 'rgba(15, 23, 42, 0.6)',
                          border: '1px solid var(--border-subtle)',
                          color: '#f8fafc',
                          fontSize: '12px',
                          boxSizing: 'border-box'
                        }}
                      />
                    </div>
                  </div>

                  {/* Task Roles, Providers, and Recommendation Tags */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                      gap: '12px',
                      padding: '12px',
                      background: 'rgba(15, 23, 42, 0.4)',
                      borderRadius: '8px'
                    }}
                  >
                    <div>
                      <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>
                        Assigned Agent Role
                      </label>
                      <select
                        value={task.suggestedAgentRole}
                        disabled={plan.status === 'approved'}
                        onChange={e => updateTaskField(idx, 'suggestedAgentRole', e.target.value as AgentRoleType)}
                        style={{
                          width: '100%',
                          padding: '6px 10px',
                          borderRadius: '6px',
                          background: 'var(--bg-card)',
                          border: '1px solid var(--border-subtle)',
                          color: '#f8fafc',
                          fontSize: '12px'
                        }}
                      >
                        {VALID_ROLES.map(r => (
                          <option key={r.id} value={r.id}>{r.label}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>
                        Recommended Provider
                      </label>
                      <select
                        value={task.recommendedProvider}
                        disabled={plan.status === 'approved'}
                        onChange={e => {
                          const prov = e.target.value as ProviderId;
                          updateTaskField(idx, 'recommendedProvider', prov);
                          // Auto update model selection mode
                          const isOllama = prov === 'ollama';
                          updateTaskField(idx, 'modelSelectionMode', isOllama ? 'in_app_automated' : 'manual_web_ui');
                        }}
                        style={{
                          width: '100%',
                          padding: '6px 10px',
                          borderRadius: '6px',
                          background: 'var(--bg-card)',
                          border: '1px solid var(--border-subtle)',
                          color: '#f8fafc',
                          fontSize: '12px'
                        }}
                      >
                        {Object.keys(PROVIDERS).map(p => (
                          <option key={p} value={p}>{PROVIDERS[p as ProviderId].name}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>
                        Recommended Model
                      </label>
                      <input
                        type="text"
                        value={task.recommendedModel}
                        disabled={plan.status === 'approved'}
                        onChange={e => updateTaskField(idx, 'recommendedModel', e.target.value)}
                        style={{
                          width: '100%',
                          padding: '6px 10px',
                          borderRadius: '6px',
                          background: 'var(--bg-card)',
                          border: '1px solid var(--border-subtle)',
                          color: '#f8fafc',
                          fontSize: '12px',
                          boxSizing: 'border-box'
                        }}
                      />
                    </div>

                    <div>
                      <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>
                        Model Capability & Execution Mode
                      </label>
                      {renderModelCapabilityTag(task.modelSelectionMode)}
                    </div>
                  </div>

                  {/* Permission Level Selector with Level 4 Lockout */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '12px',
                      padding: '10px 12px',
                      background: 'rgba(15, 23, 42, 0.4)',
                      borderRadius: '8px'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                      <span style={{ fontSize: '12px', fontWeight: 600, color: '#e2e8f0' }}>Permission Level:</span>
                      {[
                        { level: 1, label: 'L1: Read-Only' },
                        { level: 2, label: 'L2: Scratchpad' },
                        { level: 3, label: 'L3: Workspace' }
                      ].map(p => {
                        const isLockedForRole = isReadOnlyRole && p.level > 1;
                        return (
                          <label
                            key={p.level}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '6px',
                              fontSize: '12px',
                              color: isLockedForRole ? '#64748b' : '#cbd5e1',
                              cursor: isLockedForRole || plan.status === 'approved' ? 'not-allowed' : 'pointer'
                            }}
                          >
                            <input
                              type="radio"
                              name={`perm-${task.id}`}
                              value={p.level}
                              disabled={isLockedForRole || plan.status === 'approved'}
                              checked={task.permissionLevel === p.level}
                              onChange={() => updateTaskField(idx, 'permissionLevel', p.level as PermissionLevel)}
                              style={{ accentColor: '#0284c7' }}
                            />
                            <span>{p.label}</span>
                          </label>
                        );
                      })}

                      {/* Level 4 Permanently Locked Out */}
                      <label
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          fontSize: '12px',
                          color: '#64748b',
                          cursor: 'not-allowed'
                        }}
                        title="Level 4 is permanently locked out for autonomous agents"
                      >
                        <input type="radio" disabled checked={false} />
                        <span style={{ textDecoration: 'line-through' }}>L4: System</span>
                        <Lock size={12} color="#64748b" />
                      </label>
                    </div>

                    {isReadOnlyRole && (
                      <span style={{ fontSize: '11px', color: '#f59e0b', fontStyle: 'italic' }}>
                        * Locked to L1 (Read-Only) for {task.suggestedAgentRole} role.
                      </span>
                    )}

                    {/* Execution mode: sequential or parallel */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '11px', color: '#94a3b8' }}>Execution Mode:</span>
                      <select
                        value={task.executionMode}
                        disabled={plan.status === 'approved'}
                        onChange={e => updateTaskField(idx, 'executionMode', e.target.value as 'sequential' | 'parallel')}
                        style={{
                          padding: '4px 8px',
                          borderRadius: '4px',
                          background: 'var(--bg-card)',
                          border: '1px solid var(--border-subtle)',
                          color: '#f8fafc',
                          fontSize: '11px'
                        }}
                      >
                        <option value="sequential">Sequential</option>
                        <option value="parallel">Parallel</option>
                      </select>
                    </div>
                  </div>

                  {/* Dependencies Selector */}
                  <div>
                    <label style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginBottom: '4px' }}>
                      Dependencies (Must complete before this task)
                    </label>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      {draftTasks
                        .filter(other => other.id !== task.id)
                        .map(other => {
                          const isDep = (task.dependencies || []).includes(other.id);
                          return (
                            <button
                              key={other.id}
                              type="button"
                              disabled={plan.status === 'approved'}
                              onClick={() => {
                                const currentDeps = task.dependencies || [];
                                const newDeps = isDep
                                  ? currentDeps.filter(d => d !== other.id)
                                  : [...currentDeps, other.id];
                                updateTaskField(idx, 'dependencies', newDeps);
                              }}
                              style={{
                                padding: '4px 10px',
                                borderRadius: '6px',
                                fontSize: '11px',
                                fontWeight: 500,
                                background: isDep ? '#0284c7' : 'rgba(255, 255, 255, 0.05)',
                                border: isDep ? '1px solid #38bdf8' : '1px solid var(--border-subtle)',
                                color: isDep ? '#ffffff' : '#94a3b8',
                                cursor: plan.status === 'approved' ? 'default' : 'pointer'
                              }}
                            >
                              {other.id}: {other.title.slice(0, 24)}...
                            </button>
                          );
                        })}
                      {draftTasks.length <= 1 && (
                        <span style={{ fontSize: '11px', color: '#64748b' }}>No other tasks available for dependency linkage.</span>
                      )}
                    </div>
                  </div>

                  {/* Acceptance Criteria */}
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <label style={{ fontSize: '11px', color: '#94a3b8' }}>
                        Acceptance Criteria ({task.acceptanceCriteria?.length || 0})
                      </label>
                      {plan.status !== 'approved' && (
                        <button
                          type="button"
                          onClick={() => addAcceptanceCriterion(idx)}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: '#38bdf8',
                            fontSize: '11px',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px'
                          }}
                        >
                          <Plus size={12} />
                          <span>Add Criterion</span>
                        </button>
                      )}
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {(task.acceptanceCriteria || []).map((crit, cIdx) => (
                        <div key={cIdx} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <input
                            type="text"
                            value={crit}
                            disabled={plan.status === 'approved'}
                            onChange={e => updateAcceptanceCriterion(idx, cIdx, e.target.value)}
                            style={{
                              flex: 1,
                              padding: '6px 10px',
                              borderRadius: '6px',
                              background: 'rgba(15, 23, 42, 0.6)',
                              border: '1px solid var(--border-subtle)',
                              color: '#cbd5e1',
                              fontSize: '12px'
                            }}
                          />
                          {plan.status !== 'approved' && task.acceptanceCriteria.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeAcceptanceCriterion(idx, cIdx)}
                              style={{ background: 'transparent', border: 'none', color: '#fca5a5', cursor: 'pointer' }}
                            >
                              <X size={14} />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* DRAWER: SNAPSHOT HISTORY DRAWER */}
      {snapshotsDrawerOpen && (
        <div
          style={{
            position: 'fixed',
            right: 0,
            top: 0,
            bottom: 0,
            width: '420px',
            background: 'var(--bg-card)',
            borderLeft: '1px solid var(--border-subtle)',
            boxShadow: '-4px 0 24px rgba(0, 0, 0, 0.5)',
            zIndex: 1000,
            padding: '24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
            overflowY: 'auto'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <History size={18} color="#38bdf8" />
              <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                Immutable Snapshots ({snapshots.length})
              </h3>
            </div>
            <button
              onClick={() => setSnapshotsDrawerOpen(false)}
              style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
            >
              <X size={18} />
            </button>
          </div>

          <p style={{ fontSize: '12px', color: '#94a3b8', margin: 0 }}>
            Every approved plan generates an immutable, read-only snapshot. Historical audit records cannot be altered or destroyed.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {snapshots.map(s => (
              <div
                key={s.id}
                onClick={() => setSelectedSnapshot(s)}
                style={{
                  padding: '12px',
                  borderRadius: '8px',
                  background: selectedSnapshot?.id === s.id ? 'rgba(56, 189, 248, 0.15)' : 'rgba(15, 23, 42, 0.6)',
                  border: selectedSnapshot?.id === s.id ? '1px solid #38bdf8' : '1px solid var(--border-subtle)',
                  cursor: 'pointer'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                  <span style={{ fontSize: '13px', fontWeight: 600, color: '#f8fafc' }}>
                    Snapshot v{s.version}
                  </span>
                  <span style={{ fontSize: '11px', color: '#10b981', fontWeight: 500 }}>
                    Approved
                  </span>
                </div>
                <div style={{ fontSize: '11px', color: '#94a3b8' }}>
                  By: {s.approvedBy} • {new Date(s.approvedAt).toLocaleString()}
                </div>
                {s.changeSummary && (
                  <div style={{ fontSize: '12px', color: '#cbd5e1', marginTop: '6px' }}>
                    Summary: {s.changeSummary}
                  </div>
                )}
                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                  Tasks: {s.snapshotData?.tasks?.length || 0} • Validated
                </div>
              </div>
            ))}

            {snapshots.length === 0 && (
              <div style={{ padding: '24px', textAlign: 'center', color: '#64748b', fontSize: '12px' }}>
                No snapshots created yet. Approve this plan to generate an immutable snapshot.
              </div>
            )}
          </div>
        </div>
      )}

      {/* DRAWER: GENUINELY RETRIEVED CONTEXT INSPECTOR */}
      {contextDrawerOpen && (
        <div
          style={{
            position: 'fixed',
            right: 0,
            top: 0,
            bottom: 0,
            width: '460px',
            background: 'var(--bg-card)',
            borderLeft: '1px solid var(--border-subtle)',
            boxShadow: '-4px 0 24px rgba(0, 0, 0, 0.5)',
            zIndex: 1000,
            padding: '24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
            overflowY: 'auto'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Eye size={18} color="#38bdf8" />
              <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                Grounding Project Context
              </h3>
            </div>
            <button
              onClick={() => setContextDrawerOpen(false)}
              style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
            >
              <X size={18} />
            </button>
          </div>

          <p style={{ fontSize: '12px', color: '#94a3b8', margin: 0 }}>
            Context retrieved by <code style={{ color: '#38bdf8' }}>RetrievalService</code> for this prompt. If no relevant memories exist, planning falls back gracefully to pure decomposition.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {/* Retrieval Failure Warning Banner */}
            {plan?.analysis.retrievalProvenance?.status === 'failed' && (
              <div
                style={{
                  padding: '12px',
                  borderRadius: '8px',
                  background: 'rgba(239, 68, 68, 0.15)',
                  border: '1px solid #ef4444',
                  color: '#fca5a5',
                  fontSize: '12px',
                  lineHeight: '1.4'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600, color: '#f87171', marginBottom: '4px' }}>
                  <AlertTriangle size={14} />
                  Context Retrieval Warning
                </div>
                Retrieval service encountered an error: {plan.analysis.retrievalProvenance.errorMessage || 'Knowledge base unavailable'}. Planning proceeded using prompt decomposition only.
              </div>
            )}

            {/* Token Budget / Omitted items notification */}
            {plan?.analysis.retrievalProvenance?.status === 'success' && (plan.analysis.retrievalProvenance.itemsOmitted > 0 || plan.analysis.retrievalProvenance.tokenBudgetExceeded) && (
              <div
                style={{
                  padding: '8px 12px',
                  borderRadius: '6px',
                  background: 'rgba(245, 158, 11, 0.15)',
                  border: '1px solid #f59e0b',
                  color: '#fcd34d',
                  fontSize: '11px'
                }}
              >
                ⚠️ {plan.analysis.retrievalProvenance.itemsOmitted} lower-priority record(s) omitted due to token budget constraint.
              </div>
            )}

            {/* Structured Retrieval Provenance Items */}
            {plan?.analysis.retrievalProvenance?.items && plan.analysis.retrievalProvenance.items.length > 0 ? (
              plan.analysis.retrievalProvenance.items.map((item, i) => (
                <div
                  key={item.recordId || i}
                  style={{
                    padding: '12px',
                    borderRadius: '8px',
                    background: 'rgba(15, 23, 42, 0.6)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 700,
                          textTransform: 'uppercase',
                          color: '#38bdf8',
                          background: 'rgba(56, 189, 248, 0.15)',
                          padding: '2px 6px',
                          borderRadius: '4px'
                        }}
                      >
                        {item.entityType}
                      </span>
                      {item.recordId && (
                        <span style={{ fontSize: '10px', color: '#64748b' }}>
                          #{item.recordId.slice(0, 10)}
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 600,
                          padding: '2px 6px',
                          borderRadius: '4px',
                          background: item.included !== false ? 'rgba(16, 185, 129, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                          color: item.included !== false ? '#34d399' : '#fbbf24',
                          border: `1px solid ${item.included !== false ? '#059669' : '#d97706'}`
                        }}
                      >
                        {item.included !== false ? 'Supplied to Planning' : 'Candidate (Omitted)'}
                      </span>
                      {item.relevanceScore !== undefined && (
                        <span style={{ fontSize: '11px', color: '#10b981', fontWeight: 600 }}>
                          {Math.round(item.relevanceScore)}% match
                        </span>
                      )}
                    </div>
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: '#f8fafc' }}>
                    {item.title}
                  </div>
                  {item.inclusionReason && (
                    <div style={{ fontSize: '11px', color: '#94a3b8', fontStyle: 'italic' }}>
                      Reason: {item.inclusionReason}
                    </div>
                  )}
                  {item.snippet && (
                    <div
                      style={{
                        fontSize: '11px',
                        color: '#cbd5e1',
                        background: 'rgba(0, 0, 0, 0.25)',
                        padding: '6px 8px',
                        borderRadius: '4px',
                        borderLeft: '2px solid #38bdf8'
                      }}
                    >
                      {item.snippet}
                    </div>
                  )}
                </div>
              ))
            ) : plan?.analysis.contextRequirements && plan.analysis.contextRequirements.length > 0 ? (
              // Fallback for plans without structured retrievalProvenance
              plan.analysis.contextRequirements.map((req, i) => (
                <div
                  key={i}
                  style={{
                    padding: '12px',
                    borderRadius: '8px',
                    background: 'rgba(15, 23, 42, 0.6)',
                    border: '1px solid var(--border-subtle)'
                  }}
                >
                  <div style={{ fontSize: '11px', color: '#38bdf8', fontWeight: 600, marginBottom: '2px' }}>
                    CONTEXT SIGNAL {i + 1}
                  </div>
                  <div style={{ fontSize: '12px', color: '#cbd5e1' }}>{req}</div>
                </div>
              ))
            ) : (
              <div style={{ padding: '24px', textAlign: 'center', color: '#64748b', fontSize: '12px' }}>
                No existing project context retrieved for this prompt.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
