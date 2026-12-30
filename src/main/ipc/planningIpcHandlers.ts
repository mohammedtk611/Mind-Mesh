import * as os from 'os';
import type { IpcMainInvokeEvent } from 'electron';
import { SqliteDatabase } from '../db/sqliteConnection';
import { PromptPlanningService, validateTaskOperationsPayload } from '../services/promptPlanningService';
import { ExecutionCompilationService } from '../services/executionCompilationService';
import {
  PlanningIpcResult,
  PlanningIpcErrorCode,
  PlanningPreferences,
  EditablePlanChanges,
  ExecutionPlanProposal,
  ExecutionPlanSnapshot,
  PlanValidationResult,
  PlanCompilationOptions,
  PlanCompilationResult,
  AgentRoleType,
  ProviderId
} from '../../shared/types';
import { PROVIDERS } from '../../shared/constants';

export type PlanningIpcListener<T = unknown> = (
  event: IpcMainInvokeEvent,
  ...args: unknown[]
) => Promise<PlanningIpcResult<T>>;

export interface IpcRegistrar {
  handle<T = unknown>(channel: string, listener: PlanningIpcListener<T>): void;
}

export const VALID_TASK_ROLES: AgentRoleType[] = [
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

export function validateTaskPayload(
  task: Record<string, unknown>,
  index: number
): { message: string; field: string } | null {
  const allowedTaskKeys = [
    'id',
    'title',
    'description',
    'expectedOutput',
    'acceptanceCriteria',
    'dependencies',
    'requiredCapabilities',
    'suggestedAgentRole',
    'recommendedProvider',
    'recommendedModel',
    'modelSelectionMode',
    'isModelVerified',
    'modelNotes',
    'contextRequirements',
    'riskLevel',
    'permissionLevel',
    'executionMode',
    'reviewerRequired',
    'suggestedReviewerRole',
    'estimatedTokens'
  ];

  for (const key of Object.keys(task)) {
    if (!allowedTaskKeys.includes(key)) {
      return {
        message: `Task at index ${index} contains unauthorized property "${key}".`,
        field: `tasks[${index}].${key}`
      };
    }
  }

  if (typeof task.id !== 'string' || !task.id.trim()) {
    return { message: `Task at index ${index} must have a valid string id.`, field: `tasks[${index}].id` };
  }
  if (typeof task.title !== 'string' || !task.title.trim()) {
    return { message: `Task "${task.id}" must have a non-empty title.`, field: `tasks[${index}].title` };
  }
  if (task.suggestedAgentRole && !VALID_TASK_ROLES.includes(task.suggestedAgentRole as AgentRoleType)) {
    return {
      message: `Task "${task.id}" has invalid agent role "${task.suggestedAgentRole}".`,
      field: `tasks[${index}].suggestedAgentRole`
    };
  }
  if (task.recommendedProvider && !PROVIDERS[task.recommendedProvider as ProviderId]) {
    return {
      message: `Task "${task.id}" has unsupported provider "${task.recommendedProvider}".`,
      field: `tasks[${index}].recommendedProvider`
    };
  }
  if (task.permissionLevel !== undefined) {
    if (task.permissionLevel === 4) {
      return {
        message: `Task "${task.id}" requests Level 4 permission, which is permanently locked out for agents.`,
        field: `tasks[${index}].permissionLevel`
      };
    }
    if (![1, 2, 3].includes(task.permissionLevel as number)) {
      return {
        message: `Task "${task.id}" has invalid permission level ${task.permissionLevel}.`,
        field: `tasks[${index}].permissionLevel`
      };
    }
    const isReadOnlyRole =
      task.suggestedAgentRole === 'security_auditor' ||
      task.suggestedAgentRole === 'code_reviewer' ||
      task.suggestedAgentRole === 'review' ||
      task.suggestedAgentRole === 'research';
    if (isReadOnlyRole && (task.permissionLevel as number) > 1) {
      return {
        message: `Task "${task.id}" with role "${task.suggestedAgentRole}" must have read-only permission level 1, but requested level ${task.permissionLevel}.`,
        field: `tasks[${index}].permissionLevel`
      };
    }
  }
  if (task.executionMode && !['sequential', 'parallel'].includes(task.executionMode as string)) {
    return {
      message: `Task "${task.id}" has invalid execution mode "${task.executionMode}".`,
      field: `tasks[${index}].executionMode`
    };
  }
  if (task.modelSelectionMode && !['manual_web_ui', 'in_app_automated', 'unverified_default'].includes(task.modelSelectionMode as string)) {
    return {
      message: `Task "${task.id}" has invalid model selection mode "${task.modelSelectionMode}".`,
      field: `tasks[${index}].modelSelectionMode`
    };
  }
  if (task.riskLevel && !['low', 'medium', 'high', 'critical'].includes(task.riskLevel as string)) {
    return {
      message: `Task "${task.id}" has invalid risk level "${task.riskLevel}".`,
      field: `tasks[${index}].riskLevel`
    };
  }

  return null;
}

export function mapPlanningServiceError<T>(err: unknown, currentVersion?: number): PlanningIpcResult<T> {
  const msg = err instanceof Error ? err.message : String(err);
  let code: PlanningIpcErrorCode = 'INTERNAL_ERROR';
  if (msg.includes('Snapshot') && msg.includes('not found')) {
    code = 'SNAPSHOT_NOT_FOUND';
  } else if (msg.includes('not found')) {
    code = 'PLAN_NOT_FOUND';
  } else if (msg.includes('Access denied') || msg.includes('does not belong')) {
    code = 'PROJECT_ACCESS_DENIED';
  } else if (msg.includes('version conflict') || msg.includes('concurrent modification')) {
    code = 'VERSION_CONFLICT';
  } else if (msg.includes('already approved')) {
    code = 'PLAN_ALREADY_APPROVED';
  } else if (msg.includes('must be in "approved" status') || msg.includes('must be approved')) {
    code = 'PLAN_NOT_APPROVED';
  } else if (msg.includes('validation failed') || msg.includes('validation constraints')) {
    code = 'VALIDATION_FAILED';
  } else if (msg.includes('clarification is required') || msg.includes('unresolved clarification')) {
    code = 'CLARIFICATION_REQUIRED';
  } else if (msg.includes('Duplicate task ID') || msg.includes('invalid') || msg.includes('prohibited') || msg.includes('circular dependency cycle') || msg.includes('depends on unknown task')) {
    code = 'INVALID_PAYLOAD';
  }
  return {
    ok: false,
    error: {
      code,
      message: msg,
      currentVersion
    }
  };
}

export async function verifyProjectExistsInDb(db: SqliteDatabase, projectId: string): Promise<boolean> {
  const res = await db.query<{ id: string }>('SELECT id FROM projects WHERE id = $1;', [projectId]);
  return res.rows.length > 0;
}

/**
 * Registers Planning and Execution Compilation IPC Handlers on the provided IPC registrar.
 */
export function registerPlanningIpcHandlers(
  ipc: IpcRegistrar,
  db: SqliteDatabase,
  planningService: PromptPlanningService,
  compilationService?: ExecutionCompilationService
): void {
  // 1. Generate & Persist Plan Draft
  ipc.handle(
    'planning:generatePlan',
    async (
      _event,
      projectId: unknown,
      prompt: unknown,
      preferences: unknown
    ): Promise<PlanningIpcResult<ExecutionPlanProposal>> => {
      try {
        if (typeof projectId !== 'string' || !projectId.trim()) {
          return {
            ok: false,
            error: { code: 'INVALID_PAYLOAD', message: 'projectId must be a non-empty string.', field: 'projectId' }
          };
        }
        if (typeof prompt !== 'string' || prompt.trim().length < 5) {
          return {
            ok: false,
            error: { code: 'INVALID_PAYLOAD', message: 'Prompt must be at least 5 characters long.', field: 'prompt' }
          };
        }
        if (prompt.length > 10000) {
          return {
            ok: false,
            error: { code: 'INVALID_PAYLOAD', message: 'Prompt exceeds maximum length of 10,000 characters.', field: 'prompt' }
          };
        }

        let prefs: PlanningPreferences | undefined;
        if (preferences !== undefined && preferences !== null) {
          if (typeof preferences !== 'object' || Array.isArray(preferences)) {
            return {
              ok: false,
              error: { code: 'INVALID_PAYLOAD', message: 'preferences must be an object.', field: 'preferences' }
            };
          }
          const prefObj = preferences as Record<string, unknown>;
          const allowedPrefKeys = ['preferredProvider', 'preferredExecutionMode', 'maxTasks', 'mandateReviewer'];
          for (const k of Object.keys(prefObj)) {
            if (!allowedPrefKeys.includes(k)) {
              return {
                ok: false,
                error: { code: 'INVALID_PAYLOAD', message: `Unknown preference key: "${k}"`, field: 'preferences' }
              };
            }
          }
          prefs = prefObj as PlanningPreferences;
        }

        const projectExists = await verifyProjectExistsInDb(db, projectId);
        if (!projectExists) {
          return {
            ok: false,
            error: { code: 'PROJECT_NOT_FOUND', message: `Project "${projectId}" not found.` }
          };
        }

        const proposal = await planningService.generatePlan(
          projectId,
          prompt.trim(),
          prefs
        );
        const savedPlan = await planningService.savePlanDraft(proposal);

        return { ok: true, data: savedPlan };
      } catch (err) {
        return mapPlanningServiceError(err);
      }
    }
  );

  // 2a. List Plans for Project
  ipc.handle(
    'planning:listPlans',
    async (
      _event,
      projectId: unknown
    ): Promise<PlanningIpcResult<ExecutionPlanProposal[]>> => {
      try {
        if (typeof projectId !== 'string' || !projectId.trim()) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'projectId must be a non-empty string.', field: 'projectId' } };
        }
        const plans = await planningService.listPlans(projectId.trim());
        return { ok: true, data: plans };
      } catch (err) {
        return mapPlanningServiceError(err);
      }
    }
  );

  // 2. Get Plan
  ipc.handle(
    'planning:getPlan',
    async (
      _event,
      planId: unknown,
      projectId: unknown
    ): Promise<PlanningIpcResult<ExecutionPlanProposal>> => {
      try {
        if (typeof planId !== 'string' || !planId.trim()) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'planId must be a non-empty string.', field: 'planId' } };
        }
        if (typeof projectId !== 'string' || !projectId.trim()) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'projectId must be a non-empty string.', field: 'projectId' } };
        }

        const plan = await planningService.getPlan(planId);
        if (!plan) {
          return { ok: false, error: { code: 'PLAN_NOT_FOUND', message: `Plan "${planId}" not found.` } };
        }
        if (plan.projectId !== projectId) {
          return {
            ok: false,
            error: {
              code: 'PROJECT_ACCESS_DENIED',
              message: `Plan "${planId}" does not belong to project "${projectId}". Access denied.`
            }
          };
        }

        return { ok: true, data: plan };
      } catch (err) {
        return mapPlanningServiceError(err);
      }
    }
  );

  // 3. Update Plan Draft
  ipc.handle(
    'planning:updatePlanDraft',
    async (
      _event,
      planId: unknown,
      projectId: unknown,
      changes: unknown,
      expectedVersion: unknown
    ): Promise<PlanningIpcResult<ExecutionPlanProposal>> => {
      try {
        if (typeof planId !== 'string' || !planId.trim()) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'planId must be a non-empty string.', field: 'planId' } };
        }
        if (typeof projectId !== 'string' || !projectId.trim()) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'projectId must be a non-empty string.', field: 'projectId' } };
        }
        if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 1) {
          return {
            ok: false,
            error: { code: 'INVALID_PAYLOAD', message: 'expectedVersion must be a positive integer.', field: 'expectedVersion' }
          };
        }

        if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'changes must be an object.', field: 'changes' } };
        }

        const rawChanges = changes as Record<string, unknown>;

        // 1. Strictly reject legacy 'tasks' property
        if ('tasks' in rawChanges) {
          if ('taskOperations' in rawChanges) {
            return {
              ok: false,
              error: {
                code: 'INVALID_PAYLOAD',
                message: "Request cannot contain both legacy 'tasks' and 'taskOperations'. The legacy 'tasks' field is prohibited.",
                field: 'tasks'
              }
            };
          }
          return {
            ok: false,
            error: {
              code: 'INVALID_PAYLOAD',
              message: "Legacy 'tasks' field is deprecated and prohibited. Persisted task mutations must use explicit 'taskOperations'.",
              field: 'tasks'
            }
          };
        }

        const allowedTopKeys = ['title', 'taskOperations', 'changeSummary', 'analysis'];
        for (const k of Object.keys(rawChanges)) {
          if (!allowedTopKeys.includes(k)) {
            return {
              ok: false,
              error: { code: 'INVALID_PAYLOAD', message: `Modification of field "${k}" is not permitted.`, field: k }
            };
          }
        }

        if (rawChanges.title !== undefined) {
          if (typeof rawChanges.title !== 'string' || !rawChanges.title.trim()) {
            return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'Plan title cannot be empty.', field: 'title' } };
          }
        }

        if (rawChanges.analysis !== undefined) {
          if (!rawChanges.analysis || typeof rawChanges.analysis !== 'object' || Array.isArray(rawChanges.analysis)) {
            return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'analysis must be an object.', field: 'analysis' } };
          }
          const rawAnalysis = rawChanges.analysis as Record<string, unknown>;
          if ('allTaskIdsEverCreated' in rawAnalysis || 'deletedTaskIds' in rawAnalysis) {
            return {
              ok: false,
              error: {
                code: 'INVALID_PAYLOAD',
                message: 'allTaskIdsEverCreated and deletedTaskIds are service-owned and cannot be modified by clients.',
                field: 'analysis'
              }
            };
          }
        }

        if (rawChanges.taskOperations !== undefined) {
          const err = validateTaskOperationsPayload(rawChanges.taskOperations);
          if (err) {
            return { ok: false, error: { code: 'INVALID_PAYLOAD', message: err.message, field: err.field } };
          }
        }

        const updated = await planningService.updatePlanDraft(
          planId,
          projectId,
          rawChanges as EditablePlanChanges,
          expectedVersion
        );

        return { ok: true, data: updated };
      } catch (err) {
        return mapPlanningServiceError(err, typeof expectedVersion === 'number' ? expectedVersion : undefined);
      }
    }
  );

  // 4. Create Revision Draft
  ipc.handle(
    'planning:createRevisionDraft',
    async (
      _event,
      planId: unknown,
      projectId: unknown,
      expectedVersion: unknown,
      changeSummary: unknown
    ): Promise<PlanningIpcResult<ExecutionPlanProposal>> => {
      try {
        if (typeof planId !== 'string' || !planId.trim()) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'planId must be a non-empty string.', field: 'planId' } };
        }
        if (typeof projectId !== 'string' || !projectId.trim()) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'projectId must be a non-empty string.', field: 'projectId' } };
        }
        if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 1) {
          return {
            ok: false,
            error: { code: 'INVALID_PAYLOAD', message: 'expectedVersion must be a positive integer.', field: 'expectedVersion' }
          };
        }
        if (changeSummary !== undefined && typeof changeSummary !== 'string') {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'changeSummary must be a string.', field: 'changeSummary' } };
        }

        const revised = await planningService.createRevisionDraft(
          planId,
          projectId,
          expectedVersion
        );

        return { ok: true, data: revised };
      } catch (err) {
        return mapPlanningServiceError(err, typeof expectedVersion === 'number' ? expectedVersion : undefined);
      }
    }
  );

  // 5. Validate Persisted Plan
  ipc.handle(
    'planning:validatePlan',
    async (
      _event,
      planId: unknown,
      projectId: unknown,
      expectedVersion: unknown
    ): Promise<PlanningIpcResult<PlanValidationResult>> => {
      try {
        if (typeof planId !== 'string' || !planId.trim()) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'planId must be a non-empty string.', field: 'planId' } };
        }
        if (typeof projectId !== 'string' || !projectId.trim()) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'projectId must be a non-empty string.', field: 'projectId' } };
        }
        if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 1) {
          return {
            ok: false,
            error: { code: 'INVALID_PAYLOAD', message: 'expectedVersion must be a positive integer.', field: 'expectedVersion' }
          };
        }

        const validation = await planningService.validatePersistedPlan(planId, projectId, expectedVersion);
        return { ok: true, data: validation };
      } catch (err) {
        return mapPlanningServiceError(err, typeof expectedVersion === 'number' ? expectedVersion : undefined);
      }
    }
  );

  // 6. Explicitly Approve Plan
  ipc.handle(
    'planning:approvePlan',
    async (
      _event,
      planId: unknown,
      projectId: unknown,
      expectedVersion: unknown,
      changeSummary: unknown
    ): Promise<PlanningIpcResult<ExecutionPlanSnapshot>> => {
      try {
        if (typeof planId !== 'string' || !planId.trim()) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'planId must be a non-empty string.', field: 'planId' } };
        }
        if (typeof projectId !== 'string' || !projectId.trim()) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'projectId must be a non-empty string.', field: 'projectId' } };
        }
        if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 1) {
          return {
            ok: false,
            error: { code: 'INVALID_PAYLOAD', message: 'expectedVersion must be a positive integer.', field: 'expectedVersion' }
          };
        }
        if (changeSummary !== undefined && typeof changeSummary !== 'string') {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'changeSummary must be a string.', field: 'changeSummary' } };
        }

        const approvedBy = 'local_desktop_user';

        const snapshot = await planningService.approvePlan(
          planId,
          projectId,
          expectedVersion,
          approvedBy,
          typeof changeSummary === 'string' ? changeSummary.trim() : undefined
        );

        return { ok: true, data: snapshot };
      } catch (err) {
        return mapPlanningServiceError(err, typeof expectedVersion === 'number' ? expectedVersion : undefined);
      }
    }
  );

  // 7. List Plan Snapshots
  const listSnapshotsHandler = async (
    _event: unknown,
    planId: unknown,
    projectId: unknown
  ): Promise<PlanningIpcResult<ExecutionPlanSnapshot[]>> => {
    try {
      if (typeof planId !== 'string' || !planId.trim()) {
        return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'planId must be a non-empty string.', field: 'planId' } };
      }
      if (typeof projectId !== 'string' || !projectId.trim()) {
        return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'projectId must be a non-empty string.', field: 'projectId' } };
      }

      const snapshots = await planningService.listPlanSnapshots(planId, projectId);
      return { ok: true, data: snapshots };
    } catch (err) {
      return mapPlanningServiceError(err);
    }
  };
  ipc.handle('planning:listPlanSnapshots', listSnapshotsHandler);
  ipc.handle('planning:listSnapshots', listSnapshotsHandler);

  // 8. Get Specific Plan Snapshot
  const getSnapshotHandler = async (
    _event: unknown,
    planId: unknown,
    projectId: unknown,
    version: unknown
  ): Promise<PlanningIpcResult<ExecutionPlanSnapshot>> => {
    try {
      if (typeof planId !== 'string' || !planId.trim()) {
        return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'planId must be a non-empty string.', field: 'planId' } };
      }
      if (typeof projectId !== 'string' || !projectId.trim()) {
        return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'projectId must be a non-empty string.', field: 'projectId' } };
      }
      if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
        return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'version must be a positive integer.', field: 'version' } };
      }

      const snapshot = await planningService.getPlanSnapshot(planId, projectId, version);
      if (!snapshot) {
        return { ok: false, error: { code: 'PLAN_NOT_FOUND', message: `Snapshot for plan "${planId}" version ${version} not found in project "${projectId}".` } };
      }

      return { ok: true, data: snapshot };
    } catch (err) {
      return mapPlanningServiceError(err);
    }
  };
  ipc.handle('planning:getPlanSnapshot', getSnapshotHandler);
  ipc.handle('planning:getSnapshot', getSnapshotHandler);

  // 9. Delete Plan Draft
  ipc.handle(
    'planning:deletePlanDraft',
    async (
      _event,
      planId: unknown,
      projectId: unknown
    ): Promise<PlanningIpcResult<boolean>> => {
      try {
        if (typeof planId !== 'string' || !planId.trim()) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'planId must be a non-empty string.', field: 'planId' } };
        }
        if (typeof projectId !== 'string' || !projectId.trim()) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'projectId must be a non-empty string.', field: 'projectId' } };
        }

        const deleted = await planningService.deletePlanDraft(planId, projectId);
        if (!deleted) {
          return { ok: false, error: { code: 'PLAN_NOT_FOUND', message: `Plan "${planId}" not found in project "${projectId}".` } };
        }

        return { ok: true, data: deleted };
      } catch (err) {
        return mapPlanningServiceError(err);
      }
    }
  );

  // 10. Compile Approved Plan into Workflow Run
  const compilePlanHandler = async (
    _event: unknown,
    planId: unknown,
    projectId: unknown,
    options?: unknown
  ): Promise<PlanningIpcResult<PlanCompilationResult>> => {
    try {
      if (typeof planId !== 'string' || !planId.trim()) {
        return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'planId must be a non-empty string.', field: 'planId' } };
      }
      if (typeof projectId !== 'string' || !projectId.trim()) {
        return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'projectId must be a non-empty string.', field: 'projectId' } };
      }

      let parsedOptions: PlanCompilationOptions | undefined;
      if (options !== undefined && options !== null) {
        if (typeof options !== 'object' || Array.isArray(options)) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'options must be an object.', field: 'options' } };
        }
        const optObj = options as Record<string, unknown>;
        if (optObj.version !== undefined && (typeof optObj.version !== 'number' || !Number.isInteger(optObj.version) || optObj.version < 1)) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'options.version must be a positive integer.', field: 'options.version' } };
        }
        if (optObj.snapshotId !== undefined && (typeof optObj.snapshotId !== 'string' || !optObj.snapshotId.trim())) {
          return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'options.snapshotId must be a non-empty string.', field: 'options.snapshotId' } };
        }
        parsedOptions = options as PlanCompilationOptions;
      }

      const activeCompilationService = compilationService || new ExecutionCompilationService(db);
      const result = await activeCompilationService.compileApprovedPlan(planId.trim(), projectId.trim(), parsedOptions);

      return { ok: true, data: result };
    } catch (err) {
      return mapPlanningServiceError(err);
    }
  };

  ipc.handle('planning:compileApprovedPlan', compilePlanHandler);
  ipc.handle('execution:compileApprovedPlan', compilePlanHandler);
}
