import crypto from 'crypto';
import { SqliteDatabase } from '../db/sqliteConnection';
import {
  DispatchIdentity,
  ExecutionType,
  ExecutionState,
  EvidenceTier,
  StepExecutionRecord,
  StepRetryAuthorization,
  ExecutionEvidenceRecord,
  ExecutionArtifact,
  RetryAuthorizationState
} from '../../shared/types';

export interface DispatchIdentityParams {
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

export interface DispatchAttemptParams extends DispatchIdentityParams {
  promptContent: string;
  retryAuthorizationId?: string | null;
}

export interface CreateRetryAuthorizationParams {
  projectId: string;
  workflowRunId: string;
  workflowStepId: string;
  priorExecutionRecordId: string;
  authorizedBy: string;
  acknowledgeUncertainty: boolean;
  riskAcceptanceRationale: string;
  expiresInMs?: number;
}

export interface RecordEvidenceParams {
  projectId: string;
  workflowRunId: string;
  workflowStepId: string;
  executionRecordId: string;
  responseId?: string | null;
  evidenceTier: EvidenceTier;
  provenanceSummary: string;
  rawPayload: string | Record<string, unknown>;
  validationPassed: boolean;
  validationDetails?: Record<string, unknown>;
}

export interface BindArtifactParams {
  projectId: string;
  workflowRunId: string;
  workflowStepId: string;
  executionRecordId: string;
  artifactId: string;
}

export class ExecutionDispatchService {
  private db: SqliteDatabase;

  constructor(db?: SqliteDatabase) {
    this.db = db || SqliteDatabase.getInstance();
  }

  /**
   * Normalizes dispatch identity fields and computes deterministic canonical JSON & SHA-256 idempotency key.
   */
  public normalizeIdentity(params: DispatchIdentityParams): {
    identity: DispatchIdentity;
    canonicalJson: string;
    idempotencyKey: string;
  } {
    if (!params.projectId || typeof params.projectId !== 'string' || !params.projectId.trim()) {
      throw new Error('projectId must be a non-empty string.');
    }
    if (!params.workflowRunId || typeof params.workflowRunId !== 'string' || !params.workflowRunId.trim()) {
      throw new Error('workflowRunId must be a non-empty string.');
    }
    if (!params.workflowStepId || typeof params.workflowStepId !== 'string' || !params.workflowStepId.trim()) {
      throw new Error('workflowStepId must be a non-empty string.');
    }
    if (params.executionType !== 'manual_handoff' && params.executionType !== 'local_ollama') {
      throw new Error(`Invalid executionType: "${params.executionType}". Must be "manual_handoff" or "local_ollama".`);
    }
    if (!params.provider || typeof params.provider !== 'string' || !params.provider.trim()) {
      throw new Error('provider must be a non-empty string.');
    }
    if (!params.modelId || typeof params.modelId !== 'string' || !params.modelId.trim()) {
      throw new Error('modelId must be a non-empty string.');
    }
    if (!params.contextSnapshotId || typeof params.contextSnapshotId !== 'string' || !params.contextSnapshotId.trim()) {
      throw new Error('contextSnapshotId must be a non-empty string.');
    }

    const sha256Regex = /^[a-f0-9]{64}$/i;
    if (!params.contextContentHash || !sha256Regex.test(params.contextContentHash.trim())) {
      throw new Error('contextContentHash must be a 64-character hex SHA-256 string.');
    }
    if (!params.promptContentHash || !sha256Regex.test(params.promptContentHash.trim())) {
      throw new Error('promptContentHash must be a 64-character hex SHA-256 string.');
    }
    if (!params.consentHash || !sha256Regex.test(params.consentHash.trim())) {
      throw new Error('consentHash must be a 64-character hex SHA-256 string.');
    }

    // Normalization rules:
    // model_id: Unicode NFC normalized, whitespace-trimmed, CASE PRESERVED.
    const normalizedModelId = params.modelId.trim().normalize('NFC');
    const normalizedIdentity: DispatchIdentity = {
      projectId: params.projectId.trim(),
      workflowRunId: params.workflowRunId.trim(),
      workflowStepId: params.workflowStepId.trim(),
      executionType: params.executionType.trim().toLowerCase() as ExecutionType,
      provider: params.provider.trim().toLowerCase(),
      modelId: normalizedModelId,
      contextSnapshotId: params.contextSnapshotId.trim(),
      contextContentHash: params.contextContentHash.trim().toLowerCase(),
      promptContentHash: params.promptContentHash.trim().toLowerCase(),
      consentHash: params.consentHash.trim().toLowerCase()
    };

    // Canonical JSON with lexicographically sorted keys
    const canonicalObj = {
      consent_hash: normalizedIdentity.consentHash,
      context_content_hash: normalizedIdentity.contextContentHash,
      context_snapshot_id: normalizedIdentity.contextSnapshotId,
      execution_type: normalizedIdentity.executionType,
      model_id: normalizedIdentity.modelId,
      project_id: normalizedIdentity.projectId,
      prompt_content_hash: normalizedIdentity.promptContentHash,
      provider: normalizedIdentity.provider,
      workflow_run_id: normalizedIdentity.workflowRunId,
      workflow_step_id: normalizedIdentity.workflowStepId
    };

    const canonicalJson = JSON.stringify(canonicalObj);
    const idempotencyKey = crypto.createHash('sha256').update(canonicalJson, 'utf8').digest('hex');

    return {
      identity: normalizedIdentity,
      canonicalJson,
      idempotencyKey
    };
  }

  /**
   * Compares two DispatchIdentities across all 10 fields.
   */
  public compareIdentities(a: DispatchIdentity, b: DispatchIdentity): boolean {
    return (
      a.projectId === b.projectId &&
      a.workflowRunId === b.workflowRunId &&
      a.workflowStepId === b.workflowStepId &&
      a.executionType === b.executionType &&
      a.provider === b.provider &&
      a.modelId === b.modelId &&
      a.contextSnapshotId === b.contextSnapshotId &&
      a.contextContentHash === b.contextContentHash &&
      a.promptContentHash === b.promptContentHash &&
      a.consentHash === b.consentHash
    );
  }

  /**
   * Dispatches an execution attempt with full 10-field identity, idempotency,
   * uncertainty gating, and atomic retry authorization consumption.
   */
  public async dispatchAttempt(params: DispatchAttemptParams): Promise<StepExecutionRecord> {
    await this.db.initialize();
    const { identity, idempotencyKey } = this.normalizeIdentity(params);

    if (params.promptContent === undefined || params.promptContent === null) {
      throw new Error('promptContent is required.');
    }

    return await this.db.withTransaction(async () => {
      const now = new Date().toISOString();

      // 1. Check for existing active attempt for this step
      const activeRes = await this.db.query<any>(
        `SELECT * FROM step_execution_records
         WHERE workflow_run_id = $1 AND workflow_step_id = $2
           AND execution_state NOT IN ('completed', 'failed', 'cancelled');`,
        [identity.workflowRunId, identity.workflowStepId]
      );

      if (activeRes.rows.length > 0) {
        const existingActive = this.mapRowToExecutionRecord(activeRes.rows[0]);
        const existingIdentity: DispatchIdentity = {
          projectId: existingActive.projectId,
          workflowRunId: existingActive.workflowRunId,
          workflowStepId: existingActive.workflowStepId,
          executionType: existingActive.executionType,
          provider: existingActive.provider,
          modelId: existingActive.modelId,
          contextSnapshotId: existingActive.contextSnapshotId,
          contextContentHash: existingActive.contextContentHash,
          promptContentHash: existingActive.promptContentHash,
          consentHash: existingActive.consentHash
        };

        if (this.compareIdentities(identity, existingIdentity)) {
          // Idempotent replay of identical active dispatch
          return existingActive;
        } else {
          throw new Error(
            `ACTIVE_ATTEMPT_DISPATCH_CONFLICT: An active execution attempt exists for step "${identity.workflowStepId}" with conflicting dispatch identity.`
          );
        }
      }

      // 2. Check for existing record by idempotencyKey
      const keyRes = await this.db.query<any>(
        'SELECT * FROM step_execution_records WHERE idempotency_key = $1;',
        [idempotencyKey]
      );

      if (keyRes.rows.length > 0) {
        const existingByKey = this.mapRowToExecutionRecord(keyRes.rows[0]);
        const existingKeyIdentity: DispatchIdentity = {
          projectId: existingByKey.projectId,
          workflowRunId: existingByKey.workflowRunId,
          workflowStepId: existingByKey.workflowStepId,
          executionType: existingByKey.executionType,
          provider: existingByKey.provider,
          modelId: existingByKey.modelId,
          contextSnapshotId: existingByKey.contextSnapshotId,
          contextContentHash: existingByKey.contextContentHash,
          promptContentHash: existingByKey.promptContentHash,
          consentHash: existingByKey.consentHash
        };

        if (!this.compareIdentities(identity, existingKeyIdentity)) {
          throw new Error(
            'IDEMPOTENCY_KEY_COLLISION_CONFLICT: Idempotency key already registered to a different dispatch identity.'
          );
        }

        // If identical and active: return it
        if (!['completed', 'failed', 'cancelled'].includes(existingByKey.executionState)) {
          return existingByKey;
        } else {
          throw new Error(
            `DISPATCH_ATTEMPT_ALREADY_TERMINAL: An execution attempt with identical idempotency key has already reached terminal state "${existingByKey.executionState}". A new consent hash is required for retry.`
          );
        }
      }

      // 3. Determine contiguous attempt number
      const maxAttemptRes = await this.db.query<{ max_attempt: number }>(
        `SELECT COALESCE(MAX(attempt_number), 0) AS max_attempt
         FROM step_execution_records
         WHERE workflow_run_id = $1 AND workflow_step_id = $2;`,
        [identity.workflowRunId, identity.workflowStepId]
      );
      const priorAttemptCount = maxAttemptRes.rows[0]?.max_attempt || 0;
      const nextAttemptNumber = priorAttemptCount + 1;

      // 4. Uncertainty gating verification for retries (attempt_number > 1)
      let consumedRetryAuthId: string | null = null;

      if (params.retryAuthorizationId) {
        const checkAuthRes = await this.db.query<any>(
          'SELECT * FROM step_retry_authorizations WHERE id = $1;',
          [params.retryAuthorizationId]
        );
        if (checkAuthRes.rows.length === 0) {
          throw new Error(`INVALID_RETRY_AUTHORIZATION: Retry authorization "${params.retryAuthorizationId}" not found.`);
        }
        const authRow = checkAuthRes.rows[0];
        if (authRow.consumed === 1 || authRow.state !== 'authorized') {
          throw new Error('RETRY_AUTHORIZATION_ALREADY_CONSUMED: Retry authorization is already consumed or revoked.');
        }
        if (new Date(authRow.expires_at).getTime() <= new Date().getTime()) {
          throw new Error('RETRY_AUTHORIZATION_EXPIRED: Retry authorization has expired.');
        }
      }

      if (priorAttemptCount > 0) {
        const priorExecRes = await this.db.query<any>(
          `SELECT * FROM step_execution_records
           WHERE workflow_run_id = $1 AND workflow_step_id = $2 AND attempt_number = $3;`,
          [identity.workflowRunId, identity.workflowStepId, priorAttemptCount]
        );
        const priorExec = priorExecRes.rows[0];

        if (priorExec && (priorExec.is_outcome_uncertain === 1 || priorExec.execution_state === 'submission_outcome_uncertain')) {
          if (!params.retryAuthorizationId) {
            throw new Error(
              'UNCERTAIN_RETRY_BLOCKED: Prior attempt had unresolved outcome uncertainty. A valid, consumed retry authorization linked to that attempt is mandatory.'
            );
          }

          // Validate the provided retry authorization
          const authRes = await this.db.query<any>(
            'SELECT * FROM step_retry_authorizations WHERE id = $1;',
            [params.retryAuthorizationId]
          );

          if (authRes.rows.length === 0) {
            throw new Error(`INVALID_RETRY_AUTHORIZATION: Retry authorization "${params.retryAuthorizationId}" not found.`);
          }

          const authRow = authRes.rows[0];
          if (
            authRow.prior_execution_record_id !== priorExec.id ||
            authRow.project_id !== identity.projectId ||
            authRow.workflow_run_id !== identity.workflowRunId ||
            authRow.workflow_step_id !== identity.workflowStepId
          ) {
            throw new Error(
              'INVALID_RETRY_AUTHORIZATION: Retry authorization does not match the prior uncertain execution attempt.'
            );
          }

          if (authRow.state !== 'authorized' || authRow.consumed === 1) {
            throw new Error('RETRY_AUTHORIZATION_ALREADY_CONSUMED: Retry authorization is already consumed or revoked.');
          }

          if (new Date(authRow.expires_at).getTime() <= new Date().getTime()) {
            throw new Error('RETRY_AUTHORIZATION_EXPIRED: Retry authorization has expired.');
          }

          // Consume authorization atomically
          await this.db.query(
            `UPDATE step_retry_authorizations
             SET state = 'consumed', consumed = 1, consumed_at = $1, updated_at = $1
             WHERE id = $2;`,
            [now, authRow.id]
          );

          consumedRetryAuthId = authRow.id;
        } else if (params.retryAuthorizationId) {
          // If authorization was provided for non-uncertain prior attempt, consume it cleanly
          await this.db.query(
            `UPDATE step_retry_authorizations
             SET state = 'consumed', consumed = 1, consumed_at = $1, updated_at = $1
             WHERE id = $2 AND state = 'authorized';`,
            [now, params.retryAuthorizationId]
          );
          consumedRetryAuthId = params.retryAuthorizationId;
        }
      }

      // 5. Insert execution attempt record
      const execId = `exec-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      await this.db.query(
        `INSERT INTO step_execution_records (
          id, project_id, workflow_run_id, workflow_step_id, execution_type, provider, model_id,
          context_snapshot_id, context_content_hash, prompt_content_hash, consent_hash,
          retry_authorization_id, idempotency_key, attempt_number, prompt_content,
          execution_state, is_outcome_uncertain, prepared_at, created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          $8, $9, $10, $11,
          $12, $13, $14, $15,
          'prepared', 0, $16, $16, $16
        );`,
        [
          execId,
          identity.projectId,
          identity.workflowRunId,
          identity.workflowStepId,
          identity.executionType,
          identity.provider,
          identity.modelId,
          identity.contextSnapshotId,
          identity.contextContentHash,
          identity.promptContentHash,
          identity.consentHash,
          consumedRetryAuthId,
          idempotencyKey,
          nextAttemptNumber,
          params.promptContent,
          now
        ]
      );

      const insertedRes = await this.db.query<any>('SELECT * FROM step_execution_records WHERE id = $1;', [execId]);
      return this.mapRowToExecutionRecord(insertedRes.rows[0]);
    });
  }

  /**
   * Enforces legal execution state transitions.
   */
  public async transitionExecutionState(
    executionRecordId: string,
    targetState: ExecutionState,
    options?: {
      reason?: string;
      isOutcomeUncertain?: boolean;
    }
  ): Promise<StepExecutionRecord> {
    await this.db.initialize();
    const now = new Date().toISOString();

    return await this.db.withTransaction(async () => {
      const execRes = await this.db.query<any>('SELECT * FROM step_execution_records WHERE id = $1;', [executionRecordId]);
      if (execRes.rows.length === 0) {
        throw new Error(`Execution record "${executionRecordId}" not found.`);
      }

      const current = this.mapRowToExecutionRecord(execRes.rows[0]);
      const currentState = current.executionState;

      if (currentState === targetState) {
        return current;
      }

      // Check terminal immutability
      if (['completed', 'failed', 'cancelled'].includes(currentState)) {
        throw new Error(
          `ILLEGAL_STATE_TRANSITION: Cannot transition from terminal state "${currentState}" to "${targetState}".`
        );
      }

      // Validate allowed transitions
      const validTransitions: Record<ExecutionState, ExecutionState[]> = {
        prepared: ['handoff_presented', 'local_dispatching', 'cancelled'],
        handoff_presented: ['clipboard_copied', 'cancelled'],
        clipboard_copied: ['user_submitted', 'cancelled'],
        user_submitted: ['submission_outcome_uncertain', 'response_imported', 'failed', 'cancelled'],
        local_dispatching: ['local_dispatched', 'submission_outcome_uncertain', 'failed', 'cancelled'],
        local_dispatched: ['submission_outcome_uncertain', 'response_imported', 'failed', 'cancelled'],
        submission_outcome_uncertain: ['response_imported', 'failed'],
        response_imported: ['completed', 'validation_failed', 'failed'],
        validation_failed: ['failed'],
        completed: [],
        failed: [],
        cancelled: []
      };

      const allowed = validTransitions[currentState] || [];
      if (!allowed.includes(targetState)) {
        throw new Error(
          `ILLEGAL_STATE_TRANSITION: Transition from "${currentState}" to "${targetState}" is not permitted.`
        );
      }

      // Determine uncertainty flag
      let isUncertain = 0;
      if (targetState === 'submission_outcome_uncertain') {
        isUncertain = 1;
      } else if (targetState === 'failed') {
        // If current was uncertain or option explicitly sets it, retain uncertainty
        isUncertain = current.isOutcomeUncertain || options?.isOutcomeUncertain ? 1 : 0;
      } else if (targetState === 'response_imported' || targetState === 'completed') {
        // Response import or successful completion resolves uncertainty
        isUncertain = 0;
      }

      // Build column updates based on target state
      const updates: string[] = [
        `execution_state = $1`,
        `is_outcome_uncertain = $2`,
        `updated_at = $3`
      ];
      const params: any[] = [targetState, isUncertain, now];

      if (targetState === 'handoff_presented') {
        updates.push(`handoff_presented_at = $${params.length + 1}`);
        params.push(now);
      } else if (targetState === 'clipboard_copied') {
        updates.push(`clipboard_copied_at = $${params.length + 1}`);
        params.push(now);
      } else if (targetState === 'user_submitted') {
        updates.push(`user_submitted_at = $${params.length + 1}`);
        params.push(now);
      } else if (targetState === 'local_dispatched') {
        updates.push(`dispatched_at = $${params.length + 1}`);
        params.push(now);
      } else if (targetState === 'submission_outcome_uncertain') {
        updates.push(`uncertainty_reason = $${params.length + 1}`);
        params.push(options?.reason || 'External submission outcome uncertain');
      } else if (targetState === 'response_imported') {
        updates.push(`response_imported_at = $${params.length + 1}`);
        params.push(now);
      } else if (targetState === 'completed') {
        updates.push(`completed_at = $${params.length + 1}`);
        params.push(now);
      } else if (targetState === 'failed') {
        updates.push(`failed_at = $${params.length + 1}`);
        params.push(now);
        if (options?.reason) {
          updates.push(`failure_reason = $${params.length + 1}`);
          params.push(options.reason);
        }
      } else if (targetState === 'cancelled') {
        updates.push(`cancelled_at = $${params.length + 1}`);
        params.push(now);
        if (options?.reason) {
          updates.push(`cancel_reason = $${params.length + 1}`);
          params.push(options.reason);
        }
      }

      params.push(executionRecordId);
      const sql = `UPDATE step_execution_records SET ${updates.join(', ')} WHERE id = $${params.length};`;
      await this.db.query(sql, params);

      const updatedRes = await this.db.query<any>('SELECT * FROM step_execution_records WHERE id = $1;', [executionRecordId]);
      return this.mapRowToExecutionRecord(updatedRes.rows[0]);
    });
  }

  /**
   * Creates an explicit single-use retry authorization for an uncertain execution attempt.
   */
  public async createRetryAuthorization(params: CreateRetryAuthorizationParams): Promise<StepRetryAuthorization> {
    await this.db.initialize();

    if (!params.authorizedBy || !params.authorizedBy.trim()) {
      throw new Error('authorizedBy must be a non-empty string.');
    }
    if (!params.acknowledgeUncertainty) {
      throw new Error('acknowledgeUncertainty must be explicitly true.');
    }
    if (!params.riskAcceptanceRationale || !params.riskAcceptanceRationale.trim()) {
      throw new Error('riskAcceptanceRationale must be non-empty.');
    }

    const priorRes = await this.db.query<any>('SELECT * FROM step_execution_records WHERE id = $1;', [params.priorExecutionRecordId]);
    if (priorRes.rows.length === 0) {
      throw new Error(`Prior execution record "${params.priorExecutionRecordId}" not found.`);
    }

    const prior = priorRes.rows[0];
    if (
      prior.project_id !== params.projectId ||
      prior.workflow_run_id !== params.workflowRunId ||
      prior.workflow_step_id !== params.workflowStepId
    ) {
      throw new Error('Prior execution record does not match the specified project, run, and step.');
    }

    if (prior.is_outcome_uncertain !== 1 && prior.execution_state !== 'submission_outcome_uncertain') {
      throw new Error('Retry authorization is only permitted for execution attempts with uncertain outcome.');
    }

    const now = new Date();
    const expiresInMs = params.expiresInMs || 24 * 60 * 60 * 1000; // 24 hours default
    const expiresAt = new Date(now.getTime() + expiresInMs).toISOString();
    const authId = `sra-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

    await this.db.query(
      `INSERT INTO step_retry_authorizations (
        id, project_id, workflow_run_id, workflow_step_id, prior_execution_record_id,
        authorized_by, acknowledge_uncertainty, risk_acceptance_rationale,
        state, consumed, expires_at, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, 1, $7, 'authorized', 0, $8, $9, $9);`,
      [
        authId,
        params.projectId,
        params.workflowRunId,
        params.workflowStepId,
        params.priorExecutionRecordId,
        params.authorizedBy.trim(),
        params.riskAcceptanceRationale.trim(),
        expiresAt,
        now.toISOString()
      ]
    );

    const res = await this.db.query<any>('SELECT * FROM step_retry_authorizations WHERE id = $1;', [authId]);
    return this.mapRowToRetryAuth(res.rows[0]);
  }

  /**
   * Revokes an unconsumed retry authorization.
   */
  public async revokeRetryAuthorization(authorizationId: string, revokedBy: string): Promise<StepRetryAuthorization> {
    await this.db.initialize();
    const now = new Date().toISOString();

    const authRes = await this.db.query<any>('SELECT * FROM step_retry_authorizations WHERE id = $1;', [authorizationId]);
    if (authRes.rows.length === 0) {
      throw new Error(`Retry authorization "${authorizationId}" not found.`);
    }

    const auth = authRes.rows[0];
    if (auth.consumed === 1) {
      throw new Error('Cannot revoke an already consumed retry authorization.');
    }

    await this.db.query(
      `UPDATE step_retry_authorizations
       SET state = 'revoked', updated_at = $1
       WHERE id = $2;`,
      [now, authorizationId]
    );

    const updated = await this.db.query<any>('SELECT * FROM step_retry_authorizations WHERE id = $1;', [authorizationId]);
    return this.mapRowToRetryAuth(updated.rows[0]);
  }

  /**
   * Records immutable execution evidence associated with an execution attempt.
   */
  public async recordEvidence(params: RecordEvidenceParams): Promise<ExecutionEvidenceRecord> {
    await this.db.initialize();
    const now = new Date().toISOString();

    const validTiers: EvidenceTier[] = [
      'unattested',
      'user_reported',
      'client_captured_text',
      'structured_session_capture',
      'application_executed',
      'cryptographically_signed'
    ];

    if (!validTiers.includes(params.evidenceTier)) {
      throw new Error(`Invalid evidenceTier: "${params.evidenceTier}".`);
    }

    // Verify execution record exists and matches hierarchy
    const execRes = await this.db.query<any>('SELECT * FROM step_execution_records WHERE id = $1;', [params.executionRecordId]);
    if (execRes.rows.length === 0) {
      throw new Error(`Execution record "${params.executionRecordId}" not found.`);
    }
    const exec = execRes.rows[0];
    if (
      exec.project_id !== params.projectId ||
      exec.workflow_run_id !== params.workflowRunId ||
      exec.workflow_step_id !== params.workflowStepId
    ) {
      throw new Error('Execution record does not match the provided project, run, and step hierarchy.');
    }

    // If responseId provided, verify hierarchy
    if (params.responseId) {
      const respRes = await this.db.query<any>('SELECT * FROM assistant_responses WHERE id = $1;', [params.responseId]);
      if (respRes.rows.length === 0) {
        throw new Error(`Assistant response "${params.responseId}" not found.`);
      }
      const resp = respRes.rows[0];
      if (resp.project_id !== params.projectId) {
        throw new Error(`Assistant response "${params.responseId}" does not belong to project "${params.projectId}".`);
      }
      if (resp.workflow_run_id && resp.workflow_run_id !== params.workflowRunId) {
        throw new Error('Assistant response workflow_run_id does not match execution attempt.');
      }
      if (resp.workflow_step_id && resp.workflow_step_id !== params.workflowStepId) {
        throw new Error('Assistant response workflow_step_id does not match execution attempt.');
      }
    }

    // Hash raw payload
    const rawPayloadStr = typeof params.rawPayload === 'string' ? params.rawPayload : JSON.stringify(params.rawPayload);
    const rawPayloadHash = crypto.createHash('sha256').update(rawPayloadStr, 'utf8').digest('hex');

    const evidenceId = `evid-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const validationDetailsJson = JSON.stringify(params.validationDetails || {});

    await this.db.query(
      `INSERT INTO execution_evidence_records (
        id, project_id, workflow_run_id, workflow_step_id, execution_record_id, response_id,
        evidence_tier, provenance_summary, raw_payload_hash, validation_passed, validation_details_json, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12);`,
      [
        evidenceId,
        params.projectId,
        params.workflowRunId,
        params.workflowStepId,
        params.executionRecordId,
        params.responseId || null,
        params.evidenceTier,
        params.provenanceSummary,
        rawPayloadHash,
        params.validationPassed ? 1 : 0,
        validationDetailsJson,
        now
      ]
    );

    const insertedRes = await this.db.query<any>('SELECT * FROM execution_evidence_records WHERE id = $1;', [evidenceId]);
    return this.mapRowToEvidence(insertedRes.rows[0]);
  }

  /**
   * Binds an artifact to an execution attempt.
   */
  public async bindArtifact(params: BindArtifactParams): Promise<ExecutionArtifact> {
    await this.db.initialize();
    const now = new Date().toISOString();

    const bindingId = `ea-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    await this.db.query(
      `INSERT INTO execution_artifacts (
        id, project_id, workflow_run_id, workflow_step_id, execution_record_id, artifact_id, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7);`,
      [
        bindingId,
        params.projectId,
        params.workflowRunId,
        params.workflowStepId,
        params.executionRecordId,
        params.artifactId,
        now
      ]
    );

    const res = await this.db.query<any>('SELECT * FROM execution_artifacts WHERE id = $1;', [bindingId]);
    const row = res.rows[0];
    return {
      id: row.id,
      projectId: row.project_id,
      workflowRunId: row.workflow_run_id,
      workflowStepId: row.workflow_step_id,
      executionRecordId: row.execution_record_id,
      artifactId: row.artifact_id,
      createdAt: row.created_at
    };
  }

  /**
   * Retrieves the active execution record for a step, if any.
   */
  public async getActiveExecutionRecord(workflowRunId: string, workflowStepId: string): Promise<StepExecutionRecord | null> {
    await this.db.initialize();
    const res = await this.db.query<any>(
      `SELECT * FROM step_execution_records
       WHERE workflow_run_id = $1 AND workflow_step_id = $2
         AND execution_state NOT IN ('completed', 'failed', 'cancelled');`,
      [workflowRunId, workflowStepId]
    );
    return res.rows.length > 0 ? this.mapRowToExecutionRecord(res.rows[0]) : null;
  }

  /**
   * Retrieves all execution records for a step, ordered by attempt_number.
   */
  public async getExecutionRecordsForStep(workflowRunId: string, workflowStepId: string): Promise<StepExecutionRecord[]> {
    await this.db.initialize();
    const res = await this.db.query<any>(
      `SELECT * FROM step_execution_records
       WHERE workflow_run_id = $1 AND workflow_step_id = $2
       ORDER BY attempt_number ASC;`,
      [workflowRunId, workflowStepId]
    );
    return res.rows.map(r => this.mapRowToExecutionRecord(r));
  }

  /**
   * Retrieves all evidence records for a step.
   */
  public async getEvidenceForStep(workflowRunId: string, workflowStepId: string): Promise<ExecutionEvidenceRecord[]> {
    await this.db.initialize();
    const res = await this.db.query<any>(
      `SELECT * FROM execution_evidence_records
       WHERE workflow_run_id = $1 AND workflow_step_id = $2
       ORDER BY created_at ASC;`,
      [workflowRunId, workflowStepId]
    );
    return res.rows.map(r => this.mapRowToEvidence(r));
  }

  /**
   * Retrieves a single execution record by ID.
   */
  public async getExecutionRecordById(executionRecordId: string): Promise<StepExecutionRecord | null> {
    await this.db.initialize();
    const res = await this.db.query<any>(
      'SELECT * FROM step_execution_records WHERE id = $1;',
      [executionRecordId]
    );
    return res.rows.length > 0 ? this.mapRowToExecutionRecord(res.rows[0]) : null;
  }

  /**
   * Retrieves all retry authorizations for a workflow step, newest first.
   */
  public async getRetryAuthorizationsForStep(
    workflowRunId: string,
    workflowStepId: string
  ): Promise<StepRetryAuthorization[]> {
    await this.db.initialize();
    const res = await this.db.query<any>(
      `SELECT * FROM step_retry_authorizations
       WHERE workflow_run_id = $1 AND workflow_step_id = $2
       ORDER BY created_at DESC;`,
      [workflowRunId, workflowStepId]
    );
    return res.rows.map(r => this.mapRowToRetryAuth(r));
  }

  /**
   * Retrieves all execution artifacts bound to a workflow step.
   */
  public async getArtifactsForStep(
    workflowRunId: string,
    workflowStepId: string
  ): Promise<ExecutionArtifact[]> {
    await this.db.initialize();
    const res = await this.db.query<any>(
      `SELECT * FROM execution_artifacts
       WHERE workflow_run_id = $1 AND workflow_step_id = $2
       ORDER BY created_at ASC;`,
      [workflowRunId, workflowStepId]
    );
    return res.rows.map(r => ({
      id: r.id,
      projectId: r.project_id,
      workflowRunId: r.workflow_run_id,
      workflowStepId: r.workflow_step_id,
      executionRecordId: r.execution_record_id,
      artifactId: r.artifact_id,
      createdAt: r.created_at
    }));
  }

  /**
   * Performs objective syntactic and structural validation on an imported assistant response.
   * Never treats an LLM's self-attestation as factual truth.
   */
  public validateImportedResponse(
    rawContent: string,
    options?: { expectedOutput?: string | null; requireJson?: boolean }
  ): {
    validationPassed: boolean;
    details: {
      nonEmpty: boolean;
      characterLength: number;
      sha256: string;
      jsonBlockChecked: boolean;
      jsonValid: boolean | null;
      issues: string[];
      checkedAt: string;
      note: string;
    };
  } {
    const trimmed = (rawContent || '').trim();
    const issues: string[] = [];
    const nonEmpty = trimmed.length > 0;
    if (!nonEmpty) {
      issues.push('Response content is empty.');
    }

    if (trimmed.length > 500_000) {
      issues.push('Response exceeds maximum supported size (500,000 characters).');
    }

    let jsonBlockChecked = false;
    let jsonValid: boolean | null = null;
    const jsonMatch = trimmed.match(/```json\s*([\s\S]*?)\s*```/);
    if (jsonMatch) {
      jsonBlockChecked = true;
      try {
        JSON.parse(jsonMatch[1]);
        jsonValid = true;
      } catch {
        jsonValid = false;
        issues.push('Embedded ```json code block failed JSON syntax parsing.');
      }
    } else if (options?.requireJson) {
      jsonBlockChecked = true;
      try {
        JSON.parse(trimmed);
        jsonValid = true;
      } catch {
        jsonValid = false;
        issues.push('Expected valid JSON output, but response is not valid JSON.');
      }
    }

    const sha256 = crypto.createHash('sha256').update(rawContent || '', 'utf8').digest('hex');

    return {
      validationPassed: issues.length === 0,
      details: {
        nonEmpty,
        characterLength: trimmed.length,
        sha256,
        jsonBlockChecked,
        jsonValid,
        issues,
        checkedAt: new Date().toISOString(),
        note: 'Objective syntactic check only; factual accuracy requires independent verification or human review.'
      }
    };
  }

  /**
   * Computes canonical SHA-256 hash for arbitrary content strings or JSON-serializable payloads.
   */
  public computeContentHash(content: string | Record<string, unknown>): string {
    const serialized = typeof content === 'string' ? content : JSON.stringify(content);
    return crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');
  }

  public mapRowToExecutionRecord(r: any): StepExecutionRecord {
    return {
      id: r.id,
      projectId: r.project_id,
      workflowRunId: r.workflow_run_id,
      workflowStepId: r.workflow_step_id,
      executionType: r.execution_type as ExecutionType,
      provider: r.provider,
      modelId: r.model_id,
      contextSnapshotId: r.context_snapshot_id,
      contextContentHash: r.context_content_hash,
      promptContentHash: r.prompt_content_hash,
      consentHash: r.consent_hash,
      retryAuthorizationId: r.retry_authorization_id,
      idempotencyKey: r.idempotency_key,
      attemptNumber: r.attempt_number,
      promptContent: r.prompt_content,
      executionState: r.execution_state as ExecutionState,
      isOutcomeUncertain: r.is_outcome_uncertain === 1,
      preparedAt: r.prepared_at,
      handoffPresentedAt: r.handoff_presented_at,
      clipboardCopiedAt: r.clipboard_copied_at,
      userSubmittedAt: r.user_submitted_at,
      dispatchedAt: r.dispatched_at,
      responseImportedAt: r.response_imported_at,
      completedAt: r.completed_at,
      failedAt: r.failed_at,
      cancelledAt: r.cancelled_at,
      uncertaintyReason: r.uncertainty_reason,
      failureReason: r.failure_reason,
      cancelReason: r.cancel_reason,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  public mapRowToRetryAuth(r: any): StepRetryAuthorization {
    return {
      id: r.id,
      projectId: r.project_id,
      workflowRunId: r.workflow_run_id,
      workflowStepId: r.workflow_step_id,
      priorExecutionRecordId: r.prior_execution_record_id,
      authorizedBy: r.authorized_by,
      acknowledgeUncertainty: r.acknowledge_uncertainty === 1,
      riskAcceptanceRationale: r.risk_acceptance_rationale,
      state: r.state as RetryAuthorizationState,
      consumed: r.consumed === 1,
      expiresAt: r.expires_at,
      consumedAt: r.consumed_at,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  public mapRowToEvidence(r: any): ExecutionEvidenceRecord {
    return {
      id: r.id,
      projectId: r.project_id,
      workflowRunId: r.workflow_run_id,
      workflowStepId: r.workflow_step_id,
      executionRecordId: r.execution_record_id,
      responseId: r.response_id,
      evidenceTier: r.evidence_tier as EvidenceTier,
      provenanceSummary: r.provenance_summary,
      rawPayloadHash: r.raw_payload_hash,
      validationPassed: r.validation_passed === 1,
      validationDetailsJson: r.validation_details_json,
      createdAt: r.created_at
    };
  }
}
