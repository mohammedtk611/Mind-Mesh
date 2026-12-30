import * as crypto from 'crypto';
import { SqliteDatabase } from '../db/sqliteConnection';
import { RetrievalService } from './retrievalService';
import { ContextService } from './contextService';
import { AdaptiveIntelligenceService } from './adaptiveIntelligenceService';
import { EventService } from './eventService';
import {
  PromptAnalysisResult,
  PlannedTaskProposal,
  PlanValidationResult,
  ExecutionPlanProposal,
  ExecutionPlanSnapshot,
  ExecutionPlanStatus,
  ModelSelectionMode,
  AgentRoleType,
  ProviderId,
  PermissionLevel,
  TaskCategory,
  TaskComplexity,
  PlanningPreferences,
  RetrievalProvenance,
  StructuredContextItem,
  EditablePlanChanges,
  TaskMutationOperation
} from '../../shared/types';
import { PROVIDERS } from '../../shared/constants';

export { PlanningPreferences };

export interface VerifiedModelPreset {
  modelName: string;
  selectionMode: ModelSelectionMode;
  isVerified: boolean;
  notes: string;
}

/**
 * Verified model presets mapped to provider integration capabilities in MindMesh.
 * Web-based provider sessions require manual model selection in the pane UI,
 * while local models or API integrations support in-app automated invocation.
 */
export const VERIFIED_PROVIDER_MODELS: Record<string, VerifiedModelPreset> = {
  chatgpt: {
    modelName: 'gpt-4o',
    selectionMode: 'manual_web_ui',
    isVerified: true,
    notes: 'Select model in ChatGPT web pane; MindMesh prepares context-tailored prompt handoffs.'
  },
  claude: {
    modelName: 'claude-3-5-sonnet',
    selectionMode: 'manual_web_ui',
    isVerified: true,
    notes: 'Select model in Claude web pane; artifacts and structured outputs supported.'
  },
  gemini: {
    modelName: 'gemini-1.5-pro',
    selectionMode: 'manual_web_ui',
    isVerified: true,
    notes: 'Select model in Gemini web pane; 2M token context window supported.'
  },
  deepseek: {
    modelName: 'deepseek-r1',
    selectionMode: 'manual_web_ui',
    isVerified: true,
    notes: 'Select model in DeepSeek web pane; deep reasoning and math/code verification.'
  },
  perplexity: {
    modelName: 'sonar-reasoning',
    selectionMode: 'manual_web_ui',
    isVerified: true,
    notes: 'Select model in Perplexity web pane; cited web search synthesis.'
  },
  grok: {
    modelName: 'grok-2',
    selectionMode: 'manual_web_ui',
    isVerified: true,
    notes: 'Select model in Grok web pane; real-time trend verification.'
  },
  copilot: {
    modelName: 'copilot-gpt4',
    selectionMode: 'manual_web_ui',
    isVerified: true,
    notes: 'Select model in Copilot web pane; Microsoft 365 workflow integration.'
  },
  mistral: {
    modelName: 'mistral-large-2',
    selectionMode: 'manual_web_ui',
    isVerified: true,
    notes: 'Select model in Mistral web pane; concise European multilingual reasoning.'
  },
  meta: {
    modelName: 'llama-3.1-70b',
    selectionMode: 'manual_web_ui',
    isVerified: true,
    notes: 'Select model in Meta AI web pane; open weight Llama model.'
  },
  ollama: {
    modelName: 'llama-3.1-8b',
    selectionMode: 'in_app_automated',
    isVerified: true,
    notes: 'In-app automated execution via local Ollama instance (port 11434).'
  },
  huggingchat: {
    modelName: 'command-r-plus',
    selectionMode: 'manual_web_ui',
    isVerified: true,
    notes: 'Select community model in HuggingChat web pane.'
  },
  poe: {
    modelName: 'multi-bot-default',
    selectionMode: 'manual_web_ui',
    isVerified: true,
    notes: 'Select bot in Poe web pane.'
  }
};

export const VALID_AGENT_ROLES: AgentRoleType[] = [
  'research',
  'planning',
  'coding',
  'testing',
  'documentation',
  'review',
  'coordinator',
  'code_reviewer',
  'qa_engineer',
  'security_auditor',
  'release_coordinator',
  'custom'
];

export interface TaskOperationValidationError {
  message: string;
  field?: string;
}

/**
 * Validates task mutation operations payload strictly at runtime.
 * Guarantees that client cannot supply IDs in add, cannot tamper with IDs in update,
 * cannot pass unexpected fields, server metadata, duplicate task targets, or invalid dependencies.
 */
export function validateTaskOperationsPayload(ops: unknown): TaskOperationValidationError | null {
  if (!Array.isArray(ops)) {
    return { message: 'taskOperations must be an array.', field: 'taskOperations' };
  }

  const targetedTaskIds = new Set<string>();

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (!op || typeof op !== 'object' || Array.isArray(op)) {
      return { message: `taskOperations[${i}] must be an object.`, field: `taskOperations[${i}]` };
    }

    const rawOp = op as Record<string, unknown>;
    const opType = rawOp.type;
    if (typeof opType !== 'string' || !['update', 'add', 'remove', 'set_dependencies'].includes(opType)) {
      return { message: `Invalid or unknown task operation type "${String(opType)}" at index ${i}.`, field: `taskOperations[${i}].type` };
    }

    if (opType === 'update') {
      const allowedKeys = ['type', 'taskId', 'changes'];
      for (const k of Object.keys(rawOp)) {
        if (!allowedKeys.includes(k)) {
          return { message: `Unknown field "${k}" in update task operation at index ${i}.`, field: `taskOperations[${i}].${k}` };
        }
      }

      if (typeof rawOp.taskId !== 'string' || !rawOp.taskId.trim()) {
        return { message: `taskId is required and must be a non-empty string for update operation at index ${i}.`, field: `taskOperations[${i}].taskId` };
      }

      if (targetedTaskIds.has(rawOp.taskId)) {
        return {
          message: `Duplicate operation on task "${rawOp.taskId}" creates an ambiguous outcome. Multiple operations on the same task ID in a single batch are not permitted.`,
          field: `taskOperations[${i}].taskId`
        };
      }
      targetedTaskIds.add(rawOp.taskId);

      if (!rawOp.changes || typeof rawOp.changes !== 'object' || Array.isArray(rawOp.changes)) {
        return { message: `changes must be an object for update operation at index ${i}.`, field: `taskOperations[${i}].changes` };
      }

      const ch = rawOp.changes as Record<string, unknown>;
      if ('id' in ch) {
        return { message: 'Task ID cannot be changed or specified in an "update" task operation. Task IDs are immutable.', field: `taskOperations[${i}].changes.id` };
      }
      if ('isModelVerified' in ch || 'modelSelectionMode' in ch || 'modelNotes' in ch) {
        return { message: `Unexpected server-controlled metadata field in "update" task operation at index ${i}.`, field: `taskOperations[${i}].changes` };
      }

      const allowedChangeFields = [
        'title',
        'description',
        'expectedOutput',
        'acceptanceCriteria',
        'dependencies',
        'requiredCapabilities',
        'suggestedAgentRole',
        'recommendedProvider',
        'recommendedModel',
        'riskLevel',
        'permissionLevel',
        'executionMode',
        'reviewerRequired',
        'suggestedReviewerRole',
        'estimatedTokens',
        'contextRequirements'
      ];
      for (const k of Object.keys(ch)) {
        if (!allowedChangeFields.includes(k)) {
          return { message: `Unknown field "${k}" in update changes payload at index ${i}.`, field: `taskOperations[${i}].changes.${k}` };
        }
      }

      if (ch.title !== undefined && (typeof ch.title !== 'string' || !ch.title.trim())) {
        return { message: 'title in changes must be a non-empty string.', field: `taskOperations[${i}].changes.title` };
      }
      if (ch.dependencies !== undefined) {
        if (!Array.isArray(ch.dependencies) || ch.dependencies.some(d => typeof d !== 'string' || !d.trim())) {
          return { message: `dependencies in changes must be an array of non-empty strings at index ${i}.`, field: `taskOperations[${i}].changes.dependencies` };
        }
        if (new Set(ch.dependencies).size !== ch.dependencies.length) {
          return { message: `dependencies in changes cannot contain duplicates at index ${i}.`, field: `taskOperations[${i}].changes.dependencies` };
        }
      }
      if (ch.acceptanceCriteria !== undefined) {
        if (!Array.isArray(ch.acceptanceCriteria) || ch.acceptanceCriteria.length === 0 || ch.acceptanceCriteria.some(c => typeof c !== 'string' || !c.trim())) {
          return { message: `acceptanceCriteria in changes must be an array with at least one non-empty string at index ${i}.`, field: `taskOperations[${i}].changes.acceptanceCriteria` };
        }
      }
      if (ch.permissionLevel !== undefined) {
        if (ch.permissionLevel === 4) {
          return { message: 'Level 4 permission lockout is forbidden.', field: `taskOperations[${i}].changes.permissionLevel` };
        }
        if (![1, 2, 3].includes(ch.permissionLevel as number)) {
          return { message: 'invalid permission level: must be 1, 2, or 3.', field: `taskOperations[${i}].changes.permissionLevel` };
        }
      }
      if (ch.suggestedAgentRole !== undefined) {
        const role = ch.suggestedAgentRole as string;
        if (!VALID_AGENT_ROLES.includes(role as AgentRoleType)) {
          return { message: `invalid agent role "${role}".`, field: `taskOperations[${i}].changes.suggestedAgentRole` };
        }
        if (['security_auditor', 'code_reviewer', 'review', 'research'].includes(role) && ch.permissionLevel !== undefined && ch.permissionLevel !== 1) {
          return { message: `Read-only role "${role}" requires read-only permission level 1.`, field: `taskOperations[${i}].changes.permissionLevel` };
        }
      }
      if (ch.recommendedProvider !== undefined && !PROVIDERS[ch.recommendedProvider as ProviderId]) {
        return { message: `invalid provider "${ch.recommendedProvider}".`, field: `taskOperations[${i}].changes.recommendedProvider` };
      }
      if (ch.executionMode !== undefined && !['sequential', 'parallel'].includes(ch.executionMode as string)) {
        return { message: 'invalid execution mode.', field: `taskOperations[${i}].changes.executionMode` };
      }
    } else if (opType === 'add') {
      const allowedKeys = ['type', 'task'];
      for (const k of Object.keys(rawOp)) {
        if (!allowedKeys.includes(k)) {
          return { message: `Unknown field "${k}" in add task operation at index ${i}.`, field: `taskOperations[${i}].${k}` };
        }
      }

      if (!rawOp.task || typeof rawOp.task !== 'object' || Array.isArray(rawOp.task)) {
        return { message: `task is required and must be an object for add operation at index ${i}.`, field: `taskOperations[${i}].task` };
      }

      const task = rawOp.task as Record<string, unknown>;
      if ('id' in task) {
        return { message: 'Client cannot provide an ID in an "add" task operation. Task IDs must be generated by the backend.', field: `taskOperations[${i}].task.id` };
      }
      if ('isModelVerified' in task || 'modelSelectionMode' in task || 'modelNotes' in task) {
        return { message: `Unexpected server-controlled metadata field in "add" task operation at index ${i}.`, field: `taskOperations[${i}].task` };
      }

      const allowedTaskFields = [
        'title',
        'description',
        'expectedOutput',
        'acceptanceCriteria',
        'dependencies',
        'requiredCapabilities',
        'suggestedAgentRole',
        'recommendedProvider',
        'recommendedModel',
        'riskLevel',
        'permissionLevel',
        'executionMode',
        'reviewerRequired',
        'suggestedReviewerRole',
        'estimatedTokens',
        'contextRequirements'
      ];
      for (const k of Object.keys(task)) {
        if (!allowedTaskFields.includes(k)) {
          return { message: `Unknown field "${k}" in add task payload at index ${i}.`, field: `taskOperations[${i}].task.${k}` };
        }
      }

      if (typeof task.title !== 'string' || !task.title.trim()) {
        return { message: `title is required and must be a non-empty string in add task at index ${i}.`, field: `taskOperations[${i}].task.title` };
      }
      if (typeof task.description !== 'string') {
        return { message: `description is required and must be a string in add task at index ${i}.`, field: `taskOperations[${i}].task.description` };
      }
      if (typeof task.expectedOutput !== 'string') {
        return { message: `expectedOutput is required and must be a string in add task at index ${i}.`, field: `taskOperations[${i}].task.expectedOutput` };
      }
      if (!Array.isArray(task.acceptanceCriteria) || task.acceptanceCriteria.length === 0 || task.acceptanceCriteria.some(c => typeof c !== 'string' || !c.trim())) {
        return { message: `acceptanceCriteria must be an array with at least one non-empty string in add task at index ${i}.`, field: `taskOperations[${i}].task.acceptanceCriteria` };
      }
      if (!Array.isArray(task.dependencies) || task.dependencies.some(d => typeof d !== 'string' || !d.trim())) {
        return { message: `dependencies in add task must be an array of non-empty strings at index ${i}.`, field: `taskOperations[${i}].task.dependencies` };
      }
      if (new Set(task.dependencies).size !== task.dependencies.length) {
        return { message: `dependencies in add task cannot contain duplicates at index ${i}.`, field: `taskOperations[${i}].task.dependencies` };
      }

      if (typeof task.suggestedAgentRole !== 'string' || !VALID_AGENT_ROLES.includes(task.suggestedAgentRole as AgentRoleType)) {
        return { message: `invalid agent role in add task at index ${i}.`, field: `taskOperations[${i}].task.suggestedAgentRole` };
      }
      if (typeof task.recommendedProvider !== 'string' || !PROVIDERS[task.recommendedProvider as ProviderId]) {
        return { message: `invalid provider in add task at index ${i}.`, field: `taskOperations[${i}].task.recommendedProvider` };
      }
      if (typeof task.recommendedModel !== 'string' || !task.recommendedModel.trim()) {
        return { message: `recommendedModel is required and must be a non-empty string in add task at index ${i}.`, field: `taskOperations[${i}].task.recommendedModel` };
      }
      if (task.permissionLevel !== undefined) {
        if (task.permissionLevel === 4) {
          return { message: 'Level 4 permission lockout is forbidden.', field: `taskOperations[${i}].task.permissionLevel` };
        }
        if (![1, 2, 3].includes(task.permissionLevel as number)) {
          return { message: 'invalid permission level: must be 1, 2, or 3.', field: `taskOperations[${i}].task.permissionLevel` };
        }
        if (['security_auditor', 'code_reviewer', 'review', 'research'].includes(task.suggestedAgentRole) && task.permissionLevel !== 1) {
          return { message: `Read-only role "${task.suggestedAgentRole}" requires read-only permission level 1.`, field: `taskOperations[${i}].task.permissionLevel` };
        }
      }
    } else if (opType === 'remove') {
      const allowedKeys = ['type', 'taskId'];
      for (const k of Object.keys(rawOp)) {
        if (!allowedKeys.includes(k)) {
          return { message: `Unknown field "${k}" in remove task operation at index ${i}.`, field: `taskOperations[${i}].${k}` };
        }
      }

      if (typeof rawOp.taskId !== 'string' || !rawOp.taskId.trim()) {
        return { message: `taskId is required and must be a non-empty string for remove operation at index ${i}.`, field: `taskOperations[${i}].taskId` };
      }

      if (targetedTaskIds.has(rawOp.taskId)) {
        return {
          message: `Duplicate operation on task "${rawOp.taskId}" creates an ambiguous outcome. Multiple operations on the same task ID in a single batch are not permitted.`,
          field: `taskOperations[${i}].taskId`
        };
      }
      targetedTaskIds.add(rawOp.taskId);
    } else if (opType === 'set_dependencies') {
      const allowedKeys = ['type', 'taskId', 'dependencies'];
      for (const k of Object.keys(rawOp)) {
        if (!allowedKeys.includes(k)) {
          return { message: `Unknown field "${k}" in set_dependencies task operation at index ${i}.`, field: `taskOperations[${i}].${k}` };
        }
      }

      if (typeof rawOp.taskId !== 'string' || !rawOp.taskId.trim()) {
        return { message: `taskId is required and must be a non-empty string for set_dependencies operation at index ${i}.`, field: `taskOperations[${i}].taskId` };
      }

      if (targetedTaskIds.has(rawOp.taskId)) {
        return {
          message: `Duplicate operation on task "${rawOp.taskId}" creates an ambiguous outcome. Multiple operations on the same task ID in a single batch are not permitted.`,
          field: `taskOperations[${i}].taskId`
        };
      }
      targetedTaskIds.add(rawOp.taskId);

      if (!Array.isArray(rawOp.dependencies) || rawOp.dependencies.some(d => typeof d !== 'string' || !d.trim())) {
        return { message: `dependencies must be an array of non-empty strings for set_dependencies operation at index ${i}.`, field: `taskOperations[${i}].dependencies` };
      }
      if (new Set(rawOp.dependencies).size !== rawOp.dependencies.length) {
        return { message: `dependencies in set_dependencies cannot contain duplicates at index ${i}.`, field: `taskOperations[${i}].dependencies` };
      }
    }
  }

  return null;
}

export class PromptPlanningService {
  private db: SqliteDatabase;
  private retrievalService: RetrievalService;
  private contextService: ContextService;
  private adaptiveService: AdaptiveIntelligenceService;
  private eventService?: EventService;

  constructor(
    db?: SqliteDatabase,
    retrievalService?: RetrievalService,
    contextService?: ContextService,
    adaptiveService?: AdaptiveIntelligenceService,
    eventService?: EventService
  ) {
    this.db = db || SqliteDatabase.getInstance();
    this.retrievalService = retrievalService || new RetrievalService(this.db);
    this.contextService = contextService || new ContextService(this.db);
    this.adaptiveService = adaptiveService || new AdaptiveIntelligenceService(this.db);
    this.eventService = eventService;
  }

  // =========================================================================
  // 1. Prompt Analysis & Targeted Clarification
  // =========================================================================

  /**
   * Analyzes a natural-language task prompt in the context of the active project.
   * Extracts objective, deliverables, constraints, assumptions, risks, and evaluates
   * whether targeted human clarification is mandatory before proceeding.
   */
  public async analyzePrompt(
    projectId: string,
    prompt: string,
    preferences?: PlanningPreferences
  ): Promise<PromptAnalysisResult> {
    const trimmed = (prompt || '').trim();

    // 1. Targeted Clarification Gate: Check if prompt is empty or completely uninformative
    if (!trimmed || trimmed.length < 5) {
      return {
        objective: 'Unspecified task objective',
        taskType: 'general',
        deliverables: [],
        constraints: [],
        assumptions: [],
        risks: ['Task prompt is empty or insufficient to formulate an execution plan.'],
        clarificationNeeded: true,
        clarificationQuestion: 'Could you please specify the core objective and expected deliverable for this task?'
      };
    }

    const lower = trimmed.toLowerCase();

    // Check for inherently conflicting or contradictory prompt requests
    const hasSecurityIntent = lower.includes('security') || lower.includes('auth') || lower.includes('protect');
    const hasBypassIntent = lower.includes('bypass auth') || lower.includes('disable security') || lower.includes('skip permissions');
    if (hasSecurityIntent && hasBypassIntent) {
      return {
        objective: 'Resolve conflicting security requirements',
        taskType: 'security',
        deliverables: [],
        constraints: ['Strict application security policies must not be overridden.'],
        assumptions: [],
        risks: ['Prompt contains mutually contradictory security and bypass directives.'],
        clarificationNeeded: true,
        clarificationQuestion: 'The request contains conflicting directives regarding security enforcement. Do you want to enforce strict authentication or disable access controls?'
      };
    }

    // 2. Retrieve project context to ground the analysis with rich provenance
    let retrievalProvenance: RetrievalProvenance;
    let contextSummary: string[] = [];

    try {
      const retrievalPkg = await this.retrievalService.retrieveContext({
        projectId,
        maxTokenBudget: 1500,
        includeCrossProject: true
      });

      if (retrievalPkg && retrievalPkg.items && retrievalPkg.items.length > 0) {
        const structuredItems: StructuredContextItem[] = retrievalPkg.items.map(i => {
          const rawSnippet = i.snippet || '';
          const boundedSnippet = rawSnippet.length > 300 ? rawSnippet.slice(0, 300) + '...' : rawSnippet;

          return {
            recordId: i.recordId,
            entityType: i.entityType || 'context',
            title: i.title,
            snippet: boundedSnippet,
            relevanceScore: i.relevanceScore,
            inclusionReason: i.inclusionReason || 'Retrieved project context',
            status: i.status || 'active',
            tokenEstimate: i.tokenEstimate || 0,
            included: i.included !== false,
            provenanceTag: i.provenanceTag,
            compatibilityRating: i.compatibilityRating
          };
        });

        retrievalProvenance = {
          status: 'success',
          retrievedAt: retrievalPkg.generatedAt || new Date().toISOString(),
          tokenBudgetExceeded: (retrievalPkg.excludedRecordsCount || 0) > 0 || (retrievalPkg.totalTokenEstimate || 0) >= (retrievalPkg.maxTokenBudget || 1500),
          itemsOmitted: retrievalPkg.excludedRecordsCount || 0,
          totalTokenEstimate: retrievalPkg.totalTokenEstimate || 0,
          maxTokenBudget: retrievalPkg.maxTokenBudget || 1500,
          queryTerms: retrievalPkg.queryTerms || [],
          items: structuredItems
        };

        contextSummary = structuredItems.map(i => `${i.entityType.toUpperCase()}: ${i.title}`);
      } else {
        retrievalProvenance = {
          status: 'empty',
          retrievedAt: retrievalPkg?.generatedAt || new Date().toISOString(),
          tokenBudgetExceeded: false,
          itemsOmitted: 0,
          totalTokenEstimate: 0,
          maxTokenBudget: retrievalPkg?.maxTokenBudget || 1500,
          queryTerms: retrievalPkg?.queryTerms || [],
          items: []
        };
        contextSummary = [];
      }
    } catch (err: unknown) {
      retrievalProvenance = {
        status: 'failed',
        errorMessage: err instanceof Error ? err.message : String(err),
        retrievedAt: new Date().toISOString(),
        tokenBudgetExceeded: false,
        itemsOmitted: 0,
        totalTokenEstimate: 0,
        maxTokenBudget: 1500,
        queryTerms: [],
        items: []
      };
      contextSummary = [];
    }

    // 3. Classify task type (Security audit checked before generic testing)
    let taskType = 'feature_implementation';
    if (lower.includes('audit') || lower.includes('vulnerability') || lower.includes('auth') || lower.includes('jwt') || lower.includes('cve') || lower.includes('token')) {
      taskType = 'security_audit';
    } else if (lower.includes('bug') || lower.includes('fix') || lower.includes('error') || lower.includes('crash')) {
      taskType = 'bug_fix';
    } else if (lower.includes('test') || lower.includes('qa') || lower.includes('coverage') || lower.includes('e2e')) {
      taskType = 'testing';
    } else if (lower.includes('doc') || lower.includes('readme') || lower.includes('guide') || lower.includes('swagger') || lower.includes('openapi')) {
      taskType = 'documentation';
    } else if (lower.includes('refactor') || lower.includes('clean') || lower.includes('optimize') || lower.includes('perf')) {
      taskType = 'refactoring';
    } else if (lower.includes('research') || lower.includes('investigate') || lower.includes('compare') || lower.includes('analyze')) {
      taskType = 'research';
    }

    // 4. Extract Deliverables
    const deliverables: string[] = [];
    if (lower.includes('test') || taskType === 'testing') deliverables.push('Automated test suite with passing assertions');
    if (lower.includes('doc') || lower.includes('openapi') || taskType === 'documentation') deliverables.push('Comprehensive technical documentation');
    if (lower.includes('api') || lower.includes('endpoint')) deliverables.push('API endpoint implementation');
    if (lower.includes('schema') || lower.includes('migration')) deliverables.push('SQLite database migration script');
    if (deliverables.length === 0) {
      deliverables.push('Working code implementation matching requirements');
    }

    // 5. Extract Constraints
    const constraints: string[] = [
      'Preserve existing application architecture without destructive refactoring',
      'All changes must pass TypeScript typecheck and automated test suite'
    ];
    if (taskType === 'security_audit' || lower.includes('auth')) {
      constraints.push('Enforce strict input sanitization, constant-time comparisons, and token expiration');
    }

    // 6. Formulate Explicit Assumptions (so users are not pestered with trivial questions)
    const assumptions: string[] = [
      'Implementation should follow existing project design conventions and TypeScript standards',
      'Production database schemas must use additive, versioned migrations only'
    ];
    if (!lower.includes('postgres') && !lower.includes('mysql')) {
      assumptions.push('Target persistence is the local SQLite WASM database');
    }

    // 7. Extract Potential Risks
    const risks: string[] = [];
    if (taskType === 'security_audit' || lower.includes('auth') || lower.includes('token')) {
      risks.push('Authentication regressions could compromise protected project endpoints.');
    }
    if (lower.includes('migration') || lower.includes('schema')) {
      risks.push('Schema changes must be additive to prevent irreversible data loss.');
    }
    if (risks.length === 0) {
      risks.push('Potential regression in adjacent project features if not covered by tests.');
    }

    // 8. Synthesize Objective
    const objective = this.extractObjective(trimmed);

    return {
      objective,
      taskType,
      deliverables,
      constraints,
      assumptions,
      risks,
      clarificationNeeded: false,
      contextRequirements: contextSummary.slice(0, 5),
      retrievalProvenance
    };
  }

  // =========================================================================
  // 2. Task Decomposition & LLM Recommendation Synthesis
  // =========================================================================

  /**
   * Generates a proposed execution plan for a user prompt, decomposing the objective
   * into a valid Directed Acyclic Graph (DAG) of planned tasks with evidence-based recommendations.
   */
  public async generatePlan(
    projectId: string,
    prompt: string,
    preferences?: PlanningPreferences
  ): Promise<ExecutionPlanProposal> {
    const analysis = await this.analyzePrompt(projectId, prompt, preferences);

    // If clarification is required, return a draft plan without actionable tasks
    if (analysis.clarificationNeeded) {
      const planId = `plan-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      const now = new Date().toISOString();

      return {
        id: planId,
        projectId,
        title: analysis.objective,
        prompt,
        analysis,
        tasks: [],
        validation: {
          isValid: false,
          errors: [analysis.clarificationQuestion || 'Clarification required before plan can be generated.'],
          warnings: ['Plan requires user input to resolve ambiguous or conflicting requirements.'],
          hasCycles: false,
          missingDependencies: [],
          invalidAssignments: [],
          permissionViolations: []
        },
        status: 'draft',
        version: 1,
        createdAt: now,
        updatedAt: now
      };
    }

    // Decompose into structured task proposals
    const tasks = await this.decomposeTasks(projectId, prompt, analysis, preferences);

    // Track task ID allocation history
    analysis.allTaskIdsEverCreated = tasks.map(t => t.id);
    analysis.deletedTaskIds = [];

    // Validate the plan DAG and assignments
    const validation = this.validatePlan(tasks);

    const planId = `plan-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const now = new Date().toISOString();
    const status: ExecutionPlanStatus = validation.isValid ? 'validated' : 'draft';

    return {
      id: planId,
      projectId,
      title: analysis.objective,
      prompt,
      analysis,
      tasks,
      validation,
      status,
      version: 1,
      createdAt: now,
      updatedAt: now
    };
  }

  /**
   * Converts prompt analysis into a cohesive DAG of planned tasks.
   * Simple requests produce single tasks; multi-domain requests produce structured DAG subtasks.
   */
  private async decomposeTasks(
    projectId: string,
    prompt: string,
    analysis: PromptAnalysisResult,
    preferences?: PlanningPreferences
  ): Promise<PlannedTaskProposal[]> {
    const lower = prompt.toLowerCase();
    const tasks: PlannedTaskProposal[] = [];

    // Detect if this is a simple, focused single-step task
    const isSimple = (
      prompt.length < 80 &&
      !lower.includes(' and ') &&
      !lower.includes(' then ') &&
      !lower.includes('plus') &&
      !lower.includes('with tests') &&
      !lower.includes('documentation')
    );

    if (isSimple) {
      // 1. Single-task plan for simple requests
      const taskId = `task-1`;
      const recommendation = await this.adaptiveService.recommendRouting({
        projectId,
        taskTitle: analysis.objective,
        taskDescription: prompt,
        preferredProvider: preferences?.preferredProvider
      });

      const providerPreset = this.resolveModelPreset(recommendation.recommendedProvider);

      const permissionLevel: PermissionLevel = (
        recommendation.recommendedAgentRole === 'security_auditor' ||
        recommendation.recommendedAgentRole === 'code_reviewer' ||
        recommendation.recommendedAgentRole === 'review' ||
        recommendation.recommendedAgentRole === 'research'
      ) ? 1 : 2;

      tasks.push({
        id: taskId,
        title: analysis.objective,
        description: prompt,
        expectedOutput: analysis.deliverables[0] || 'Verified solution deliverable',
        acceptanceCriteria: [
          'Solution meets requirements specified in prompt',
          'Passes all type and build checks'
        ],
        dependencies: [],
        requiredCapabilities: permissionLevel === 1 ? ['read_context', 'code_inspection'] : ['workspace_write', 'code_inspection'],
        suggestedAgentRole: recommendation.recommendedAgentRole,
        recommendedProvider: recommendation.recommendedProvider,
        recommendedModel: providerPreset.modelName,
        modelSelectionMode: providerPreset.selectionMode,
        isModelVerified: providerPreset.isVerified,
        modelNotes: providerPreset.notes,
        contextRequirements: analysis.contextRequirements,
        riskLevel: analysis.taskType === 'security_audit' ? 'high' : 'low',
        permissionLevel,
        executionMode: 'sequential',
        reviewerRequired: recommendation.requiresIndependentReviewer || false,
        estimatedTokens: 1200
      });

      return tasks;
    }

    // 2. Multi-step decomposition for complex workflows
    // Step 1: Implementation or Core Engineering Task
    const t1Id = `task-1`;
    const t1Rec = await this.adaptiveService.recommendRouting({
      projectId,
      taskTitle: `Implement: ${analysis.objective}`,
      taskDescription: prompt,
      taskCategory: 'coding',
      preferredProvider: preferences?.preferredProvider
    });
    const t1Model = this.resolveModelPreset(t1Rec.recommendedProvider);

    tasks.push({
      id: t1Id,
      title: `Core Implementation: ${analysis.objective}`,
      description: `Implement the foundational code changes and components required for: ${analysis.objective}`,
      expectedOutput: 'Clean, working implementation matching architecture specifications',
      acceptanceCriteria: [
        'All required interfaces, types, and logic implemented',
        'Zero syntax or TypeScript compilation errors'
      ],
      dependencies: [],
      requiredCapabilities: ['workspace_write', 'code_inspection'],
      suggestedAgentRole: 'coding',
      recommendedProvider: t1Rec.recommendedProvider,
      recommendedModel: t1Model.modelName,
      modelSelectionMode: t1Model.selectionMode,
      isModelVerified: t1Model.isVerified,
      modelNotes: t1Model.notes,
      contextRequirements: analysis.contextRequirements,
      riskLevel: analysis.taskType === 'security_audit' ? 'high' : 'medium',
      permissionLevel: 2,
      executionMode: 'sequential',
      reviewerRequired: false,
      estimatedTokens: 2000
    });

    // Step 2: Verification / Testing (depends on Step 1)
    const t2Id = `task-2`;
    const t2Rec = await this.adaptiveService.recommendRouting({
      projectId,
      taskTitle: `Test Suite: ${analysis.objective}`,
      taskCategory: 'testing',
      preferredProvider: preferences?.preferredProvider
    });
    const t2Model = this.resolveModelPreset(t2Rec.recommendedProvider);

    tasks.push({
      id: t2Id,
      title: `Automated Verification Suite: ${analysis.objective}`,
      description: `Author automated Vitest unit and integration tests to verify core implementation and edge cases.`,
      expectedOutput: 'Passing automated test suite in tests/ directory',
      acceptanceCriteria: [
        '100% of authored tests pass cleanly',
        'Verifies both success path and boundary error handling'
      ],
      dependencies: [t1Id],
      requiredCapabilities: ['code_inspection', 'sandboxed_test_run'],
      suggestedAgentRole: 'testing',
      recommendedProvider: t2Rec.recommendedProvider,
      recommendedModel: t2Model.modelName,
      modelSelectionMode: t2Model.selectionMode,
      isModelVerified: t2Model.isVerified,
      modelNotes: t2Model.notes,
      riskLevel: 'medium',
      permissionLevel: 2,
      executionMode: 'sequential',
      reviewerRequired: false,
      estimatedTokens: 1500
    });

    // Step 3: Security & Code Review or Documentation (if applicable)
    const needsSecurity = analysis.taskType === 'security_audit' || lower.includes('auth') || preferences?.mandateReviewer;
    if (needsSecurity) {
      const t3Id = `task-3`;
      const t3Rec = await this.adaptiveService.recommendRouting({
        projectId,
        taskTitle: `Security Audit & Critique: ${analysis.objective}`,
        taskCategory: 'security',
        preferredProvider: preferences?.preferredProvider
      });
      const t3Model = this.resolveModelPreset(t3Rec.recommendedProvider);

      tasks.push({
        id: t3Id,
        title: `Independent Security Audit: ${analysis.objective}`,
        description: `Review proposed code changes for privilege escalation, input sanitization, and architectural compliance.`,
        expectedOutput: 'Structured security audit findings report',
        acceptanceCriteria: [
          'No unaddressed high or critical vulnerabilities',
          'Verification of sensitive credentials and sanitization boundaries'
        ],
        dependencies: [t1Id], // Can run in parallel with tests!
        requiredCapabilities: ['code_inspection', 'read_context'],
        suggestedAgentRole: 'security_auditor',
        recommendedProvider: t3Rec.recommendedProvider,
        recommendedModel: t3Model.modelName,
        modelSelectionMode: t3Model.selectionMode,
        isModelVerified: t3Model.isVerified,
        modelNotes: t3Model.notes,
        riskLevel: 'high',
        permissionLevel: 1, // Read-only
        executionMode: 'parallel',
        reviewerRequired: true,
        estimatedTokens: 1200
      });
    }

    if (preferences?.mandateReviewer) {
      for (const t of tasks) {
        t.reviewerRequired = true;
      }
    }

    if (preferences?.maxTasks && preferences.maxTasks > 0 && tasks.length > preferences.maxTasks) {
      const sliced = tasks.slice(0, preferences.maxTasks);
      const slicedIds = new Set(sliced.map(t => t.id));
      for (const t of sliced) {
        t.dependencies = (t.dependencies || []).filter(dep => slicedIds.has(dep));
      }
      return sliced;
    }

    return tasks;
  }

  // =========================================================================
  // 3. Plan Validation Engine
  // =========================================================================

  /**
   * Validates a collection of proposed tasks for structural and operational feasibility:
   * - No duplicate task IDs.
   * - No missing dependencies.
   * - No self-dependencies.
   * - No cyclic dependencies (Directed Acyclic Graph invariant).
   * - Valid agent roles and supported provider IDs.
   * - Permission level compatibility.
   */
  public validatePlan(
    tasks: PlannedTaskProposal[],
    options?: { analysis?: PromptAnalysisResult }
  ): PlanValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const missingDependencies: string[] = [];
    const invalidAssignments: string[] = [];
    const permissionViolations: string[] = [];

    if (options?.analysis?.clarificationNeeded) {
      errors.push('Plan requires unresolved clarification before execution or approval.');
    }

    if (!tasks || tasks.length === 0) {
      return {
        isValid: false,
        errors: ['Plan contains zero tasks to execute.'],
        warnings: [],
        hasCycles: false,
        missingDependencies: [],
        invalidAssignments: [],
        permissionViolations: []
      };
    }

    const taskIds = new Set<string>();
    const graph = new Map<string, string[]>();

    // 1. Check duplicate IDs and populate graph
    for (const t of tasks) {
      if (!t.id || !t.id.trim()) {
        errors.push('A task proposal is missing a valid task ID.');
      } else if (taskIds.has(t.id)) {
        errors.push(`Duplicate task ID "${t.id}" detected in plan.`);
      } else {
        taskIds.add(t.id);
      }

      if (!t.title || !t.title.trim()) {
        errors.push(`Task "${t.id}" is missing a title.`);
      }
      if (!t.description || !t.description.trim()) {
        errors.push(`Task "${t.id}" is missing a valid description.`);
      }

      if (!t.acceptanceCriteria || t.acceptanceCriteria.length === 0) {
        errors.push(`Task "${t.id}" must define at least one acceptance criterion.`);
      }

      // Check self-dependency
      if (t.dependencies && t.dependencies.includes(t.id)) {
        errors.push(`Task "${t.id}" cannot depend on itself.`);
      }

      // Check valid agent role
      if (!VALID_AGENT_ROLES.includes(t.suggestedAgentRole)) {
        errors.push(`Task "${t.id}" has invalid agent role "${t.suggestedAgentRole}".`);
        invalidAssignments.push(`Invalid role "${t.suggestedAgentRole}" on task "${t.id}"`);
      }

      // Check valid provider
      if (!PROVIDERS[t.recommendedProvider]) {
        errors.push(`Task "${t.id}" has unsupported provider "${t.recommendedProvider}".`);
        invalidAssignments.push(`Unsupported provider "${t.recommendedProvider}" on task "${t.id}"`);
      }

      // Check permission level
      if (t.permissionLevel === 4) {
        errors.push(`Task "${t.id}" requests Level 4 permission, which is permanently locked out for agents.`);
        permissionViolations.push(`Level 4 lockout violation on task "${t.id}"`);
      } else if (![1, 2, 3].includes(t.permissionLevel)) {
        errors.push(`Task "${t.id}" has invalid permission level ${t.permissionLevel}.`);
        permissionViolations.push(`Invalid permission level ${t.permissionLevel} on task "${t.id}"`);
      }

      // Reviewer and read-only role permissions
      const isReadOnlyRole = (
        t.suggestedAgentRole === 'security_auditor' ||
        t.suggestedAgentRole === 'code_reviewer' ||
        t.suggestedAgentRole === 'review' ||
        t.suggestedAgentRole === 'research'
      );
      if (isReadOnlyRole && t.permissionLevel > 1) {
        errors.push(`Task "${t.id}" with role "${t.suggestedAgentRole}" must have read-only permission level 1, but requested level ${t.permissionLevel}.`);
        permissionViolations.push(`Role "${t.suggestedAgentRole}" on task "${t.id}" requires read-only permission level 1.`);
      }

      // Check model selection mode
      if (t.modelSelectionMode && !['manual_web_ui', 'in_app_automated', 'unverified_default'].includes(t.modelSelectionMode)) {
        errors.push(`Task "${t.id}" has invalid model selection mode "${t.modelSelectionMode}".`);
      }

      // Check execution mode
      if (t.executionMode && !['sequential', 'parallel'].includes(t.executionMode)) {
        errors.push(`Task "${t.id}" has invalid execution mode "${t.executionMode}".`);
      }

      graph.set(t.id, t.dependencies || []);
    }

    // 2. Check missing dependencies
    for (const t of tasks) {
      for (const depId of (t.dependencies || [])) {
        if (!taskIds.has(depId)) {
          errors.push(`Task "${t.id}" depends on non-existent task "${depId}".`);
          missingDependencies.push(depId);
        }
      }
    }

    // 3. Cycle Detection (DFS)
    const { hasCycles, cycleNodes } = this.detectCycles(graph);
    if (hasCycles) {
      errors.push(`Cyclic dependency detected among tasks: [${cycleNodes.join(' -> ')}]`);
    }

    const isValid = errors.length === 0;

    return {
      isValid,
      errors,
      warnings,
      hasCycles,
      cycleNodes: hasCycles ? cycleNodes : undefined,
      missingDependencies,
      invalidAssignments,
      permissionViolations
    };
  }

  /**
   * Performs DFS cycle detection across the dependency graph.
   */
  private detectCycles(graph: Map<string, string[]>): { hasCycles: boolean; cycleNodes: string[] } {
    const visited = new Set<string>();
    const recStack = new Set<string>();
    const path: string[] = [];

    const dfs = (nodeId: string): boolean => {
      visited.add(nodeId);
      recStack.add(nodeId);
      path.push(nodeId);

      const neighbors = graph.get(nodeId) || [];
      for (const neighbor of neighbors) {
        if (!visited.has(neighbor)) {
          if (dfs(neighbor)) return true;
        } else if (recStack.has(neighbor)) {
          path.push(neighbor);
          return true; // Cycle found
        }
      }

      recStack.delete(nodeId);
      path.pop();
      return false;
    };

    for (const nodeId of graph.keys()) {
      if (!visited.has(nodeId)) {
        if (dfs(nodeId)) {
          return { hasCycles: true, cycleNodes: path };
        }
      }
    }

    return { hasCycles: false, cycleNodes: [] };
  }

  // =========================================================================
  // 4. Persistence Boundary (Drafts Only in Stage B)
  // =========================================================================

  /**
   * Persists a draft plan to SQLite table `execution_plans`.
   * Does NOT approve the plan or dispatch workflows in Stage B.
   */
  public async savePlanDraft(plan: ExecutionPlanProposal): Promise<ExecutionPlanProposal> {
    await this.db.initialize();

    const now = new Date().toISOString();
    const existing = await this.db.query<{ id: string; status: string; version: number }>(
      'SELECT id, status, version FROM execution_plans WHERE id = $1;',
      [plan.id]
    );

    await this.db.withTransaction(async (client) => {
      const runner = client || this.db;

      if (existing.rows.length === 0) {
        // Insert new draft plan
        await runner.query(`
          INSERT INTO execution_plans (
            id, project_id, title, prompt, analysis_json, tasks_json, validation_json,
            status, version, approved_version, workflow_run_id, created_at, updated_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13);
        `, [
          plan.id,
          plan.projectId,
          plan.title,
          plan.prompt,
          JSON.stringify(plan.analysis),
          JSON.stringify(plan.tasks),
          JSON.stringify(plan.validation),
          plan.status,
          plan.version,
          plan.approvedVersion || null,
          plan.workflowRunId || null,
          plan.createdAt || now,
          now
        ]);
      } else {
        throw new Error(`Cannot save plan "${plan.id}": plan already exists in database. Persisted plans cannot be modified via savePlanDraft. Use updatePlanDraft with explicit task operations.`);
      }
    });

    return plan;
  }

  /**
   * Lists all execution plans for a project ordered by most recently updated.
   */
  public async listPlans(projectId: string): Promise<ExecutionPlanProposal[]> {
    await this.db.initialize();
    const res = await this.db.query<any>(
      'SELECT * FROM execution_plans WHERE project_id = $1 ORDER BY updated_at DESC;',
      [projectId]
    );
    return res.rows.map(r => this.mapRowToPlan(r));
  }

  /**
   * Retrieves an execution plan proposal by ID.
   */
  public async getPlan(planId: string, projectId?: string): Promise<ExecutionPlanProposal | null> {
    await this.db.initialize();
    let sql = 'SELECT * FROM execution_plans WHERE id = $1';
    const params: any[] = [planId];
    if (projectId) {
      sql += ' AND project_id = $2';
      params.push(projectId);
    }
    const res = await this.db.query<any>(sql, params);
    if (res.rows.length === 0) return null;

    return this.mapRowToPlan(res.rows[0]);
  }

  /**
   * Validates a persisted plan against stored schema, dependencies, and role/permission rules.
   * Enforces project boundary and expected version checks.
   */
  public async validatePersistedPlan(
    planId: string,
    projectId: string,
    expectedVersion: number
  ): Promise<PlanValidationResult> {
    await this.db.initialize();

    const existing = await this.db.query<any>(
      'SELECT * FROM execution_plans WHERE id = $1;',
      [planId]
    );

    if (existing.rows.length === 0) {
      throw new Error(`Plan "${planId}" not found.`);
    }

    const row = existing.rows[0];

    if (row.project_id !== projectId) {
      throw new Error(`Plan "${planId}" does not belong to project "${projectId}". Access denied.`);
    }

    if (row.version !== expectedVersion) {
      throw new Error(`Plan version conflict: expected version ${expectedVersion}, but stored version is ${row.version}. Refresh and retry.`);
    }

    const analysis: PromptAnalysisResult = JSON.parse(row.analysis_json || '{}');
    const tasks: PlannedTaskProposal[] = JSON.parse(row.tasks_json || '[]');

    return this.validatePlan(tasks, { analysis });
  }

  /**
   * Updates an existing editable draft plan with optimistic concurrency control.
   * Rejects modifications if the plan is already approved, if the version does not match,
   * or if the updated tasks violate validation constraints.
   */
  public async updatePlanDraft(
    planId: string,
    projectId: string,
    changes: EditablePlanChanges,
    expectedVersion: number
  ): Promise<ExecutionPlanProposal> {
    await this.db.initialize();

    if (expectedVersion === undefined || typeof expectedVersion !== 'number') {
      throw new Error('expectedVersion is required for updating plan draft.');
    }

    const existing = await this.db.query<any>(
      'SELECT * FROM execution_plans WHERE id = $1;',
      [planId]
    );

    if (existing.rows.length === 0) {
      throw new Error(`Plan "${planId}" not found.`);
    }

    const row = existing.rows[0];

    // 0. Enforce legacy 'tasks' rejection
    if ((changes as any).tasks !== undefined) {
      if (changes.taskOperations !== undefined) {
        throw new Error("Request cannot contain both legacy 'tasks' and 'taskOperations'. The legacy 'tasks' field is prohibited.");
      }
      throw new Error("Legacy 'tasks' array mutation is prohibited. Persisted task mutations must use explicit taskOperations.");
    }

    // 0b. Enforce service-owned identity metadata cannot be overwritten by client payloads
    if (changes.analysis) {
      if ('allTaskIdsEverCreated' in changes.analysis || 'deletedTaskIds' in changes.analysis) {
        throw new Error('allTaskIdsEverCreated and deletedTaskIds are service-owned metadata and cannot be overwritten by client payloads.');
      }
    }

    // 1. Verify project isolation
    if (row.project_id !== projectId) {
      throw new Error(`Plan "${planId}" does not belong to project "${projectId}". Access denied.`);
    }

    // 2. Reject editing an approved plan directly
    if (row.status === 'approved') {
      throw new Error(`Cannot modify plan "${planId}" because it is already approved. Approved plans cannot be directly updated in-place.`);
    }

    // 3. Optimistic concurrency control
    if (row.version !== expectedVersion) {
      throw new Error(`Plan version conflict: expected version ${expectedVersion}, but stored version is ${row.version}. Refresh and retry.`);
    }

    // 4. Construct updated fields
    const newTitle = changes.title !== undefined ? changes.title.trim() : row.title;
    if (!newTitle) {
      throw new Error('Plan title cannot be empty.');
    }

    // Original user prompt is preserved for provenance (immutable)
    const newPrompt = row.prompt;
    const storedAnalysis: PromptAnalysisResult = JSON.parse(row.analysis_json || '{}');
    const sanitizedAnalysisChanges = changes.analysis ? { ...changes.analysis } : {};
    delete (sanitizedAnalysisChanges as any).allTaskIdsEverCreated;
    delete (sanitizedAnalysisChanges as any).deletedTaskIds;
    const newAnalysis: PromptAnalysisResult = { ...storedAnalysis, ...sanitizedAnalysisChanges };

    const storedTasks: PlannedTaskProposal[] = JSON.parse(row.tasks_json || '[]');
    let workingTasks = [...storedTasks];

    const historicalAllocated = new Set<string>(
      storedAnalysis.allTaskIdsEverCreated || storedTasks.map(t => t.id)
    );
    const historicalDeleted = new Set<string>(
      storedAnalysis.deletedTaskIds || []
    );

    interface AppliedOperationRecord {
      type: 'update' | 'add' | 'remove' | 'set_dependencies';
      taskId: string;
      title?: string;
      generatedId?: string;
      updatedFields?: string[];
      dependencies?: string[];
      suggestedAgentRole?: string;
      recommendedProvider?: string;
      recommendedModel?: string;
    }
    const appliedOperations: AppliedOperationRecord[] = [];

    if (changes.taskOperations !== undefined) {
      const valErr = validateTaskOperationsPayload(changes.taskOperations);
      if (valErr) {
        throw new Error(valErr.message);
      }

      for (let opIdx = 0; opIdx < changes.taskOperations.length; opIdx++) {
        const op = changes.taskOperations[opIdx];

        switch (op.type) {
          case 'update': {
            if (historicalDeleted.has(op.taskId)) {
              throw new Error(`Cannot update task "${op.taskId}": task was previously deleted and cannot be reused or updated.`);
            }
            const existingIdx = workingTasks.findIndex(t => t.id === op.taskId);
            if (existingIdx === -1) {
              throw new Error(`Cannot update task "${op.taskId}": task does not exist in plan.`);
            }

            const current = workingTasks[existingIdx];
            const updatedTask: PlannedTaskProposal = {
              ...current,
              ...op.changes,
              id: current.id // Guaranteed immutable ID
            };

            // Re-derive server model verification
            const preset = this.resolveModelPreset(updatedTask.recommendedProvider);
            const matchesPreset = updatedTask.recommendedModel === preset.modelName;
            updatedTask.isModelVerified = matchesPreset ? preset.isVerified : false;
            updatedTask.modelSelectionMode = matchesPreset ? preset.selectionMode : 'unverified_default';
            updatedTask.modelNotes = matchesPreset
              ? preset.notes
              : `Model "${updatedTask.recommendedModel || 'custom'}" on provider "${updatedTask.recommendedProvider}" is unverified. Automated execution disabled.`;

            workingTasks[existingIdx] = updatedTask;
            appliedOperations.push({
              type: 'update',
              taskId: op.taskId,
              updatedFields: Object.keys(op.changes)
            });
            break;
          }

          case 'add': {
            // Backend generates unique, monotonic ID skipping all historical allocated & deleted IDs
            let nextNum = 1;
            const allUsed = new Set<string>([
              ...historicalAllocated,
              ...historicalDeleted,
              ...workingTasks.map(t => t.id)
            ]);
            for (const id of allUsed) {
              const match = id.match(/^task-(\d+)$/);
              if (match) {
                const n = parseInt(match[1], 10);
                if (n >= nextNum) nextNum = n + 1;
              }
            }
            while (allUsed.has(`task-${nextNum}`)) {
              nextNum++;
            }
            const generatedId = `task-${nextNum}`;
            historicalAllocated.add(generatedId);

            const preset = this.resolveModelPreset(op.task.recommendedProvider);
            const matchesPreset = op.task.recommendedModel === preset.modelName;

            const newTask: PlannedTaskProposal = {
              ...op.task,
              id: generatedId,
              isModelVerified: matchesPreset ? preset.isVerified : false,
              modelSelectionMode: matchesPreset ? preset.selectionMode : 'unverified_default',
              modelNotes: matchesPreset
                ? preset.notes
                : `Model "${op.task.recommendedModel || 'custom'}" on provider "${op.task.recommendedProvider}" is unverified. Automated execution disabled.`
            };

            workingTasks.push(newTask);
            appliedOperations.push({
              type: 'add',
              taskId: generatedId,
              generatedId,
              title: newTask.title,
              suggestedAgentRole: newTask.suggestedAgentRole,
              recommendedProvider: newTask.recommendedProvider,
              recommendedModel: newTask.recommendedModel
            });
            break;
          }

          case 'remove': {
            if (historicalDeleted.has(op.taskId)) {
              throw new Error(`Cannot remove task "${op.taskId}": task was previously deleted.`);
            }
            const existingIdx = workingTasks.findIndex(t => t.id === op.taskId);
            if (existingIdx === -1) {
              throw new Error(`Cannot remove task "${op.taskId}": task does not exist in plan.`);
            }

            historicalDeleted.add(op.taskId);
            workingTasks.splice(existingIdx, 1);
            appliedOperations.push({
              type: 'remove',
              taskId: op.taskId
            });
            break;
          }

          case 'set_dependencies': {
            if (historicalDeleted.has(op.taskId)) {
              throw new Error(`Cannot set dependencies for task "${op.taskId}": task was previously deleted.`);
            }
            const existingIdx = workingTasks.findIndex(t => t.id === op.taskId);
            if (existingIdx === -1) {
              throw new Error(`Cannot set dependencies for task "${op.taskId}": task does not exist in plan.`);
            }
            workingTasks[existingIdx] = {
              ...workingTasks[existingIdx],
              dependencies: op.dependencies
            };
            appliedOperations.push({
              type: 'set_dependencies',
              taskId: op.taskId,
              dependencies: op.dependencies
            });
            break;
          }

          default:
            throw new Error(`Unsupported task operation type "${(op as any).type}".`);
        }
      }
    }

    const newTasks = workingTasks;
    newAnalysis.allTaskIdsEverCreated = Array.from(historicalAllocated);
    newAnalysis.deletedTaskIds = Array.from(historicalDeleted);

    // 5. Validate all changes before persistence
    const validation = this.validatePlan(newTasks, { analysis: newAnalysis });
    if (!validation.isValid) {
      if (this.eventService) {
        await this.eventService.recordEvent({
          projectId,
          eventType: 'plan_validation_failed',
          summary: `Plan draft update validation failed: ${validation.errors.join('; ')}`,
          actorType: 'system',
          source: 'prompt_planner',
          details: { planId, version: row.version, errors: validation.errors }
        }).catch(() => {});
      }
      throw new Error(`Plan update validation failed: ${validation.errors.join('; ')}`);
    }

    // 6. Increment version on update
    const nextVersion = row.version + 1;
    const nextStatus: ExecutionPlanStatus = validation.isValid ? 'validated' : 'draft';
    const now = new Date().toISOString();

    let updatedRow: any;
    await this.db.withTransaction(async (client) => {
      const runner = client || this.db;

      const updateRes = await runner.query(`
        UPDATE execution_plans
        SET title = $1, prompt = $2, analysis_json = $3, tasks_json = $4, validation_json = $5,
            status = $6, version = $7, updated_at = $8
        WHERE id = $9 AND version = $10
        RETURNING *;
      `, [
        newTitle,
        newPrompt,
        JSON.stringify(newAnalysis),
        JSON.stringify(newTasks),
        JSON.stringify(validation),
        nextStatus,
        nextVersion,
        now,
        planId,
        row.version
      ]);

      if (updateRes.rows.length !== 1) {
        throw new Error(`Plan version conflict: concurrent modification detected during update of plan "${planId}".`);
      }
      updatedRow = updateRes.rows[0];

      // 7. Granular and summary audit events
      if (this.eventService) {
        for (const op of appliedOperations) {
          if (op.type === 'add') {
            await this.eventService.recordEvent({
              projectId,
              eventType: 'plan_task_added',
              summary: `Task "${op.generatedId}" ("${op.title}") added to plan draft (v${nextVersion})`,
              actorType: 'user',
              source: 'prompt_planner',
              details: {
                planId,
                taskId: op.generatedId,
                operationType: 'add',
                resultingVersion: nextVersion,
                title: op.title,
                suggestedAgentRole: op.suggestedAgentRole,
                recommendedProvider: op.recommendedProvider,
                recommendedModel: op.recommendedModel
              }
            }, runner);
          } else if (op.type === 'update') {
            await this.eventService.recordEvent({
              projectId,
              eventType: 'plan_task_updated',
              summary: `Task "${op.taskId}" updated in plan draft (v${nextVersion})`,
              actorType: 'user',
              source: 'prompt_planner',
              details: {
                planId,
                taskId: op.taskId,
                operationType: 'update',
                resultingVersion: nextVersion,
                updatedFields: op.updatedFields
              }
            }, runner);
          } else if (op.type === 'remove') {
            await this.eventService.recordEvent({
              projectId,
              eventType: 'plan_task_removed',
              summary: `Task "${op.taskId}" removed from plan draft (v${nextVersion})`,
              actorType: 'user',
              source: 'prompt_planner',
              details: {
                planId,
                taskId: op.taskId,
                operationType: 'remove',
                resultingVersion: nextVersion
              }
            }, runner);
          } else if (op.type === 'set_dependencies') {
            await this.eventService.recordEvent({
              projectId,
              eventType: 'plan_task_dependencies_changed',
              summary: `Dependencies changed for task "${op.taskId}" in plan draft (v${nextVersion})`,
              actorType: 'user',
              source: 'prompt_planner',
              details: {
                planId,
                taskId: op.taskId,
                operationType: 'set_dependencies',
                resultingVersion: nextVersion,
                dependencies: op.dependencies
              }
            }, runner);
          }
        }

        await this.eventService.recordEvent({
          projectId,
          eventType: 'plan_draft_updated',
          summary: `Execution plan "${newTitle}" updated to version ${nextVersion}`,
          actorType: 'user',
          source: 'prompt_planner',
          details: {
            planId,
            previousVersion: row.version,
            newVersion: nextVersion,
            changeSummary: changes.changeSummary || 'Plan draft updated',
            taskCount: newTasks.length,
            operationsApplied: appliedOperations.length
          }
        }, runner);
      }
    });

    return this.mapRowToPlan(updatedRow);
  }

  /**
   * Creates a new editable draft revision from a previously approved plan.
   * Leaves previous approved snapshots intact.
   */
  public async createRevisionDraft(
    planId: string,
    projectId: string,
    expectedVersion: number
  ): Promise<ExecutionPlanProposal> {
    await this.db.initialize();

    if (expectedVersion === undefined || typeof expectedVersion !== 'number') {
      throw new Error('expectedVersion is required for creating revision draft.');
    }

    const existing = await this.db.query<any>(
      'SELECT * FROM execution_plans WHERE id = $1;',
      [planId]
    );

    if (existing.rows.length === 0) {
      throw new Error(`Plan "${planId}" not found.`);
    }

    const row = existing.rows[0];
    if (row.project_id !== projectId) {
      throw new Error(`Plan "${planId}" does not belong to project "${projectId}". Access denied.`);
    }

    if (row.status !== 'approved') {
      throw new Error(`Cannot create revision of plan "${planId}" because it is in "${row.status}" status (expected "approved").`);
    }

    if (row.version !== expectedVersion) {
      throw new Error(`Plan version conflict: expected version ${expectedVersion}, but stored version is ${row.version}.`);
    }

    const nextVersion = row.version + 1;
    const now = new Date().toISOString();

    let updatedRow: any;
    await this.db.withTransaction(async (client) => {
      const runner = client || this.db;

      const res = await runner.query(`
        UPDATE execution_plans
        SET status = 'draft', version = $1, approved_by = NULL, approved_at = NULL, updated_at = $2
        WHERE id = $3 AND version = $4
        RETURNING *;
      `, [nextVersion, now, planId, row.version]);

      if (res.rows.length !== 1) {
        throw new Error(`Concurrent modification detected when creating revision of plan "${planId}".`);
      }
      updatedRow = res.rows[0];

      if (this.eventService) {
        await this.eventService.recordEvent({
          projectId,
          eventType: 'plan_draft_revised',
          summary: `Created new editable draft revision (v${nextVersion}) from approved plan "${row.title}"`,
          actorType: 'user',
          source: 'prompt_planner',
          details: {
            planId,
            previousApprovedVersion: row.approved_version || row.version,
            newDraftVersion: nextVersion
          }
        }, runner);
      }
    });

    return this.mapRowToPlan(updatedRow);
  }

  /**
   * Explicitly approves a specific version of an execution plan.
   * Atomically marks the plan approved and creates an immutable snapshot in execution_plan_snapshots.
   * Revalidates the plan before approval and rejects plans requiring clarification.
   */
  public async approvePlan(
    planId: string,
    projectId: string,
    expectedVersion: number,
    approvedBy: string,
    changeSummary?: string
  ): Promise<ExecutionPlanSnapshot> {
    await this.db.initialize();

    if (!approvedBy || !approvedBy.trim()) {
      throw new Error('Approval attribution (approvedBy) is required to approve a plan.');
    }

    const existing = await this.db.query<any>(
      'SELECT * FROM execution_plans WHERE id = $1;',
      [planId]
    );

    if (existing.rows.length === 0) {
      throw new Error(`Plan "${planId}" not found.`);
    }

    const row = existing.rows[0];

    // 1. Verify project isolation
    if (row.project_id !== projectId) {
      throw new Error(`Plan "${planId}" does not belong to project "${projectId}". Access denied.`);
    }

    // 2. Concurrency / version check
    if (row.version !== expectedVersion) {
      throw new Error(`Plan version conflict: expected version ${expectedVersion}, but current stored version is ${row.version}.`);
    }

    // 3. Idempotency: Return existing snapshot if already approved at this version
    const existingSnapshot = await this.db.query<any>(
      'SELECT * FROM execution_plan_snapshots WHERE plan_id = $1 AND version = $2;',
      [planId, expectedVersion]
    );
    if (existingSnapshot.rows.length > 0) {
      const snapRow = existingSnapshot.rows[0];
      return {
        id: snapRow.id,
        projectId: snapRow.project_id,
        planId: snapRow.plan_id,
        version: snapRow.version,
        snapshotData: JSON.parse(snapRow.snapshot_data),
        approvedBy: snapRow.approved_by,
        approvedAt: snapRow.approved_at,
        changeSummary: snapRow.change_summary || undefined,
        createdAt: snapRow.created_at
      };
    }

    const analysis: PromptAnalysisResult = JSON.parse(row.analysis_json || '{}');
    const tasks: PlannedTaskProposal[] = JSON.parse(row.tasks_json || '[]');

    // 4. Reject plans requiring clarification
    if (analysis.clarificationNeeded) {
      throw new Error(`Cannot approve plan "${planId}": unresolved clarification is required: ${analysis.clarificationQuestion || 'ambiguous requirements'}`);
    }

    // 5. Revalidate entire plan
    const validation = this.validatePlan(tasks, { analysis });
    if (!validation.isValid) {
      if (this.eventService) {
        await this.eventService.recordEvent({
          projectId,
          eventType: 'plan_validation_failed',
          summary: `Plan approval validation failed: ${validation.errors.join('; ')}`,
          actorType: 'system',
          source: 'prompt_planner',
          details: { planId, version: row.version, errors: validation.errors }
        }).catch(() => {});
      }
      throw new Error(`Cannot approve plan "${planId}": plan validation failed with errors: ${validation.errors.join('; ')}`);
    }

    const now = new Date().toISOString();
    const snapshotId = `snap_${crypto.randomUUID()}`;

    const snapshotData: ExecutionPlanProposal = {
      id: planId,
      projectId,
      title: row.title,
      prompt: row.prompt,
      analysis,
      tasks,
      validation,
      status: 'approved',
      version: expectedVersion,
      approvedVersion: expectedVersion,
      approvedBy,
      approvedAt: now,
      createdAt: row.created_at,
      updatedAt: now
    };

    await this.db.withTransaction(async (client) => {
      const runner = client || this.db;

      // Update plan status and approval metadata
      const updateRes = await runner.query(`
        UPDATE execution_plans
        SET status = 'approved',
            approved_version = $1,
            approved_by = $2,
            approved_at = $3,
            updated_at = $3
        WHERE id = $4 AND version = $5
        RETURNING *;
      `, [
        expectedVersion,
        approvedBy,
        now,
        planId,
        expectedVersion
      ]);

      if (updateRes.rows.length !== 1) {
        throw new Error(`Plan approval failed: concurrent modification detected on plan "${planId}".`);
      }

      // Persist immutable snapshot
      await runner.query(`
        INSERT INTO execution_plan_snapshots (
          id, project_id, plan_id, version, snapshot_data, approved_by, approved_at, change_summary, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9);
      `, [
        snapshotId,
        projectId,
        planId,
        expectedVersion,
        JSON.stringify(snapshotData),
        approvedBy,
        now,
        changeSummary || null,
        now
      ]);

      // Record audit events
      if (this.eventService) {
        await this.eventService.recordEvent({
          projectId,
          eventType: 'plan_approved',
          summary: `Execution plan "${row.title}" (version ${expectedVersion}) approved by ${approvedBy}`,
          actorType: 'user',
          actorId: approvedBy,
          source: 'prompt_planner',
          details: {
            planId,
            version: expectedVersion,
            approvedBy,
            approvedAt: now,
            taskCount: tasks.length
          }
        }, runner);

        await this.eventService.recordEvent({
          projectId,
          eventType: 'plan_snapshot_created',
          summary: `Immutable snapshot created for plan "${planId}" version ${expectedVersion}`,
          actorType: 'system',
          source: 'prompt_planner',
          details: {
            snapshotId,
            planId,
            version: expectedVersion
          }
        }, runner);
      }
    });

    return {
      id: snapshotId,
      projectId,
      planId,
      version: expectedVersion,
      snapshotData,
      approvedBy,
      approvedAt: now,
      changeSummary: changeSummary || undefined,
      createdAt: now
    };
  }

  /**
   * Retrieves an approved immutable plan snapshot.
   * Supports (planId, version) or (planId, projectId, version).
   * Enforces project isolation when projectId is provided.
   */
  public async getPlanSnapshot(
    planId: string,
    projectIdOrVersion?: string | number,
    version?: number
  ): Promise<ExecutionPlanSnapshot | null> {
    await this.db.initialize();
    let projectId: string | undefined;
    let ver: number | undefined;

    if (typeof projectIdOrVersion === 'string') {
      projectId = projectIdOrVersion;
      ver = version;
    } else if (typeof projectIdOrVersion === 'number') {
      ver = projectIdOrVersion;
    }

    let sql = 'SELECT * FROM execution_plan_snapshots WHERE plan_id = $1';
    const params: any[] = [planId];

    if (projectId) {
      sql += ` AND project_id = $${params.length + 1}`;
      params.push(projectId);
    }

    if (ver !== undefined) {
      sql += ` AND version = $${params.length + 1}`;
      params.push(ver);
    } else {
      sql += ' ORDER BY version DESC LIMIT 1';
    }

    const res = await this.db.query<any>(sql, params);
    if (res.rows.length === 0) return null;
    const row = res.rows[0];
    return {
      id: row.id,
      projectId: row.project_id,
      planId: row.plan_id,
      version: row.version,
      snapshotData: JSON.parse(row.snapshot_data),
      approvedBy: row.approved_by,
      approvedAt: row.approved_at,
      changeSummary: row.change_summary || undefined,
      createdAt: row.created_at
    };
  }

  /**
   * Lists all historical immutable snapshots for a plan, sorted chronologically.
   * Enforces project isolation when projectId is provided.
   */
  public async listPlanSnapshots(planId: string, projectId?: string): Promise<ExecutionPlanSnapshot[]> {
    await this.db.initialize();
    let sql = 'SELECT * FROM execution_plan_snapshots WHERE plan_id = $1';
    const params: any[] = [planId];
    if (projectId) {
      sql += ' AND project_id = $2';
      params.push(projectId);
    }
    sql += ' ORDER BY version ASC;';

    const res = await this.db.query<any>(sql, params);

    return res.rows.map((row: any) => ({
      id: row.id,
      projectId: row.project_id,
      planId: row.plan_id,
      version: row.version,
      snapshotData: JSON.parse(row.snapshot_data),
      approvedBy: row.approved_by,
      approvedAt: row.approved_at,
      changeSummary: row.change_summary || undefined,
      createdAt: row.created_at
    }));
  }

  /**
   * Deletes an unapproved draft plan.
   * If approved snapshots exist, deletion is strictly blocked to protect historical audit records.
   */
  public async deletePlanDraft(planId: string, projectId?: string): Promise<boolean> {
    await this.db.initialize();

    const planRes = await this.db.query<any>(
      'SELECT project_id, status FROM execution_plans WHERE id = $1;',
      [planId]
    );
    if (planRes.rows.length === 0) return false;

    if (projectId && planRes.rows[0].project_id !== projectId) {
      throw new Error(`Plan "${planId}" does not belong to project "${projectId}". Deletion rejected.`);
    }

    const snapCheck = await this.db.query<any>(
      'SELECT COUNT(*) as count FROM execution_plan_snapshots WHERE plan_id = $1;',
      [planId]
    );
    const snapCount = parseInt(String(snapCheck.rows[0]?.count || '0'), 10);
    if (snapCount > 0) {
      throw new Error(`Cannot delete plan "${planId}": plan has ${snapCount} immutable approved snapshot(s). Historical audit records cannot be deleted.`);
    }

    const res = await this.db.query('DELETE FROM execution_plans WHERE id = $1 RETURNING id;', [planId]);
    return res.rows.length > 0;
  }

  private mapRowToPlan(row: any): ExecutionPlanProposal {
    return {
      id: row.id,
      projectId: row.project_id,
      title: row.title,
      prompt: row.prompt,
      analysis: JSON.parse(row.analysis_json || '{}'),
      tasks: JSON.parse(row.tasks_json || '[]'),
      validation: JSON.parse(row.validation_json || '{}'),
      status: row.status as ExecutionPlanStatus,
      version: row.version,
      approvedVersion: row.approved_version || undefined,
      workflowRunId: row.workflow_run_id || undefined,
      approvedBy: row.approved_by || undefined,
      approvedAt: row.approved_at || undefined,
      executionError: row.execution_error || undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  // =========================================================================
  // Helper Methods
  // =========================================================================

  public resolveModelPreset(providerId: ProviderId): VerifiedModelPreset {
    const preset = VERIFIED_PROVIDER_MODELS[providerId];
    if (preset) {
      return preset;
    }
    return {
      modelName: 'unverified_default',
      selectionMode: 'unverified_default',
      isVerified: false,
      notes: `Provider "${providerId}" has no verified automated model preset; manual configuration required.`
    };
  }

  private extractObjective(prompt: string): string {
    const firstSentence = prompt.split(/[.\n]/)[0].trim();
    if (firstSentence.length > 0 && firstSentence.length <= 100) {
      return firstSentence;
    }
    return prompt.slice(0, 80).trim() + '...';
  }
}
