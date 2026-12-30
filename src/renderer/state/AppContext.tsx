import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  Project,
  ProviderId,
  PaneStatus,
  PaneBounds,
  ActivityEvent,
  PaneLayout,
  DatabaseStatus,
  DbProject,
  ProjectAssistant,
  Task,
  Decision,
  ProjectFact,
  ProjectEvent,
  Artifact,
  StructuredContextPackage,
  Handoff,
  SearchResultItem,
  TaskStatus,
  TaskPriority,
  DecisionStatus,
  FactStatus,
  FactType,
  ArtifactType,
  ActorType,
  DocumentationStatus,
  BackupItem,
  WorkflowTemplateType,
  WorkflowRun,
  WorkflowStep,
  WorkflowExecutionGraph,
  ContextRetrievalPackage,
  ProviderCapability,
  AssistantResponse,
  CaptureMethod,
  Review,
  Conflict,
  ConflictStatus
} from '../../shared/types';
import { MAX_PANES, PROVIDER_LIST } from '../../shared/constants';

export type AppViewMode = 'workspace' | 'memory';
export type MemoryTab =
  | 'overview'
  | 'risks'
  | 'executions'
  | 'agents'
  | 'permissions'
  | 'file_diffs'
  | 'evaluations'
  | 'intelligence'
  | 'orchestration'
  | 'tasks'
  | 'decisions'
  | 'facts'
  | 'timeline'
  | 'handoffs'
  | 'search'
  | 'documentation'
  | 'backups';

export interface ProjectOverviewData {
  project: DbProject;
  assistants: ProjectAssistant[];
  activeTaskCount: number;
  blockedTaskCount: number;
  decisionCount: number;
  factCount: number;
  recentEvents: ProjectEvent[];
  recentDecisions: Decision[];
}

interface AppContextValue {
  projects: Project[];
  activeProjectId: string;
  activeProject: Project | null;
  paneStatuses: Partial<Record<ProviderId, PaneStatus>>;
  activities: ActivityEvent[];
  isActivityPanelOpen: boolean;
  isSidebarCollapsed: boolean;
  isAssistantPickerOpen: boolean;

  // View state
  activeView: AppViewMode;
  setActiveView: (view: AppViewMode) => void;
  memoryTab: MemoryTab;
  setMemoryTab: (tab: MemoryTab) => void;
  selectedWorkflowRunId: string | null;
  setSelectedWorkflowRunId: (runId: string | null) => void;
  openWorkflowRun: (runId: string) => void;
  openPromptPlanner: () => void;
  openAssistantPane: (providerId: ProviderId) => Promise<void>;

  // Database status
  dbStatus: DatabaseStatus | null;
  refreshDbStatus: () => Promise<DatabaseStatus | null>;
  retryDbConnection: () => Promise<DatabaseStatus | null>;
  runDbMigrations: () => Promise<{ success: boolean; applied: string[] }>;
  dbProjectOverview: ProjectOverviewData | null;
  refreshDbProjectOverview: () => Promise<void>;

  // Phase 1 Actions
  createProject: (name: string, description?: string, goal?: string) => Promise<void>;
  renameProject: (id: string, name: string) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  refreshProjectsAfterPurge: (deletedProjectId: string) => Promise<void>;
  setActiveProject: (id: string) => Promise<void>;
  toggleProvider: (providerId: ProviderId) => Promise<void>;
  removeProvider: (providerId: ProviderId) => Promise<void>;
  setPaneLayout: (layout: PaneLayout) => Promise<void>;
  reloadPane: (providerId: ProviderId) => void;
  goBackPane: (providerId: ProviderId) => void;
  goForwardPane: (providerId: ProviderId) => void;
  clearPaneSession: (providerId: ProviderId) => Promise<boolean>;
  openExternalUrl: (url: string) => void;
  clearActivities: () => Promise<void>;
  toggleActivityPanel: () => void;
  toggleSidebar: () => void;
  openAssistantPicker: () => void;
  closeAssistantPicker: () => void;

  // Phase 2: Tasks & Dependencies
  getTasks: (projectId?: string) => Promise<Task[]>;
  createTask: (data: {
    title: string;
    description?: string;
    priority?: TaskPriority;
    assignedAssistantId?: string | null;
    dueAt?: string | null;
  }) => Promise<Task | null>;
  updateTask: (taskId: string, updates: Partial<{
    title: string;
    description: string;
    status: TaskStatus;
    priority: TaskPriority;
    assignedAssistantId: string | null;
    dueAt: string | null;
  }>) => Promise<Task | null>;
  deleteTask: (taskId: string) => Promise<boolean>;
  addTaskDependency: (taskId: string, dependsOnTaskId: string) => Promise<boolean>;
  removeTaskDependency: (taskId: string, dependsOnTaskId: string) => Promise<boolean>;
  getBlockedTasks: () => Promise<Task[]>;

  // Phase 2: Decisions
  getDecisions: () => Promise<Decision[]>;
  proposeDecision: (data: {
    title: string;
    description: string;
    rationale?: string;
    supersedesDecisionId?: string;
  }) => Promise<Decision | null>;
  updateDecisionStatus: (decisionId: string, status: DecisionStatus, rationale?: string) => Promise<Decision | null>;

  // Phase 2: Project Facts
  getProjectFacts: () => Promise<ProjectFact[]>;
  createProjectFact: (data: {
    factType: FactType;
    content: string;
    sourceType?: 'user' | 'assistant' | 'external_doc';
    confidence?: number;
  }) => Promise<ProjectFact | null>;
  updateFactStatus: (factId: string, status: FactStatus) => Promise<ProjectFact | null>;

  // Phase 2: Artifacts
  getArtifacts: () => Promise<Artifact[]>;
  createArtifact: (data: {
    name: string;
    artifactType: ArtifactType;
    description?: string;
    storageLocation?: string;
    contentText?: string;
    taskId?: string;
  }) => Promise<Artifact | null>;

  // Phase 2: Activity Timeline
  getProjectTimeline: (filters?: {
    eventType?: string;
    actorType?: ActorType;
    assistantId?: string;
    taskId?: string;
    limit?: number;
    offset?: number;
  }) => Promise<{ events: ProjectEvent[]; total: number }>;

  // Phase 2: Context Generation & Handoffs
  generateContextPackage: (taskId?: string) => Promise<StructuredContextPackage | null>;
  getHandoffs: () => Promise<Handoff[]>;
  prepareHandoff: (data: {
    targetAssistantId: string;
    sourceAssistantId?: string;
    taskId?: string;
    purpose: string;
    customPrompt?: string;
  }) => Promise<Handoff | null>;
  approveHandoff: (handoffId: string, editedPrompt?: string) => Promise<Handoff | null>;

  // Phase 2: Full-text Search
  searchProjectMemory: (query: string) => Promise<SearchResultItem[]>;

  // Phase 2: Living Documentation
  docStatus: DocumentationStatus | null;
  refreshDocStatus: () => Promise<DocumentationStatus | null>;
  regenerateDocumentation: (projectId?: string) => Promise<{ success: boolean; publishedAt: string }>;
  getDocumentationContent: () => Promise<string>;

  // Phase 2: Backups & Recovery
  backups: BackupItem[];
  refreshBackups: () => Promise<BackupItem[]>;
  createBackup: (label?: string) => Promise<BackupItem | null>;
  restoreBackup: (backupPath: string) => Promise<{ success: boolean; message: string }>;

  // Phase 3: Intelligent Context & Orchestration
  retrieveProjectContext: (taskId?: string, maxTokens?: number) => Promise<ContextRetrievalPackage | null>;
  getWorkflowTemplates: () => Promise<Array<{ id: WorkflowTemplateType; name: string; description: string; stepsCount: number }>>;
  getWorkflowRuns: (projectId?: string) => Promise<WorkflowRun[]>;
  getWorkflowRunDetails: (runId: string) => Promise<{ run: WorkflowRun; steps: WorkflowStep[]; responses: AssistantResponse[]; reviews: Review[] } | null>;
  createWorkflowRun: (data: {
    templateType: WorkflowTemplateType;
    taskId?: string;
    name?: string;
    assistantAssignments: Record<string, string>;
    customConfig?: Record<string, unknown>;
  }) => Promise<WorkflowRun | null>;
  startWorkflowRun: (runId: string) => Promise<WorkflowRun | null>;
  pauseWorkflowRun: (runId: string, reason?: string) => Promise<WorkflowRun | null>;
  resumeWorkflowRun: (runId: string) => Promise<{ run: WorkflowRun; claimedSteps: WorkflowStep[] } | null>;
  cancelWorkflowRun: (runId: string) => Promise<WorkflowRun | null>;
  retryWorkflowStep: (stepId: string) => Promise<WorkflowStep | null>;
  startStepExecution: (stepId: string) => Promise<WorkflowStep | null>;
  getWorkflowExecutionGraph: (runId: string) => Promise<WorkflowExecutionGraph | null>;
  getProviderCapabilities: () => Promise<ProviderCapability[]>;
  captureAssistantResponse: (data: {
    taskId?: string;
    workflowRunId?: string;
    workflowStepId?: string;
    provider: ProviderId;
    assistantId?: string;
    captureMethod: CaptureMethod;
    rawContent: string;
  }) => Promise<AssistantResponse | null>;
  getAssistantResponses: (taskId?: string) => Promise<AssistantResponse[]>;
  createReview: (data: {
    workflowRunId?: string;
    workflowStepId?: string;
    responseId: string;
    reviewerProvider: ProviderId;
    reviewerAssistantId?: string;
    rawCritique?: string;
  }) => Promise<Review | null>;
  getReviews: (responseId?: string) => Promise<Review[]>;
  recordHumanReviewDecision: (reviewId: string, decision: {
    status: 'approved' | 'rejected' | 'modified';
    notes?: string;
  }) => Promise<Review | null>;
  getConflicts: (status?: ConflictStatus) => Promise<Conflict[]>;
  resolveConflict: (conflictId: string, resolution: {
    status: 'resolved' | 'dismissed';
    notes: string;
  }) => Promise<Conflict | null>;
  commitResponseToMemory: (data: {
    responseId: string;
    approvedFacts: Array<{ content: string; factType: FactType }>;
    approvedDecisions: Array<{ title: string; description: string; rationale?: string }>;
    createArtifact?: { name: string; contentText: string; artifactType: ArtifactType };
  }) => Promise<{ factsCreated: number; decisionsCreated: number; artifactId?: string }>;

  // Modal Dialogs
  confirmModal: {
    isOpen: boolean;
    title: string;
    description: string;
    confirmText: string;
    isDanger: boolean;
    onConfirm: () => void;
  } | null;
  openConfirmModal: (opts: {
    title: string;
    description: string;
    confirmText?: string;
    isDanger?: boolean;
    onConfirm: () => void;
  }) => void;
  closeConfirmModal: () => void;

  projectModal: {
    isOpen: boolean;
    mode: 'create' | 'rename';
    projectId?: string;
    initialName?: string;
  } | null;
  openProjectModal: (mode: 'create' | 'rename', projectId?: string, initialName?: string) => void;
  closeProjectModal: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveId] = useState<string>('');
  const [paneStatuses, setPaneStatuses] = useState<Partial<Record<ProviderId, PaneStatus>>>({});
  const [activities, setActivities] = useState<ActivityEvent[]>([]);
  const [isActivityPanelOpen, setIsActivityPanelOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isAssistantPickerOpen, setIsAssistantPickerOpen] = useState(false);

  // Phase 2 Navigation & DB State
  const [activeView, setActiveView] = useState<AppViewMode>('workspace');
  const [memoryTab, setMemoryTab] = useState<MemoryTab>('overview');
  const [selectedWorkflowRunId, setSelectedWorkflowRunId] = useState<string | null>(null);
  const [dbStatus, setDbStatus] = useState<DatabaseStatus | null>(null);
  const [dbProjectOverview, setDbProjectOverview] = useState<ProjectOverviewData | null>(null);
  const [docStatus, setDocStatus] = useState<DocumentationStatus | null>(null);
  const [backups, setBackups] = useState<BackupItem[]>([]);

  // Modal states
  const [confirmModal, setConfirmModal] = useState<AppContextValue['confirmModal']>(null);
  const [projectModal, setProjectModal] = useState<AppContextValue['projectModal']>(null);

  const api = typeof window !== 'undefined' ? window.mindmeshApi : undefined;

  // Refresh DB status
  const refreshDbStatus = useCallback(async (): Promise<DatabaseStatus | null> => {
    if (!api) return null;
    try {
      const status = await api.getDbStatus();
      setDbStatus(status);
      return status;
    } catch (err) {
      console.error('Failed to get database status:', err);
      return null;
    }
  }, [api]);

  // Retry DB connection
  const retryDbConnection = useCallback(async (): Promise<DatabaseStatus | null> => {
    if (!api) return null;
    try {
      const status = await api.retryDbConnection();
      setDbStatus(status);
      return status;
    } catch (err) {
      console.error('Failed to retry database connection:', err);
      return null;
    }
  }, [api]);

  // Run DB migrations
  const runDbMigrations = useCallback(async () => {
    if (!api) return { success: false, applied: [] };
    const res = await api.runDbMigrations();
    await refreshDbStatus();
    return res;
  }, [api, refreshDbStatus]);

  // Refresh Project Overview
  const refreshDbProjectOverview = useCallback(async () => {
    if (!api || !activeProjectId) {
      setDbProjectOverview(null);
      return;
    }
    try {
      const overview = await api.getProjectOverview(activeProjectId);
      setDbProjectOverview(overview);
    } catch (err) {
      // In offline/fallback mode, overview may not be available from DB
      setDbProjectOverview(null);
    }
  }, [api, activeProjectId]);

  // Load initial state
  useEffect(() => {
    if (!api) {
      console.warn('mindmeshApi is not available in window. Are you in a browser instead of Electron?');
      return;
    }

    Promise.all([
      api.getProjects(),
      api.getActiveProjectId(),
      api.getRecentActivity(),
      api.getDbStatus(),
      api.getDocumentationStatus().catch(() => null),
      api.listBackups().catch(() => [])
    ]).then(([projList, activeId, recentActs, status, docStat, backupList]) => {
      setProjects(projList);
      setActiveId(activeId);
      setActivities(recentActs);
      setDbStatus(status);
      if (docStat) setDocStatus(docStat);
      if (backupList && Array.isArray(backupList)) setBackups(backupList);
    }).catch(err => {
      console.error('Failed to load initial data from main process:', err);
    });

    // Listen to live pane statuses
    const unsubStatus = api.onPaneStatus((status) => {
      setPaneStatuses((prev) => ({
        ...prev,
        [status.providerId]: status
      }));
    });

    // Listen to live activities
    const unsubActivity = api.onActivityEvent((act) => {
      setActivities((prev) => [act, ...prev.slice(0, 99)]);
    });

    return () => {
      unsubStatus();
      unsubActivity();
    };
  }, [api]);

  // Sync DB overview when activeProjectId or activeView changes
  useEffect(() => {
    if (activeProjectId) {
      refreshDbProjectOverview();
    }
  }, [activeProjectId, activeView, refreshDbProjectOverview]);

  const activeProject = projects.find((p) => p.id === activeProjectId) || projects[0] || null;

  // Actions
  const createProject = useCallback(async (name: string, description?: string, goal?: string) => {
    if (!api) return;
    const newProj = await api.createProject(name, description, goal);
    const updated = await api.getProjects();
    setProjects(updated);
    setActiveId(newProj.id);
  }, [api]);

  const renameProject = useCallback(async (id: string, name: string) => {
    if (!api) return;
    await api.renameProject(id, name);
    const updated = await api.getProjects();
    setProjects(updated);
  }, [api]);

  const deleteProject = useCallback(async (id: string) => {
    if (!api) return;
    await api.deleteProject(id);
    const updated = await api.getProjects();
    const newActiveId = await api.getActiveProjectId();
    setProjects(updated);
    setActiveId(newActiveId);
  }, [api]);

  const refreshProjectsAfterPurge = useCallback(async (deletedProjectId: string) => {
    if (!api) return;
    const updated = await api.getProjects();
    const remaining = updated.filter(p => p.id !== deletedProjectId);
    setProjects(remaining);
    const nextActiveId =
      activeProjectId === deletedProjectId
        ? remaining[0]?.id || ''
        : activeProjectId;
    if (nextActiveId) {
      await api.setActiveProject(nextActiveId).catch(() => {});
    }
    setActiveId(nextActiveId);
    setSelectedWorkflowRunId(null);
    setDbProjectOverview(null);
  }, [api, activeProjectId]);

  const setActiveProject = useCallback(async (id: string) => {
    if (!api) return;
    api.updatePaneLayout({} as Record<ProviderId, PaneBounds>);
    await api.setActiveProject(id);
    setActiveId(id);
  }, [api]);

  const toggleProvider = useCallback(async (providerId: ProviderId) => {
    if (!activeProject || !api) return;

    const currentSelected = activeProject.selectedProviders;
    let nextSelected: ProviderId[];

    if (currentSelected.includes(providerId)) {
      nextSelected = currentSelected.filter((p) => p !== providerId);
    } else {
      // Enforce maximum panes
      if (currentSelected.length >= MAX_PANES) {
        setConfirmModal({
          isOpen: true,
          title: 'Maximum Panes Reached',
          description: 'You can display up to 3 assistants side-by-side. Please deselect an existing assistant to add this one.',
          confirmText: 'Understood',
          isDanger: false,
          onConfirm: () => {}
        });
        return;
      }
      nextSelected = [...currentSelected, providerId];
    }

    // Determine layout automatically based on count
    let nextLayout: PaneLayout = 'single';
    if (nextSelected.length === 2) nextLayout = 'split-2';
    if (nextSelected.length >= 3) nextLayout = 'split-3';

    const updated = await api.updateProjectSettings(activeProject.id, {
      selectedProviders: nextSelected,
      paneLayout: nextLayout
    });

    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  }, [activeProject, api]);

  const removeProvider = useCallback(async (providerId: ProviderId) => {
    if (!activeProject || !api) return;

    const nextSelected = activeProject.selectedProviders.filter((p) => p !== providerId);
    let nextLayout: PaneLayout = 'single';
    if (nextSelected.length === 2) nextLayout = 'split-2';
    if (nextSelected.length >= 3) nextLayout = 'split-3';

    const updated = await api.updateProjectSettings(activeProject.id, {
      selectedProviders: nextSelected,
      paneLayout: nextLayout
    });

    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  }, [activeProject, api]);

  const setPaneLayout = useCallback(async (layout: PaneLayout) => {
    if (!activeProject || !api) return;

    let targetCount = 1;
    if (layout === 'split-2') targetCount = 2;
    if (layout === 'split-3') targetCount = 3;

    let selected = [...activeProject.selectedProviders];

    if (selected.length < targetCount && selected.length > 0) {
      for (const p of PROVIDER_LIST) {
        if (!selected.includes(p.id)) {
          selected.push(p.id);
          if (selected.length === targetCount) break;
        }
      }
    } else if (selected.length > targetCount) {
      selected = selected.slice(0, targetCount);
    }

    const updated = await api.updateProjectSettings(activeProject.id, {
      paneLayout: layout,
      selectedProviders: selected
    });

    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  }, [activeProject, api]);

  const reloadPane = useCallback((providerId: ProviderId) => {
    api?.reloadPane(providerId);
  }, [api]);

  const goBackPane = useCallback((providerId: ProviderId) => {
    api?.goBackPane(providerId);
  }, [api]);

  const goForwardPane = useCallback((providerId: ProviderId) => {
    api?.goForwardPane(providerId);
  }, [api]);

  const clearPaneSession = useCallback(async (providerId: ProviderId) => {
    if (!api) return false;
    return await api.clearPaneSession(providerId);
  }, [api]);

  const openExternalUrl = useCallback((url: string) => {
    api?.openExternalUrl(url);
  }, [api]);

  const clearActivities = useCallback(async () => {
    if (!api) return;
    await api.clearActivity();
    setActivities([]);
  }, [api]);

  const toggleActivityPanel = useCallback(() => {
    setIsActivityPanelOpen((prev) => !prev);
  }, []);

  const toggleSidebar = useCallback(() => {
    setIsSidebarCollapsed((prev) => !prev);
  }, []);

  const handleSetActiveView = useCallback((view: AppViewMode) => {
    if (view === 'memory') {
      api?.updatePaneLayout({} as Record<ProviderId, PaneBounds>);
    }
    setActiveView(view);
  }, [api]);

  const openWorkflowRun = useCallback((runId: string) => {
    api?.updatePaneLayout({} as Record<ProviderId, PaneBounds>);
    setSelectedWorkflowRunId(runId);
    setMemoryTab('orchestration');
    setActiveView('memory');
  }, [api]);

  const openPromptPlanner = useCallback(() => {
    api?.updatePaneLayout({} as Record<ProviderId, PaneBounds>);
    setMemoryTab('orchestration');
    setActiveView('memory');
  }, [api]);

  const openAssistantPane = useCallback(async (providerId: ProviderId) => {
    if (activeProject && api && !activeProject.selectedProviders.includes(providerId)) {
      let nextSelected = [...activeProject.selectedProviders];
      if (nextSelected.length >= MAX_PANES) {
        nextSelected = [...nextSelected.slice(0, MAX_PANES - 1), providerId];
      } else {
        nextSelected.push(providerId);
      }
      let nextLayout: PaneLayout = 'single';
      if (nextSelected.length === 2) nextLayout = 'split-2';
      if (nextSelected.length >= 3) nextLayout = 'split-3';
      const updated = await api.updateProjectSettings(activeProject.id, {
        selectedProviders: nextSelected,
        paneLayout: nextLayout
      });
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    }
    setActiveView('workspace');
  }, [activeProject, api]);

  const openAssistantPicker = useCallback(() => {
    api?.updatePaneLayout({} as Record<ProviderId, PaneBounds>);
    setIsAssistantPickerOpen(true);
  }, [api]);

  const closeAssistantPicker = useCallback(() => {
    setIsAssistantPickerOpen(false);
  }, []);

  const openConfirmModal = useCallback((opts: {
    title: string;
    description: string;
    confirmText?: string;
    isDanger?: boolean;
    onConfirm: () => void;
  }) => {
    api?.updatePaneLayout({} as Record<ProviderId, PaneBounds>);
    setConfirmModal({
      isOpen: true,
      title: opts.title,
      description: opts.description,
      confirmText: opts.confirmText || 'Confirm',
      isDanger: opts.isDanger ?? false,
      onConfirm: opts.onConfirm
    });
  }, [api]);

  const closeConfirmModal = useCallback(() => {
    setConfirmModal(null);
  }, []);

  const openProjectModal = useCallback((mode: 'create' | 'rename', projectId?: string, initialName?: string) => {
    api?.updatePaneLayout({} as Record<ProviderId, PaneBounds>);
    setProjectModal({
      isOpen: true,
      mode,
      projectId,
      initialName
    });
  }, [api]);

  const closeProjectModal = useCallback(() => {
    setProjectModal(null);
  }, []);

  // ==========================================
  // Phase 2 Implementation Methods
  // ==========================================

  const getTasks = useCallback(async (projId?: string): Promise<Task[]> => {
    const targetId = projId || activeProjectId;
    if (!api || !targetId) return [];
    try {
      return await api.getTasks(targetId);
    } catch (err) {
      console.error('Failed to get tasks:', err);
      return [];
    }
  }, [api, activeProjectId]);

  const createTask = useCallback(async (data: {
    title: string;
    description?: string;
    priority?: TaskPriority;
    assignedAssistantId?: string | null;
    dueAt?: string | null;
  }): Promise<Task | null> => {
    if (!api || !activeProjectId) return null;
    try {
      const task = await api.createTask({
        projectId: activeProjectId,
        title: data.title,
        description: data.description,
        priority: data.priority,
        assignedAssistantId: data.assignedAssistantId,
        dueAt: data.dueAt
      });
      await refreshDbProjectOverview();
      return task;
    } catch (err) {
      console.error('Failed to create task:', err);
      return null;
    }
  }, [api, activeProjectId, refreshDbProjectOverview]);

  const updateTask = useCallback(async (taskId: string, updates: Partial<{
    title: string;
    description: string;
    status: TaskStatus;
    priority: TaskPriority;
    assignedAssistantId: string | null;
    dueAt: string | null;
  }>): Promise<Task | null> => {
    if (!api) return null;
    try {
      const task = await api.updateTask(taskId, updates);
      await refreshDbProjectOverview();
      return task;
    } catch (err) {
      console.error('Failed to update task:', err);
      return null;
    }
  }, [api, refreshDbProjectOverview]);

  const deleteTask = useCallback(async (taskId: string): Promise<boolean> => {
    if (!api) return false;
    try {
      const success = await api.deleteTask(taskId);
      await refreshDbProjectOverview();
      return success;
    } catch (err) {
      console.error('Failed to delete task:', err);
      return false;
    }
  }, [api, refreshDbProjectOverview]);

  const addTaskDependency = useCallback(async (taskId: string, dependsOnTaskId: string): Promise<boolean> => {
    if (!api) return false;
    try {
      const success = await api.addTaskDependency(taskId, dependsOnTaskId);
      await refreshDbProjectOverview();
      return success;
    } catch (err) {
      console.error('Failed to add task dependency:', err);
      return false;
    }
  }, [api, refreshDbProjectOverview]);

  const removeTaskDependency = useCallback(async (taskId: string, dependsOnTaskId: string): Promise<boolean> => {
    if (!api) return false;
    try {
      const success = await api.removeTaskDependency(taskId, dependsOnTaskId);
      await refreshDbProjectOverview();
      return success;
    } catch (err) {
      console.error('Failed to remove task dependency:', err);
      return false;
    }
  }, [api, refreshDbProjectOverview]);

  const getBlockedTasks = useCallback(async (): Promise<Task[]> => {
    if (!api || !activeProjectId) return [];
    try {
      return await api.getBlockedTasks(activeProjectId);
    } catch (err) {
      console.error('Failed to get blocked tasks:', err);
      return [];
    }
  }, [api, activeProjectId]);

  const getDecisions = useCallback(async (): Promise<Decision[]> => {
    if (!api || !activeProjectId) return [];
    try {
      return await api.getDecisions(activeProjectId);
    } catch (err) {
      console.error('Failed to get decisions:', err);
      return [];
    }
  }, [api, activeProjectId]);

  const proposeDecision = useCallback(async (data: {
    title: string;
    description: string;
    rationale?: string;
    supersedesDecisionId?: string;
  }): Promise<Decision | null> => {
    if (!api || !activeProjectId) return null;
    try {
      const decision = await api.proposeDecision({
        projectId: activeProjectId,
        title: data.title,
        description: data.description,
        rationale: data.rationale,
        supersedesDecisionId: data.supersedesDecisionId
      });
      await refreshDbProjectOverview();
      return decision;
    } catch (err) {
      console.error('Failed to propose decision:', err);
      return null;
    }
  }, [api, activeProjectId, refreshDbProjectOverview]);

  const updateDecisionStatus = useCallback(async (decisionId: string, status: DecisionStatus, rationale?: string): Promise<Decision | null> => {
    if (!api) return null;
    try {
      const decision = await api.updateDecisionStatus(decisionId, status, rationale);
      await refreshDbProjectOverview();
      return decision;
    } catch (err) {
      console.error('Failed to update decision status:', err);
      return null;
    }
  }, [api, refreshDbProjectOverview]);

  const getProjectFacts = useCallback(async (): Promise<ProjectFact[]> => {
    if (!api || !activeProjectId) return [];
    try {
      return await api.getProjectFacts(activeProjectId);
    } catch (err) {
      console.error('Failed to get project facts:', err);
      return [];
    }
  }, [api, activeProjectId]);

  const createProjectFact = useCallback(async (data: {
    factType: FactType;
    content: string;
    sourceType?: 'user' | 'assistant' | 'external_doc';
    confidence?: number;
  }): Promise<ProjectFact | null> => {
    if (!api || !activeProjectId) return null;
    try {
      const fact = await api.createProjectFact({
        projectId: activeProjectId,
        factType: data.factType,
        content: data.content,
        sourceType: data.sourceType || 'user',
        confidence: data.confidence
      });
      await refreshDbProjectOverview();
      return fact;
    } catch (err) {
      console.error('Failed to create project fact:', err);
      return null;
    }
  }, [api, activeProjectId, refreshDbProjectOverview]);

  const updateFactStatus = useCallback(async (factId: string, status: FactStatus): Promise<ProjectFact | null> => {
    if (!api) return null;
    try {
      const fact = await api.updateFactStatus(factId, status);
      await refreshDbProjectOverview();
      return fact;
    } catch (err) {
      console.error('Failed to update fact status:', err);
      return null;
    }
  }, [api, refreshDbProjectOverview]);

  const getArtifacts = useCallback(async (): Promise<Artifact[]> => {
    if (!api || !activeProjectId) return [];
    try {
      return await api.getArtifacts(activeProjectId);
    } catch (err) {
      console.error('Failed to get artifacts:', err);
      return [];
    }
  }, [api, activeProjectId]);

  const createArtifact = useCallback(async (data: {
    name: string;
    artifactType: ArtifactType;
    description?: string;
    storageLocation?: string;
    contentText?: string;
    taskId?: string;
  }): Promise<Artifact | null> => {
    if (!api || !activeProjectId) return null;
    try {
      return await api.createArtifact({
        projectId: activeProjectId,
        name: data.name,
        artifactType: data.artifactType,
        description: data.description,
        storageLocation: data.storageLocation,
        contentText: data.contentText,
        taskId: data.taskId
      });
    } catch (err) {
      console.error('Failed to create artifact:', err);
      return null;
    }
  }, [api, activeProjectId]);

  const getProjectTimeline = useCallback(async (filters?: {
    eventType?: string;
    actorType?: ActorType;
    assistantId?: string;
    taskId?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ events: ProjectEvent[]; total: number }> => {
    if (!api || !activeProjectId) return { events: [], total: 0 };
    try {
      return await api.getProjectTimeline(activeProjectId, filters);
    } catch (err) {
      console.error('Failed to get timeline events:', err);
      return { events: [], total: 0 };
    }
  }, [api, activeProjectId]);

  const generateContextPackage = useCallback(async (taskId?: string): Promise<StructuredContextPackage | null> => {
    if (!api || !activeProjectId) return null;
    try {
      return await api.generateContextPackage(activeProjectId, taskId);
    } catch (err) {
      console.error('Failed to generate context package:', err);
      return null;
    }
  }, [api, activeProjectId]);

  const getHandoffs = useCallback(async (): Promise<Handoff[]> => {
    if (!api || !activeProjectId) return [];
    try {
      return await api.getHandoffs(activeProjectId);
    } catch (err) {
      console.error('Failed to get handoffs:', err);
      return [];
    }
  }, [api, activeProjectId]);

  const prepareHandoff = useCallback(async (data: {
    targetAssistantId: string;
    sourceAssistantId?: string;
    taskId?: string;
    purpose: string;
    customPrompt?: string;
  }): Promise<Handoff | null> => {
    if (!api || !activeProjectId) return null;
    try {
      const handoff = await api.prepareHandoff({
        projectId: activeProjectId,
        targetAssistantId: data.targetAssistantId,
        sourceAssistantId: data.sourceAssistantId,
        taskId: data.taskId,
        purpose: data.purpose,
        customPrompt: data.customPrompt
      });
      await refreshDbProjectOverview();
      return handoff;
    } catch (err) {
      console.error('Failed to prepare handoff:', err);
      return null;
    }
  }, [api, activeProjectId, refreshDbProjectOverview]);

  const approveHandoff = useCallback(async (handoffId: string, editedPrompt?: string): Promise<Handoff | null> => {
    if (!api) return null;
    try {
      const handoff = await api.approveHandoff(handoffId, editedPrompt);
      await refreshDbProjectOverview();
      return handoff;
    } catch (err) {
      console.error('Failed to approve handoff:', err);
      return null;
    }
  }, [api, refreshDbProjectOverview]);

  const searchProjectMemory = useCallback(async (query: string): Promise<SearchResultItem[]> => {
    if (!api || !activeProjectId) return [];
    try {
      return await api.searchProjectMemory(activeProjectId, query);
    } catch (err) {
      console.error('Failed to search project memory:', err);
      return [];
    }
  }, [api, activeProjectId]);

  // Living Documentation
  const refreshDocStatus = useCallback(async (): Promise<DocumentationStatus | null> => {
    if (!api) return null;
    try {
      const status = await api.getDocumentationStatus();
      setDocStatus(status);
      return status;
    } catch (err) {
      console.error('Failed to get doc status:', err);
      return null;
    }
  }, [api]);

  const regenerateDocumentation = useCallback(async (projId?: string) => {
    if (!api) return { success: false, publishedAt: new Date().toISOString() };
    const res = await api.regenerateDocumentation(projId || activeProjectId);
    await refreshDocStatus();
    return res;
  }, [api, activeProjectId, refreshDocStatus]);

  const getDocumentationContent = useCallback(async (): Promise<string> => {
    if (!api) return '';
    try {
      return await api.getDocumentationContent();
    } catch (err) {
      console.error('Failed to get doc content:', err);
      return '';
    }
  }, [api]);

  // Backups & Recovery
  const refreshBackups = useCallback(async (): Promise<BackupItem[]> => {
    if (!api) return [];
    try {
      const list = await api.listBackups();
      setBackups(list);
      return list;
    } catch (err) {
      console.error('Failed to list backups:', err);
      return [];
    }
  }, [api]);

  const createBackup = useCallback(async (label?: string): Promise<BackupItem | null> => {
    if (!api) return null;
    try {
      const item = await api.createBackup(label);
      await refreshBackups();
      return item;
    } catch (err) {
      console.error('Failed to create backup:', err);
      return null;
    }
  }, [api, refreshBackups]);

  const restoreBackup = useCallback(async (backupPath: string): Promise<{ success: boolean; message: string }> => {
    if (!api) return { success: false, message: 'API not available' };
    try {
      const res = await api.restoreBackup(backupPath);
      await refreshDbStatus();
      await refreshDocStatus();
      await refreshDbProjectOverview();
      await refreshBackups();
      return res;
    } catch (err: any) {
      console.error('Failed to restore backup:', err);
      return { success: false, message: err?.message || 'Restore failed' };
    }
  }, [api, refreshDbStatus, refreshDocStatus, refreshDbProjectOverview, refreshBackups]);

  // Phase 3: Context Retrieval
  const retrieveProjectContext = useCallback(async (taskId?: string, maxTokens?: number): Promise<ContextRetrievalPackage | null> => {
    if (!api || !activeProjectId) return null;
    try {
      return await api.retrieveProjectContext(activeProjectId, taskId, maxTokens);
    } catch (err) {
      console.error('Failed to retrieve project context:', err);
      return null;
    }
  }, [api, activeProjectId]);

  // Phase 3: Workflows & Orchestration
  const getWorkflowTemplates = useCallback(async () => {
    if (!api) return [];
    try {
      return await api.getWorkflowTemplates();
    } catch (err) {
      console.error('Failed to get workflow templates:', err);
      return [];
    }
  }, [api]);

  const getWorkflowRuns = useCallback(async (projId?: string): Promise<WorkflowRun[]> => {
    if (!api) return [];
    const targetProject = projId || activeProjectId;
    if (!targetProject) return [];
    try {
      return await api.getWorkflowRuns(targetProject);
    } catch (err) {
      console.error('Failed to get workflow runs:', err);
      return [];
    }
  }, [api, activeProjectId]);

  const getWorkflowRunDetails = useCallback(async (runId: string) => {
    if (!api) return null;
    try {
      return await api.getWorkflowRunDetails(runId);
    } catch (err) {
      console.error('Failed to get workflow run details:', err);
      return null;
    }
  }, [api]);

  const createWorkflowRun = useCallback(async (data: {
    templateType: WorkflowTemplateType;
    taskId?: string;
    name?: string;
    assistantAssignments: Record<string, string>;
    customConfig?: Record<string, unknown>;
  }): Promise<WorkflowRun | null> => {
    if (!api || !activeProjectId) return null;
    try {
      return await api.createWorkflowRun({
        projectId: activeProjectId,
        ...data
      });
    } catch (err) {
      console.error('Failed to create workflow run:', err);
      return null;
    }
  }, [api, activeProjectId]);

  const startWorkflowRun = useCallback(async (runId: string): Promise<WorkflowRun | null> => {
    if (!api) return null;
    try {
      return await api.startWorkflowRun(runId);
    } catch (err) {
      console.error('Failed to start workflow run:', err);
      return null;
    }
  }, [api]);

  const pauseWorkflowRun = useCallback(async (runId: string, reason?: string): Promise<WorkflowRun | null> => {
    if (!api) return null;
    try {
      return await api.pauseWorkflowRun(runId, reason);
    } catch (err) {
      console.error('Failed to pause workflow run:', err);
      return null;
    }
  }, [api]);

  const resumeWorkflowRun = useCallback(async (runId: string): Promise<{ run: WorkflowRun; claimedSteps: WorkflowStep[] } | null> => {
    if (!api) return null;
    try {
      return await api.resumeWorkflowRun(runId);
    } catch (err) {
      console.error('Failed to resume workflow run:', err);
      return null;
    }
  }, [api]);

  const getWorkflowExecutionGraph = useCallback(async (runId: string): Promise<WorkflowExecutionGraph | null> => {
    if (!api) return null;
    try {
      return await api.getWorkflowExecutionGraph(runId);
    } catch (err) {
      console.error('Failed to get workflow execution graph:', err);
      return null;
    }
  }, [api]);

  const cancelWorkflowRun = useCallback(async (runId: string): Promise<WorkflowRun | null> => {
    if (!api) return null;
    try {
      return await api.cancelWorkflowRun(runId);
    } catch (err) {
      console.error('Failed to cancel workflow run:', err);
      return null;
    }
  }, [api]);

  const retryWorkflowStep = useCallback(async (stepId: string): Promise<WorkflowStep | null> => {
    if (!api) return null;
    try {
      return await api.retryWorkflowStep(stepId);
    } catch (err) {
      console.error('Failed to retry workflow step:', err);
      return null;
    }
  }, [api]);

  const startStepExecution = useCallback(async (stepId: string): Promise<WorkflowStep | null> => {
    if (!api) return null;
    try {
      return await api.startStepExecution(stepId);
    } catch (err) {
      console.error('Failed to start step execution:', err);
      return null;
    }
  }, [api]);

  // Phase 3: Provider Capabilities & Response Capture
  const getProviderCapabilities = useCallback(async (): Promise<ProviderCapability[]> => {
    if (!api) return [];
    try {
      return await api.getProviderCapabilities();
    } catch (err) {
      console.error('Failed to get provider capabilities:', err);
      return [];
    }
  }, [api]);

  const captureAssistantResponse = useCallback(async (data: {
    taskId?: string;
    workflowRunId?: string;
    workflowStepId?: string;
    provider: ProviderId;
    assistantId?: string;
    captureMethod: CaptureMethod;
    rawContent: string;
  }): Promise<AssistantResponse | null> => {
    if (!api || !activeProjectId) return null;
    try {
      return await api.captureAssistantResponse({
        projectId: activeProjectId,
        ...data
      });
    } catch (err) {
      console.error('Failed to capture assistant response:', err);
      return null;
    }
  }, [api, activeProjectId]);

  const getAssistantResponses = useCallback(async (taskId?: string): Promise<AssistantResponse[]> => {
    if (!api || !activeProjectId) return [];
    try {
      return await api.getAssistantResponses(activeProjectId, taskId);
    } catch (err) {
      console.error('Failed to get assistant responses:', err);
      return [];
    }
  }, [api, activeProjectId]);

  // Phase 3: Evidence-Based Review & Cross-Assistant Critique
  const createReview = useCallback(async (data: {
    workflowRunId?: string;
    workflowStepId?: string;
    responseId: string;
    reviewerProvider: ProviderId;
    reviewerAssistantId?: string;
    rawCritique?: string;
  }): Promise<Review | null> => {
    if (!api || !activeProjectId) return null;
    try {
      return await api.createReview({
        projectId: activeProjectId,
        ...data
      });
    } catch (err) {
      console.error('Failed to create review:', err);
      return null;
    }
  }, [api, activeProjectId]);

  const getReviews = useCallback(async (responseId?: string): Promise<Review[]> => {
    if (!api || !activeProjectId) return [];
    try {
      return await api.getReviews(activeProjectId, responseId);
    } catch (err) {
      console.error('Failed to get reviews:', err);
      return [];
    }
  }, [api, activeProjectId]);

  const recordHumanReviewDecision = useCallback(async (reviewId: string, decision: {
    status: 'approved' | 'rejected' | 'modified';
    notes?: string;
  }): Promise<Review | null> => {
    if (!api) return null;
    try {
      return await api.recordHumanReviewDecision(reviewId, decision);
    } catch (err) {
      console.error('Failed to record human review decision:', err);
      return null;
    }
  }, [api]);

  // Phase 3: Conflict Management
  const getConflicts = useCallback(async (status?: ConflictStatus): Promise<Conflict[]> => {
    if (!api || !activeProjectId) return [];
    try {
      return await api.getConflicts(activeProjectId, status);
    } catch (err) {
      console.error('Failed to get conflicts:', err);
      return [];
    }
  }, [api, activeProjectId]);

  const resolveConflict = useCallback(async (conflictId: string, resolution: {
    status: 'resolved' | 'dismissed';
    notes: string;
  }): Promise<Conflict | null> => {
    if (!api) return null;
    try {
      return await api.resolveConflict(conflictId, resolution);
    } catch (err) {
      console.error('Failed to resolve conflict:', err);
      return null;
    }
  }, [api]);

  // Phase 3: Controlled Memory Update
  const commitResponseToMemory = useCallback(async (data: {
    responseId: string;
    approvedFacts: Array<{ content: string; factType: FactType }>;
    approvedDecisions: Array<{ title: string; description: string; rationale?: string }>;
    createArtifact?: { name: string; contentText: string; artifactType: ArtifactType };
  }) => {
    if (!api || !activeProjectId) return { factsCreated: 0, decisionsCreated: 0 };
    try {
      const res = await api.commitResponseToMemory({
        projectId: activeProjectId,
        ...data
      });
      await refreshDbProjectOverview();
      return res;
    } catch (err) {
      console.error('Failed to commit response to memory:', err);
      return { factsCreated: 0, decisionsCreated: 0 };
    }
  }, [api, activeProjectId, refreshDbProjectOverview]);

  return (
    <AppContext.Provider
      value={{
        projects,
        activeProjectId,
        activeProject,
        paneStatuses,
        activities,
        isActivityPanelOpen,
        isSidebarCollapsed,
        isAssistantPickerOpen,
        activeView,
        setActiveView: handleSetActiveView,
        memoryTab,
        setMemoryTab,
        selectedWorkflowRunId,
        setSelectedWorkflowRunId,
        openWorkflowRun,
        openPromptPlanner,
        openAssistantPane,
        dbStatus,
        refreshDbStatus,
        retryDbConnection,
        runDbMigrations,
        dbProjectOverview,
        refreshDbProjectOverview,
        createProject,
        renameProject,
        deleteProject,
        refreshProjectsAfterPurge,
        setActiveProject,
        toggleProvider,
        removeProvider,
        setPaneLayout,
        reloadPane,
        goBackPane,
        goForwardPane,
        clearPaneSession,
        openExternalUrl,
        clearActivities,
        toggleActivityPanel,
        toggleSidebar,
        openAssistantPicker,
        closeAssistantPicker,
        getTasks,
        createTask,
        updateTask,
        deleteTask,
        addTaskDependency,
        removeTaskDependency,
        getBlockedTasks,
        getDecisions,
        proposeDecision,
        updateDecisionStatus,
        getProjectFacts,
        createProjectFact,
        updateFactStatus,
        getArtifacts,
        createArtifact,
        getProjectTimeline,
        generateContextPackage,
        getHandoffs,
        prepareHandoff,
        approveHandoff,
        searchProjectMemory,
        docStatus,
        refreshDocStatus,
        regenerateDocumentation,
        getDocumentationContent,
        backups,
        refreshBackups,
        createBackup,
        restoreBackup,
        retrieveProjectContext,
        getWorkflowTemplates,
        getWorkflowRuns,
        getWorkflowRunDetails,
        createWorkflowRun,
        startWorkflowRun,
        pauseWorkflowRun,
        resumeWorkflowRun,
        cancelWorkflowRun,
        retryWorkflowStep,
        startStepExecution,
        getWorkflowExecutionGraph,
        getProviderCapabilities,
        captureAssistantResponse,
        getAssistantResponses,
        createReview,
        getReviews,
        recordHumanReviewDecision,
        getConflicts,
        resolveConflict,
        commitResponseToMemory,
        confirmModal,
        openConfirmModal,
        closeConfirmModal,
        projectModal,
        openProjectModal,
        closeProjectModal
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return ctx;
};
