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
  ArtifactType,
  StepExecutionRecord,
  ExecutionEvidenceRecord,
  StepRetryAuthorization,
  ExecutionArtifact,
  ProviderHealthDto,
  ProviderModelInfoDto,
  StepContextPreviewDto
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
    selectedWorkflowRunId,
    setSelectedWorkflowRunId,
    openAssistantPane,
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
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busyStepId, setBusyStepId] = useState<string | null>(null);

  // Per-step execution integrity records loaded from ExecutionDispatchService
  const [stepIntegrityMap, setStepIntegrityMap] = useState<Record<string, {
    records: StepExecutionRecord[];
    evidence: ExecutionEvidenceRecord[];
    retryAuthorizations: StepRetryAuthorization[];
    artifacts: ExecutionArtifact[];
  }>>({});

  // Uncertain Retry Authorization Modal
  const [retryAuthModal, setRetryAuthModal] = useState<{
    step: WorkflowStep;
    priorRecord: StepExecutionRecord;
  } | null>(null);
  const [retryAckChecked, setRetryAckChecked] = useState(false);
  const [retryRationale, setRetryRationale] = useState('');

  // Ollama Local Provider State
  const [ollamaEndpoint, setOllamaEndpoint] = useState('http://localhost:11434');
  const [ollamaTimeoutSec, setOllamaTimeoutSec] = useState(60);
  const [ollamaHealth, setOllamaHealth] = useState<ProviderHealthDto | null>(null);
  const [ollamaModels, setOllamaModels] = useState<ProviderModelInfoDto[]>([]);
  const [ollamaChecking, setOllamaChecking] = useState(false);
  const [ollamaConfigOpen, setOllamaConfigOpen] = useState(false);
  const [ollamaModelByStep, setOllamaModelByStep] = useState<Record<string, string>>({});
  const [ollamaDefaultModel, setOllamaDefaultModel] = useState<string>('');
  const [ollamaError, setOllamaError] = useState<string | null>(null);
  const [cancellingStepId, setCancellingStepId] = useState<string | null>(null);

  // Step Context Preview Drawer
  const [contextPreviewModal, setContextPreviewModal] = useState<StepContextPreviewDto | null>(null);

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

  // Reset stale workflow/context state when active project changes
  useEffect(() => {
    setSelectedRunId(null);
    setSelectedRunDetails(null);
    setStepIntegrityMap({});
    setSelectedResponseId(null);
    setActiveReviews([]);
    setContextPreviewModal(null);
    setStatusError(null);
    setStatusMessage(null);
  }, [activeProjectId]);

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

  // Load selected run details & execution integrity records
  const refreshSelectedRun = useCallback(async (runId: string | null) => {
    if (!runId) {
      setSelectedRunDetails(null);
      setStepIntegrityMap({});
      return;
    }
    const details = await getWorkflowRunDetails(runId);
    setSelectedRunDetails(details);

    if (details && window.mindmeshApi?.executionGetStepRecords) {
      const entries = await Promise.all(
        details.steps.map(async (step): Promise<[string, {
          records: StepExecutionRecord[];
          evidence: ExecutionEvidenceRecord[];
          retryAuthorizations: StepRetryAuthorization[];
          artifacts: ExecutionArtifact[];
        }]> => {
          try {
            const data = await window.mindmeshApi.executionGetStepRecords(details.run.id, step.id);
            return [step.id, data];
          } catch {
            return [step.id, { records: [], evidence: [], retryAuthorizations: [], artifacts: [] }];
          }
        })
      );
      const nextMap: typeof stepIntegrityMap = {};
      for (const [sid, data] of entries) nextMap[sid] = data;
      setStepIntegrityMap(nextMap);
    }
  }, [getWorkflowRunDetails]);

  useEffect(() => {
    refreshSelectedRun(selectedRunId);
  }, [selectedRunId, refreshSelectedRun]);

  // Honor external workflow navigation (e.g., from PromptPlanner compile)
  useEffect(() => {
    if (selectedWorkflowRunId) {
      setSelectedRunId(selectedWorkflowRunId);
      setActiveSubTab('runs');
      loadData();
      refreshSelectedRun(selectedWorkflowRunId);
      setSelectedWorkflowRunId(null);
    }
  }, [selectedWorkflowRunId, setSelectedWorkflowRunId, loadData, refreshSelectedRun]);

  // Auto-dismiss transient success messages
  useEffect(() => {
    if (statusMessage) {
      const t = setTimeout(() => setStatusMessage(null), 6000);
      return () => clearTimeout(t);
    }
  }, [statusMessage]);

  // Check Ollama local server health & installed models
  const refreshOllamaStatus = useCallback(async (overrideEndpoint?: string) => {
    if (!window.mindmeshApi?.providerCheckOllamaHealth) return;
    setOllamaChecking(true);
    setOllamaError(null);
    try {
      const cfg = await window.mindmeshApi.providerGetOllamaConfig().catch(() => null);
      const endpointToCheck = overrideEndpoint ?? cfg?.baseUrl ?? ollamaEndpoint;
      if (cfg && !overrideEndpoint) {
        setOllamaEndpoint(cfg.baseUrl);
        setOllamaTimeoutSec(Math.max(5, Math.round(cfg.defaultTimeoutMs / 1000)));
        if (cfg.defaultModel) setOllamaDefaultModel(cfg.defaultModel);
      }
      const health = await window.mindmeshApi.providerCheckOllamaHealth(endpointToCheck);
      setOllamaHealth(health);
      if (health.available) {
        const models = await window.mindmeshApi.providerListOllamaModels(endpointToCheck);
        setOllamaModels(models);
      } else {
        setOllamaModels([]);
        setOllamaError(health.error || `Ollama is unreachable at ${endpointToCheck}.`);
      }
    } catch (err: unknown) {
      setOllamaModels([]);
      setOllamaError(err instanceof Error ? err.message : String(err));
    } finally {
      setOllamaChecking(false);
    }
  }, [ollamaEndpoint]);

  useEffect(() => {
    refreshOllamaStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSaveOllamaConfig = async () => {
    if (!window.mindmeshApi?.providerSetOllamaConfig) return;
    setOllamaError(null);
    try {
      const updated = await window.mindmeshApi.providerSetOllamaConfig({
        baseUrl: ollamaEndpoint.trim(),
        defaultTimeoutMs: Math.max(5, Number(ollamaTimeoutSec) || 60) * 1000,
        defaultModel: ollamaDefaultModel || undefined
      });
      setOllamaEndpoint(updated.baseUrl);
      setOllamaTimeoutSec(Math.round(updated.defaultTimeoutMs / 1000));
      if (updated.defaultModel) setOllamaDefaultModel(updated.defaultModel);
      setOllamaConfigOpen(false);
      await refreshOllamaStatus(updated.baseUrl);
      setStatusMessage(`Updated Ollama endpoint to ${updated.baseUrl}.`);
    } catch (err: unknown) {
      setOllamaError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExecuteOllamaStep = async (step: WorkflowStep) => {
    if (!window.mindmeshApi?.executionExecuteOllamaStep) return;
    const selectedModel = ollamaModelByStep[step.id] || step.modelId || ollamaDefaultModel || ollamaModels[0]?.name || '';
    if (!selectedModel) {
      setStatusError('No installed Ollama model selected. Refresh Ollama status or install a model first.');
      return;
    }
    setBusyStepId(step.id);
    setStatusError(null);
    // Persist user's last selected Ollama model cleanly
    window.mindmeshApi.providerSetOllamaConfig?.({ defaultModel: selectedModel }).catch(() => {});
    setOllamaDefaultModel(selectedModel);
    try {
      const res = await window.mindmeshApi.executionExecuteOllamaStep(step.id, {
        modelId: selectedModel,
        timeoutMs: Math.max(5, Number(ollamaTimeoutSec) || 60) * 1000,
        autoComplete: !step.reviewerRequired,
        operator: 'local_desktop_user'
      });
      if (!res.validationPassed) {
        setStatusError(`Ollama response received from "${selectedModel}", but objective validation failed.`);
      } else if (res.awaitingReview) {
        setSelectedResponseId(res.response.id);
        setStatusMessage(`Ollama (${selectedModel}) executed in ${res.durationMs} ms (provenance: application_executed). Awaiting human review approval.`);
      } else {
        setStatusMessage(`Ollama (${selectedModel}) executed in ${res.durationMs} ms, validated, and completed via authoritative scheduler.`);
      }
      await loadData();
      await refreshSelectedRun(res.run.id);
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : String(err));
      await loadData();
      if (selectedRunId) await refreshSelectedRun(selectedRunId);
    } finally {
      setBusyStepId(null);
      setCancellingStepId(null);
    }
  };

  const handleCancelOllamaStep = async (step: WorkflowStep) => {
    if (!window.mindmeshApi?.executionCancelOllamaStep || !selectedRunId) return;
    setCancellingStepId(step.id);
    setStatusError(null);
    try {
      // Query fresh records so we target ONLY this step's active execution record
      const stepData = await window.mindmeshApi.executionGetStepRecords(selectedRunId, step.id);
      const activeRec = stepData.records.find(r => r.executionType === 'local_ollama' && !['completed', 'failed', 'cancelled'].includes(r.executionState));
      if (!activeRec) {
        setStatusMessage('No active in-flight Ollama request found for this step.');
        return;
      }
      const res = await window.mindmeshApi.executionCancelOllamaStep(activeRec.id);
      if (res.cancelled) {
        setStatusMessage(
          `Cancellation requested for attempt #${activeRec.attemptNumber}. If the request was already dispatched, outcome will be marked uncertain.`
        );
      } else {
        setStatusMessage(`Attempt #${activeRec.attemptNumber} is no longer active in-flight.`);
      }
      await refreshSelectedRun(selectedRunId);
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : String(err));
    } finally {
      setCancellingStepId(null);
    }
  };

  const handleInspectStepContext = async (stepId: string) => {
    if (!window.mindmeshApi?.executionGetStepContextPreview) return;
    setStatusError(null);
    try {
      const preview = await window.mindmeshApi.executionGetStepContextPreview(stepId);
      setContextPreviewModal(preview);
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : String(err));
    }
  };

  // Handle Copy Prompt (+ legal transition handoff_presented -> clipboard_copied)
  const handleCopy = async (id: string, text: string, activeExec?: StepExecutionRecord) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);

    if (activeExec && activeExec.executionState === 'handoff_presented' && window.mindmeshApi?.executionTransitionState) {
      try {
        await window.mindmeshApi.executionTransitionState(activeExec.id, 'clipboard_copied');
        await refreshSelectedRun(selectedRunId);
      } catch (err: unknown) {
        setStatusError(err instanceof Error ? err.message : String(err));
      }
    }
  };

  // Prepare Context Snapshot & Start Manual Handoff Dispatch for a Step
  const handlePrepareStepDispatch = async (step: WorkflowStep, retryAuthorizationId?: string) => {
    if (!window.mindmeshApi?.executionPrepareStepDispatch) return;
    setBusyStepId(step.id);
    setStatusError(null);
    try {
      const res = await window.mindmeshApi.executionPrepareStepDispatch(step.id, {
        operator: 'local_desktop_user',
        retryAuthorizationId: retryAuthorizationId || null
      });
      setStatusMessage(
        `Prepared handoff for "${step.title || step.name}" (attempt #${res.executionRecord.attemptNumber}, snapshot ${res.contextSnapshotId}). Copy prompt into ${res.executionRecord.provider} and import the response.`
      );
      await loadData();
      await refreshSelectedRun(res.run.id);
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStepId(null);
    }
  };

  // Transition Active Execution Record State
  const handleTransitionExecution = async (
    execRecord: StepExecutionRecord,
    targetState: 'clipboard_copied' | 'user_submitted' | 'submission_outcome_uncertain' | 'failed' | 'cancelled',
    options?: { reason?: string; isOutcomeUncertain?: boolean }
  ) => {
    if (!window.mindmeshApi?.executionTransitionState) return;
    setStatusError(null);
    try {
      await window.mindmeshApi.executionTransitionState(execRecord.id, targetState, options);
      setStatusMessage(`Execution attempt #${execRecord.attemptNumber} transitioned to "${targetState}".`);
      await refreshSelectedRun(selectedRunId);
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : String(err));
    }
  };

  // Authoritative Complete Step (used after manual review approval)
  const handleCompleteStep = async (step: WorkflowStep) => {
    if (!window.mindmeshApi?.executionCompleteStep) return;
    setBusyStepId(step.id);
    setStatusError(null);
    try {
      const res = await window.mindmeshApi.executionCompleteStep(step.id);
      setStatusMessage(
        `Step "${step.title || step.name}" completed. Workflow status: ${res.workflowStatus}.`
      );
      await loadData();
      await refreshSelectedRun(selectedRunId);
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStepId(null);
    }
  };

  // Authorize Uncertain Retry
  const handleAuthorizeUncertainRetry = async () => {
    if (!retryAuthModal || !window.mindmeshApi?.executionCreateRetryAuthorization) return;
    if (!retryAckChecked || !retryRationale.trim()) {
      setStatusError('You must acknowledge uncertainty and enter a risk-acceptance rationale.');
      return;
    }
    setStatusError(null);
    try {
      const { step, priorRecord } = retryAuthModal;
      const auth = await window.mindmeshApi.executionCreateRetryAuthorization({
        projectId: priorRecord.projectId,
        workflowRunId: priorRecord.workflowRunId,
        workflowStepId: step.id,
        priorExecutionRecordId: priorRecord.id,
        authorizedBy: 'local_desktop_user',
        acknowledgeUncertainty: true,
        riskAcceptanceRationale: retryRationale.trim()
      });
      setRetryAuthModal(null);
      setRetryAckChecked(false);
      setRetryRationale('');
      if (step.status === 'failed' || step.status === 'cancelled') {
        await retryWorkflowStep(step.id);
      }
      await handlePrepareStepDispatch(step, auth.id);
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : String(err));
    }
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

  // Submit Manual Response Import (routes through ExecutionDispatchService + authoritative scheduler)
  const handleSaveImportedResponse = async () => {
    if (!importContent.trim() || !activeProjectId) return;
    setStatusError(null);
    try {
      const targetStep = selectedRunDetails?.steps.find(s => s.id === importStepId);
      if (selectedRunDetails && importStepId && window.mindmeshApi?.executionImportStepResponse) {
        const res = await window.mindmeshApi.executionImportStepResponse({
          projectId: activeProjectId,
          taskId: selectedRunDetails.run.taskId || undefined,
          workflowRunId: selectedRunDetails.run.id,
          workflowStepId: importStepId,
          provider: importProvider,
          captureMethod: 'user_import',
          rawContent: importContent.trim(),
          autoComplete: !targetStep?.reviewerRequired
        });

        setImportModalOpen(false);
        setImportContent('');

        if (res.validationPassed === false) {
          setStatusError('Imported response failed objective validation. Inspect the step error and retry or re-import.');
        } else if (res.awaitingReview) {
          setSelectedResponseId(res.response.id);
          setStatusMessage(
            `Response imported with provenance "user_reported". Step requires human review approval before completion — open "Review & Critique" to approve.`
          );
        } else {
          setStatusMessage(
            `Response imported, validated (provenance: user_reported), and step completed via authoritative scheduler. Workflow status: ${res.run.status}.`
          );
        }

        await loadData();
        await refreshSelectedRun(selectedRunDetails.run.id);
        return;
      }

      // Fallback for standalone capture without workflow step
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
        await refreshSelectedRun(selectedRunId);
      }
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : String(err));
    }
  };

  // Submit Review Critique (links response's workflowRunId & workflowStepId!)
  const handleSubmitCritique = async () => {
    if (!selectedResponseId || !critiqueText.trim()) return;
    setStatusError(null);
    try {
      const targetResp = allResponses.find(r => r.id === selectedResponseId);
      await createReview({
        workflowRunId: targetResp?.workflowRunId || undefined,
        workflowStepId: targetResp?.workflowStepId || undefined,
        responseId: selectedResponseId,
        reviewerProvider: critiqueReviewer,
        rawCritique: critiqueText.trim()
      });
      setCritiqueModalOpen(false);
      setCritiqueText('');
      const updated = await getReviews(selectedResponseId);
      setActiveReviews(updated);
      setStatusMessage('Critique saved. Record a human approval/rejection decision below.');
      await loadData();
      if (selectedRunId) await refreshSelectedRun(selectedRunId);
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : String(err));
    }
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

      {/* Ollama Local Execution Provider Status Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: 'rgba(15, 23, 42, 0.7)',
          border: ollamaHealth?.available ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid var(--border-subtle)',
          borderRadius: '10px',
          padding: '10px 16px',
          flexWrap: 'wrap',
          gap: '10px',
          fontSize: '12px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <span
            style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              background: ollamaChecking ? '#f59e0b' : ollamaHealth?.available ? '#10b981' : '#ef4444'
            }}
          />
          <strong style={{ color: '#f8fafc' }}>Local Provider (Ollama):</strong>
          <span style={{ color: ollamaHealth?.available ? '#6ee7b7' : '#fca5a5' }}>
            {ollamaChecking
              ? 'Checking...'
              : ollamaHealth?.available
              ? `Connected (${ollamaModels.length} model${ollamaModels.length === 1 ? '' : 's'} installed${ollamaHealth.version ? `, v${ollamaHealth.version}` : ''})`
              : 'Unavailable'}
          </span>
          <code style={{ color: '#94a3b8', fontSize: '11px' }}>{ollamaEndpoint}</code>
          <span style={{ color: '#64748b', fontSize: '11px' }}>
            • Cloud web assistants use manual handoff
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            onClick={() => setOllamaConfigOpen(prev => !prev)}
            style={{
              background: 'rgba(255, 255, 255, 0.05)',
              border: '1px solid var(--border-subtle)',
              color: '#cbd5e1',
              borderRadius: '6px',
              padding: '4px 10px',
              fontSize: '11px',
              cursor: 'pointer'
            }}
          >
            Configure
          </button>
          <button
            onClick={() => refreshOllamaStatus()}
            disabled={ollamaChecking}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              background: 'rgba(56, 189, 248, 0.15)',
              border: '1px solid rgba(56, 189, 248, 0.4)',
              color: '#38bdf8',
              borderRadius: '6px',
              padding: '4px 10px',
              fontSize: '11px',
              cursor: ollamaChecking ? 'not-allowed' : 'pointer'
            }}
          >
            <RefreshCw size={12} className={ollamaChecking ? 'animate-spin' : ''} />
            <span>{ollamaHealth?.available ? 'Refresh Models' : 'Retry Connection'}</span>
          </button>
        </div>

        {ollamaError && !ollamaChecking && (
          <div style={{ width: '100%', fontSize: '11px', color: '#fca5a5' }}>
            {ollamaError}
          </div>
        )}

        {ollamaConfigOpen && (
          <div style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '10px', paddingTop: '8px', borderTop: '1px solid var(--border-subtle)', flexWrap: 'wrap' }}>
            <label style={{ fontSize: '11px', color: '#94a3b8' }}>Endpoint:</label>
            <input
              type="text"
              value={ollamaEndpoint}
              onChange={e => setOllamaEndpoint(e.target.value)}
              style={{
                flex: 1,
                minWidth: '220px',
                background: '#090d16',
                border: '1px solid var(--border-subtle)',
                borderRadius: '6px',
                padding: '5px 8px',
                color: '#f8fafc',
                fontSize: '12px'
              }}
            />
            <label style={{ fontSize: '11px', color: '#94a3b8' }}>Timeout (s):</label>
            <input
              type="number"
              min={5}
              max={600}
              value={ollamaTimeoutSec}
              onChange={e => setOllamaTimeoutSec(Math.max(5, Number(e.target.value) || 60))}
              style={{
                width: '70px',
                background: '#090d16',
                border: '1px solid var(--border-subtle)',
                borderRadius: '6px',
                padding: '5px 8px',
                color: '#f8fafc',
                fontSize: '12px'
              }}
            />
            <button
              onClick={handleSaveOllamaConfig}
              style={{
                background: '#0284c7',
                border: 'none',
                color: '#fff',
                borderRadius: '6px',
                padding: '5px 12px',
                fontSize: '11px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Save &amp; Check
            </button>
          </div>
        )}
      </div>

      {/* Status Error & Success Banners */}
      {statusError && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 16px',
            background: 'rgba(239, 68, 68, 0.15)',
            border: '1px solid #ef4444',
            borderRadius: '10px',
            color: '#fca5a5',
            fontSize: '13px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <AlertTriangle size={16} />
            <span>{statusError}</span>
          </div>
          <button
            onClick={() => setStatusError(null)}
            style={{ background: 'transparent', border: 'none', color: '#fca5a5', cursor: 'pointer' }}
          >
            ✕
          </button>
        </div>
      )}

      {statusMessage && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 16px',
            background: 'rgba(16, 185, 129, 0.15)',
            border: '1px solid #10b981',
            borderRadius: '10px',
            color: '#6ee7b7',
            fontSize: '13px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <CheckCircle2 size={16} />
            <span>{statusMessage}</span>
          </div>
          <button
            onClick={() => setStatusMessage(null)}
            style={{ background: 'transparent', border: 'none', color: '#6ee7b7', cursor: 'pointer' }}
          >
            ✕
          </button>
        </div>
      )}

      {/* ============================================================== */}
      {/* SUB-VIEW 0: PROMPT-DRIVEN PLANNING & TASK DECOMPOSITION        */}
      {/* ============================================================== */}
      {activeSubTab === 'planner' && (
        <PromptPlanner
          onCompiledWorkflow={async (workflowRunId) => {
            await loadData();
            setSelectedRunId(workflowRunId);
            await refreshSelectedRun(workflowRunId);
            setActiveSubTab('runs');
          }}
        />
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
                          setStatusError(null);
                          try {
                            await startWorkflowRun(selectedRunDetails.run.id);
                            await loadData();
                            await refreshSelectedRun(selectedRunDetails.run.id);
                          } catch (err: unknown) {
                            setStatusError(err instanceof Error ? err.message : String(err));
                          }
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
                          setStatusError(null);
                          try {
                            await resumeWorkflowRun(selectedRunDetails.run.id);
                            await loadData();
                            await refreshSelectedRun(selectedRunDetails.run.id);
                          } catch (err: unknown) {
                            setStatusError(err instanceof Error ? err.message : String(err));
                          }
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
                          await refreshSelectedRun(selectedRunDetails.run.id);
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
                          await refreshSelectedRun(selectedRunDetails.run.id);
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

                {/* Side-by-Side Comparison Panel when 2+ assistant outputs exist in this run */}
                {selectedRunDetails.responses.length >= 2 && (
                  <div
                    style={{
                      background: 'rgba(15, 23, 42, 0.55)',
                      border: '1px solid rgba(56, 189, 248, 0.25)',
                      borderRadius: '10px',
                      padding: '14px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <h4 style={{ fontSize: '13px', fontWeight: 600, color: '#38bdf8', margin: 0 }}>
                        Side-by-Side Output Comparison ({selectedRunDetails.responses.length} Responses)
                      </h4>
                      <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                        Disagreements preserved — review before promoting to memory
                      </span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px' }}>
                      {selectedRunDetails.responses.map(resp => {
                        const matchedStep = selectedRunDetails.steps.find(s => s.id === resp.workflowStepId);
                        return (
                          <div
                            key={resp.id}
                            style={{
                              background: '#090d16',
                              border: '1px solid var(--border-subtle)',
                              borderRadius: '8px',
                              padding: '10px',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '6px'
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: '12px', color: '#f8fafc' }}>
                                {resp.provider}{resp.assistantId && resp.assistantId !== resp.provider ? ` (${resp.assistantId})` : ''}
                              </strong>
                              <span style={{ fontSize: '10px', color: resp.captureMethod === 'automated_api' ? '#6ee7b7' : '#fbbf24', fontWeight: 600 }}>
                                {resp.captureMethod === 'automated_api' ? 'application_executed' : 'user_reported'}
                              </span>
                            </div>
                            <div style={{ fontSize: '10px', color: '#64748b' }}>
                              Step: {matchedStep?.title || matchedStep?.name || resp.workflowStepId || '—'} • Verification: {resp.verificationStatus} • Review: {resp.reviewStatus}
                            </div>
                            <pre style={{ margin: 0, fontSize: '11px', color: '#cbd5e1', whiteSpace: 'pre-wrap', maxHeight: '160px', overflowY: 'auto' }}>
                              {resp.rawContent}
                            </pre>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Steps Timeline / Sequence */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  <h4 style={{ fontSize: '13px', fontWeight: 600, color: '#cbd5e1', margin: 0 }}>
                    Workflow Execution Steps ({selectedRunDetails.steps.length})
                  </h4>

                  {selectedRunDetails.steps.map((step, idx) => {
                    const stepResp = selectedRunDetails.responses.find(r => r.workflowStepId === step.id);
                    const integrity = stepIntegrityMap[step.id];
                    const execRecords = integrity?.records || [];
                    const latestExec = execRecords.length > 0 ? execRecords[execRecords.length - 1] : undefined;
                    const activeExec = execRecords.find(r => !['completed', 'failed', 'cancelled'].includes(r.executionState));
                    const evidenceList = integrity?.evidence || [];
                    const latestEvidence = evidenceList.length > 0 ? evidenceList[evidenceList.length - 1] : undefined;
                    const assignedProvider = (step.provider || step.assignedAssistantId || 'chatgpt') as ProviderId;
                    const isStepActive = step.status === 'in_progress' || step.status === 'awaiting_input' || step.status === 'claimed';
                    const isUncertain = Boolean(latestExec?.isOutcomeUncertain);
                    const isAwaitingReview = Boolean(
                      step.reviewerRequired &&
                      step.status !== 'completed' &&
                      activeExec?.executionState === 'response_imported'
                    );
                    const stepStatusColor =
                      step.status === 'completed'
                        ? '#10b981'
                        : isUncertain
                        ? '#f59e0b'
                        : isAwaitingReview
                        ? '#c084fc'
                        : step.status === 'claimed'
                        ? '#a855f7'
                        : isStepActive
                        ? '#38bdf8'
                        : step.status === 'failed'
                        ? '#ef4444'
                        : '#64748b';
                    const statusLabel = isUncertain
                      ? 'uncertain'
                      : isAwaitingReview
                      ? 'awaiting review'
                      : step.status === 'awaiting_input'
                      ? 'awaiting response'
                      : step.status;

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
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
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
                                {step.title || step.name}
                              </span>
                              <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                <span>Provider: <b>{assignedProvider}</b></span>
                                <span
                                  style={{
                                    padding: '1px 6px',
                                    borderRadius: '4px',
                                    fontSize: '10px',
                                    fontWeight: 600,
                                    background: assignedProvider === 'ollama' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(245, 158, 11, 0.12)',
                                    color: assignedProvider === 'ollama' ? '#6ee7b7' : '#fbbf24'
                                  }}
                                >
                                  {assignedProvider === 'ollama' ? 'Direct Local HTTP' : 'Manual Handoff'}
                                </span>
                                {step.modelId && <span>Model: <code>{step.modelId}</code></span>}
                                {step.agentRole && <span>Role: <b>{step.agentRole}</b></span>}
                                {step.reviewerRequired && (
                                  <span style={{ color: '#c084fc', fontWeight: 600 }}>• Review Required</span>
                                )}
                                {latestExec && (
                                  <span>
                                    • Attempt #{latestExec.attemptNumber} (<code>{latestExec.executionState}</code>, key <code>{latestExec.idempotencyKey.slice(0, 8)}</code>)
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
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
                              {statusLabel}
                            </span>

                            <button
                              onClick={() => handleInspectStepContext(step.id)}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '4px',
                                background: 'rgba(255, 255, 255, 0.05)',
                                border: '1px solid var(--border-subtle)',
                                color: '#cbd5e1',
                                borderRadius: '4px',
                                padding: '4px 8px',
                                fontSize: '11px',
                                cursor: 'pointer'
                              }}
                              title="Inspect project facts, decisions, and upstream outputs included in this step"
                            >
                              <Eye size={12} /> Context
                            </button>

                            {assignedProvider === 'ollama' &&
                              !['completed', 'skipped', 'cancelled', 'failed'].includes(step.status) &&
                              !['completed', 'failed', 'cancelled'].includes(selectedRunDetails.run.status) && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                  <select
                                    value={ollamaModelByStep[step.id] || step.modelId || ollamaDefaultModel || ollamaModels[0]?.name || ''}
                                    onChange={e => setOllamaModelByStep(prev => ({ ...prev, [step.id]: e.target.value }))}
                                    disabled={!ollamaHealth?.available || ollamaModels.length === 0 || busyStepId === step.id}
                                    style={{
                                      background: '#090d16',
                                      border: '1px solid var(--border-subtle)',
                                      color: '#f8fafc',
                                      borderRadius: '4px',
                                      padding: '3px 6px',
                                      fontSize: '11px'
                                    }}
                                  >
                                    {ollamaModels.length === 0 ? (
                                      <option value={step.modelId || ''}>{step.modelId || 'No models found'}</option>
                                    ) : (
                                      ollamaModels.map(m => (
                                        <option key={m.name} value={m.name}>{m.name}</option>
                                      ))
                                    )}
                                  </select>
                                  {busyStepId === step.id ? (
                                    <button
                                      onClick={() => handleCancelOllamaStep(step)}
                                      disabled={cancellingStepId === step.id}
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        background: 'rgba(239, 68, 68, 0.2)',
                                        border: '1px solid #ef4444',
                                        color: '#fca5a5',
                                        borderRadius: '4px',
                                        padding: '4px 10px',
                                        fontSize: '11px',
                                        fontWeight: 600,
                                        cursor: cancellingStepId === step.id ? 'not-allowed' : 'pointer'
                                      }}
                                    >
                                      <XCircle size={12} /> {cancellingStepId === step.id ? 'Cancelling...' : 'Cancel Execution'}
                                    </button>
                                  ) : (
                                    <button
                                      onClick={() => handleExecuteOllamaStep(step)}
                                      disabled={!ollamaHealth?.available || ollamaModels.length === 0}
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        background: !ollamaHealth?.available || ollamaModels.length === 0 ? 'rgba(16, 185, 129, 0.25)' : '#10b981',
                                        border: 'none',
                                        color: '#fff',
                                        borderRadius: '4px',
                                        padding: '4px 10px',
                                        fontSize: '11px',
                                        fontWeight: 600,
                                        cursor: !ollamaHealth?.available || ollamaModels.length === 0 ? 'not-allowed' : 'pointer'
                                      }}
                                      title={!ollamaHealth?.available ? 'Ollama server is unavailable' : ollamaModels.length === 0 ? 'No Ollama models installed' : 'Execute step via local Ollama API'}
                                    >
                                      <Play size={12} /> Run with Ollama
                                    </button>
                                  )}
                                </div>
                              )}

                            {(step.status === 'ready' || (step.status === 'claimed' && !activeExec) || (isStepActive && !activeExec && !step.promptPrepared)) &&
                              !['completed', 'failed', 'cancelled'].includes(selectedRunDetails.run.status) && (
                                <button
                                  onClick={() => handlePrepareStepDispatch(step)}
                                  disabled={busyStepId === step.id}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    background: '#0284c7',
                                    border: 'none',
                                    color: '#fff',
                                    borderRadius: '4px',
                                    padding: '4px 10px',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    cursor: 'pointer'
                                  }}
                                >
                                  <Play size={12} /> {busyStepId === step.id ? 'Preparing...' : 'Prepare Context & Start'}
                                </button>
                              )}

                            {step.status === 'failed' && isUncertain && latestExec && (
                              <button
                                onClick={() => {
                                  setRetryAuthModal({ step, priorRecord: latestExec });
                                  setRetryAckChecked(false);
                                  setRetryRationale('');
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
                                <AlertTriangle size={12} /> Authorize Uncertain Retry
                              </button>
                            )}

                            {step.status === 'failed' && !isUncertain && (
                              <button
                                onClick={async () => {
                                  setStatusError(null);
                                  try {
                                    await retryWorkflowStep(step.id);
                                    await loadData();
                                    await refreshSelectedRun(selectedRunDetails.run.id);
                                  } catch (err: unknown) {
                                    setStatusError(err instanceof Error ? err.message : String(err));
                                  }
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

                        {step.errorMessage && (
                          <div style={{ fontSize: '12px', color: '#fca5a5', background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '6px', padding: '8px 12px' }}>
                            {step.errorMessage}
                          </div>
                        )}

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
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px', flexWrap: 'wrap', gap: '8px' }}>
                              <span style={{ fontSize: '12px', fontWeight: 600, color: '#38bdf8', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <FileText size={13} /> Prepared Prompt for {assignedProvider}
                              </span>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <button
                                  onClick={() => openAssistantPane(assignedProvider)}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    background: 'rgba(168, 85, 247, 0.15)',
                                    border: '1px solid #a855f7',
                                    color: '#d8b4fe',
                                    borderRadius: '4px',
                                    padding: '4px 8px',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    cursor: 'pointer'
                                  }}
                                >
                                  Open {assignedProvider} Pane
                                </button>
                                <button
                                  onClick={() => handleCopy(step.id, step.promptPrepared, activeExec)}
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

                        {/* Manual Handoff Controls */}
                        {isStepActive && (
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              background: 'rgba(2, 132, 199, 0.08)',
                              border: '1px dashed #0284c7',
                              borderRadius: '8px',
                              padding: '10px 14px',
                              flexWrap: 'wrap',
                              gap: '8px'
                            }}
                          >
                            <span style={{ fontSize: '12px', color: '#cbd5e1' }}>
                              Manual Handoff: Copy prompt into <b>{assignedProvider}</b>, submit it, then import the response below (recorded honestly as <code>user_reported</code>).
                            </span>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                              {activeExec?.executionState === 'clipboard_copied' && (
                                <button
                                  onClick={() => handleTransitionExecution(activeExec, 'user_submitted')}
                                  style={{
                                    background: 'rgba(16, 185, 129, 0.15)',
                                    border: '1px solid #10b981',
                                    color: '#6ee7b7',
                                    borderRadius: '6px',
                                    padding: '6px 10px',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    cursor: 'pointer'
                                  }}
                                >
                                  Mark Submitted
                                </button>
                              )}

                              {activeExec?.executionState === 'user_submitted' && (
                                <button
                                  onClick={() => handleTransitionExecution(activeExec, 'submission_outcome_uncertain', { reason: 'Marked uncertain by operator during manual handoff' })}
                                  style={{
                                    background: 'rgba(245, 158, 11, 0.15)',
                                    border: '1px solid #f59e0b',
                                    color: '#fbbf24',
                                    borderRadius: '6px',
                                    padding: '6px 10px',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    cursor: 'pointer'
                                  }}
                                >
                                  Mark Uncertain
                                </button>
                              )}

                              {!activeExec && !step.promptPrepared && (
                                <button
                                  onClick={() => handlePrepareStepDispatch(step)}
                                  style={{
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
                                  Prepare Context &amp; Prompt
                                </button>
                              )}

                              {activeExec?.executionState === 'response_imported' && latestEvidence?.validationPassed && (
                                <button
                                  onClick={() => handleCompleteStep(step)}
                                  disabled={busyStepId === step.id}
                                  style={{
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
                                  {busyStepId === step.id ? 'Completing...' : 'Complete Step'}
                                </button>
                              )}

                              <button
                                onClick={() => {
                                  setImportStepId(step.id);
                                  setImportProvider(assignedProvider);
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
                          </div>
                        )}

                        {/* Evidence Summary */}
                        {latestEvidence && (
                          <div style={{ fontSize: '11px', color: '#94a3b8', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <span>
                              Evidence: <b style={{ color: latestEvidence.validationPassed ? '#6ee7b7' : '#fca5a5' }}>{latestEvidence.validationPassed ? 'Validation Passed' : 'Validation Failed'}</b>
                            </span>
                            <span>• Provenance: <code>{latestEvidence.evidenceTier}</code></span>
                            <span>• Hash: <code>{latestEvidence.rawPayloadHash.slice(0, 12)}</code></span>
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
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', flexWrap: 'wrap', gap: '6px' }}>
                              <span style={{ fontSize: '12px', fontWeight: 600, color: '#10b981', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <CheckCircle2 size={13} /> Captured Response from {stepResp.provider} ({stepResp.captureMethod})
                              </span>
                              <div style={{ display: 'flex', gap: '6px' }}>
                                <button
                                  onClick={async () => {
                                    setSelectedResponseId(stepResp.id);
                                    const revs = await getReviews(stepResp.id);
                                    setActiveReviews(revs);
                                    setActiveSubTab('review');
                                  }}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    background: 'rgba(168, 85, 247, 0.2)',
                                    border: '1px solid #a855f7',
                                    color: '#d8b4fe',
                                    borderRadius: '4px',
                                    padding: '4px 8px',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    cursor: 'pointer'
                                  }}
                                >
                                  <UserCheck size={12} /> Review &amp; Approve
                                </button>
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
                                    setStatusMessage('Review approved. You can now return to Execution Monitor to complete the workflow step.');
                                    if (activeResp.workflowRunId) {
                                      setSelectedRunId(activeResp.workflowRunId);
                                      await refreshSelectedRun(activeResp.workflowRunId);
                                    }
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
                                    if (activeResp.workflowRunId) {
                                      await refreshSelectedRun(activeResp.workflowRunId);
                                    }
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
      {/* ============================================================== */}
      {/* MODAL 4: UNCERTAIN RETRY AUTHORIZATION MODAL                   */}
      {/* ============================================================== */}
      {retryAuthModal && (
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
              border: '1px solid #f59e0b',
              borderRadius: '12px',
              padding: '24px',
              width: '100%',
              maxWidth: '560px',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#fbbf24', margin: 0 }}>
                Authorize Retry After Uncertain Outcome
              </h3>
              <button
                onClick={() => setRetryAuthModal(null)}
                style={{ background: 'transparent', border: 'none', color: '#64748b', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <p style={{ fontSize: '12px', color: '#cbd5e1', margin: 0, lineHeight: 1.5 }}>
              Attempt #{retryAuthModal.priorRecord.attemptNumber} (<code>{retryAuthModal.priorRecord.id}</code>) on step <b>{retryAuthModal.step.title || retryAuthModal.step.name}</b> ended with unresolved submission uncertainty.
              {retryAuthModal.priorRecord.uncertaintyReason && (
                <> Reason: <i>{retryAuthModal.priorRecord.uncertaintyReason}</i></>
              )}
            </p>

            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12px', color: '#fde68a', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={retryAckChecked}
                onChange={e => setRetryAckChecked(e.target.checked)}
              />
              <span>
                I acknowledge that the previous external attempt may have been submitted or executed, and I accept the risk of duplicate work.
              </span>
            </label>

            <textarea
              placeholder="Enter risk-acceptance rationale (required)..."
              value={retryRationale}
              onChange={e => setRetryRationale(e.target.value)}
              rows={3}
              style={{
                width: '100%',
                background: '#090d16',
                border: '1px solid var(--border-subtle)',
                borderRadius: '8px',
                padding: '10px',
                color: '#fff',
                fontSize: '12px',
                resize: 'vertical'
              }}
            />

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                onClick={() => setRetryAuthModal(null)}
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
                onClick={handleAuthorizeUncertainRetry}
                disabled={!retryAckChecked || !retryRationale.trim()}
                style={{
                  background: !retryAckChecked || !retryRationale.trim() ? 'rgba(245, 158, 11, 0.3)' : '#f59e0b',
                  border: 'none',
                  color: '#000',
                  borderRadius: '6px',
                  padding: '8px 16px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: !retryAckChecked || !retryRationale.trim() ? 'not-allowed' : 'pointer'
                }}
              >
                Authorize &amp; Start Retry
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ============================================================== */}
      {/* MODAL 5: STEP CONTEXT INSPECTION MODAL                         */}
      {/* ============================================================== */}
      {contextPreviewModal && (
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
              maxWidth: '720px',
              maxHeight: '85vh',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#f8fafc', margin: 0 }}>
                Step Context &amp; Provenance Inspector
              </h3>
              <button
                onClick={() => setContextPreviewModal(null)}
                style={{ background: 'transparent', border: 'none', color: '#64748b', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <div style={{ fontSize: '12px', color: '#94a3b8', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
              <span>Project: <code>{contextPreviewModal.projectId}</code></span>
              <span>Tokens: <b>{contextPreviewModal.totalTokenEstimate}</b> / {contextPreviewModal.maxTokenBudget}</span>
              {contextPreviewModal.contextSnapshotId && (
                <span>Snapshot: <code>{contextPreviewModal.contextSnapshotId}</code></span>
              )}
              {contextPreviewModal.contextContentHash && (
                <span>Hash: <code>{contextPreviewModal.contextContentHash.slice(0, 12)}</code></span>
              )}
            </div>

            <div>
              <h4 style={{ fontSize: '13px', fontWeight: 600, color: '#38bdf8', margin: '0 0 8px 0' }}>
                Retrieved Project Context ({contextPreviewModal.includedItems.length})
              </h4>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {contextPreviewModal.includedItems.map(item => (
                  <div
                    key={item.recordId}
                    style={{
                      padding: '8px 10px',
                      borderRadius: '6px',
                      background: 'rgba(255,255,255,0.03)',
                      border: '1px solid var(--border-subtle)',
                      fontSize: '11px'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#f8fafc', fontWeight: 600 }}>
                      <span>[{item.entityType.toUpperCase()}] {item.title}</span>
                      <span style={{ color: '#6ee7b7' }}>{item.status}</span>
                    </div>
                    <div style={{ color: '#94a3b8', marginTop: '2px' }}>{item.inclusionReason}</div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h4 style={{ fontSize: '13px', fontWeight: 600, color: '#c084fc', margin: '0 0 8px 0' }}>
                Upstream Workflow Outputs Included ({contextPreviewModal.upstreamOutputs.length})
              </h4>
              {contextPreviewModal.upstreamOutputs.length === 0 ? (
                <div style={{ fontSize: '12px', color: '#64748b' }}>No prior step outputs in this workflow run yet.</div>
              ) : (
                contextPreviewModal.upstreamOutputs.map(up => (
                  <div
                    key={up.stepId}
                    style={{
                      padding: '8px 10px',
                      borderRadius: '6px',
                      background: 'rgba(168,85,247,0.06)',
                      border: '1px solid rgba(168,85,247,0.25)',
                      fontSize: '11px',
                      marginBottom: '6px'
                    }}
                  >
                    <div style={{ color: '#e9d5ff', fontWeight: 600 }}>
                      {up.title} ({up.provider}, {up.captureMethod}, status: {up.verificationStatus})
                    </div>
                    <pre style={{ margin: '4px 0 0 0', color: '#cbd5e1', whiteSpace: 'pre-wrap' }}>{up.excerpt}</pre>
                  </div>
                ))
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                onClick={() => setContextPreviewModal(null)}
                style={{
                  background: '#0284c7',
                  border: 'none',
                  color: '#fff',
                  borderRadius: '6px',
                  padding: '8px 16px',
                  fontSize: '12px',
                  fontWeight: 600,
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
