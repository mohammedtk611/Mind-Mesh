export type ProviderId =
  | 'chatgpt'
  | 'claude'
  | 'gemini'
  | 'perplexity'
  | 'grok'
  | 'deepseek'
  | 'copilot'
  | 'mistral'
  | 'meta'
  | 'ollama'
  | 'huggingchat'
  | 'poe';

export interface ProviderConfig {
  id: ProviderId;
  name: string;
  url: string;
  description: string;
  partition: string;
  badgeColor: string;
  defaultRole: string;
  allowedOrigins: string[];
}

export type PaneLayout = 'single' | 'split-2' | 'split-3';

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  selectedProviders: ProviderId[];
  paneLayout: PaneLayout;
}

export interface PaneBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PaneStatus {
  providerId: ProviderId;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  currentUrl: string;
  title?: string;
  error?: string;
}

export type ActivityEventType =
  | 'project_created'
  | 'project_selected'
  | 'project_renamed'
  | 'project_deleted'
  | 'assistant_toggled'
  | 'pane_opened'
  | 'pane_navigated'
  | 'pane_nav_failed'
  | 'session_cleared'
  | 'external_opened';

export interface ActivityEvent {
  id: string;
  timestamp: number;
  type: ActivityEventType;
  message: string;
  details?: Record<string, unknown>;
}

// ==========================================
// Phase 2: PostgreSQL Memory & Context Types
// ==========================================

export type ProjectStatus = 'active' | 'archived' | 'completed';

export interface DbProject {
  id: string;
  name: string;
  description: string;
  goal: string;
  status: ProjectStatus;
  selectedProviders: ProviderId[];
  paneLayout: PaneLayout;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string | null;
}

export interface ProjectAssistant {
  id: string;
  projectId: string;
  provider: ProviderId;
  displayName: string;
  selected: boolean;
  role: string;
  createdAt: string;
  updatedAt: string;
}

export type TaskStatus = 'backlog' | 'ready' | 'in_progress' | 'blocked' | 'review' | 'completed' | 'cancelled';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface Task {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignedAssistantId?: string | null;
  assignedAssistantName?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string | null;
  completedAt?: string | null;
  dueAt?: string | null;
  dependencies?: string[];
  isBlocked?: boolean;
  blockedBy?: Array<{ id: string; title: string; status: TaskStatus }>;
}

export interface TaskDependency {
  taskId: string;
  dependsOnTaskId: string;
  createdAt: string;
}

export type DecisionStatus = 'proposed' | 'approved' | 'rejected' | 'superseded';
export type ActorType = 'user' | 'assistant' | 'system';

export interface Decision {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: DecisionStatus;
  proposedByType: 'user' | 'assistant';
  proposedById?: string | null;
  rationale?: string | null;
  evidence: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  approvedAt?: string | null;
  supersedesDecisionId?: string | null;
}

export type FactType = 'fact' | 'constraint' | 'assumption' | 'requirement';
export type FactStatus = 'confirmed' | 'disputed' | 'rejected' | 'superseded';

export interface ProjectFact {
  id: string;
  projectId: string;
  factType: FactType;
  content: string;
  sourceType: 'user' | 'assistant' | 'external_doc';
  sourceId?: string | null;
  confidence?: number | null;
  status: FactStatus;
  createdAt: string;
  updatedAt: string;
}

export type ArtifactType = 'note' | 'document' | 'link' | 'code' | 'file_reference';

export interface Artifact {
  id: string;
  projectId: string;
  taskId?: string | null;
  name: string;
  description?: string | null;
  artifactType: ArtifactType;
  storageLocation?: string | null;
  contentText?: string | null;
  metadata: Record<string, unknown>;
  createdByType: 'user' | 'assistant';
  createdById?: string | null;
  createdAt: string;
}

export type ActorCategory =
  | 'user_action'
  | 'application_action'
  | 'workflow_execution'
  | 'llm_claim'
  | 'llm_proposal'
  | 'approved_decision'
  | 'completed_application_action'
  | 'verified_external_outcome'
  | 'unverified_external_outcome';

export interface ProjectEvent {
  id: string;
  projectId: string;
  eventType: string;
  actorType: ActorType;
  actorCategory?: ActorCategory;
  actorId?: string | null;
  taskId?: string | null;
  assistantId?: string | null;
  summary: string;
  details: Record<string, unknown>;
  source?: string;
  correlationId?: string;
  verificationStatus?: string;
  createdAt: string;
}

export interface DocumentationStatus {
  filePath: string;
  isUpToDate: boolean;
  lastGeneratedAt: string | null;
  pendingRevisionsCount: number;
  lastError?: string | null;
}

export interface BackupItem {
  id: string;
  filename: string;
  filePath: string;
  createdAt: string;
  sizeBytes: number;
  label?: string;
}

export interface BackupStatus {
  backupDirectory: string;
  totalBackups: number;
  lastBackupAt: string | null;
  autoBackupIntervalHours: number;
  retentionCount: number;
}

export type HandoffStatus = 'draft' | 'ready' | 'approved' | 'completed' | 'cancelled';

export interface StructuredContextPackage {
  schema_version: number;
  generated_at: string;
  project: {
    id: string;
    name: string;
    goal: string;
    status: string;
  };
  current_task?: {
    id: string;
    title: string;
    status: string;
    priority: string;
    assigned_assistant?: string;
  } | null;
  approved_decisions: Array<{
    id: string;
    title: string;
    description: string;
    rationale?: string | null;
    approved_at?: string | null;
  }>;
  relevant_facts: Array<{
    id: string;
    fact_type: string;
    content: string;
    status: string;
    source_type: string;
  }>;
  constraints: string[];
  dependencies: Array<{
    task_id: string;
    task_title: string;
    depends_on_task_id: string;
    depends_on_title: string;
    is_satisfied: boolean;
  }>;
  open_questions: string[];
  recent_events: Array<{
    id: string;
    event_type: string;
    actor_type: string;
    summary: string;
    created_at: string;
  }>;
  artifacts: Array<{
    id: string;
    name: string;
    artifact_type: string;
    storage_location?: string | null;
  }>;
  next_action: string;
}

export interface Handoff {
  id: string;
  projectId: string;
  taskId?: string | null;
  sourceAssistantId?: string | null;
  targetAssistantId: string;
  status: HandoffStatus;
  purpose: string;
  contextPackage: StructuredContextPackage;
  preparedPrompt: string;
  createdAt: string;
  approvedAt?: string | null;
  completedAt?: string | null;
}

export interface ContextSnapshot {
  id: string;
  projectId: string;
  version: number;
  summaryText: string;
  structuredContext: StructuredContextPackage;
  createdAt: string;
  createdByType: string;
  sourceEventId?: string | null;
}

export interface DatabaseStatus {
  connected: boolean;
  message: string;
  host: string;
  port: number;
  database: string;
  user: string;
  serverVersion?: string;
  error?: string;
  hasSchema?: boolean;
  migrationStatus?: Array<{ version: string; applied: boolean }>;
}

export interface SearchResultItem {
  id: string;
  type: 'project' | 'task' | 'decision' | 'fact' | 'event';
  title: string;
  snippet: string;
  projectId: string;
  status?: string;
  createdAt: string;
}

// ==========================================
// Phase 3: Intelligent Context & Orchestration
// ==========================================

export type WorkflowTemplateType =
  | 'single_assistant'
  | 'independent_comparison'
  | 'draft_and_critique'
  | 'draft_critique_revision'
  | 'specialist_collaboration'
  | 'custom';

export type WorkflowRunStatus =
  | 'draft'
  | 'ready'
  | 'running'
  | 'waiting_for_user'
  | 'waiting_for_assistant'
  | 'review_required'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type WorkflowStepStatus =
  | 'pending'
  | 'ready'
  | 'claimed'
  | 'awaiting_input'
  | 'in_progress'
  | 'awaiting_review'
  | 'approved'
  | 'rejected'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'cancelled'
  | 'stowed';

/**
 * Authoritative Classification of Workflow Step Lifecycle States (Stage E.2.2)
 */
export const ACTIVE_CONCURRENCY_STATUSES: readonly WorkflowStepStatus[] = [
  'claimed',
  'in_progress',
  'awaiting_input'
] as const;

export const UNSTARTED_STEP_STATUSES: readonly WorkflowStepStatus[] = [
  'pending',
  'ready',
  'claimed'
] as const;

export const EXECUTING_STEP_STATUSES: readonly WorkflowStepStatus[] = [
  'in_progress',
  'awaiting_input'
] as const;

export const TERMINAL_STEP_STATUSES: readonly WorkflowStepStatus[] = [
  'completed',
  'failed',
  'skipped',
  'cancelled'
] as const;

export const RETRIABLE_STEP_STATUSES: readonly WorkflowStepStatus[] = [
  'failed',
  'cancelled'
] as const;

export const RESERVED_FUTURE_STEP_STATUSES: readonly string[] = [
  'preparing',
  'awaiting_provider',
  'submitted',
  'waiting_for_response',
  'reviewing',
  'awaiting_review',
  'approved',
  'rejected'
] as const;

export type WorkflowStepType =
  | 'generation'
  | 'comparison'
  | 'critique'
  | 'revision'
  | 'user_approval';

export interface WorkflowDefinition {
  id: string;
  projectId: string;
  name: string;
  description: string;
  templateType: WorkflowTemplateType;
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowRun {
  id: string;
  projectId: string;
  taskId?: string | null;
  workflowDefinitionId?: string | null;
  name: string;
  templateType: WorkflowTemplateType;
  status: WorkflowRunStatus;
  currentStepIndex: number;
  contextSnapshotId?: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
  errorMessage?: string | null;
  executionPlanId?: string | null;
  planSnapshotId?: string | null;
  maxParallelSteps?: number;
  executionMode?: 'sequential' | 'parallel' | 'semi_automatic';
}

export interface WorkflowStep {
  id: string;
  workflowRunId: string;
  stepIndex: number;
  name: string;
  stepType: WorkflowStepType;
  assignedAssistantId?: string | null;
  provider?: ProviderId | null;
  status: WorkflowStepStatus;
  dependsOnStepIds: string[];
  promptPrepared: string;
  contextPackage: Record<string, unknown>;
  attemptCount: number;
  maxAttempts: number;
  createdAt: string;
  startedAt?: string | null;
  completedAt?: string | null;
  errorMessage?: string | null;
  plannedTaskId?: string | null;
  title?: string | null;
  description?: string | null;
  agentRole?: AgentRoleType | string | null;
  modelId?: string | null;
  permissionLevel?: PermissionLevel;
  executionMode?: 'sequential' | 'parallel' | 'semi_automatic';
  reviewerRequired?: boolean;
  retryCount?: number;
  errorDetails?: string | null;
}

export interface WorkflowStepDependency {
  id: string;
  workflowRunId: string;
  stepId: string;
  dependsOnStepId: string;
  createdAt: string;
}

export interface WorkflowExecutionGraph {
  run: WorkflowRun;
  steps: WorkflowStep[];
  dependencies: WorkflowStepDependency[];
  concurrency: {
    maxParallel: number;
    activeCount: number;
    availableSlots: number;
  };
  readyStepIds: string[];
  blockedSteps: Array<{
    stepId: string;
    blockedByStepIds: string[];
  }>;
}

export interface ExecutionApprovalRequest {
  id: string;
  projectId?: string | null;
  workflowRunId?: string | null;
  workflowStepId: string;
  toolName: string;
  parametersJson: string;
  changeSetHash: string;
  permissionLevel: PermissionLevel;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'revoked';
  consumed: boolean;
  consumedAt?: string | null;
  expiresAt?: string | null;
  revokedAt?: string | null;
  revocationReason?: string | null;
  requestedAt: string;
  decidedAt?: string | null;
  decidedBy?: string | null;
}

export interface PlanCompilationOptions {
  version?: number;
  snapshotId?: string;
  maxParallelSteps?: number;
  executionMode?: 'sequential' | 'parallel' | 'semi_automatic';
  runName?: string;
}

export interface PlanCompilationResult {
  workflowRunId: string;
  planId: string;
  snapshotId: string;
  version: number;
  stepCount: number;
  dependencyCount: number;
  steps: Array<{
    stepId: string;
    plannedTaskId: string;
    stepIndex: number;
    title: string;
    provider: ProviderId;
    modelId: string;
    dependencies: string[];
  }>;
}

export type CaptureMethod = 'manual_paste' | 'user_import' | 'file_upload' | 'automated_api';

export interface StructuredResponseOutput {
  summary?: string;
  proposed_result?: string;
  assumptions?: string[];
  evidence?: string[];
  risks?: string[];
  questions?: string[];
  next_steps?: string[];
  artifacts?: Array<{ name: string; content?: string }>;
}

export interface AssistantResponse {
  id: string;
  projectId: string;
  taskId?: string | null;
  workflowRunId?: string | null;
  workflowStepId?: string | null;
  provider: ProviderId;
  assistantId?: string | null;
  captureMethod: CaptureMethod;
  rawContent: string;
  structuredOutput: StructuredResponseOutput;
  verificationStatus: 'unverified' | 'confirmed' | 'disputed' | 'rejected';
  reviewStatus: 'pending' | 'passed' | 'passed_with_warnings' | 'failed' | 'needs_human_review';
  createdAt: string;
}

export type ReviewStatus = 'pending' | 'passed' | 'passed_with_warnings' | 'failed' | 'needs_human_review';

export interface ReviewFinding {
  id: string;
  dimension:
  | 'requirements_coverage'
  | 'decision_consistency'
  | 'constraint_compliance'
  | 'evidence_quality'
  | 'unsupported_claim'
  | 'risk'
  | 'format';
  severity: 'info' | 'warning' | 'critical';
  description: string;
  evidence?: string;
  suggestedCorrection?: string;
}

export interface Review {
  id: string;
  projectId: string;
  workflowRunId?: string | null;
  workflowStepId?: string | null;
  responseId: string;
  reviewerAssistantId?: string | null;
  reviewerProvider: ProviderId;
  criteriaVersion: string;
  status: ReviewStatus;
  findings: ReviewFinding[];
  unsupportedClaims: string[];
  conflictIds: string[];
  humanApprovalStatus: 'pending' | 'approved' | 'rejected' | 'modified';
  humanNotes?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
}

export type ConflictSeverity = 'info' | 'warning' | 'critical';
export type ConflictStatus = 'open' | 'resolved' | 'dismissed';

export interface Conflict {
  id: string;
  projectId: string;
  entityAType: 'decision' | 'fact' | 'response' | 'constraint';
  entityAId: string;
  entityBType: 'decision' | 'fact' | 'response' | 'constraint';
  entityBId: string;
  description: string;
  severity: ConflictSeverity;
  status: ConflictStatus;
  resolution?: string | null;
  resolvedBy?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
}

export type RetrievalEntityType =
  | 'goal'
  | 'task'
  | 'decision'
  | 'fact'
  | 'constraint'
  | 'event'
  | 'artifact'
  | 'response'
  | 'review'
  | 'cross_project_knowledge';

export interface ContextRetrievalItem {
  recordId: string;
  entityType: RetrievalEntityType;
  title: string;
  snippet: string;
  relevanceScore: number;
  inclusionReason: string;
  status: string;
  tokenEstimate: number;
  included?: boolean;
  provenanceTag?: string;
  compatibilityRating?: CompatibilityRating;
}

export interface ContextRetrievalPackage {
  projectId: string;
  taskId?: string | null;
  queryTerms: string[];
  items: ContextRetrievalItem[];
  totalTokenEstimate: number;
  maxTokenBudget: number;
  excludedRecordsCount: number;
  generatedAt: string;
  compiledPrompt: string;
}

export interface ProviderCapability {
  providerId: ProviderId;
  name: string;
  canOpenUrl: boolean;
  canAuthenticate: boolean;
  canPreparePrompt: boolean;
  canCopyPrompt: boolean;
  canManualImport: boolean;
  canAutoSubmit: boolean;
  canAutoCapture: boolean;
  canDiscoverModels?: boolean;
  executionModeLabel?: string;
  externalFallback: boolean;
}

export interface ProviderModelInfoDto {
  name: string;
  sizeBytes?: number;
  modifiedAt?: string;
  digest?: string;
  family?: string;
  parameterSize?: string;
  quantizationLevel?: string;
}

export interface ProviderHealthDto {
  providerId: ProviderId;
  endpoint: string;
  available: boolean;
  latencyMs?: number;
  version?: string;
  modelCount?: number;
  error?: string;
  errorCode?: string;
  checkedAt: string;
}

export interface OllamaConfigDto {
  baseUrl: string;
  defaultTimeoutMs: number;
  defaultModel?: string;
}

export interface StepContextPreviewDto {
  stepId: string;
  workflowRunId: string;
  projectId: string;
  contextSnapshotId?: string | null;
  contextContentHash?: string | null;
  includedItems: ContextRetrievalItem[];
  upstreamOutputs: Array<{
    stepId: string;
    title: string;
    provider: string;
    captureMethod: string;
    verificationStatus: string;
    excerpt: string;
  }>;
  totalTokenEstimate: number;
  maxTokenBudget: number;
  excludedRecordsCount: number;
  compiledPromptPreview: string;
}

export interface MindMeshApi {
  // Phase 1 Project operations (retained & enhanced)
  getProjects: () => Promise<Project[]>;
  getActiveProjectId: () => Promise<string>;
  createProject: (name: string, description?: string, goal?: string) => Promise<Project>;
  renameProject: (id: string, name: string) => Promise<Project>;
  deleteProject: (id: string) => Promise<boolean>;
  setActiveProject: (id: string) => Promise<boolean>;
  updateProjectSettings: (id: string, updates: Partial<Pick<Project, 'selectedProviders' | 'paneLayout'>>) => Promise<Project>;

  // Pane operations
  updatePaneLayout: (boundsMap: Record<ProviderId, PaneBounds>) => Promise<void>;
  reloadPane: (providerId: ProviderId) => Promise<void>;
  goBackPane: (providerId: ProviderId) => Promise<void>;
  goForwardPane: (providerId: ProviderId) => Promise<void>;
  clearPaneSession: (providerId: ProviderId) => Promise<boolean>;
  openExternalUrl: (url: string) => Promise<boolean>;

  // Activity events (Phase 1 legacy bridge)
  getRecentActivity: () => Promise<ActivityEvent[]>;
  clearActivity: () => Promise<void>;

  // Event subscriptions (renderer listeners)
  onPaneStatus: (callback: (status: PaneStatus) => void) => () => void;
  onActivityEvent: (callback: (event: ActivityEvent) => void) => () => void;

  // ============================================
  // Phase 2: PostgreSQL Memory & Context APIs
  // ============================================

  // Database Management
  getDbStatus: () => Promise<DatabaseStatus>;
  retryDbConnection: () => Promise<DatabaseStatus>;
  runDbMigrations: () => Promise<{ success: boolean; applied: string[] }>;
  importPhase1Data: () => Promise<{ imported: boolean; message: string }>;

  // Projects & Overview
  getProjectOverview: (projectId: string) => Promise<{
    project: DbProject;
    assistants: ProjectAssistant[];
    activeTaskCount: number;
    blockedTaskCount: number;
    decisionCount: number;
    factCount: number;
    recentEvents: ProjectEvent[];
    recentDecisions: Decision[];
  }>;
  updateProjectDetails: (id: string, updates: { description?: string; goal?: string; status?: ProjectStatus }) => Promise<DbProject>;
  archiveProject: (id: string) => Promise<DbProject>;

  // Assistants
  getProjectAssistants: (projectId: string) => Promise<ProjectAssistant[]>;
  updateAssistantRole: (assistantId: string, role: string) => Promise<ProjectAssistant>;

  // Tasks & Dependencies
  getTasks: (projectId: string) => Promise<Task[]>;
  createTask: (data: {
    projectId: string;
    title: string;
    description?: string;
    priority?: TaskPriority;
    assignedAssistantId?: string | null;
    dueAt?: string | null;
  }) => Promise<Task>;
  updateTask: (taskId: string, updates: Partial<{
    title: string;
    description: string;
    status: TaskStatus;
    priority: TaskPriority;
    assignedAssistantId: string | null;
    dueAt: string | null;
  }>) => Promise<Task>;
  deleteTask: (taskId: string) => Promise<boolean>;
  addTaskDependency: (taskId: string, dependsOnTaskId: string) => Promise<boolean>;
  removeTaskDependency: (taskId: string, dependsOnTaskId: string) => Promise<boolean>;
  getBlockedTasks: (projectId: string) => Promise<Task[]>;

  // Decisions
  getDecisions: (projectId: string) => Promise<Decision[]>;
  proposeDecision: (data: {
    projectId: string;
    title: string;
    description: string;
    rationale?: string;
    proposedByType?: 'user' | 'assistant';
    proposedById?: string;
    supersedesDecisionId?: string;
  }) => Promise<Decision>;
  updateDecisionStatus: (decisionId: string, status: DecisionStatus, rationale?: string) => Promise<Decision>;

  // Project Facts
  getProjectFacts: (projectId: string) => Promise<ProjectFact[]>;
  createProjectFact: (data: {
    projectId: string;
    factType: FactType;
    content: string;
    sourceType?: 'user' | 'assistant' | 'external_doc';
    sourceId?: string;
    confidence?: number;
  }) => Promise<ProjectFact>;
  updateFactStatus: (factId: string, status: FactStatus) => Promise<ProjectFact>;

  // Artifacts
  getArtifacts: (projectId: string) => Promise<Artifact[]>;
  createArtifact: (data: {
    projectId: string;
    name: string;
    artifactType: ArtifactType;
    description?: string;
    storageLocation?: string;
    contentText?: string;
    taskId?: string;
    metadata?: Record<string, unknown>;
  }) => Promise<Artifact>;

  // Chronological Activity Timeline
  getProjectTimeline: (projectId: string, filters?: {
    eventType?: string;
    actorType?: ActorType;
    assistantId?: string;
    taskId?: string;
    limit?: number;
    offset?: number;
  }) => Promise<{ events: ProjectEvent[]; total: number }>;

  // Context Generation & Handoffs
  generateContextPackage: (projectId: string, taskId?: string) => Promise<StructuredContextPackage>;
  getLatestContextSnapshot: (projectId: string) => Promise<ContextSnapshot | null>;
  createContextSnapshot: (projectId: string, summaryText: string, structuredContext: StructuredContextPackage) => Promise<ContextSnapshot>;
  getHandoffs: (projectId: string) => Promise<Handoff[]>;
  prepareHandoff: (data: {
    projectId: string;
    targetAssistantId: string;
    sourceAssistantId?: string;
    taskId?: string;
    purpose: string;
    customPrompt?: string;
  }) => Promise<Handoff>;
  approveHandoff: (handoffId: string, editedPrompt?: string) => Promise<Handoff>;

  // Full-text Search
  searchProjectMemory: (projectId: string, query: string) => Promise<SearchResultItem[]>;

  // Living Documentation
  getDocumentationStatus: () => Promise<DocumentationStatus>;
  regenerateDocumentation: (projectId?: string) => Promise<{ success: boolean; publishedAt: string }>;
  getDocumentationContent: () => Promise<string>;

  // Backup & Recovery
  listBackups: () => Promise<BackupItem[]>;
  createBackup: (label?: string) => Promise<BackupItem>;
  restoreBackup: (backupPath: string) => Promise<{ success: boolean; message: string }>;

  // ============================================
  // Phase 3: Intelligent Context & Orchestration
  // ============================================

  // Context Retrieval
  retrieveProjectContext: (projectId: string, taskId?: string, maxTokens?: number) => Promise<ContextRetrievalPackage>;

  // Workflows & Orchestration
  getWorkflowTemplates: () => Promise<Array<{ id: WorkflowTemplateType; name: string; description: string; stepsCount: number }>>;
  getWorkflowRuns: (projectId: string) => Promise<WorkflowRun[]>;
  getWorkflowRunDetails: (runId: string) => Promise<{ run: WorkflowRun; steps: WorkflowStep[]; responses: AssistantResponse[]; reviews: Review[] } | null>;
  createWorkflowRun: (data: {
    projectId: string;
    taskId?: string;
    templateType: WorkflowTemplateType;
    name?: string;
    assistantAssignments: Record<string, string>;
    customConfig?: Record<string, unknown>;
  }) => Promise<WorkflowRun>;
  startWorkflowRun: (runId: string) => Promise<WorkflowRun>;
  pauseWorkflowRun: (runId: string, reason?: string) => Promise<WorkflowRun>;
  resumeWorkflowRun: (runId: string) => Promise<{ run: WorkflowRun; claimedSteps: WorkflowStep[] }>;
  cancelWorkflowRun: (runId: string, reason?: string) => Promise<WorkflowRun>;
  retryWorkflowStep: (stepId: string) => Promise<WorkflowStep>;
  startStepExecution: (stepId: string) => Promise<WorkflowStep>;
  getWorkflowExecutionGraph: (runId: string) => Promise<WorkflowExecutionGraph | null>;

  // Provider Interactions & Response Capture
  getProviderCapabilities: () => Promise<ProviderCapability[]>;
  captureAssistantResponse: (data: {
    projectId: string;
    taskId?: string;
    workflowRunId?: string;
    workflowStepId?: string;
    provider: ProviderId;
    assistantId?: string;
    captureMethod: CaptureMethod;
    rawContent: string;
  }) => Promise<AssistantResponse>;
  getAssistantResponses: (projectId: string, taskId?: string) => Promise<AssistantResponse[]>;

  // Evidence-Based Review & Cross-Assistant Critique
  createReview: (data: {
    projectId: string;
    workflowRunId?: string;
    workflowStepId?: string;
    responseId: string;
    reviewerProvider: ProviderId;
    reviewerAssistantId?: string;
    rawCritique?: string;
  }) => Promise<Review>;
  getReviews: (projectId: string, responseId?: string) => Promise<Review[]>;
  recordHumanReviewDecision: (reviewId: string, decision: {
    status: 'approved' | 'rejected' | 'modified';
    notes?: string;
  }) => Promise<Review>;

  // Conflict Detection & Resolution
  getConflicts: (projectId: string, status?: ConflictStatus) => Promise<Conflict[]>;
  resolveConflict: (conflictId: string, resolution: {
    status: 'resolved' | 'dismissed';
    notes: string;
  }) => Promise<Conflict>;

  // Controlled Memory Update
  commitResponseToMemory: (data: {
    projectId: string;
    responseId: string;
    approvedFacts: Array<{ content: string; factType: FactType }>;
    approvedDecisions: Array<{ title: string; description: string; rationale?: string }>;
    createArtifact?: { name: string; contentText: string; artifactType: ArtifactType };
  }) => Promise<{ factsCreated: number; decisionsCreated: number; artifactId?: string }>;

  // ============================================
  // Phase 4: Controlled Agent Execution & Automation
  // ============================================

  // Agent Management
  getAgents: (projectId: string) => Promise<Agent[]>;
  createAgent: (data: {
    projectId: string;
    name: string;
    description?: string;
    roleType: AgentRoleType;
    assignedProvider: ProviderId;
    assignedAssistantId?: string | null;
    roleInstructions: string;
    permissionLevel: PermissionLevel;
    allowedCapabilities?: string[];
    allowedTools?: string[];
    maxExecutionSteps?: number;
    timeoutSeconds?: number;
    requiredApprovalConditions?: string[];
  }) => Promise<Agent>;
  updateAgent: (agentId: string, updates: Partial<Agent>) => Promise<Agent>;
  deleteAgent: (agentId: string) => Promise<boolean>;

  // Execution Engine & Lifecycle
  getAgentExecutions: (projectId: string, taskId?: string) => Promise<AgentExecution[]>;
  getAgentExecutionDetails: (executionId: string) => Promise<{
    execution: AgentExecution;
    steps: AgentExecutionStep[];
    toolInvocations: ToolInvocationRecord[];
    approvals: ApprovalRequest[];
  } | null>;
  startAgentExecution: (data: {
    projectId: string;
    agentId: string;
    taskId?: string;
    objective: string;
    customPlan?: AgentExecutionPlan;
  }) => Promise<AgentExecution>;
  pauseAgentExecution: (executionId: string) => Promise<AgentExecution>;
  resumeAgentExecution: (executionId: string) => Promise<AgentExecution>;
  cancelAgentExecution: (executionId: string, reason?: string) => Promise<AgentExecution>;
  executeNextStep: (executionId: string) => Promise<{ execution: AgentExecution; step: AgentExecutionStep }>;

  // Global Execution Controls
  getGlobalExecutionStatus: () => Promise<{ isPaused: boolean; activeExecutionsCount: number }>;
  pauseAllAgentExecutions: () => Promise<boolean>;
  resumeAllAgentExecutions: () => Promise<boolean>;
  emergencyStopAllExecutions: () => Promise<boolean>;

  // Tool Registry & Invocations
  getRegisteredTools: () => Promise<ToolDeclaration[]>;
  getToolInvocations: (projectId: string, executionId?: string) => Promise<ToolInvocationRecord[]>;
  invokeToolDirectly: (data: {
    projectId: string;
    toolId: string;
    input: Record<string, unknown>;
    agentId?: string;
    executionId?: string;
  }) => Promise<{ success: boolean; result?: unknown; error?: string; invocationId: string }>;

  // Workspaces & File Operations
  getAuthorizedWorkspaces: (projectId: string) => Promise<AuthorizedWorkspace[]>;
  addAuthorizedWorkspace: (data: {
    projectId: string;
    name: string;
    workspacePath: string;
    permissionLevel: 'readonly' | 'readwrite';
    includedPatterns?: string[];
    excludedPatterns?: string[];
  }) => Promise<AuthorizedWorkspace>;
  removeAuthorizedWorkspace: (workspaceId: string) => Promise<boolean>;
  getFileDiffPreview: (data: {
    workspaceId: string;
    filePath: string;
    proposedContent: string;
    operation: 'create' | 'modify' | 'delete';
    reason: string;
  }) => Promise<FileDiffPreview>;
  applyFileChange: (data: {
    workspaceId: string;
    filePath: string;
    proposedContent: string;
    operation: 'create' | 'modify' | 'delete';
    reason: string;
    executionId?: string;
    stepId?: string;
    approvalId?: string;
  }) => Promise<FileChangeHistoryRecord>;
  getFileChangeHistory: (projectId: string) => Promise<FileChangeHistoryRecord[]>;
  rollbackFileChange: (changeId: string) => Promise<{ success: boolean; message: string }>;

  // Approvals & Gates
  getPendingApprovals: (projectId: string) => Promise<ApprovalRequest[]>;
  decideApproval: (data: {
    approvalId: string;
    decision: 'approved' | 'rejected';
    notes?: string;
  }) => Promise<ApprovalRequest>;

  // Code Execution, Tests & Git
  executeRestrictedCode: (data: {
    workspaceId: string;
    command: string;
    args?: string[];
    timeoutMs?: number;
  }) => Promise<CodeExecutionResult>;
  runProjectTests: (data: {
    workspaceId: string;
    testCommand?: string;
  }) => Promise<TestVerificationResult>;
  getGitStatus: (workspaceId: string) => Promise<GitStatusResult>;
  commitGitChanges: (data: {
    workspaceId: string;
    message: string;
    approvalId: string;
  }) => Promise<{ success: boolean; commitHash?: string; error?: string }>;

  // Multi-Agent Collaboration
  getDelegations: (projectId: string) => Promise<AgentDelegation[]>;
  delegateSubtask: (data: {
    coordinatorAgentId: string;
    targetAgentId: string;
    taskId: string;
    objective: string;
    scope: string;
    requiredOutput: string;
  }) => Promise<AgentDelegation>;

  // Local Intelligence & Semantic Index
  getSemanticIndexStatus: (projectId: string) => Promise<{
    indexedCount: number;
    modelName: string;
    isReady: boolean;
  }>;
  rebuildSemanticIndex: (projectId: string) => Promise<{ indexedCount: number; durationMs: number }>;
  querySemanticMemory: (data: {
    projectId: string;
    query: string;
    topK?: number;
  }) => Promise<SemanticRetrievalResult[]>;
  evaluateHybridRetrieval: (projectId: string) => Promise<RetrievalBenchmarkMetric[]>;

  // Local Model & Enhanced Semantic Search
  getLocalModelInfo: () => Promise<LocalModelInfo>;
  downloadLocalModel: () => Promise<{ success: boolean; message: string }>;
  removeLocalModel: () => Promise<boolean>;
  retryModelInit: () => Promise<{ success: boolean; message: string }>;
  getEnhancedSemanticSettings: (projectId?: string) => Promise<EnhancedSemanticSearchSettings>;
  updateEnhancedSemanticSettings: (settings: Partial<EnhancedSemanticSearchSettings>, projectId?: string) => Promise<EnhancedSemanticSearchSettings>;

  // Specialist Agents
  getSpecialistAgentTemplates: () => Promise<Array<Partial<Agent> & { roleType: AgentRoleType }>>;
  createSpecialistAgent: (projectId: string, roleType: 'code_reviewer' | 'qa_engineer' | 'security_auditor' | 'release_coordinator', customName?: string) => Promise<Agent>;

  // Monitoring & Scheduled Operations
  getMonitoringReport: (projectId: string) => Promise<WorkflowMonitoringReport>;
  getScheduledOperations: (projectId: string) => Promise<ScheduledOperation[]>;
  createScheduledOperation: (data: {
    projectId: string;
    name: string;
    operationType: ScheduledOperation['operationType'];
    intervalSeconds: number;
    maxIterations?: number;
    permissionLevel?: PermissionLevel;
  }) => Promise<ScheduledOperation>;
  updateScheduledOperationStatus: (operationId: string, status: 'active' | 'paused' | 'cancelled') => Promise<ScheduledOperation>;
  runScheduledOperationNow: (operationId: string) => Promise<{ success: boolean; message: string }>;

  // Evaluation & Metrics
  getProjectPerformanceDashboard: (projectId: string) => Promise<ProjectPerformanceDashboard>;

  // ============================================
  // Phase 5: SQLite Knowledge Graph Operations
  // ============================================
  graphRegisterNode: (data: {
    projectId: string;
    entityType: GraphEntityType;
    sourceId: string;
    sourceTable: string;
    label: string;
    status?: string;
    verificationStatus?: string;
    provenance?: string;
    metadata?: Record<string, any>;
  }) => Promise<GraphNode>;
  graphCreateEdge: (data: {
    projectId: string;
    sourceNodeId: string;
    targetNodeId: string;
    relationshipType: GraphRelationshipType;
    confidence?: number;
    weight?: number;
    provenance?: string;
    verificationStatus?: string;
    metadata?: Record<string, any>;
  }) => Promise<GraphEdge>;
  graphGetNode: (projectId: string, nodeId: string) => Promise<GraphNode | null>;
  graphGetNodeBySource: (projectId: string, entityType: GraphEntityType, sourceId: string) => Promise<GraphNode | null>;
  graphGetConnected: (
    projectId: string,
    nodeId: string,
    options?: { relationshipTypes?: GraphRelationshipType[]; direction?: 'outgoing' | 'incoming' | 'both' }
  ) => Promise<{ node: GraphNode; edges: GraphEdge[]; connectedNodes: GraphNode[] }>;
  graphTraverse: (
    projectId: string,
    startNodeId: string,
    options?: { maxDepth?: number; relationshipTypes?: GraphRelationshipType[]; direction?: 'outgoing' | 'incoming' | 'both' }
  ) => Promise<GraphTraversalResult>;
  graphFindDependencyChain: (projectId: string, startNodeId: string) => Promise<GraphTraversalHop[]>;
  graphFindConflicts: (projectId: string) => Promise<Array<{ source: GraphNode; target: GraphNode; edge: GraphEdge }>>;
  graphFindOrphans: (projectId: string) => Promise<GraphNode[]>;
  graphCleanOrphans: (projectId: string) => Promise<{ deletedCount: number }>;
  graphRebuild: (projectId: string) => Promise<{ nodesCreated: number; edgesCreated: number; durationMs: number }>;
  graphGetStats: (projectId: string) => Promise<GraphStats>;

  // ============================================
  // Phase 5: Controlled Cross-Project Sharing
  // ============================================
  sharePropose: (data: {
    sourceProjectId: string;
    entityType: string;
    entityId: string;
    sharingCategory: SharingCategory;
    sharingScope: SharingScope;
    targetProjectIds?: string[];
    title: string;
    summary: string;
    rawContent: string;
    proposedBy?: string;
    compatibilityMetadata?: CompatibilityMetadata;
  }) => Promise<CrossProjectShare>;
  shareApprove: (data: {
    shareId: string;
    approvedBy: string;
    approvalNotes?: string;
    sharingScope?: SharingScope;
    targetProjectIds?: string[];
  }) => Promise<CrossProjectShare>;
  shareRevoke: (data: {
    shareId: string;
    revokedBy: string;
    reason: string;
  }) => Promise<CrossProjectShare>;
  shareUpdate: (data: {
    shareId: string;
    updatedBy: string;
    title?: string;
    summary?: string;
    rawContent?: string;
    sharingScope?: SharingScope;
    targetProjectIds?: string[];
    compatibilityMetadata?: CompatibilityMetadata;
  }) => Promise<CrossProjectShare>;
  shareGetSharedForProject: (projectId: string, options?: { category?: SharingCategory; includeAdopted?: boolean }) => Promise<CrossProjectRetrievalResult[]>;
  shareGetProjectShares: (projectId: string) => Promise<CrossProjectShare[]>;
  shareGetHistory: (shareId: string) => Promise<CrossProjectShareHistory[]>;
  shareAdopt: (data: { projectId: string; shareId: string; notes?: string }) => Promise<ProjectKnowledgeAdoption>;
  shareExclude: (data: { projectId: string; shareId: string; reason?: string }) => Promise<ProjectKnowledgeAdoption>;
  shareScanSecrets: (content: string) => Promise<{ sanitizedContent: string; detectedSecrets: SanitizationIssue[]; isSafe: boolean }>;

  // ============================================
  // Phase 5: Adaptive Agent Intelligence & Learning
  // ============================================
  adaptiveRecordEvidence: (data: {
    projectId: string;
    taskId?: string;
    agentId?: string;
    agentRole: AgentRoleType;
    agentVersion?: string;
    provider: ProviderId;
    taskCategory: TaskCategory;
    taskComplexity?: TaskComplexity;
    trustLevel: EvidenceTrustLevel;
    signalType: string;
    outcomeValue: number;
    latencyMs?: number;
    metadata?: Record<string, unknown>;
  }) => Promise<LearningEvidenceRecord>;
  adaptiveGetProfiles: (projectId: string, options?: { taskCategory?: TaskCategory }) => Promise<AgentPerformanceProfile[]>;
  adaptiveRecommendRouting: (data: {
    projectId: string;
    taskTitle: string;
    taskDescription?: string;
    taskCategory?: TaskCategory;
    taskComplexity?: TaskComplexity;
    availableAgents?: string[];
    preferredProvider?: ProviderId;
  }) => Promise<RoutingRecommendation>;
  adaptiveRecordRoutingDecision: (data: {
    recommendationId: string;
    decision: 'accepted' | 'rejected' | 'overridden';
    chosenAgentId?: string;
    reason?: string;
  }) => Promise<RoutingRecommendation>;
  adaptiveGetRecommendations: (projectId: string, taskId?: string) => Promise<RoutingRecommendation[]>;
  adaptiveEvaluateRouting: (projectId: string, options?: { testSplitRatio?: number }) => Promise<AdaptiveEvaluationReport>;
  adaptiveProposeConfig: (data: {
    projectId: string;
    proposalType: AdaptiveConfigProposalType;
    title: string;
    description: string;
    proposedConfig: Record<string, unknown>;
    evidenceSummary: string;
    expectedBenefits: string;
    possibleRisks: string;
  }) => Promise<AdaptiveConfigProposal>;
  adaptiveEvaluateProposal: (proposalId: string) => Promise<AdaptiveConfigProposal>;
  adaptiveApproveProposal: (data: { proposalId: string; approvedBy: string }) => Promise<AdaptiveConfigProposal>;
  adaptiveRejectProposal: (data: { proposalId: string; rejectedBy: string; reason: string }) => Promise<AdaptiveConfigProposal>;
  adaptiveApplyProposal: (data: { proposalId: string; appliedBy: string }) => Promise<{ proposal: AdaptiveConfigProposal; activeVersion: AdaptiveConfigVersion }>;
  adaptiveRollbackProposal: (data: { proposalId: string; rolledBackBy: string; reason: string }) => Promise<{ proposal: AdaptiveConfigProposal; restoredVersion: AdaptiveConfigVersion | null }>;
  adaptiveGetProposals: (projectId: string) => Promise<AdaptiveConfigProposal[]>;
  adaptiveGetActiveConfig: (projectId: string, configType: string) => Promise<AdaptiveConfigVersion | null>;

  // ============================================
  // Phase 5: Advanced Multi-Agent Collaboration & Review
  // ============================================
  collabCreateWorkflow: (data: {
    projectId: string;
    taskId?: string;
    title: string;
    workflowType: CollaborationWorkflowType;
    participatingAgents: string[];
    maxReviewRounds?: number;
    config?: Record<string, unknown>;
  }) => Promise<CollaborationWorkflow>;
  collabGetWorkflow: (workflowId: string) => Promise<CollaborationWorkflow | null>;
  collabGetWorkflowsForProject: (projectId: string) => Promise<CollaborationWorkflow[]>;
  collabAddFinding: (data: {
    collaborationId: string;
    projectId: string;
    taskId?: string;
    agentId: string;
    agentRole: string;
    findingCategory: FindingCategory;
    findingType: FindingType;
    claim: string;
    supportingEvidence?: string[];
    counterEvidence?: string[];
    confidence?: number;
    limitations?: string[];
    severity?: FindingSeverity;
  }) => Promise<CollaborationFinding>;
  collabGetFindings: (collaborationId: string, options?: { roundNumber?: number; agentId?: string }) => Promise<CollaborationFinding[]>;
  collabReviewFinding: (data: {
    collaborationId: string;
    findingId: string;
    reviewerAgentId: string;
    reviewerRole: string;
    verdict: ReviewVerdict;
    critiqueNotes: string;
    missingEvidence?: string[];
    recommendedRevisions?: string[];
  }) => Promise<CollaborationReview>;
  collabGetReviews: (collaborationId: string, findingId?: string) => Promise<CollaborationReview[]>;
  collabRecordDisagreement: (data: {
    collaborationId: string;
    projectId: string;
    originalFindingId: string;
    challengingFindingId: string;
    originalAgentId: string;
    challengingAgentId: string;
    disagreementCategory: DisagreementCategory;
    reason: string;
    impactAssessment: string;
  }) => Promise<CollaborationDisagreement>;
  collabResolveDisagreement: (data: {
    disagreementId: string;
    resolutionDecision: DisagreementResolution;
    resolutionNotes: string;
    resolvedBy: string;
  }) => Promise<CollaborationDisagreement>;
  collabGetDisagreements: (collaborationId: string, options?: { status?: DisagreementStatus }) => Promise<CollaborationDisagreement[]>;
  collabAdvanceWorkflow: (workflowId: string) => Promise<{
    workflow: CollaborationWorkflow;
    actionTaken: string;
    openDisagreements: number;
    escalatedToUser: boolean;
  }>;

  // ============================================
  // Phase 5: Predictive Project Intelligence & Risk Detection
  // ============================================
  riskDetect: (projectId: string, options?: { forceRefresh?: boolean; asOfTimestamp?: string }) => Promise<ProjectRisk[]>;
  riskGetForProject: (projectId: string, options?: { status?: RiskStatus; category?: RiskCategory; minSeverity?: RiskSeverity }) => Promise<ProjectRisk[]>;
  riskGetById: (riskId: string) => Promise<ProjectRisk | null>;
  riskGetSummary: (projectId: string) => Promise<ProjectRiskSummary>;
  riskAcknowledge: (data: { riskId: string; userId: string; notes?: string }) => Promise<ProjectRisk>;
  riskDismiss: (data: { riskId: string; userId: string; reason: string }) => Promise<ProjectRisk>;
  riskResolve: (data: { riskId: string; resolvedBy: string; notes: string; evidence?: string }) => Promise<ProjectRisk>;
  riskReopen: (data: { riskId: string; reopenedBy: string; reason: string }) => Promise<ProjectRisk>;
  riskGetHistory: (riskId: string) => Promise<RiskStatusHistory[]>;
  riskProposeMitigation: (data: {
    riskId: string;
    projectId: string;
    title: string;
    actionSummary: string;
    expectedBenefit: string;
    potentialDownside: string;
    requiredPermission: string;
    requiresUserApproval?: boolean;
  }) => Promise<RiskMitigationProposal>;
  riskDecideMitigation: (data: {
    proposalId: string;
    decision: 'accepted' | 'rejected';
    decidedBy: string;
    decisionNotes?: string;
  }) => Promise<RiskMitigationProposal>;
  riskGetMitigations: (riskId: string) => Promise<RiskMitigationProposal[]>;
  riskEvaluateHistorical: (projectId: string, options?: { asOfTimestamp?: string; testSplitRatio?: number }) => Promise<RiskEvaluationRun>;
  riskGetEvaluationRuns: (projectId: string) => Promise<RiskEvaluationRun[]>;

  // ============================================
  // Phase 5: Intelligence & Performance Center
  // ============================================
  intelGetOverview: (projectId: string, filter?: TimeRangeFilter) => Promise<IntelligenceOverviewData>;
  intelGetRetrievalAnalytics: (projectId: string, filter?: TimeRangeFilter) => Promise<RetrievalAnalyticsData>;
  intelGetAgentAnalytics: (projectId: string, filter?: TimeRangeFilter) => Promise<AgentPerformanceAnalyticsData>;
  intelGetAdaptiveRoutingAnalytics: (projectId: string, filter?: TimeRangeFilter) => Promise<AdaptiveRoutingAnalyticsData>;
  intelGetCollaborationAnalytics: (projectId: string, filter?: TimeRangeFilter) => Promise<CollaborationPerformanceAnalyticsData>;
  intelGetPredictiveRiskAnalytics: (projectId: string, filter?: TimeRangeFilter) => Promise<PredictiveRiskAnalyticsData>;
  intelGetWorkflowAnalytics: (projectId: string, filter?: TimeRangeFilter) => Promise<WorkflowPerformanceAnalyticsData>;
  intelGetToolSecurityAnalytics: (projectId: string, filter?: TimeRangeFilter) => Promise<ToolSecurityAnalyticsData>;
  intelGetSystemHealth: (projectId: string) => Promise<SystemHealthAnalyticsData>;
  intelGetMetricDefinitions: (category?: PerformanceMetricCategory) => Promise<PerformanceMetricDefinition[]>;
  intelRunRetrievalBenchmark: (data: { projectId: string; datasetVersion: string; kValue?: number }) => Promise<RetrievalEvaluation>;
  intelGetHistoricalTrends: (projectId: string, category: PerformanceMetricCategory, days?: number) => Promise<HistoricalPerformanceTrends>;

  // ============================================
  // Prompt-Driven Planning & Task Decomposition (Stage D)
  // ============================================
  planningGeneratePlan: (projectId: string, prompt: string, preferences?: PlanningPreferences) => Promise<PlanningIpcResult<ExecutionPlanProposal>>;
  planningListPlans: (projectId: string) => Promise<PlanningIpcResult<ExecutionPlanProposal[]>>;
  planningGetPlan: (planId: string, projectId: string) => Promise<PlanningIpcResult<ExecutionPlanProposal | null>>;
  planningUpdatePlanDraft: (planId: string, projectId: string, changes: EditablePlanChanges, expectedVersion: number) => Promise<PlanningIpcResult<ExecutionPlanProposal>>;
  planningCreateRevisionDraft: (planId: string, projectId: string, expectedVersion: number) => Promise<PlanningIpcResult<ExecutionPlanProposal>>;
  planningValidatePlan: (planId: string, projectId: string, expectedVersion: number) => Promise<PlanningIpcResult<PlanValidationResult>>;
  planningApprovePlan: (planId: string, projectId: string, expectedVersion: number, changeSummary?: string) => Promise<PlanningIpcResult<ExecutionPlanSnapshot>>;
  planningGetPlanSnapshot: (planId: string, projectId: string, version?: number) => Promise<PlanningIpcResult<ExecutionPlanSnapshot | null>>;
  planningListPlanSnapshots: (planId: string, projectId: string) => Promise<PlanningIpcResult<ExecutionPlanSnapshot[]>>;
  planningDeletePlanDraft: (planId: string, projectId: string) => Promise<PlanningIpcResult<boolean>>;
  planningCompileApprovedPlan: (planId: string, projectId: string, options?: PlanCompilationOptions) => Promise<PlanningIpcResult<PlanCompilationResult>>;

  // ============================================
  // Stage E.3.1: Execution Dispatch, Evidence & Authorized Purge
  // ============================================
  executionPrepareStepDispatch: (
    stepId: string,
    options?: {
      operator?: string;
      retryAuthorizationId?: string | null;
      providerOverride?: ProviderId;
      modelIdOverride?: string;
    }
  ) => Promise<{
    step: WorkflowStep;
    run: WorkflowRun;
    executionRecord: StepExecutionRecord;
    contextSnapshotId: string;
    compiledPrompt: string;
  }>;
  executionTransitionState: (
    executionRecordId: string,
    targetState: ExecutionState,
    options?: { reason?: string; isOutcomeUncertain?: boolean }
  ) => Promise<StepExecutionRecord>;
  executionGetStepRecords: (
    workflowRunId: string,
    workflowStepId: string
  ) => Promise<{
    records: StepExecutionRecord[];
    evidence: ExecutionEvidenceRecord[];
    retryAuthorizations: StepRetryAuthorization[];
    artifacts: ExecutionArtifact[];
  }>;
  executionImportStepResponse: (data: {
    projectId: string;
    taskId?: string;
    workflowRunId: string;
    workflowStepId: string;
    provider: ProviderId;
    assistantId?: string;
    captureMethod?: CaptureMethod;
    rawContent: string;
    autoComplete?: boolean;
  }) => Promise<{
    response: AssistantResponse;
    run: WorkflowRun;
    nextStep: WorkflowStep | null;
    awaitingReview?: boolean;
    executionRecord?: StepExecutionRecord | null;
    evidenceRecord?: ExecutionEvidenceRecord | null;
    validationPassed?: boolean;
  }>;
  executionCompleteStep: (stepId: string, output?: Record<string, unknown>) => Promise<{
    step: WorkflowStep;
    newlyReadyStepIds: string[];
    claimedSteps: WorkflowStep[];
    workflowStatus: WorkflowRunStatus;
  }>;
  executionFailStep: (
    stepId: string,
    errorMessage: string,
    options?: { autoRetry?: boolean; executionRecordId?: string; isOutcomeUncertain?: boolean }
  ) => Promise<{
    step: WorkflowStep;
    retried: boolean;
    cascadedSkippedStepIds: string[];
    workflowStatus: WorkflowRunStatus;
  }>;
  executionCreateRetryAuthorization: (params: {
    projectId: string;
    workflowRunId: string;
    workflowStepId: string;
    priorExecutionRecordId: string;
    authorizedBy: string;
    acknowledgeUncertainty: boolean;
    riskAcceptanceRationale: string;
    expiresInMs?: number;
  }) => Promise<StepRetryAuthorization>;
  executionRevokeRetryAuthorization: (authorizationId: string, revokedBy: string) => Promise<StepRetryAuthorization>;
  executionBindArtifact: (params: {
    projectId: string;
    workflowRunId: string;
    workflowStepId: string;
    executionRecordId: string;
    artifactId: string;
  }) => Promise<ExecutionArtifact>;
  purgeRequestAuthorization: (params: {
    projectId: string;
    requestedBy: string;
    reason: string;
    expiresInMs?: number;
  }) => Promise<{ authorization: ProjectPurgeAuthorization; rawToken: string }>;
  purgeExecute: (projectId: string, rawToken: string, operator?: string) => Promise<{
    success: boolean;
    projectId: string;
    authorizationId: string;
    purgedAt: string;
    deletedEntityCounts: Record<string, number>;
  }>;
  purgeRevokeAuthorization: (authorizationId: string, revokedBy?: string) => Promise<ProjectPurgeAuthorization>;

  // ============================================
  // Prompt 2: Real Local Provider Adapter (Ollama) & Step Context Preview
  // ============================================
  providerCheckOllamaHealth: (endpoint?: string) => Promise<ProviderHealthDto>;
  providerListOllamaModels: (endpoint?: string) => Promise<ProviderModelInfoDto[]>;
  providerGetOllamaConfig: () => Promise<OllamaConfigDto>;
  providerSetOllamaConfig: (config: Partial<OllamaConfigDto>) => Promise<OllamaConfigDto>;
  executionExecuteOllamaStep: (
    stepId: string,
    options: {
      modelId: string;
      timeoutMs?: number;
      retryAuthorizationId?: string | null;
      autoComplete?: boolean;
      operator?: string;
    }
  ) => Promise<{
    response: AssistantResponse;
    run: WorkflowRun;
    step: WorkflowStep;
    executionRecord: StepExecutionRecord;
    evidenceRecord: ExecutionEvidenceRecord;
    validationPassed: boolean;
    awaitingReview: boolean;
    durationMs: number;
  }>;
  executionCancelOllamaStep: (executionRecordId: string) => Promise<{ cancelled: boolean }>;
  executionGetStepContextPreview: (stepId: string) => Promise<StepContextPreviewDto>;
}

// ==========================================
// Phase 4: Controlled Agent Execution Types
// ==========================================

export type AgentRoleType =
  | 'research'
  | 'planning'
  | 'coding'
  | 'testing'
  | 'documentation'
  | 'review'
  | 'coordinator'
  | 'code_reviewer'
  | 'qa_engineer'
  | 'security_auditor'
  | 'release_coordinator'
  | 'custom';

export type PermissionLevel = 1 | 2 | 3 | 4;

export interface Agent {
  id: string;
  projectId: string;
  name: string;
  description: string;
  roleType: AgentRoleType;
  assignedProvider: ProviderId;
  assignedAssistantId?: string | null;
  roleInstructions: string;
  permissionLevel: PermissionLevel;
  allowedCapabilities: string[];
  allowedTools: string[];
  maxExecutionSteps: number;
  timeoutSeconds: number;
  retryPolicy: { maxRetries: number; backoffMs: number };
  requiredApprovalConditions: string[];
  outputRequirements: Record<string, unknown>;
  enabled: boolean;
  version?: number;
  createdAt: string;
  updatedAt: string;
}

export type AgentExecutionStatus =
  | 'created'
  | 'ready'
  | 'running'
  | 'waiting_for_tool'
  | 'waiting_for_user'
  | 'waiting_for_review'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'expired';

export interface ExecutionPlanStep {
  index: number;
  title: string;
  description: string;
  requiredTool?: string;
  expectedFileChanges?: string[];
  approvalRequired?: boolean;
  risks?: string[];
  completionCriteria?: string;
}

export interface AgentExecutionPlan {
  objective: string;
  steps: ExecutionPlanStep[];
  dependencies?: string[];
  expectedOutputs?: string[];
  requiredTools?: string[];
  expectedFileChanges?: string[];
  risks?: string[];
  approvalRequirements?: string[];
  completionCriteria?: string;
}

export interface AgentExecution {
  id: string;
  projectId: string;
  agentId: string;
  agentName?: string;
  taskId?: string | null;
  workflowRunId?: string | null;
  parentExecutionId?: string | null;
  status: AgentExecutionStatus;
  currentStepIndex: number;
  maxSteps: number;
  plan: AgentExecutionPlan;
  contextPackage: Record<string, unknown>;
  startedAt?: string | null;
  completedAt?: string | null;
  pausedAt?: string | null;
  cancellationReason?: string | null;
  errorMessage?: string | null;
  resultSummary?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ExecutionStepStatus =
  | 'pending'
  | 'running'
  | 'waiting_for_tool'
  | 'waiting_for_approval'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'skipped';

export interface AgentExecutionStep {
  id: string;
  executionId: string;
  stepIndex: number;
  title: string;
  description: string;
  status: ExecutionStepStatus;
  toolId?: string | null;
  toolInput: Record<string, unknown>;
  toolOutput?: string | null;
  attemptCount: number;
  maxAttempts: number;
  approvalStatus: 'none' | 'pending' | 'approved' | 'rejected';
  approvalId?: string | null;
  verificationStatus: 'unverified' | 'verified' | 'failed';
  errorMessage?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
}

export type ToolRiskLevel = 'low' | 'medium' | 'high' | 'critical';
export type ToolSideEffect = 'none' | 'reversible_local' | 'consequential_disk' | 'external_network' | 'destructive';

export interface ToolDeclaration {
  id: string;
  name: string;
  description: string;
  version: string;
  requiredPermissionLevel: PermissionLevel;
  riskLevel: ToolRiskLevel;
  sideEffect: ToolSideEffect;
  timeoutMs: number;
  supportedPlatforms: ('win32' | 'darwin' | 'linux')[];
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
}

export interface ToolInvocationRecord {
  id: string;
  projectId: string;
  executionId?: string | null;
  stepId?: string | null;
  agentId?: string | null;
  toolId: string;
  toolVersion: string;
  permissionLevel: PermissionLevel;
  riskLevel: ToolRiskLevel;
  inputSummary: string;
  rawInput: Record<string, unknown>;
  outputSummary: string;
  rawOutput: Record<string, unknown>;
  status: 'running' | 'completed' | 'failed' | 'rejected';
  errorMessage?: string | null;
  durationMs: number;
  approvedBy?: string | null;
  createdAt: string;
}

export interface AuthorizedWorkspace {
  id: string;
  projectId: string;
  name: string;
  workspacePath: string;
  permissionLevel: 'readonly' | 'readwrite';
  includedPatterns: string[];
  excludedPatterns: string[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FileChangeHistoryRecord {
  id: string;
  projectId: string;
  executionId?: string | null;
  stepId?: string | null;
  workspaceId?: string | null;
  filePath: string;
  operation: 'create' | 'modify' | 'delete' | 'rename';
  beforeHash?: string | null;
  afterHash?: string | null;
  beforeContent?: string | null;
  diffPatch?: string | null;
  reason: string;
  approvalId?: string | null;
  rollbackStatus: 'available' | 'rolled_back' | 'not_supported';
  rolledBackAt?: string | null;
  createdAt: string;
}

export interface FileDiffPreview {
  filePath: string;
  operation: 'create' | 'modify' | 'delete';
  originalContent: string;
  proposedContent: string;
  diffPatch: string;
  beforeHash: string;
  afterHash: string;
  reason: string;
  requiresApproval: boolean;
}

export interface ApprovalRequest {
  id: string;
  projectId: string;
  executionId: string;
  stepId?: string | null;
  requestType: 'file_modify' | 'file_delete' | 'code_execute' | 'git_commit' | 'high_risk_tool' | 'plan_approval';
  description: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'approved' | 'rejected';
  requestedAt: string;
  decidedAt?: string | null;
  decidedBy?: string | null;
  notes?: string | null;
}

export interface CodeExecutionResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  environmentSanitized: boolean;
}

export interface TestVerificationResult {
  runner: string;
  command: string;
  exitCode: number;
  totalTests: number;
  passed: number;
  failed: number;
  skipped: number;
  durationMs: number;
  isVerified: boolean;
  stdoutSummary: string;
  executedAt: string;
}

export interface GitStatusResult {
  isRepo: boolean;
  currentBranch: string;
  modifiedFiles: string[];
  untrackedFiles: string[];
  stagedFiles: string[];
  diffSummary: string;
}

export type CollaborationStrategy =
  | 'sequential_delegation'
  | 'parallel_analysis'
  | 'draft_and_review'
  | 'specialist_subtasks'
  | 'user_escalation';

export interface AgentDelegation {
  id: string;
  projectId?: string;
  coordinatorAgentId: string;
  targetAgentId: string;
  taskId: string;
  objective: string;
  scope: string;
  requiredOutput: string;
  depth: number;
  status: 'proposed' | 'accepted' | 'running' | 'completed' | 'failed' | 'rejected';
  createdAt: string;
}

export interface SemanticRetrievalResult {
  recordId: string;
  recordType: string;
  title: string;
  snippet: string;
  similarityScore: number;
  lexicalScore: number;
  hybridScore: number;
  contentHash: string;
  model: string;
  scoreBreakdown?: {
    lexicalScore: number;
    deterministicScore: number;
    neuralScore: number;
    recencyBonus: number;
    verificationMultiplier: number;
  };
  methodsMatched?: string[];
  provenance?: string;
  verificationStatus?: string;
  isCurrent?: boolean;
}

export interface RetrievalBenchmarkMetric {
  query: string;
  mode?: 'fts_only' | 'fts_deterministic' | 'fts_neural' | 'hybrid';
  lexicalPrecision: number;
  semanticPrecision: number;
  hybridPrecision: number;
  lexicalRecall: number;
  semanticRecall: number;
  hybridRecall: number;
  ndcgAt5?: number;
  latencyMs: number;
  memoryUsageBytes?: number;
}

export type ModelInstallStatus = 'not_installed' | 'downloading' | 'installed' | 'error';
export type ModelInitStatus = 'uninitialized' | 'initializing' | 'ready' | 'failed';

export interface LocalModelInfo {
  name: string;
  version: string;
  dimension: number;
  storagePath: string;
  installStatus: ModelInstallStatus;
  initStatus: ModelInitStatus;
  sizeBytes: number;
  lastError?: string | null;
  isCpuSupported: boolean;
  isGpuSupported: boolean;
  requiresDownload: boolean;
  downloadProgressPercent?: number;
}

export interface EnhancedSemanticSearchSettings {
  enabled: boolean;
  modelName: string;
  modelVersion: string;
  lastIndexedAt?: string | null;
  indexedRecordsCount: number;
  pendingRecordsCount: number;
  indexErrorsCount: number;
  weights: {
    lexical: number;
    deterministic: number;
    neural: number;
    recency: number;
  };
}

export interface ScheduledOperation {
  id: string;
  projectId: string;
  name: string;
  operationType: 'health_check' | 'rebuild_index' | 'regenerate_docs' | 'run_tests' | 'create_backup' | 'review_overdue';
  intervalSeconds: number;
  maxIterations: number;
  currentIteration: number;
  executionWindowSeconds: number;
  permissionLevel: PermissionLevel;
  lastRunAt?: string | null;
  nextRunAt: string;
  status: 'active' | 'paused' | 'cancelled' | 'completed';
  lastStatus?: string | null;
  lastError?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowMonitoringReport {
  runningExecutionsCount: number;
  waitingForUserCount: number;
  failedStepsCount: number;
  pendingApprovalsCount: number;
  overdueTasksCount: number;
  activeSchedulesCount: number;
  isGlobalPaused: boolean;
  alerts: Array<{ id: string; type: string; severity: 'info' | 'warning' | 'error'; message: string; timestamp: string }>;
}

export interface WorkflowEvaluation {
  id: string;
  projectId: string;
  executionId?: string | null;
  taskId?: string | null;
  completionType: 'claimed' | 'application_executed' | 'test_verified' | 'user_approved';
  isVerified: boolean;
  durationMs: number;
  stepsTaken: number;
  toolFailures: number;
  unsupportedClaimsCount: number;
  evaluationNotes?: string | null;
  evaluatedAt: string;
}

export interface ProjectPerformanceDashboard {
  totalExecutions: number;
  claimedCompletions: number;
  applicationExecutedCompletions: number;
  testVerifiedCompletions: number;
  userApprovedCompletions: number;
  overallVerifiedRate: number;
  avgDurationMs: number;
  toolFailureRate: number;
  unsupportedClaimsRate: number;
  recentEvaluations: WorkflowEvaluation[];
}

// ==========================================
// Phase 5: Knowledge Graph Types
// ==========================================

export type GraphEntityType =
  | 'project'
  | 'task'
  | 'decision'
  | 'fact'
  | 'artifact'
  | 'event'
  | 'agent'
  | 'agent_run'
  | 'workflow'
  | 'workflow_step'
  | 'outcome';

export type GraphRelationshipType =
  | 'CONTAINS'
  | 'DEPENDS_ON'
  | 'PRODUCES'
  | 'IMPLEMENTS'
  | 'SUPPORTS'
  | 'CONTRADICTS'
  | 'SUPERSEDES'
  | 'CONTRIBUTED_TO'
  | 'DERIVED_FROM'
  | 'VALIDATES'
  | 'INVALIDATES'
  | 'ORIGINATES_FROM';

export interface GraphNode {
  id: string;
  projectId: string;
  entityType: GraphEntityType;
  sourceId: string;
  sourceTable: string;
  label: string;
  status?: string;
  verificationStatus: string;
  provenance: string;
  metadata: Record<string, any>;
  createdAt: string;
  updatedAt: string;
}

export interface GraphEdge {
  id: string;
  projectId: string;
  sourceNodeId: string;
  targetNodeId: string;
  relationshipType: GraphRelationshipType;
  confidence: number;
  weight: number;
  provenance: string;
  verificationStatus: string;
  metadata: Record<string, any>;
  createdAt: string;
  updatedAt: string;
}

export interface GraphTraversalHop {
  sourceNodeId: string;
  targetNodeId: string;
  relationshipType: GraphRelationshipType;
  depth: number;
  targetNode?: GraphNode;
  edge?: GraphEdge;
}

export interface GraphTraversalResult {
  startNodeId: string;
  hops: GraphTraversalHop[];
  nodesVisited: GraphNode[];
  edgesTraversed: GraphEdge[];
  maxDepthReached: number;
  hasCycles: boolean;
}

export interface GraphStats {
  totalNodes: number;
  totalEdges: number;
  nodesByType: Record<GraphEntityType, number>;
  edgesByType: Record<GraphRelationshipType, number>;
}

// ==========================================
// Phase 5: Controlled Cross-Project Sharing Types
// ==========================================

export type SharingScope =
  | 'project_private'
  | 'selected_projects'
  | 'authorized_project_wide'
  | 'revoked';

export type SharingCategory =
  | 'architectural_pattern'
  | 'technical_solution'
  | 'design_decision'
  | 'implementation_pattern'
  | 'troubleshooting_procedure'
  | 'lesson_learned'
  | 'project_template'
  | 'workflow_pattern'
  | 'testing_procedure';

export type SharingStatus =
  | 'private'
  | 'proposed'
  | 'approved'
  | 'shared'
  | 'updated'
  | 'revoked'
  | 'archived';

export type CompatibilityRating =
  | 'compatible'
  | 'needs_review'
  | 'outdated'
  | 'incompatible'
  | 'unknown';

export interface SanitizationIssue {
  type: string;
  pattern: string;
  redactedPreview: string;
  charIndex: number;
}

export interface CompatibilityMetadata {
  techStack?: string[];
  frameworks?: string[];
  minVersion?: string;
  dependencies?: string[];
  constraints?: string[];
  targetEnvironment?: string;
}

export interface CrossProjectShare {
  id: string;
  sourceProjectId: string;
  sourceProjectName?: string;
  entityType: string;
  entityId: string;
  sharingScope: SharingScope;
  targetProjectIds: string[];
  sharingCategory: SharingCategory;
  title: string;
  summary: string;
  sanitizedContent: string;
  rawContentHash: string;
  sanitizationLog: SanitizationIssue[];
  status: SharingStatus;
  proposedBy: string;
  approvedBy?: string | null;
  approvedAt?: string | null;
  approvalNotes?: string | null;
  revokedBy?: string | null;
  revokedAt?: string | null;
  revocationReason?: string | null;
  compatibilityMetadata: CompatibilityMetadata;
  createdAt: string;
  updatedAt: string;
}

export interface CrossProjectShareHistory {
  id: string;
  shareId: string;
  transition: string;
  fromStatus?: string | null;
  toStatus: string;
  actorId: string;
  reason?: string | null;
  createdAt: string;
}

export interface ProjectKnowledgeAdoption {
  id: string;
  projectId: string;
  shareId: string;
  adoptionStatus: 'adopted' | 'excluded' | 'reviewed';
  notes: string;
  updatedAt: string;
}

export interface CrossProjectRetrievalResult extends CrossProjectShare {
  compatibilityRating: CompatibilityRating;
  compatibilityReasons: string[];
  relevanceScore: number;
  adoptionStatus?: 'adopted' | 'excluded' | 'reviewed' | null;
}

// ==========================================
// Phase 5: Adaptive Agent Intelligence & Learning Types
// ==========================================

export type EvidenceTrustLevel =
  | 'user_confirmed'
  | 'application_executed'
  | 'test_verified'
  | 'externally_verified'
  | 'reviewer_assessed'
  | 'assistant_reported'
  | 'inferred';

export type TaskCategory =
  | 'coding'
  | 'testing'
  | 'security'
  | 'review'
  | 'architecture'
  | 'planning'
  | 'general';

export type TaskComplexity = 'low' | 'medium' | 'high' | 'critical';

export interface LearningEvidenceRecord {
  id: string;
  projectId: string;
  taskId?: string | null;
  agentId?: string | null;
  agentRole: AgentRoleType;
  agentVersion: string;
  provider: ProviderId;
  taskCategory: TaskCategory;
  taskComplexity: TaskComplexity;
  trustLevel: EvidenceTrustLevel;
  signalType: string;
  outcomeValue: number;
  latencyMs: number;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AgentPerformanceProfile {
  agentRole: AgentRoleType;
  provider: ProviderId;
  taskCategory: TaskCategory;
  sampleSize: number;
  weightedSuccessRate: number;
  verifiedOutcomeRate: number;
  reviewAcceptanceRate: number;
  failureRate: number;
  reworkRate: number;
  avgLatencyMs: number;
  confidenceInterval: { lower: number; upper: number };
}

export interface RoutingRecommendation {
  id: string;
  projectId: string;
  taskId?: string | null;
  taskCategory: TaskCategory;
  taskComplexity: TaskComplexity;
  recommendedAgentRole: AgentRoleType;
  recommendedAgentId?: string | null;
  recommendedProvider: ProviderId;
  recommendedWorkflowTemplate?: string | null;
  recommendedRetrievalStrategy?: string | null;
  requiresIndependentReviewer: boolean;
  confidenceScore: number;
  sampleSize: number;
  reasoning: string;
  isColdStart: boolean;
  userAction: 'pending' | 'accepted' | 'rejected' | 'overridden';
  overriddenAgentId?: string | null;
  createdAt: string;
  decidedAt?: string | null;
}

export type AdaptiveConfigProposalType =
  | 'agent_instructions'
  | 'routing_weights'
  | 'workflow_rules'
  | 'reviewer_selection'
  | 'retrieval_params';

export type AdaptiveConfigProposalStatus =
  | 'proposed'
  | 'under_evaluation'
  | 'ready_for_approval'
  | 'approved'
  | 'rejected'
  | 'applied'
  | 'rolled_back';

export interface AdaptiveConfigProposal {
  id: string;
  projectId: string;
  proposalType: AdaptiveConfigProposalType;
  title: string;
  description: string;
  currentVersion: number;
  proposedVersion: number;
  currentConfig: Record<string, unknown>;
  proposedConfig: Record<string, unknown>;
  evidenceSummary: string;
  expectedBenefits: string;
  possibleRisks: string;
  status: AdaptiveConfigProposalStatus;
  approvedBy?: string | null;
  approvedAt?: string | null;
  approvalHash?: string | null;
  appliedBy?: string | null;
  appliedAt?: string | null;
  rollbackReferenceId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdaptiveConfigVersion {
  id: string;
  projectId: string;
  proposalId?: string | null;
  configType: string;
  version: number;
  configData: Record<string, unknown>;
  appliedBy: string;
  appliedAt: string;
  active: boolean;
  rollbackAt?: string | null;
}

export interface AdaptiveEvaluationReport {
  totalTasksEvaluated: number;
  adaptiveVerifiedOutcomeRate: number;
  baselineVerifiedOutcomeRate: number;
  overrideRate: number;
  failureRate: number;
  avgLatencyAdaptiveMs: number;
  avgLatencyBaselineMs: number;
  improvementDetected: boolean;
  limitations: string[];
}

// ==========================================
// Phase 5: Advanced Multi-Agent Collaboration Types
// ==========================================

export type CollaborationWorkflowType =
  | 'independent_analysis'
  | 'draft_and_critique'
  | 'specialist_review'
  | 'adversarial_review'
  | 'consensus_escalation';

export type CollaborationWorkflowStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'waiting_for_review'
  | 'waiting_for_user'
  | 'escalated'
  | 'cancelled'
  | 'failed';

export type FindingCategory =
  | 'architecture'
  | 'security'
  | 'code_quality'
  | 'correctness'
  | 'performance'
  | 'testing'
  | 'documentation';

export type FindingType =
  | 'direct_observation'
  | 'source_derived'
  | 'inference'
  | 'assumption'
  | 'recommendation'
  | 'unverified_claim';

export type FindingSeverity = 'info' | 'low' | 'medium' | 'high' | 'critical';

export type FindingReviewStatus =
  | 'unreviewed'
  | 'challenged'
  | 'verified'
  | 'accepted'
  | 'rejected';

export type DisagreementCategory =
  | 'incorrect_fact'
  | 'unsupported_claim'
  | 'missing_evidence'
  | 'conflicting_evidence'
  | 'outdated_information'
  | 'incomplete_implementation'
  | 'failed_verification'
  | 'reasonable_uncertainty';

export type DisagreementStatus =
  | 'open'
  | 'under_review'
  | 'resolved'
  | 'rejected'
  | 'escalated'
  | 'insufficient_evidence'
  | 'superseded';

export type DisagreementResolution =
  | 'accept_original'
  | 'accept_challenge'
  | 'compromise'
  | 'user_override'
  | 'unresolved';

export type ReviewVerdict = 'verified' | 'disputed' | 'needs_evidence' | 'rejected';

export interface CollaborationWorkflow {
  id: string;
  projectId: string;
  taskId?: string | null;
  title: string;
  workflowType: CollaborationWorkflowType;
  status: CollaborationWorkflowStatus;
  participatingAgents: string[];
  maxReviewRounds: number;
  currentRound: number;
  config: Record<string, unknown>;
  summary: string;
  createdAt: string;
  updatedAt: string;
}

export interface CollaborationFinding {
  id: string;
  collaborationId: string;
  projectId: string;
  taskId?: string | null;
  agentId: string;
  agentRole: string;
  roundNumber: number;
  findingCategory: FindingCategory;
  findingType: FindingType;
  claim: string;
  supportingEvidence: string[];
  counterEvidence: string[];
  confidence: number;
  limitations: string[];
  severity: FindingSeverity;
  reviewStatus: FindingReviewStatus;
  createdAt: string;
}

export interface CollaborationDisagreement {
  id: string;
  collaborationId: string;
  projectId: string;
  originalFindingId: string;
  challengingFindingId: string;
  originalAgentId: string;
  challengingAgentId: string;
  disagreementCategory: DisagreementCategory;
  reason: string;
  impactAssessment: string;
  status: DisagreementStatus;
  resolutionDecision?: DisagreementResolution | null;
  resolutionNotes?: string | null;
  resolvedBy?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
}

export interface CollaborationReview {
  id: string;
  collaborationId: string;
  findingId: string;
  reviewerAgentId: string;
  reviewerRole: string;
  verdict: ReviewVerdict;
  critiqueNotes: string;
  missingEvidence: string[];
  recommendedRevisions: string[];
  createdAt: string;
}

// ==========================================
// Phase 5: Predictive Project Intelligence Types
// ==========================================

export type RiskCategory =
  | 'task_delay'
  | 'dependency'
  | 'workflow'
  | 'quality_regression'
  | 'decision_knowledge'
  | 'resource_coordination';

export type RiskSeverity =
  | 'informational'
  | 'low'
  | 'medium'
  | 'high'
  | 'critical';

export type RiskUncertainty = 'low' | 'medium' | 'high';

export type RiskDetectionMethod =
  | 'deterministic_rule'
  | 'dependency_graph_analysis'
  | 'statistical_trend'
  | 'multi_agent_assessment';

export type RiskStatus =
  | 'detected'
  | 'under_review'
  | 'acknowledged'
  | 'mitigation_proposed'
  | 'mitigation_in_progress'
  | 'resolved'
  | 'dismissed'
  | 'expired'
  | 'reopened';

export type RiskEvaluationOutcome =
  | 'true_positive'
  | 'false_positive'
  | 'mitigated_before_occurrence'
  | 'unobserved'
  | 'pending';

export interface AffectedRecord {
  entityType: string;
  entityId: string;
  label?: string;
}

export interface RiskRecommendedMitigation {
  action: string;
  expectedBenefit: string;
  potentialDownside: string;
  requiredPermission: string;
  requiresUserApproval: boolean;
}

export interface ProjectRisk {
  id: string;
  projectId: string;
  fingerprint: string;
  riskCategory: RiskCategory;
  title: string;
  description: string;
  severity: RiskSeverity;
  likelihood: number;
  confidence: number;
  uncertainty: RiskUncertainty;
  detectionMethod: RiskDetectionMethod;
  detectionRuleVersion: string;
  status: RiskStatus;
  affectedRecords: AffectedRecord[];
  supportingEvidence: string[];
  recommendedMitigation: RiskRecommendedMitigation;
  evaluationOutcome: RiskEvaluationOutcome;
  firstDetectedAt: string;
  lastEvaluatedAt: string;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  resolutionNotes?: string | null;
  dismissedReason?: string | null;
}

export interface RiskEvidenceLink {
  id: string;
  riskId: string;
  projectId: string;
  evidenceType: string;
  sourceTable: string;
  sourceId: string;
  snippet: string;
  createdAt: string;
}

export interface RiskStatusHistory {
  id: string;
  riskId: string;
  projectId: string;
  previousStatus: string | null;
  newStatus: RiskStatus;
  changedByType: 'user' | 'system' | 'agent';
  changedById: string;
  reason: string;
  evidence: Record<string, unknown>;
  createdAt: string;
}

export interface RiskMitigationProposal {
  id: string;
  riskId: string;
  projectId: string;
  title: string;
  actionSummary: string;
  expectedBenefit: string;
  potentialDownside: string;
  requiredPermission: string;
  requiresUserApproval: boolean;
  status: 'proposed' | 'accepted' | 'rejected' | 'executed' | 'superseded';
  decidedBy?: string | null;
  decidedAt?: string | null;
  decisionNotes?: string | null;
  createdAt: string;
}

export interface RiskEvaluationRun {
  id: string;
  projectId: string;
  evalSplitTimestamp: string;
  totalRisksEvaluated: number;
  truePositives: number;
  falsePositives: number;
  mitigatedCount: number;
  precisionRate: number;
  recallRate: number;
  falsePositiveRate: number;
  leadTimeAvgHours: number;
  categoryBreakdown: Record<string, { total: number; truePositives: number; falsePositives: number; precision: number }>;
  sampleSizeSufficient: boolean;
  limitationsNotes: string;
  createdAt: string;
}

export interface ProjectRiskSummary {
  totalActiveRisks: number;
  bySeverity: Record<RiskSeverity, number>;
  byCategory: Record<RiskCategory, number>;
  pendingUserAction: number;
  newlyDetectedCount: number;
  resolvedCount: number;
}

// ==========================================
// Phase 5: Intelligence & Performance Center Types
// ==========================================

export type TimeRangePreset = '24h' | '7d' | '30d' | 'all' | 'custom';

export interface TimeRangeFilter {
  preset?: TimeRangePreset;
  startDate?: string;
  endDate?: string;
}

export type MetricTrustTier =
  | 'assistant_reported'
  | 'application_executed'
  | 'test_verified'
  | 'user_approved'
  | 'externally_verified'
  | 'system_measured';

export type PerformanceMetricCategory =
  | 'overview'
  | 'retrieval'
  | 'agent'
  | 'adaptive_routing'
  | 'collaboration'
  | 'predictive'
  | 'workflow'
  | 'security_tool'
  | 'system_health';

export interface PerformanceMetricDefinition {
  id: string;
  category: PerformanceMetricCategory;
  name: string;
  description: string;
  calculationMethod: string;
  dataSource: string;
  trustTier: MetricTrustTier;
  timeWindowDefault: string;
  aggregationBehavior: string;
  exclusionRules: string;
  knownLimitations: string;
  version: string;
  createdAt: string;
  updatedAt: string;
}

export interface RetrievalQueryLog {
  id: string;
  projectId: string;
  taskId?: string | null;
  retrievalMethod: string;
  queryTerms: string;
  durationMs: number;
  itemsRetrievedCount: number;
  itemsIncludedCount: number;
  itemsExcludedCount: number;
  totalTokenEstimate: number;
  tokenBudget: number;
  crossProjectIncluded: boolean;
  createdAt: string;
}

export interface RetrievalEvaluation {
  id: string;
  projectId: string;
  datasetVersion: string;
  configurationVersion: string;
  sampleSize: number;
  sampleSizeSufficient: boolean;
  precisionAtK: number;
  recallAtK: number;
  ndcgAtK: number;
  kValue: number;
  evaluationNotes?: string | null;
  evaluatedAt: string;
}

export interface PerformanceSnapshot {
  id: string;
  projectId: string;
  snapshotDate: string;
  category: PerformanceMetricCategory;
  metricsPayload: Record<string, unknown>;
  calculationVersion: string;
  createdAt: string;
}

export interface IntelligenceOverviewData {
  activeProjectsCount: number;
  activeWorkflowsCount: number;
  agentRunsCount: number;
  completedRunsCount: number;
  failedRunsCount: number;
  pendingReviewsCount: number;
  unresolvedDisagreementsCount: number;
  retrievalActivityCount: number;
  avgRetrievalLatencyMs: number;
  indexingStatus: {
    indexedRecordsCount: number;
    modelName: string;
    isReady: boolean;
  };
  activeRisksCount: number;
  criticalRisksCount: number;
  pendingApprovalsCount: number;
  schedulerHealth: {
    activeJobsCount: number;
    failingJobsCount: number;
    isHealthy: boolean;
  };
  recentErrorsCount: number;
  recentErrors: Array<{
    id: string;
    source: string;
    message: string;
    timestamp: string;
  }>;
}

export interface RetrievalAnalyticsData {
  requestCount: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  retrievalMethods: Record<string, number>;
  indexStatus: {
    totalIndexed: number;
    indexingDurationMs?: number;
    failuresCount: number;
  };
  avgContextTokens: number;
  localRetrievalCount: number;
  crossProjectRetrievalCount: number;
  totalExcludedItemsCount: number;
  benchmarkEvaluations: RetrievalEvaluation[];
  recentQueries: RetrievalQueryLog[];
}

export interface AgentPerformanceAnalyticsData {
  totalExecutions: number;
  completedExecutions: number;
  failedExecutions: number;
  timedOutExecutions: number;
  cancelledExecutions: number;
  avgDurationMs: number;
  evidenceBreakdown: {
    claimed: number;
    applicationExecuted: number;
    testVerified: number;
    userApproved: number;
    externallyVerified: number;
  };
  testVerifiedRate: number;
  sampleSizeSufficient: boolean;
  byRole: Record<string, { total: number; verified: number; failed: number; avgDurationMs: number }>;
  byProvider: Record<string, { total: number; verified: number; failed: number }>;
  reworkFrequency: number;
  userOverridesCount: number;
}

export interface AdaptiveRoutingAnalyticsData {
  totalRoutingEvents: number;
  baselineUsageCount: number;
  adaptiveUsageCount: number;
  recommendedSelectionsCount: number;
  acceptedRecommendationsCount: number;
  rejectedRecommendationsCount: number;
  userOverridesCount: number;
  coldStartCount: number;
  fallbackFrequency: number;
  adaptiveVsBaselineImprovement: {
    adaptiveVerifiedRate: number;
    baselineVerifiedRate: number;
    delta: number;
    hasImprovement: boolean;
    sampleSize: number;
    sampleSizeSufficient: boolean;
    notes: string;
  };
}

export interface CollaborationPerformanceAnalyticsData {
  totalWorkflows: number;
  byWorkflowType: Record<string, number>;
  participatingAgentsCount: number;
  independentAnalysisRuns: number;
  reviewRoundsCount: number;
  revisionRoundsCount: number;
  findingsProducedCount: number;
  disagreementsDetectedCount: number;
  disagreementsResolvedCount: number;
  disagreementsEscalatedCount: number;
  unresolvedDisagreementsCount: number;
  avgWorkflowDurationMs: number;
  humanInterventionsCount: number;
  defectsDetectedCount: number;
  unsupportedClaimsCount: number;
}

export interface PredictiveRiskAnalyticsData {
  activeRisksCount: number;
  newlyDetectedCount: number;
  byCategory: Record<RiskCategory, number>;
  bySeverity: Record<RiskSeverity, number>;
  acknowledgedCount: number;
  dismissedCount: number;
  resolvedCount: number;
  reopenedCount: number;
  mitigationProposalsCount: number;
  mitigationsAcceptedCount: number;
  mitigationsRejectedCount: number;
  evaluationMetrics: {
    sampleSize: number;
    sampleSizeSufficient: boolean;
    precisionRate: number;
    recallRate: number;
    falsePositiveRate: number;
    limitationsNotes: string;
    evalSplitTimestamp?: string;
  };
}

export interface WorkflowPerformanceAnalyticsData {
  totalExecutions: number;
  completionRate: number;
  failureRate: number;
  cancelledRate: number;
  stepFailuresCount: number;
  retryCounts: number;
  timeoutsCount: number;
  avgDurationMs: number;
  p90DurationMs: number;
  bottleneckSteps: Array<{
    stepTitle: string;
    avgDurationMs: number;
    failureCount: number;
  }>;
  recentRuns: Array<{
    id: string;
    title: string;
    status: string;
    durationMs: number;
    stepCount: number;
    completedAt?: string;
  }>;
}

export interface ToolSecurityAnalyticsData {
  totalInvocations: number;
  successfulInvocations: number;
  failedInvocations: number;
  rejectedInvocations: number;
  permissionDenialsCount: number;
  byRiskLevel: Record<string, number>;
  approvalRequests: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    expired: number;
  };
  fileOperationsCount: number;
  gitOperationsCount: number;
  testExecutionsCount: number;
}

export interface SystemHealthAnalyticsData {
  database: {
    isConnected: boolean;
    path: string;
    sizeBytes: number;
    appliedMigrationsCount: number;
    pendingMigrationsCount: number;
  };
  scheduler: {
    activeJobsCount: number;
    healthyJobsCount: number;
    failedJobsCount: number;
    consecutiveFailuresCount: number;
  };
  backups: {
    totalBackups: number;
    lastBackupAt?: string;
  };
  documentationSync: {
    isSynced: boolean;
    currentVersion: number;
    queueDepth: number;
  };
  recentErrorsCount: number;
  recentErrors: Array<{
    id: string;
    source: string;
    message: string;
    timestamp: string;
  }>;
}

export interface HistoricalPerformanceTrends {
  category: string;
  dates: string[];
  series: Array<{
    name: string;
    values: number[];
  }>;
}

// =========================================================================
// Prompt-Driven Planning, Task Decomposition & Recommendation Types
// =========================================================================

export type ExecutionPlanStatus =
  | 'draft'
  | 'validated'
  | 'approved'
  | 'executing'
  | 'executed'
  | 'cancelled'
  | 'failed';

export type ModelSelectionMode =
  | 'in_app_automated'
  | 'manual_web_ui'
  | 'unverified_default';

export interface StructuredContextItem {
  recordId: string;
  entityType: string;
  title: string;
  snippet?: string;
  relevanceScore: number;
  inclusionReason: string;
  status?: string;
  tokenEstimate?: number;
  included?: boolean;
  provenanceTag?: string;
  compatibilityRating?: string;
}

export interface RetrievalProvenance {
  status: 'success' | 'empty' | 'failed';
  errorMessage?: string;
  retrievedAt: string;
  tokenBudgetExceeded: boolean;
  itemsOmitted: number;
  totalTokenEstimate: number;
  maxTokenBudget?: number;
  queryTerms?: string[];
  items: StructuredContextItem[];
}

export interface PromptAnalysisResult {
  objective: string;
  taskType: string;
  deliverables: string[];
  constraints: string[];
  assumptions: string[];
  risks: string[];
  clarificationNeeded: boolean;
  clarificationQuestion?: string;
  contextRequirements?: string[];
  retrievalProvenance?: RetrievalProvenance;
  allTaskIdsEverCreated?: string[];
  deletedTaskIds?: string[];
}

export interface PlannedTaskProposal {
  id: string;
  title: string;
  description: string;
  expectedOutput: string;
  acceptanceCriteria: string[];
  dependencies: string[];
  requiredCapabilities: string[];
  suggestedAgentRole: AgentRoleType;
  recommendedProvider: ProviderId;
  recommendedModel: string;
  modelSelectionMode: ModelSelectionMode;
  isModelVerified: boolean;
  modelNotes?: string;
  contextRequirements?: string[];
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  permissionLevel: PermissionLevel;
  executionMode: 'sequential' | 'parallel';
  reviewerRequired: boolean;
  suggestedReviewerRole?: AgentRoleType;
  estimatedTokens?: number;
}

export interface PlanValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  hasCycles: boolean;
  cycleNodes?: string[];
  missingDependencies: string[];
  invalidAssignments: string[];
  permissionViolations: string[];
}

export interface ExecutionPlanProposal {
  id: string;
  projectId: string;
  title: string;
  prompt: string;
  analysis: PromptAnalysisResult;
  tasks: PlannedTaskProposal[];
  validation: PlanValidationResult;
  status: ExecutionPlanStatus;
  version: number;
  approvedVersion?: number;
  workflowRunId?: string;
  approvedBy?: string;
  approvedAt?: string;
  executionError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExecutionPlanSnapshot {
  id: string;
  projectId: string;
  planId: string;
  version: number;
  snapshotData: ExecutionPlanProposal;
  approvedBy: string;
  approvedAt: string;
  changeSummary?: string;
  createdAt: string;
}

export interface PlanningPreferences {
  preferredProvider?: ProviderId;
  preferredExecutionMode?: 'sequential' | 'parallel';
  maxTasks?: number;
  mandateReviewer?: boolean;
}

export interface EditableTaskChanges {
  id: string;
  title?: string;
  description?: string;
  expectedOutput?: string;
  acceptanceCriteria?: string[];
  dependencies?: string[];
  requiredCapabilities?: string[];
  suggestedAgentRole?: AgentRoleType;
  recommendedProvider?: ProviderId;
  recommendedModel?: string;
  modelSelectionMode?: ModelSelectionMode;
  isModelVerified?: boolean;
  modelNotes?: string;
  contextRequirements?: string[];
  riskLevel?: 'low' | 'medium' | 'high' | 'critical';
  permissionLevel?: PermissionLevel;
  executionMode?: 'sequential' | 'parallel';
  reviewerRequired?: boolean;
  suggestedReviewerRole?: AgentRoleType;
  estimatedTokens?: number;
}

export interface EditablePlanChanges {
  title?: string;
  changeSummary?: string;
  analysis?: Partial<PromptAnalysisResult>;
  taskOperations?: TaskMutationOperation[];
}

export type TaskMutationOperation =
  | {
    type: 'update';
    taskId: string;
    changes: Omit<EditableTaskChanges, 'id' | 'isModelVerified' | 'modelSelectionMode' | 'modelNotes'>;
  }
  | {
    type: 'add';
    task: Omit<PlannedTaskProposal, 'id' | 'isModelVerified' | 'modelSelectionMode' | 'modelNotes'>;
  }
  | {
    type: 'remove';
    taskId: string;
  }
  | {
    type: 'set_dependencies';
    taskId: string;
    dependencies: string[];
  };

export type PlanningIpcErrorCode =
  | 'INVALID_PAYLOAD'
  | 'PLAN_NOT_FOUND'
  | 'SNAPSHOT_NOT_FOUND'
  | 'PROJECT_NOT_FOUND'
  | 'PROJECT_ACCESS_DENIED'
  | 'VERSION_CONFLICT'
  | 'PLAN_ALREADY_APPROVED'
  | 'PLAN_NOT_APPROVED'
  | 'VALIDATION_FAILED'
  | 'CLARIFICATION_REQUIRED'
  | 'INTERNAL_ERROR';

export interface PlanningIpcError {
  code: PlanningIpcErrorCode;
  message: string;
  details?: string[];
  field?: string;
  currentVersion?: number;
}

export type PlanningIpcResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: PlanningIpcError };

declare global {
  interface Window {
    mindmeshApi: MindMeshApi;
  }
}

// ==========================================
// Stage E.3.1: Execution Integrity & Governance Types
// ==========================================

export type ExecutionType = 'manual_handoff' | 'local_ollama';

export type ExecutionState =
  | 'prepared'
  | 'handoff_presented'
  | 'clipboard_copied'
  | 'user_submitted'
  | 'local_dispatching'
  | 'local_dispatched'
  | 'submission_outcome_uncertain'
  | 'response_imported'
  | 'validation_failed'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type EvidenceTier =
  | 'unattested'
  | 'user_reported'
  | 'client_captured_text'
  | 'structured_session_capture'
  | 'application_executed'
  | 'cryptographically_signed';

export type RetryAuthorizationState = 'authorized' | 'consumed' | 'revoked' | 'expired';
export type PurgeAuthorizationState = 'requested' | 'authorized' | 'consumed' | 'completed' | 'failed' | 'revoked' | 'expired';

export interface DispatchIdentity {
  projectId: string;
  workflowRunId: string;
  workflowStepId: string;
  executionType: ExecutionType;
  provider: string;
  modelId: string;
  contextSnapshotId: string;
  contextContentHash: string;
  promptContentHash: string;
  consentHash: string;
}

export interface StepExecutionRecord {
  id: string;
  projectId: string;
  workflowRunId: string;
  workflowStepId: string;
  executionType: ExecutionType;
  provider: string;
  modelId: string;
  contextSnapshotId: string;
  contextContentHash: string;
  promptContentHash: string;
  consentHash: string;
  retryAuthorizationId?: string | null;
  idempotencyKey: string;
  attemptNumber: number;
  promptContent: string;
  executionState: ExecutionState;
  isOutcomeUncertain: boolean;
  preparedAt: string;
  handoffPresentedAt?: string | null;
  clipboardCopiedAt?: string | null;
  userSubmittedAt?: string | null;
  dispatchedAt?: string | null;
  responseImportedAt?: string | null;
  completedAt?: string | null;
  failedAt?: string | null;
  cancelledAt?: string | null;
  uncertaintyReason?: string | null;
  failureReason?: string | null;
  cancelReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StepRetryAuthorization {
  id: string;
  projectId: string;
  workflowRunId: string;
  workflowStepId: string;
  priorExecutionRecordId: string;
  authorizedBy: string;
  acknowledgeUncertainty: boolean;
  riskAcceptanceRationale: string;
  state: RetryAuthorizationState;
  consumed: boolean;
  expiresAt: string;
  consumedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExecutionEvidenceRecord {
  id: string;
  projectId: string;
  workflowRunId: string;
  workflowStepId: string;
  executionRecordId: string;
  responseId?: string | null;
  evidenceTier: EvidenceTier;
  provenanceSummary: string;
  rawPayloadHash: string;
  validationPassed: boolean;
  validationDetailsJson: string;
  createdAt: string;
}

export interface ExecutionArtifact {
  id: string;
  projectId: string;
  workflowRunId: string;
  workflowStepId: string;
  executionRecordId: string;
  artifactId: string;
  createdAt: string;
}

export interface ProjectPurgeAuthorization {
  id: string;
  projectId: string;
  operationType: 'project_purge';
  tokenHash: string;
  state: PurgeAuthorizationState;
  reason: string;
  requestedBy: string;
  authorizedBy?: string | null;
  consumed: boolean;
  revoked: boolean;
  expiresAt: string;
  consumedAt?: string | null;
  completedAt?: string | null;
  failedAt?: string | null;
  failureReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SystemAuditLogEntry {
  id: string;
  eventType: string;
  actor: string;
  projectId?: string | null;
  entityType: string;
  entityId: string;
  action: string;
  detailsJson: string;
  createdAt: string;
}


