import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron';
import {
  MindMeshApi,
  ProviderId,
  PaneBounds,
  PaneStatus,
  ActivityEvent,
  Project,
  TaskPriority,
  TaskStatus,
  DecisionStatus,
  FactType,
  FactStatus,
  ArtifactType,
  ActorType,
  ProjectStatus,
  StructuredContextPackage,
  PlanningPreferences,
  EditablePlanChanges
} from '../shared/types';

const api: MindMeshApi = {
  // Phase 1 Project operations
  getProjects: () => ipcRenderer.invoke('projects:getAll'),
  getActiveProjectId: () => ipcRenderer.invoke('projects:getActiveId'),
  createProject: (name: string, description?: string, goal?: string) => {
    if (typeof name !== 'string' || name.trim().length === 0) {
      return Promise.reject(new Error('Invalid project name: must be a non-empty string'));
    }
    return ipcRenderer.invoke('projects:create', name, description, goal);
  },
  renameProject: (id: string, name: string) => {
    if (typeof id !== 'string' || typeof name !== 'string') {
      return Promise.reject(new Error('Invalid arguments for renameProject'));
    }
    return ipcRenderer.invoke('projects:rename', id, name);
  },
  deleteProject: (id: string) => {
    if (typeof id !== 'string') {
      return Promise.reject(new Error('Invalid project id'));
    }
    return ipcRenderer.invoke('projects:delete', id);
  },
  setActiveProject: (id: string) => {
    if (typeof id !== 'string') {
      return Promise.reject(new Error('Invalid project id'));
    }
    return ipcRenderer.invoke('projects:setActive', id);
  },
  updateProjectSettings: (
    id: string,
    updates: Partial<Pick<Project, 'selectedProviders' | 'paneLayout'>>
  ) => {
    if (typeof id !== 'string' || typeof updates !== 'object') {
      return Promise.reject(new Error('Invalid arguments for updateProjectSettings'));
    }
    return ipcRenderer.invoke('projects:updateSettings', id, updates);
  },

  // Pane operations
  updatePaneLayout: (boundsMap: Record<ProviderId, PaneBounds>) => {
    return ipcRenderer.invoke('panes:updateLayout', boundsMap);
  },
  reloadPane: (providerId: ProviderId) => {
    return ipcRenderer.invoke('panes:reload', providerId);
  },
  goBackPane: (providerId: ProviderId) => {
    return ipcRenderer.invoke('panes:goBack', providerId);
  },
  goForwardPane: (providerId: ProviderId) => {
    return ipcRenderer.invoke('panes:goForward', providerId);
  },
  clearPaneSession: (providerId: ProviderId) => {
    return ipcRenderer.invoke('panes:clearSession', providerId);
  },
  openExternalUrl: (url: string) => {
    if (typeof url !== 'string' || (!url.startsWith('https://') && !url.startsWith('http://'))) {
      return Promise.reject(new Error('Invalid external URL: must be http or https'));
    }
    return ipcRenderer.invoke('panes:openExternal', url);
  },

  // Activity log (legacy bridge)
  getRecentActivity: () => ipcRenderer.invoke('activity:getRecent'),
  clearActivity: () => ipcRenderer.invoke('activity:clear'),

  // Event subscriptions
  onPaneStatus: (callback: (status: PaneStatus) => void) => {
    const handler = (_event: IpcRendererEvent, status: PaneStatus) => {
      callback(status);
    };
    ipcRenderer.on('pane:status', handler);
    return () => {
      ipcRenderer.removeListener('pane:status', handler);
    };
  },
  onActivityEvent: (callback: (event: ActivityEvent) => void) => {
    const handler = (_event: IpcRendererEvent, eventData: ActivityEvent) => {
      callback(eventData);
    };
    ipcRenderer.on('activity:event', handler);
    return () => {
      ipcRenderer.removeListener('activity:event', handler);
    };
  },

  // ============================================
  // Phase 2: PostgreSQL Memory & Context APIs
  // ============================================

  // Database Management
  getDbStatus: () => ipcRenderer.invoke('db:status'),
  retryDbConnection: () => ipcRenderer.invoke('db:retryConnection'),
  runDbMigrations: () => ipcRenderer.invoke('db:migrate'),
  importPhase1Data: () => ipcRenderer.invoke('db:importPhase1'),

  // Projects & Overview
  getProjectOverview: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project id'));
    return ipcRenderer.invoke('projects:getOverview', projectId);
  },
  updateProjectDetails: (id: string, updates: { description?: string; goal?: string; status?: ProjectStatus }) => {
    if (typeof id !== 'string') return Promise.reject(new Error('Invalid project id'));
    return ipcRenderer.invoke('projects:updateDetails', id, updates);
  },
  archiveProject: (id: string) => {
    if (typeof id !== 'string') return Promise.reject(new Error('Invalid project id'));
    return ipcRenderer.invoke('projects:archive', id);
  },

  // Assistants
  getProjectAssistants: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project id'));
    return ipcRenderer.invoke('assistants:getByProject', projectId);
  },
  updateAssistantRole: (assistantId: string, role: string) => {
    if (typeof assistantId !== 'string' || typeof role !== 'string') {
      return Promise.reject(new Error('Invalid assistant role arguments'));
    }
    return ipcRenderer.invoke('assistants:updateRole', assistantId, role);
  },

  // Tasks & Dependencies
  getTasks: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project id'));
    return ipcRenderer.invoke('tasks:getByProject', projectId);
  },
  createTask: (data: {
    projectId: string;
    title: string;
    description?: string;
    priority?: TaskPriority;
    assignedAssistantId?: string | null;
    dueAt?: string | null;
  }) => {
    if (!data || typeof data.projectId !== 'string' || typeof data.title !== 'string') {
      return Promise.reject(new Error('Invalid task payload'));
    }
    return ipcRenderer.invoke('tasks:create', data);
  },
  updateTask: (taskId: string, updates: Partial<{
    title: string;
    description: string;
    status: TaskStatus;
    priority: TaskPriority;
    assignedAssistantId: string | null;
    dueAt: string | null;
  }>) => {
    if (typeof taskId !== 'string' || !updates) {
      return Promise.reject(new Error('Invalid updateTask arguments'));
    }
    return ipcRenderer.invoke('tasks:update', taskId, updates);
  },
  deleteTask: (taskId: string) => {
    if (typeof taskId !== 'string') return Promise.reject(new Error('Invalid task id'));
    return ipcRenderer.invoke('tasks:delete', taskId);
  },
  addTaskDependency: (taskId: string, dependsOnTaskId: string) => {
    if (typeof taskId !== 'string' || typeof dependsOnTaskId !== 'string') {
      return Promise.reject(new Error('Invalid dependency task IDs'));
    }
    return ipcRenderer.invoke('tasks:addDependency', taskId, dependsOnTaskId);
  },
  removeTaskDependency: (taskId: string, dependsOnTaskId: string) => {
    if (typeof taskId !== 'string' || typeof dependsOnTaskId !== 'string') {
      return Promise.reject(new Error('Invalid dependency task IDs'));
    }
    return ipcRenderer.invoke('tasks:removeDependency', taskId, dependsOnTaskId);
  },
  getBlockedTasks: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project id'));
    return ipcRenderer.invoke('tasks:getBlocked', projectId);
  },

  // Decisions
  getDecisions: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project id'));
    return ipcRenderer.invoke('decisions:getByProject', projectId);
  },
  proposeDecision: (data: {
    projectId: string;
    title: string;
    description: string;
    rationale?: string;
    proposedByType?: 'user' | 'assistant';
    proposedById?: string;
    supersedesDecisionId?: string;
  }) => {
    if (!data || typeof data.projectId !== 'string' || typeof data.title !== 'string') {
      return Promise.reject(new Error('Invalid decision payload'));
    }
    return ipcRenderer.invoke('decisions:propose', data);
  },
  updateDecisionStatus: (decisionId: string, status: DecisionStatus, rationale?: string) => {
    if (typeof decisionId !== 'string' || typeof status !== 'string') {
      return Promise.reject(new Error('Invalid decision status arguments'));
    }
    return ipcRenderer.invoke('decisions:updateStatus', decisionId, status, rationale);
  },

  // Project Facts
  getProjectFacts: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project id'));
    return ipcRenderer.invoke('facts:getByProject', projectId);
  },
  createProjectFact: (data: {
    projectId: string;
    factType: FactType;
    content: string;
    sourceType?: 'user' | 'assistant' | 'external_doc';
    sourceId?: string;
    confidence?: number;
  }) => {
    if (!data || typeof data.projectId !== 'string' || typeof data.content !== 'string') {
      return Promise.reject(new Error('Invalid fact payload'));
    }
    return ipcRenderer.invoke('facts:create', data);
  },
  updateFactStatus: (factId: string, status: FactStatus) => {
    if (typeof factId !== 'string' || typeof status !== 'string') {
      return Promise.reject(new Error('Invalid fact status arguments'));
    }
    return ipcRenderer.invoke('facts:updateStatus', factId, status);
  },

  // Artifacts
  getArtifacts: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project id'));
    return ipcRenderer.invoke('artifacts:getByProject', projectId);
  },
  createArtifact: (data: {
    projectId: string;
    name: string;
    artifactType: ArtifactType;
    description?: string;
    storageLocation?: string;
    contentText?: string;
    taskId?: string;
    metadata?: Record<string, unknown>;
  }) => {
    if (!data || typeof data.projectId !== 'string' || typeof data.name !== 'string') {
      return Promise.reject(new Error('Invalid artifact payload'));
    }
    return ipcRenderer.invoke('artifacts:create', data);
  },

  // Chronological Activity Timeline
  getProjectTimeline: (projectId: string, filters?: {
    eventType?: string;
    actorType?: ActorType;
    assistantId?: string;
    taskId?: string;
    limit?: number;
    offset?: number;
  }) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project id'));
    return ipcRenderer.invoke('events:getTimeline', projectId, filters);
  },

  // Context Generation & Handoffs
  generateContextPackage: (projectId: string, taskId?: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project id'));
    return ipcRenderer.invoke('context:generatePackage', projectId, taskId);
  },
  getLatestContextSnapshot: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project id'));
    return ipcRenderer.invoke('context:getLatestSnapshot', projectId);
  },
  createContextSnapshot: (projectId: string, summaryText: string, structuredContext: StructuredContextPackage) => {
    if (typeof projectId !== 'string' || typeof summaryText !== 'string' || !structuredContext) {
      return Promise.reject(new Error('Invalid snapshot arguments'));
    }
    return ipcRenderer.invoke('context:createSnapshot', projectId, summaryText, structuredContext);
  },
  getHandoffs: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project id'));
    return ipcRenderer.invoke('handoffs:getByProject', projectId);
  },
  prepareHandoff: (data: {
    projectId: string;
    targetAssistantId: string;
    sourceAssistantId?: string;
    taskId?: string;
    purpose: string;
    customPrompt?: string;
  }) => {
    if (!data || typeof data.projectId !== 'string' || typeof data.targetAssistantId !== 'string') {
      return Promise.reject(new Error('Invalid handoff payload'));
    }
    return ipcRenderer.invoke('handoffs:prepare', data);
  },
  approveHandoff: (handoffId: string, editedPrompt?: string) => {
    if (typeof handoffId !== 'string') return Promise.reject(new Error('Invalid handoff id'));
    return ipcRenderer.invoke('handoffs:approve', handoffId, editedPrompt);
  },

  // Full-text Search
  searchProjectMemory: (projectId: string, query: string) => {
    if (typeof projectId !== 'string' || typeof query !== 'string') {
      return Promise.reject(new Error('Invalid search arguments'));
    }
    return ipcRenderer.invoke('search:query', projectId, query);
  },

  // Living Documentation
  getDocumentationStatus: () => ipcRenderer.invoke('documentation:getStatus'),
  regenerateDocumentation: (projectId?: string) => ipcRenderer.invoke('documentation:regenerate', projectId),
  getDocumentationContent: () => ipcRenderer.invoke('documentation:getContent'),

  // Backup & Recovery
  listBackups: () => ipcRenderer.invoke('backups:list'),
  createBackup: (label?: string) => ipcRenderer.invoke('backups:create', label),
  restoreBackup: (backupPath: string) => {
    if (typeof backupPath !== 'string') return Promise.reject(new Error('Invalid backup path'));
    return ipcRenderer.invoke('backups:restore', backupPath);
  },

  // ============================================
  // Phase 3: Intelligent Context & Orchestration
  // ============================================

  // Context Retrieval
  retrieveProjectContext: (projectId: string, taskId?: string, maxTokens?: number) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('retrieval:retrieveContext', projectId, taskId, maxTokens);
  },

  // Workflows & Orchestration
  getWorkflowTemplates: () => ipcRenderer.invoke('workflow:getTemplates'),
  getWorkflowRuns: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('workflow:getRuns', projectId);
  },
  getWorkflowRunDetails: (runId: string) => {
    if (typeof runId !== 'string') return Promise.reject(new Error('Invalid run ID'));
    return ipcRenderer.invoke('workflow:getRunDetails', runId);
  },
  createWorkflowRun: (data: any) => {
    if (!data || typeof data.projectId !== 'string') return Promise.reject(new Error('Invalid workflow data'));
    return ipcRenderer.invoke('workflow:createRun', data);
  },
  startWorkflowRun: (runId: string) => {
    if (typeof runId !== 'string') return Promise.reject(new Error('Invalid run ID'));
    return ipcRenderer.invoke('workflow:startRun', runId);
  },
  pauseWorkflowRun: (runId: string, reason?: string) => {
    if (typeof runId !== 'string') return Promise.reject(new Error('Invalid run ID'));
    return ipcRenderer.invoke('workflow:pauseRun', runId, reason);
  },
  resumeWorkflowRun: (runId: string) => {
    if (typeof runId !== 'string') return Promise.reject(new Error('Invalid run ID'));
    return ipcRenderer.invoke('workflow:resumeRun', runId);
  },
  cancelWorkflowRun: (runId: string, reason?: string) => {
    if (typeof runId !== 'string') return Promise.reject(new Error('Invalid run ID'));
    return ipcRenderer.invoke('workflow:cancelRun', runId, reason);
  },
  retryWorkflowStep: (stepId: string) => {
    if (typeof stepId !== 'string') return Promise.reject(new Error('Invalid step ID'));
    return ipcRenderer.invoke('workflow:retryStep', stepId);
  },
  startStepExecution: (stepId: string) => {
    if (typeof stepId !== 'string') return Promise.reject(new Error('Invalid step ID'));
    return ipcRenderer.invoke('workflow:startStepExecution', stepId);
  },
  getWorkflowExecutionGraph: (runId: string) => {
    if (typeof runId !== 'string') return Promise.reject(new Error('Invalid run ID'));
    return ipcRenderer.invoke('workflow:getExecutionGraph', runId);
  },

  // Provider Capabilities & Responses
  getProviderCapabilities: () => ipcRenderer.invoke('provider:getCapabilities'),
  captureAssistantResponse: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || !data.rawContent) {
      return Promise.reject(new Error('Invalid response capture data'));
    }
    return ipcRenderer.invoke('provider:captureResponse', data);
  },
  getAssistantResponses: (projectId: string, taskId?: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('provider:getResponses', projectId, taskId);
  },

  // Reviews
  createReview: (data: any) => {
    if (!data || !data.responseId) return Promise.reject(new Error('Invalid review data'));
    return ipcRenderer.invoke('review:createReview', data);
  },
  getReviews: (projectId: string, responseId?: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('review:getReviews', projectId, responseId);
  },
  recordHumanReviewDecision: (reviewId: string, decision: any) => {
    if (typeof reviewId !== 'string' || !decision) return Promise.reject(new Error('Invalid review decision'));
    return ipcRenderer.invoke('review:recordHumanDecision', reviewId, decision);
  },

  // Conflicts
  getConflicts: (projectId: string, status?: any) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('conflict:getConflicts', projectId, status);
  },
  resolveConflict: (conflictId: string, resolution: any) => {
    if (typeof conflictId !== 'string' || !resolution) return Promise.reject(new Error('Invalid conflict resolution'));
    return ipcRenderer.invoke('conflict:resolveConflict', conflictId, resolution);
  },

  // Controlled Memory Update
  commitResponseToMemory: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || !data.responseId) {
      return Promise.reject(new Error('Invalid memory commit payload'));
    }
    return ipcRenderer.invoke('memory:commitResponse', data);
  },

  // ============================================
  // Phase 4: Controlled Agent Execution & Automation
  // ============================================

  // Agent Management
  getAgents: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('agent:getAgents', projectId);
  },
  createAgent: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || !data.name) {
      return Promise.reject(new Error('Invalid agent creation payload'));
    }
    return ipcRenderer.invoke('agent:createAgent', data);
  },
  updateAgent: (agentId: string, updates: any) => {
    if (typeof agentId !== 'string') return Promise.reject(new Error('Invalid agent ID'));
    return ipcRenderer.invoke('agent:updateAgent', agentId, updates);
  },
  deleteAgent: (agentId: string) => {
    if (typeof agentId !== 'string') return Promise.reject(new Error('Invalid agent ID'));
    return ipcRenderer.invoke('agent:deleteAgent', agentId);
  },
  getSpecialistAgentTemplates: () => ipcRenderer.invoke('agent:getSpecialistTemplates'),
  createSpecialistAgent: (projectId: string, roleType: any, customName?: string) => {
    if (typeof projectId !== 'string' || typeof roleType !== 'string') {
      return Promise.reject(new Error('Invalid specialist agent payload'));
    }
    return ipcRenderer.invoke('agent:createSpecialist', { projectId, roleType, customName });
  },

  // Execution Engine & Lifecycle
  getAgentExecutions: (projectId: string, taskId?: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('agent:getExecutions', projectId, taskId);
  },
  getAgentExecutionDetails: (executionId: string) => {
    if (typeof executionId !== 'string') return Promise.reject(new Error('Invalid execution ID'));
    return ipcRenderer.invoke('agent:getExecutionDetails', executionId);
  },
  startAgentExecution: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || !data.agentId) {
      return Promise.reject(new Error('Invalid start execution payload'));
    }
    return ipcRenderer.invoke('agent:startExecution', data);
  },
  pauseAgentExecution: (executionId: string) => {
    if (typeof executionId !== 'string') return Promise.reject(new Error('Invalid execution ID'));
    return ipcRenderer.invoke('agent:pauseExecution', executionId);
  },
  resumeAgentExecution: (executionId: string) => {
    if (typeof executionId !== 'string') return Promise.reject(new Error('Invalid execution ID'));
    return ipcRenderer.invoke('agent:resumeExecution', executionId);
  },
  cancelAgentExecution: (executionId: string, reason?: string) => {
    if (typeof executionId !== 'string') return Promise.reject(new Error('Invalid execution ID'));
    return ipcRenderer.invoke('agent:cancelExecution', executionId, reason);
  },
  executeNextStep: (executionId: string) => {
    if (typeof executionId !== 'string') return Promise.reject(new Error('Invalid execution ID'));
    return ipcRenderer.invoke('agent:executeNextStep', executionId);
  },

  // Global Execution Controls
  getGlobalExecutionStatus: () => ipcRenderer.invoke('agent:getGlobalStatus'),
  pauseAllAgentExecutions: () => ipcRenderer.invoke('agent:pauseAll'),
  resumeAllAgentExecutions: () => ipcRenderer.invoke('agent:resumeAll'),
  emergencyStopAllExecutions: () => ipcRenderer.invoke('agent:emergencyStopAll'),

  // Tool Registry & Invocations
  getRegisteredTools: () => ipcRenderer.invoke('tool:getRegistered'),
  getToolInvocations: (projectId: string, executionId?: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('tool:getInvocations', projectId, executionId);
  },
  invokeToolDirectly: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || !data.toolId) {
      return Promise.reject(new Error('Invalid tool invocation payload'));
    }
    return ipcRenderer.invoke('tool:invokeDirectly', data);
  },

  // Workspaces & File Operations
  getAuthorizedWorkspaces: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('workspace:getWorkspaces', projectId);
  },
  addAuthorizedWorkspace: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || !data.workspacePath) {
      return Promise.reject(new Error('Invalid workspace creation payload'));
    }
    return ipcRenderer.invoke('workspace:addWorkspace', data);
  },
  removeAuthorizedWorkspace: (workspaceId: string) => {
    if (typeof workspaceId !== 'string') return Promise.reject(new Error('Invalid workspace ID'));
    return ipcRenderer.invoke('workspace:removeWorkspace', workspaceId);
  },
  getFileDiffPreview: (data: any) => {
    if (!data || !data.workspaceId || !data.filePath) {
      return Promise.reject(new Error('Invalid file diff preview payload'));
    }
    return ipcRenderer.invoke('workspace:getDiffPreview', data);
  },
  applyFileChange: (data: any) => {
    if (!data || !data.workspaceId || !data.filePath) {
      return Promise.reject(new Error('Invalid file change payload'));
    }
    return ipcRenderer.invoke('workspace:applyFileChange', data);
  },
  getFileChangeHistory: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('workspace:getHistory', projectId);
  },
  rollbackFileChange: (changeId: string) => {
    if (typeof changeId !== 'string') return Promise.reject(new Error('Invalid change ID'));
    return ipcRenderer.invoke('workspace:rollbackChange', changeId);
  },

  // Approvals & Gates
  getPendingApprovals: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('approval:getPending', projectId);
  },
  decideApproval: (data: any) => {
    if (!data || !data.approvalId || !data.decision) {
      return Promise.reject(new Error('Invalid approval decision payload'));
    }
    return ipcRenderer.invoke('approval:decide', data);
  },

  // Code Execution, Tests & Git
  executeRestrictedCode: (data: any) => {
    if (!data || !data.workspaceId || !data.command) {
      return Promise.reject(new Error('Invalid code execution payload'));
    }
    return ipcRenderer.invoke('code:executeRestricted', data);
  },
  runProjectTests: (data: any) => {
    if (!data || !data.workspaceId) {
      return Promise.reject(new Error('Invalid test runner payload'));
    }
    return ipcRenderer.invoke('code:runTests', data);
  },
  getGitStatus: (workspaceId: string) => {
    if (typeof workspaceId !== 'string') return Promise.reject(new Error('Invalid workspace ID'));
    return ipcRenderer.invoke('code:getGitStatus', workspaceId);
  },
  commitGitChanges: (data: any) => {
    if (!data || !data.workspaceId || !data.message || !data.approvalId) {
      return Promise.reject(new Error('Invalid commit payload: requires workspaceId, message, and approvalId'));
    }
    return ipcRenderer.invoke('code:commitGit', data);
  },

  // Multi-Agent Collaboration
  getDelegations: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('collab:getDelegations', projectId);
  },
  delegateSubtask: (data: any) => {
    if (!data || !data.coordinatorAgentId || !data.targetAgentId) {
      return Promise.reject(new Error('Invalid delegation payload'));
    }
    return ipcRenderer.invoke('collab:delegateSubtask', data);
  },

  // Local Intelligence & Semantic Memory
  getSemanticIndexStatus: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('intelligence:getStatus', projectId);
  },
  rebuildSemanticIndex: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('intelligence:rebuildIndex', projectId);
  },
  querySemanticMemory: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || !data.query) {
      return Promise.reject(new Error('Invalid semantic memory query payload'));
    }
    return ipcRenderer.invoke('intelligence:query', data);
  },
  evaluateHybridRetrieval: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('intelligence:evaluate', projectId);
  },
  getLocalModelInfo: () => ipcRenderer.invoke('intelligence:getModelInfo'),
  downloadLocalModel: () => ipcRenderer.invoke('intelligence:downloadModel'),
  removeLocalModel: () => ipcRenderer.invoke('intelligence:removeModel'),
  retryModelInit: () => ipcRenderer.invoke('intelligence:retryModelInit'),
  getEnhancedSemanticSettings: (projectId?: string) => ipcRenderer.invoke('intelligence:getEnhancedSettings', projectId),
  updateEnhancedSemanticSettings: (settings: any, projectId?: string) => {
    if (!settings || typeof settings !== 'object') {
      return Promise.reject(new Error('Invalid settings object'));
    }
    return ipcRenderer.invoke('intelligence:updateEnhancedSettings', settings, projectId);
  },

  // Monitoring & Scheduled Operations
  getMonitoringReport: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('monitoring:getReport', projectId);
  },
  getScheduledOperations: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('monitoring:getScheduled', projectId);
  },
  createScheduledOperation: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || !data.name) {
      return Promise.reject(new Error('Invalid schedule creation payload'));
    }
    return ipcRenderer.invoke('monitoring:createScheduled', data);
  },
  updateScheduledOperationStatus: (operationId: string, status: any) => {
    if (typeof operationId !== 'string' || !status) {
      return Promise.reject(new Error('Invalid update schedule payload'));
    }
    return ipcRenderer.invoke('monitoring:updateStatus', operationId, status);
  },
  runScheduledOperationNow: (operationId: string) => {
    if (typeof operationId !== 'string') return Promise.reject(new Error('Invalid operation ID'));
    return ipcRenderer.invoke('monitoring:runNow', operationId);
  },

  // Evaluation & Metrics
  getProjectPerformanceDashboard: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('evaluation:getDashboard', projectId);
  },

  // ============================================
  // Phase 5: Knowledge Graph Operations
  // ============================================
  graphRegisterNode: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || !data.sourceId || !data.label) {
      return Promise.reject(new Error('Invalid node registration payload'));
    }
    return ipcRenderer.invoke('graph:registerNode', data);
  },
  graphCreateEdge: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || !data.sourceNodeId || !data.targetNodeId || !data.relationshipType) {
      return Promise.reject(new Error('Invalid edge creation payload'));
    }
    return ipcRenderer.invoke('graph:createEdge', data);
  },
  graphGetNode: (projectId: string, nodeId: string) => {
    if (typeof projectId !== 'string' || typeof nodeId !== 'string') {
      return Promise.reject(new Error('Invalid arguments for graphGetNode'));
    }
    return ipcRenderer.invoke('graph:getNode', projectId, nodeId);
  },
  graphGetNodeBySource: (projectId: string, entityType: any, sourceId: string) => {
    if (typeof projectId !== 'string' || !entityType || typeof sourceId !== 'string') {
      return Promise.reject(new Error('Invalid arguments for graphGetNodeBySource'));
    }
    return ipcRenderer.invoke('graph:getNodeBySource', projectId, entityType, sourceId);
  },
  graphGetConnected: (projectId: string, nodeId: string, options?: any) => {
    if (typeof projectId !== 'string' || typeof nodeId !== 'string') {
      return Promise.reject(new Error('Invalid arguments for graphGetConnected'));
    }
    return ipcRenderer.invoke('graph:getConnected', projectId, nodeId, options);
  },
  graphTraverse: (projectId: string, startNodeId: string, options?: any) => {
    if (typeof projectId !== 'string' || typeof startNodeId !== 'string') {
      return Promise.reject(new Error('Invalid arguments for graphTraverse'));
    }
    return ipcRenderer.invoke('graph:traverse', projectId, startNodeId, options);
  },
  graphFindDependencyChain: (projectId: string, startNodeId: string) => {
    if (typeof projectId !== 'string' || typeof startNodeId !== 'string') {
      return Promise.reject(new Error('Invalid arguments for graphFindDependencyChain'));
    }
    return ipcRenderer.invoke('graph:findDependencyChain', projectId, startNodeId);
  },
  graphFindConflicts: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('graph:findConflicts', projectId);
  },
  graphFindOrphans: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('graph:findOrphans', projectId);
  },
  graphCleanOrphans: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('graph:cleanOrphans', projectId);
  },
  graphRebuild: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('graph:rebuild', projectId);
  },
  graphGetStats: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('graph:getStats', projectId);
  },

  // ============================================
  // Phase 5: Controlled Cross-Project Sharing
  // ============================================
  sharePropose: (data: any) => {
    if (!data || typeof data.sourceProjectId !== 'string' || !data.title || !data.rawContent) {
      return Promise.reject(new Error('Invalid arguments for sharePropose'));
    }
    return ipcRenderer.invoke('share:propose', data);
  },
  shareApprove: (data: any) => {
    if (!data || typeof data.shareId !== 'string' || !data.approvedBy) {
      return Promise.reject(new Error('Invalid arguments for shareApprove'));
    }
    return ipcRenderer.invoke('share:approve', data);
  },
  shareRevoke: (data: any) => {
    if (!data || typeof data.shareId !== 'string' || !data.revokedBy || !data.reason) {
      return Promise.reject(new Error('Invalid arguments for shareRevoke'));
    }
    return ipcRenderer.invoke('share:revoke', data);
  },
  shareUpdate: (data: any) => {
    if (!data || typeof data.shareId !== 'string' || !data.updatedBy) {
      return Promise.reject(new Error('Invalid arguments for shareUpdate'));
    }
    return ipcRenderer.invoke('share:update', data);
  },
  shareGetSharedForProject: (projectId: string, options?: any) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('share:getSharedForProject', projectId, options);
  },
  shareGetProjectShares: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('share:getProjectShares', projectId);
  },
  shareGetHistory: (shareId: string) => {
    if (typeof shareId !== 'string') return Promise.reject(new Error('Invalid share ID'));
    return ipcRenderer.invoke('share:getHistory', shareId);
  },
  shareAdopt: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || typeof data.shareId !== 'string') {
      return Promise.reject(new Error('Invalid arguments for shareAdopt'));
    }
    return ipcRenderer.invoke('share:adopt', data);
  },
  shareExclude: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || typeof data.shareId !== 'string') {
      return Promise.reject(new Error('Invalid arguments for shareExclude'));
    }
    return ipcRenderer.invoke('share:exclude', data);
  },
  shareScanSecrets: (content: string) => {
    if (typeof content !== 'string') return Promise.reject(new Error('Invalid content string for secret scanning'));
    return ipcRenderer.invoke('share:scanSecrets', content);
  },

  // ============================================
  // Phase 5: Adaptive Agent Intelligence & Learning
  // ============================================
  adaptiveRecordEvidence: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || !data.agentRole || !data.provider) {
      return Promise.reject(new Error('Invalid arguments for adaptiveRecordEvidence'));
    }
    return ipcRenderer.invoke('adaptive:recordEvidence', data);
  },
  adaptiveGetProfiles: (projectId: string, options?: any) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('adaptive:getProfiles', projectId, options);
  },
  adaptiveRecommendRouting: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || !data.taskTitle) {
      return Promise.reject(new Error('Invalid arguments for adaptiveRecommendRouting'));
    }
    return ipcRenderer.invoke('adaptive:recommendRouting', data);
  },
  adaptiveRecordRoutingDecision: (data: any) => {
    if (!data || typeof data.recommendationId !== 'string' || !data.decision) {
      return Promise.reject(new Error('Invalid arguments for adaptiveRecordRoutingDecision'));
    }
    return ipcRenderer.invoke('adaptive:recordRoutingDecision', data);
  },
  adaptiveGetRecommendations: (projectId: string, taskId?: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('adaptive:getRecommendations', projectId, taskId);
  },
  adaptiveEvaluateRouting: (projectId: string, options?: any) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('adaptive:evaluateRouting', projectId, options);
  },
  adaptiveProposeConfig: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || !data.proposalType || !data.title) {
      return Promise.reject(new Error('Invalid arguments for adaptiveProposeConfig'));
    }
    return ipcRenderer.invoke('adaptive:proposeConfig', data);
  },
  adaptiveEvaluateProposal: (proposalId: string) => {
    if (typeof proposalId !== 'string') return Promise.reject(new Error('Invalid proposal ID'));
    return ipcRenderer.invoke('adaptive:evaluateProposal', proposalId);
  },
  adaptiveApproveProposal: (data: any) => {
    if (!data || typeof data.proposalId !== 'string' || !data.approvedBy) {
      return Promise.reject(new Error('Invalid arguments for adaptiveApproveProposal'));
    }
    return ipcRenderer.invoke('adaptive:approveProposal', data);
  },
  adaptiveRejectProposal: (data: any) => {
    if (!data || typeof data.proposalId !== 'string' || !data.rejectedBy) {
      return Promise.reject(new Error('Invalid arguments for adaptiveRejectProposal'));
    }
    return ipcRenderer.invoke('adaptive:rejectProposal', data);
  },
  adaptiveApplyProposal: (data: any) => {
    if (!data || typeof data.proposalId !== 'string' || !data.appliedBy) {
      return Promise.reject(new Error('Invalid arguments for adaptiveApplyProposal'));
    }
    return ipcRenderer.invoke('adaptive:applyProposal', data);
  },
  adaptiveRollbackProposal: (data: any) => {
    if (!data || typeof data.proposalId !== 'string' || !data.rolledBackBy) {
      return Promise.reject(new Error('Invalid arguments for adaptiveRollbackProposal'));
    }
    return ipcRenderer.invoke('adaptive:rollbackProposal', data);
  },
  adaptiveGetProposals: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('adaptive:getProposals', projectId);
  },
  adaptiveGetActiveConfig: (projectId: string, configType: string) => {
    if (typeof projectId !== 'string' || typeof configType !== 'string') {
      return Promise.reject(new Error('Invalid arguments for adaptiveGetActiveConfig'));
    }
    return ipcRenderer.invoke('adaptive:getActiveConfig', projectId, configType);
  },

  // ============================================
  // Phase 5: Advanced Multi-Agent Collaboration & Review
  // ============================================
  collabCreateWorkflow: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || !data.title || !data.workflowType) {
      return Promise.reject(new Error('Invalid arguments for collabCreateWorkflow'));
    }
    return ipcRenderer.invoke('collab:createWorkflow', data);
  },
  collabGetWorkflow: (workflowId: string) => {
    if (typeof workflowId !== 'string') return Promise.reject(new Error('Invalid workflow ID'));
    return ipcRenderer.invoke('collab:getWorkflow', workflowId);
  },
  collabGetWorkflowsForProject: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('collab:getWorkflowsForProject', projectId);
  },
  collabAddFinding: (data: any) => {
    if (!data || typeof data.collaborationId !== 'string' || !data.claim) {
      return Promise.reject(new Error('Invalid arguments for collabAddFinding'));
    }
    return ipcRenderer.invoke('collab:addFinding', data);
  },
  collabGetFindings: (collaborationId: string, options?: any) => {
    if (typeof collaborationId !== 'string') return Promise.reject(new Error('Invalid collaboration ID'));
    return ipcRenderer.invoke('collab:getFindings', collaborationId, options);
  },
  collabReviewFinding: (data: any) => {
    if (!data || typeof data.collaborationId !== 'string' || !data.findingId || !data.verdict) {
      return Promise.reject(new Error('Invalid arguments for collabReviewFinding'));
    }
    return ipcRenderer.invoke('collab:reviewFinding', data);
  },
  collabGetReviews: (collaborationId: string, findingId?: string) => {
    if (typeof collaborationId !== 'string') return Promise.reject(new Error('Invalid collaboration ID'));
    return ipcRenderer.invoke('collab:getReviews', collaborationId, findingId);
  },
  collabRecordDisagreement: (data: any) => {
    if (!data || typeof data.collaborationId !== 'string' || !data.originalFindingId || !data.challengingFindingId) {
      return Promise.reject(new Error('Invalid arguments for collabRecordDisagreement'));
    }
    return ipcRenderer.invoke('collab:recordDisagreement', data);
  },
  collabResolveDisagreement: (data: any) => {
    if (!data || typeof data.disagreementId !== 'string' || !data.resolutionDecision) {
      return Promise.reject(new Error('Invalid arguments for collabResolveDisagreement'));
    }
    return ipcRenderer.invoke('collab:resolveDisagreement', data);
  },
  collabGetDisagreements: (collaborationId: string, options?: any) => {
    if (typeof collaborationId !== 'string') return Promise.reject(new Error('Invalid collaboration ID'));
    return ipcRenderer.invoke('collab:getDisagreements', collaborationId, options);
  },
  collabAdvanceWorkflow: (workflowId: string) => {
    if (typeof workflowId !== 'string') return Promise.reject(new Error('Invalid workflow ID'));
    return ipcRenderer.invoke('collab:advanceWorkflow', workflowId);
  },

  // ============================================
  // Phase 5: Predictive Project Intelligence & Risk Detection
  // ============================================
  riskDetect: (projectId: string, options?: any) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('risk:detect', projectId, options);
  },
  riskGetForProject: (projectId: string, options?: any) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('risk:getForProject', projectId, options);
  },
  riskGetById: (riskId: string) => {
    if (typeof riskId !== 'string') return Promise.reject(new Error('Invalid risk ID'));
    return ipcRenderer.invoke('risk:getById', riskId);
  },
  riskGetSummary: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('risk:getSummary', projectId);
  },
  riskAcknowledge: (data: any) => {
    if (!data || typeof data.riskId !== 'string' || !data.userId) {
      return Promise.reject(new Error('Invalid arguments for riskAcknowledge'));
    }
    return ipcRenderer.invoke('risk:acknowledge', data);
  },
  riskDismiss: (data: any) => {
    if (!data || typeof data.riskId !== 'string' || !data.reason) {
      return Promise.reject(new Error('Invalid arguments for riskDismiss: reason is required'));
    }
    return ipcRenderer.invoke('risk:dismiss', data);
  },
  riskResolve: (data: any) => {
    if (!data || typeof data.riskId !== 'string' || !data.notes) {
      return Promise.reject(new Error('Invalid arguments for riskResolve: notes are required'));
    }
    return ipcRenderer.invoke('risk:resolve', data);
  },
  riskReopen: (data: any) => {
    if (!data || typeof data.riskId !== 'string') {
      return Promise.reject(new Error('Invalid arguments for riskReopen'));
    }
    return ipcRenderer.invoke('risk:reopen', data);
  },
  riskGetHistory: (riskId: string) => {
    if (typeof riskId !== 'string') return Promise.reject(new Error('Invalid risk ID'));
    return ipcRenderer.invoke('risk:getHistory', riskId);
  },
  riskProposeMitigation: (data: any) => {
    if (!data || typeof data.riskId !== 'string' || !data.actionSummary) {
      return Promise.reject(new Error('Invalid arguments for riskProposeMitigation'));
    }
    return ipcRenderer.invoke('risk:proposeMitigation', data);
  },
  riskDecideMitigation: (data: any) => {
    if (!data || typeof data.proposalId !== 'string' || !data.decision) {
      return Promise.reject(new Error('Invalid arguments for riskDecideMitigation'));
    }
    return ipcRenderer.invoke('risk:decideMitigation', data);
  },
  riskGetMitigations: (riskId: string) => {
    if (typeof riskId !== 'string') return Promise.reject(new Error('Invalid risk ID'));
    return ipcRenderer.invoke('risk:getMitigations', riskId);
  },
  riskEvaluateHistorical: (projectId: string, options?: any) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('risk:evaluateHistorical', projectId, options);
  },
  riskGetEvaluationRuns: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('risk:getEvaluationRuns', projectId);
  },

  // ============================================
  // Phase 5: Intelligence & Performance Center
  // ============================================
  intelGetOverview: (projectId: string, filter?: any) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('intel:getOverview', projectId, filter);
  },
  intelGetRetrievalAnalytics: (projectId: string, filter?: any) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('intel:getRetrievalAnalytics', projectId, filter);
  },
  intelGetAgentAnalytics: (projectId: string, filter?: any) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('intel:getAgentAnalytics', projectId, filter);
  },
  intelGetAdaptiveRoutingAnalytics: (projectId: string, filter?: any) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('intel:getAdaptiveRoutingAnalytics', projectId, filter);
  },
  intelGetCollaborationAnalytics: (projectId: string, filter?: any) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('intel:getCollaborationAnalytics', projectId, filter);
  },
  intelGetPredictiveRiskAnalytics: (projectId: string, filter?: any) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('intel:getPredictiveRiskAnalytics', projectId, filter);
  },
  intelGetWorkflowAnalytics: (projectId: string, filter?: any) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('intel:getWorkflowAnalytics', projectId, filter);
  },
  intelGetToolSecurityAnalytics: (projectId: string, filter?: any) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('intel:getToolSecurityAnalytics', projectId, filter);
  },
  intelGetSystemHealth: (projectId: string) => {
    if (typeof projectId !== 'string') return Promise.reject(new Error('Invalid project ID'));
    return ipcRenderer.invoke('intel:getSystemHealth', projectId);
  },
  intelGetMetricDefinitions: (category?: any) => {
    return ipcRenderer.invoke('intel:getMetricDefinitions', category);
  },
  intelRunRetrievalBenchmark: (data: any) => {
    if (!data || typeof data.projectId !== 'string' || !data.datasetVersion) {
      return Promise.reject(new Error('Invalid arguments for intelRunRetrievalBenchmark'));
    }
    return ipcRenderer.invoke('intel:runRetrievalBenchmark', data);
  },
  intelGetHistoricalTrends: (projectId: string, category: any, days?: number) => {
    if (typeof projectId !== 'string' || !category) {
      return Promise.reject(new Error('Invalid arguments for intelGetHistoricalTrends'));
    }
    return ipcRenderer.invoke('intel:getHistoricalTrends', projectId, category, days);
  },

  // ============================================
  // Prompt-Driven Planning & Task Decomposition (Stage D)
  // ============================================
  planningGeneratePlan: (projectId: string, prompt: string, preferences?: PlanningPreferences) => {
    return ipcRenderer.invoke('planning:generatePlan', projectId, prompt, preferences);
  },
  planningListPlans: (projectId: string) => {
    return ipcRenderer.invoke('planning:listPlans', projectId);
  },
  planningGetPlan: (planId: string, projectId: string) => {
    return ipcRenderer.invoke('planning:getPlan', planId, projectId);
  },
  planningUpdatePlanDraft: (planId: string, projectId: string, changes: EditablePlanChanges, expectedVersion: number) => {
    return ipcRenderer.invoke('planning:updatePlanDraft', planId, projectId, changes, expectedVersion);
  },
  planningCreateRevisionDraft: (planId: string, projectId: string, expectedVersion: number) => {
    return ipcRenderer.invoke('planning:createRevisionDraft', planId, projectId, expectedVersion);
  },
  planningValidatePlan: (planId: string, projectId: string, expectedVersion: number) => {
    return ipcRenderer.invoke('planning:validatePlan', planId, projectId, expectedVersion);
  },
  planningApprovePlan: (planId: string, projectId: string, expectedVersion: number, changeSummary?: string) => {
    return ipcRenderer.invoke('planning:approvePlan', planId, projectId, expectedVersion, changeSummary);
  },
  planningGetPlanSnapshot: (planId: string, projectId: string, version?: number) => {
    return ipcRenderer.invoke('planning:getPlanSnapshot', planId, projectId, version);
  },
  planningListPlanSnapshots: (planId: string, projectId: string) => {
    return ipcRenderer.invoke('planning:listPlanSnapshots', planId, projectId);
  },
  planningDeletePlanDraft: (planId: string, projectId: string) => {
    return ipcRenderer.invoke('planning:deletePlanDraft', planId, projectId);
  },
  planningCompileApprovedPlan: (planId: string, projectId: string, options?: import('../shared/types').PlanCompilationOptions) => {
    return ipcRenderer.invoke('planning:compileApprovedPlan', planId, projectId, options);
  },

  // ============================================
  // Stage E.3.1: Execution Dispatch, Evidence & Authorized Purge
  // ============================================
  executionPrepareStepDispatch: (stepId, options) => {
    if (typeof stepId !== 'string' || !stepId.trim()) return Promise.reject(new Error('Invalid stepId'));
    return ipcRenderer.invoke('execution:prepareStepDispatch', stepId, options);
  },
  executionTransitionState: (executionRecordId, targetState, options) => {
    if (typeof executionRecordId !== 'string' || !executionRecordId.trim()) return Promise.reject(new Error('Invalid executionRecordId'));
    return ipcRenderer.invoke('execution:transitionState', executionRecordId, targetState, options);
  },
  executionGetStepRecords: (workflowRunId, workflowStepId) => {
    if (typeof workflowRunId !== 'string' || typeof workflowStepId !== 'string') return Promise.reject(new Error('Invalid run/step ID'));
    return ipcRenderer.invoke('execution:getStepRecords', workflowRunId, workflowStepId);
  },
  executionImportStepResponse: (data) => {
    if (!data || typeof data.projectId !== 'string' || typeof data.workflowRunId !== 'string' || typeof data.workflowStepId !== 'string') {
      return Promise.reject(new Error('Invalid step response import payload'));
    }
    return ipcRenderer.invoke('execution:importStepResponse', data);
  },
  executionCompleteStep: (stepId, output) => {
    if (typeof stepId !== 'string' || !stepId.trim()) return Promise.reject(new Error('Invalid stepId'));
    return ipcRenderer.invoke('execution:completeStep', stepId, output);
  },
  executionFailStep: (stepId, errorMessage, options) => {
    if (typeof stepId !== 'string' || !stepId.trim()) return Promise.reject(new Error('Invalid stepId'));
    return ipcRenderer.invoke('execution:failStep', stepId, errorMessage, options);
  },
  executionCreateRetryAuthorization: (params) => {
    if (!params || typeof params.priorExecutionRecordId !== 'string') return Promise.reject(new Error('Invalid retry authorization payload'));
    return ipcRenderer.invoke('execution:createRetryAuthorization', params);
  },
  executionRevokeRetryAuthorization: (authorizationId, revokedBy) => {
    if (typeof authorizationId !== 'string') return Promise.reject(new Error('Invalid authorizationId'));
    return ipcRenderer.invoke('execution:revokeRetryAuthorization', authorizationId, revokedBy);
  },
  executionBindArtifact: (params) => {
    if (!params || typeof params.executionRecordId !== 'string' || typeof params.artifactId !== 'string') {
      return Promise.reject(new Error('Invalid artifact binding payload'));
    }
    return ipcRenderer.invoke('execution:bindArtifact', params);
  },
  purgeRequestAuthorization: (params) => {
    if (!params || typeof params.projectId !== 'string') return Promise.reject(new Error('Invalid purge authorization request'));
    return ipcRenderer.invoke('purge:requestAuthorization', params);
  },
  purgeExecute: (projectId, rawToken, operator) => {
    if (typeof projectId !== 'string' || typeof rawToken !== 'string') return Promise.reject(new Error('Invalid purge execution payload'));
    return ipcRenderer.invoke('purge:execute', projectId, rawToken, operator);
  },
  purgeRevokeAuthorization: (authorizationId, revokedBy) => {
    if (typeof authorizationId !== 'string') return Promise.reject(new Error('Invalid authorizationId'));
    return ipcRenderer.invoke('purge:revokeAuthorization', authorizationId, revokedBy);
  },

  // ============================================
  // Prompt 2: Real Local Provider Adapter (Ollama) & Step Context Preview
  // ============================================
  providerCheckOllamaHealth: (endpoint) => {
    return ipcRenderer.invoke('provider:checkOllamaHealth', endpoint);
  },
  providerListOllamaModels: (endpoint) => {
    return ipcRenderer.invoke('provider:listOllamaModels', endpoint);
  },
  providerGetOllamaConfig: () => {
    return ipcRenderer.invoke('provider:getOllamaConfig');
  },
  providerSetOllamaConfig: (config) => {
    return ipcRenderer.invoke('provider:setOllamaConfig', config);
  },
  executionExecuteOllamaStep: (stepId, options) => {
    if (typeof stepId !== 'string' || !stepId.trim()) return Promise.reject(new Error('Invalid stepId'));
    return ipcRenderer.invoke('execution:executeOllamaStep', stepId, options);
  },
  executionCancelOllamaStep: (executionRecordId) => {
    if (typeof executionRecordId !== 'string' || !executionRecordId.trim()) return Promise.reject(new Error('Invalid executionRecordId'));
    return ipcRenderer.invoke('execution:cancelOllamaStep', executionRecordId);
  },
  executionGetStepContextPreview: (stepId) => {
    if (typeof stepId !== 'string' || !stepId.trim()) return Promise.reject(new Error('Invalid stepId'));
    return ipcRenderer.invoke('execution:getStepContextPreview', stepId);
  }
};

contextBridge.exposeInMainWorld('mindmeshApi', api);
