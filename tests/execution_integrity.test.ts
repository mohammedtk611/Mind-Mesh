import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import crypto from 'crypto';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { ExecutionDispatchService, DispatchIdentityParams } from '../src/main/services/executionDispatchService';
import { WorkflowSchedulerService } from '../src/main/services/workflowSchedulerService';
import { WorkflowService } from '../src/main/services/workflowService';

describe('Stage E.3.1 — Execution Integrity & Idempotency Test Suite', () => {
  let db: SqliteDatabase;
  let migrator: SqliteMigrator;
  let dispatchService: ExecutionDispatchService;
  let scheduler: WorkflowSchedulerService;
  let workflowService: WorkflowService;

  const PROJ_ID = 'proj-exec-test';
  const RUN_ID = 'run-exec-test';
  const STEP_1 = 'step-exec-1';
  const STEP_2 = 'step-exec-2';
  const SNAP_ID = 'snap-exec-1';

  const defaultHashes = {
    contextContentHash: 'a'.repeat(64),
    promptContentHash: 'b'.repeat(64),
    consentHash: 'c'.repeat(64)
  };

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();
    migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    dispatchService = new ExecutionDispatchService(db);
    scheduler = new WorkflowSchedulerService(db);
    workflowService = new WorkflowService(db);

    const now = new Date().toISOString();

    // Seed test project, snapshot, workflow run, and steps
    await db.query(`
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES ($1, 'Execution Test Project', $2, $2);
    `, [PROJ_ID, now]);

    await db.query(`
      INSERT INTO context_snapshots (id, project_id, version, summary_text, structured_context, created_at)
      VALUES ($1, $2, 1, 'Initial context summary', '{}', $3);
    `, [SNAP_ID, PROJ_ID, now]);

    await db.query(`
      INSERT INTO workflow_runs (id, project_id, name, template_type, status, created_at, updated_at)
      VALUES ($1, $2, 'Execution Test Run', 'custom', 'running', $3, $3);
    `, [RUN_ID, PROJ_ID, now]);

    await db.query(`
      INSERT INTO workflow_steps (id, workflow_run_id, step_index, name, step_type, status, created_at)
      VALUES ($1, $2, 0, 'Step 1', 'generation', 'in_progress', $3);
    `, [STEP_1, RUN_ID, now]);

    await db.query(`
      INSERT INTO workflow_steps (id, workflow_run_id, step_index, name, step_type, status, created_at)
      VALUES ($1, $2, 1, 'Step 2', 'generation', 'pending', $3);
    `, [STEP_2, RUN_ID, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  describe('1. Ten-Field Dispatch Identity & Idempotency Key', () => {
    it('calculates deterministic idempotency key with NFC normalization and case-preservation for modelId', () => {
      const baseParams: DispatchIdentityParams = {
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionType: 'local_ollama',
        provider: 'OLLAMA', // should be lowercased
        modelId: 'Llama-3.2:Latest\u0045\u0301', // mixed case and decomposed É
        contextSnapshotId: SNAP_ID,
        ...defaultHashes
      };

      const result1 = dispatchService.normalizeIdentity(baseParams);
      // Case-preserved for model ID, NFC normalized
      expect(result1.identity.modelId).toBe('Llama-3.2:Latest\u00C9');
      expect(result1.identity.provider).toBe('ollama');
      expect(result1.idempotencyKey).toHaveLength(64);

      // Same params should yield exact identical idempotency key
      const result2 = dispatchService.normalizeIdentity({
        ...baseParams,
        modelId: 'Llama-3.2:Latest\u00C9' // pre-composed É
      });
      expect(result2.idempotencyKey).toBe(result1.idempotencyKey);
    });

    it('returns existing active attempt on exact idempotent replay', async () => {
      const params: DispatchIdentityParams = {
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionType: 'local_ollama',
        provider: 'ollama',
        modelId: 'llama3:8b',
        contextSnapshotId: SNAP_ID,
        ...defaultHashes
      };

      const attempt1 = await dispatchService.dispatchAttempt({
        ...params,
        promptContent: 'Write unit tests'
      });
      expect(attempt1.id).toBeDefined();
      expect(attempt1.attemptNumber).toBe(1);
      expect(attempt1.executionState).toBe('prepared');

      // Re-dispatching exact same identity returns existing active attempt
      const attempt2 = await dispatchService.dispatchAttempt({
        ...params,
        promptContent: 'Write unit tests'
      });
      expect(attempt2.id).toBe(attempt1.id);
      expect(attempt2.idempotencyKey).toBe(attempt1.idempotencyKey);
    });

    it('rejects dispatch with ACTIVE_ATTEMPT_DISPATCH_CONFLICT when identity differs from active attempt', async () => {
      const params: DispatchIdentityParams = {
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionType: 'local_ollama',
        provider: 'ollama',
        modelId: 'llama3:8b',
        contextSnapshotId: SNAP_ID,
        ...defaultHashes
      };

      await dispatchService.dispatchAttempt({
        ...params,
        promptContent: 'Initial prompt'
      });

      // Attempt to dispatch with different modelId while attempt 1 is active
      await expect(
        dispatchService.dispatchAttempt({
          ...params,
          modelId: 'mistral:7b',
          promptContent: 'Initial prompt'
        })
      ).rejects.toThrow(/ACTIVE_ATTEMPT_DISPATCH_CONFLICT/);
    });
  });

  describe('2. Contiguous Attempts & State Transitions', () => {
    it('enforces contiguous attempt numbers and blocks skipping attempts', async () => {
      const params: DispatchIdentityParams = {
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionType: 'local_ollama',
        provider: 'ollama',
        modelId: 'llama3:8b',
        contextSnapshotId: SNAP_ID,
        ...defaultHashes
      };

      const attempt1 = await dispatchService.dispatchAttempt({
        ...params,
        promptContent: 'Initial prompt'
      });
      expect(attempt1.attemptNumber).toBe(1);

      // Attempting to directly insert attempt_number = 3 (skipping 2) must be aborted by trigger
      await expect(
        db.query(`
          INSERT INTO step_execution_records (
            id, project_id, workflow_run_id, workflow_step_id, execution_type, provider, model_id,
            context_snapshot_id, context_content_hash, prompt_content_hash, consent_hash,
            idempotency_key, attempt_number, prompt_content, execution_state, created_at, updated_at
          ) VALUES (
            'exec-skip-3', $1, $2, $3, 'local_ollama', 'ollama', 'llama3:8b',
            $4, $5, $6, $7,
            'key-skip-3', 3, 'Skipped prompt', 'prepared', datetime('now'), datetime('now')
          );
        `, [
          PROJ_ID, RUN_ID, STEP_1, SNAP_ID,
          defaultHashes.contextContentHash,
          defaultHashes.promptContentHash,
          defaultHashes.consentHash
        ])
      ).rejects.toThrow(/step_execution_records: attempt_number must be contiguous and strictly sequential/);
    });

    it('validates canonical execution state machine transitions and blocks illegal transitions', async () => {
      const attempt = await dispatchService.dispatchAttempt({
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionType: 'local_ollama',
        provider: 'ollama',
        modelId: 'llama3:8b',
        contextSnapshotId: SNAP_ID,
        ...defaultHashes,
        promptContent: 'Testing transitions'
      });

      // prepared -> local_dispatching (legal)
      const s1 = await dispatchService.transitionExecutionState(attempt.id, 'local_dispatching');
      expect(s1.executionState).toBe('local_dispatching');

      // local_dispatching -> completed (ILLEGAL: cannot jump directly from dispatching to completed without response_imported)
      await expect(
        dispatchService.transitionExecutionState(attempt.id, 'completed')
      ).rejects.toThrow(/ILLEGAL_STATE_TRANSITION/);

      // local_dispatching -> local_dispatched -> response_imported (legal)
      await dispatchService.transitionExecutionState(attempt.id, 'local_dispatched');
      const s3 = await dispatchService.transitionExecutionState(attempt.id, 'response_imported');
      expect(s3.executionState).toBe('response_imported');

      // response_imported -> completed (legal)
      const s4 = await dispatchService.transitionExecutionState(attempt.id, 'completed');
      expect(s4.executionState).toBe('completed');

      // completed -> failed (ILLEGAL: completed is terminal)
      await expect(
        dispatchService.transitionExecutionState(attempt.id, 'failed')
      ).rejects.toThrow(/ILLEGAL_STATE_TRANSITION/);
    });
  });

  describe('3. Uncertainty Gating & Retry Authorization', () => {
    it('blocks unauthorized retry when predecessor failed with outcome uncertainty', async () => {
      const attempt1 = await dispatchService.dispatchAttempt({
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionType: 'local_ollama',
        provider: 'ollama',
        modelId: 'llama3:8b',
        contextSnapshotId: SNAP_ID,
        ...defaultHashes,
        promptContent: 'Uncertain attempt'
      });

      // Transition to submission_outcome_uncertain, then failed with is_outcome_uncertain = 1
      await dispatchService.transitionExecutionState(attempt1.id, 'local_dispatching');
      await dispatchService.transitionExecutionState(attempt1.id, 'submission_outcome_uncertain', {
        reason: 'Network socket hung up without acknowledgment'
      });
      await dispatchService.transitionExecutionState(attempt1.id, 'failed', {
        reason: 'Dispatch timed out with unconfirmed outcome',
        isOutcomeUncertain: true
      });

      // Attempt to retry without retry authorization -> BLOCKED
      const retryConsentHash = 'd'.repeat(64);
      await expect(
        dispatchService.dispatchAttempt({
          projectId: PROJ_ID,
          workflowRunId: RUN_ID,
          workflowStepId: STEP_1,
          executionType: 'local_ollama',
          provider: 'ollama',
          modelId: 'llama3:8b',
          contextSnapshotId: SNAP_ID,
          contextContentHash: defaultHashes.contextContentHash,
          promptContentHash: defaultHashes.promptContentHash,
          consentHash: retryConsentHash,
          promptContent: 'Retried attempt'
        })
      ).rejects.toThrow(/UNCERTAIN_RETRY_BLOCKED/);
    });

    it('permits retry when valid retry authorization is provided and consumes it atomically', async () => {
      const attempt1 = await dispatchService.dispatchAttempt({
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionType: 'local_ollama',
        provider: 'ollama',
        modelId: 'llama3:8b',
        contextSnapshotId: SNAP_ID,
        ...defaultHashes,
        promptContent: 'First attempt'
      });

      await dispatchService.transitionExecutionState(attempt1.id, 'local_dispatching');
      await dispatchService.transitionExecutionState(attempt1.id, 'submission_outcome_uncertain', {
        reason: 'Uncertain timeout'
      });
      await dispatchService.transitionExecutionState(attempt1.id, 'failed', {
        reason: 'Failed with uncertainty',
        isOutcomeUncertain: true
      });

      // Operator grants explicit retry authorization
      const auth = await dispatchService.createRetryAuthorization({
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        priorExecutionRecordId: attempt1.id,
        authorizedBy: 'security-admin',
        acknowledgeUncertainty: true,
        riskAcceptanceRationale: 'Verified remote logs; request never executed on model server.'
      });

      expect(auth.id).toBeDefined();
      expect(auth.state).toBe('authorized');
      expect(auth.consumed).toBe(false);

      // Now retry attempt 2 with authorization succeeds
      const retryConsentHash = 'e'.repeat(64);
      const attempt2 = await dispatchService.dispatchAttempt({
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionType: 'local_ollama',
        provider: 'ollama',
        modelId: 'llama3:8b',
        contextSnapshotId: SNAP_ID,
        contextContentHash: defaultHashes.contextContentHash,
        promptContentHash: defaultHashes.promptContentHash,
        consentHash: retryConsentHash,
        promptContent: 'Second attempt',
        retryAuthorizationId: auth.id
      });

      expect(attempt2.attemptNumber).toBe(2);
      expect(attempt2.retryAuthorizationId).toBe(auth.id);

      // Authorization should now be marked consumed
      const authAfter = await db.query<any>('SELECT * FROM step_retry_authorizations WHERE id = $1;', [auth.id]);
      expect(authAfter.rows[0].consumed).toBe(1);
      expect(authAfter.rows[0].state).toBe('consumed');

      // Cancel attempt 2 so it reaches terminal state and is no longer active
      await dispatchService.transitionExecutionState(attempt2.id, 'cancelled');

      // Attempting to reuse the consumed authorization must be rejected
      const retryConsentHash3 = 'f'.repeat(64);
      await expect(
        dispatchService.dispatchAttempt({
          projectId: PROJ_ID,
          workflowRunId: RUN_ID,
          workflowStepId: STEP_1,
          executionType: 'local_ollama',
          provider: 'ollama',
          modelId: 'llama3:8b',
          contextSnapshotId: SNAP_ID,
          contextContentHash: defaultHashes.contextContentHash,
          promptContentHash: defaultHashes.promptContentHash,
          consentHash: retryConsentHash3,
          promptContent: 'Third attempt',
          retryAuthorizationId: auth.id
        })
      ).rejects.toThrow(/RETRY_AUTHORIZATION_ALREADY_CONSUMED/);
    });

    it('rejects retry authorization if prior attempt was not uncertain', async () => {
      const attempt1 = await dispatchService.dispatchAttempt({
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionType: 'local_ollama',
        provider: 'ollama',
        modelId: 'llama3:8b',
        contextSnapshotId: SNAP_ID,
        ...defaultHashes,
        promptContent: 'Clean attempt'
      });

      // Definite failure (not uncertain)
      await dispatchService.transitionExecutionState(attempt1.id, 'local_dispatching');
      await dispatchService.transitionExecutionState(attempt1.id, 'failed', {
        reason: 'Model returned 404: model not found',
        isOutcomeUncertain: false
      });

      await expect(
        dispatchService.createRetryAuthorization({
          projectId: PROJ_ID,
          workflowRunId: RUN_ID,
          workflowStepId: STEP_1,
          priorExecutionRecordId: attempt1.id,
          authorizedBy: 'admin',
          acknowledgeUncertainty: true,
          riskAcceptanceRationale: 'Not needed'
        })
      ).rejects.toThrow(/Retry authorization is only permitted for execution attempts with uncertain outcome/);
    });
  });

  describe('4. Execution Evidence & Hierarchy Integrity', () => {
    it('creates immutable evidence record and validates relational hierarchy', async () => {
      const attempt = await dispatchService.dispatchAttempt({
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionType: 'manual_handoff',
        provider: 'claude',
        modelId: 'claude-3-5-sonnet',
        contextSnapshotId: SNAP_ID,
        ...defaultHashes,
        promptContent: 'Review code'
      });

      const evidence = await dispatchService.recordEvidence({
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionRecordId: attempt.id,
        evidenceTier: 'user_reported',
        provenanceSummary: 'User pasted response from Claude web interface',
        rawPayload: 'Generated solution code',
        validationPassed: true,
        validationDetails: { syntaxChecked: true }
      });

      expect(evidence.id).toBeDefined();
      expect(evidence.evidenceTier).toBe('user_reported');
      expect(evidence.rawPayloadHash).toHaveLength(64);

      // Raw SQL UPDATE on evidence must be rejected by trigger
      await expect(
        db.query("UPDATE execution_evidence_records SET provenance_summary = 'tampered' WHERE id = $1;", [evidence.id])
      ).rejects.toThrow(/execution_evidence_records are immutable: UPDATE forbidden/);
    });

    it('rejects evidence referencing a different project or step', async () => {
      const attempt = await dispatchService.dispatchAttempt({
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionType: 'local_ollama',
        provider: 'ollama',
        modelId: 'llama3:8b',
        contextSnapshotId: SNAP_ID,
        ...defaultHashes,
        promptContent: 'Prompt'
      });

      // Mismatched step ID
      await expect(
        dispatchService.recordEvidence({
          projectId: PROJ_ID,
          workflowRunId: RUN_ID,
          workflowStepId: STEP_2, // wrong step!
          executionRecordId: attempt.id,
          evidenceTier: 'application_executed',
          provenanceSummary: 'Mismatch test',
          rawPayload: 'Output',
          validationPassed: true
        })
      ).rejects.toThrow(/hierarchy/);
    });
  });

  describe('5. Authoritative Workflow Completion Path', () => {
    it('scheduler.completeStep() rejects completion when evidence is missing', async () => {
      const attempt = await dispatchService.dispatchAttempt({
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionType: 'local_ollama',
        provider: 'ollama',
        modelId: 'llama3:8b',
        contextSnapshotId: SNAP_ID,
        ...defaultHashes,
        promptContent: 'Prompt'
      });

      await dispatchService.transitionExecutionState(attempt.id, 'local_dispatching');
      await dispatchService.transitionExecutionState(attempt.id, 'local_dispatched');
      await dispatchService.transitionExecutionState(attempt.id, 'response_imported');

      // Attempt completeStep without recording evidence -> MUST FAIL
      await expect(
        scheduler.completeStep(STEP_1, { output: 'result' })
      ).rejects.toThrow(/required execution evidence missing/);
    });

    it('scheduler.completeStep() rejects completion when evidence validation failed', async () => {
      const attempt = await dispatchService.dispatchAttempt({
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionType: 'local_ollama',
        provider: 'ollama',
        modelId: 'llama3:8b',
        contextSnapshotId: SNAP_ID,
        ...defaultHashes,
        promptContent: 'Prompt'
      });

      await dispatchService.transitionExecutionState(attempt.id, 'local_dispatching');
      await dispatchService.transitionExecutionState(attempt.id, 'local_dispatched');
      await dispatchService.transitionExecutionState(attempt.id, 'response_imported');

      // Record evidence with validationPassed = false
      await dispatchService.recordEvidence({
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionRecordId: attempt.id,
        evidenceTier: 'application_executed',
        provenanceSummary: 'Schema test failed',
        rawPayload: 'Invalid output payload',
        validationPassed: false
      });

      await expect(
        scheduler.completeStep(STEP_1, { output: 'result' })
      ).rejects.toThrow(/execution evidence validation failed/);
    });

    it('scheduler.completeStep() completes step and transitions execution record to completed atomically', async () => {
      const attempt = await dispatchService.dispatchAttempt({
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionType: 'local_ollama',
        provider: 'ollama',
        modelId: 'llama3:8b',
        contextSnapshotId: SNAP_ID,
        ...defaultHashes,
        promptContent: 'Prompt'
      });

      await dispatchService.transitionExecutionState(attempt.id, 'local_dispatching');
      await dispatchService.transitionExecutionState(attempt.id, 'local_dispatched');
      await dispatchService.transitionExecutionState(attempt.id, 'response_imported');

      // Record valid evidence
      await dispatchService.recordEvidence({
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionRecordId: attempt.id,
        evidenceTier: 'application_executed',
        provenanceSummary: 'All unit checks passed',
        rawPayload: 'Final validated code',
        validationPassed: true
      });

      // Complete step
      const result = await scheduler.completeStep(STEP_1, { output: 'Success' });
      expect(result.step.status).toBe('completed');

      // Verify execution record was atomically transitioned to completed
      const execRow = await db.query<any>('SELECT * FROM step_execution_records WHERE id = $1;', [attempt.id]);
      expect(execRow.rows[0].execution_state).toBe('completed');
      expect(execRow.rows[0].completed_at).toBeDefined();
    });

    it('scheduler.retryStep() enforces uncertainty check on uncertain prior attempts', async () => {
      const attempt = await dispatchService.dispatchAttempt({
        projectId: PROJ_ID,
        workflowRunId: RUN_ID,
        workflowStepId: STEP_1,
        executionType: 'local_ollama',
        provider: 'ollama',
        modelId: 'llama3:8b',
        contextSnapshotId: SNAP_ID,
        ...defaultHashes,
        promptContent: 'Uncertain execution'
      });

      await dispatchService.transitionExecutionState(attempt.id, 'local_dispatching');
      await dispatchService.transitionExecutionState(attempt.id, 'submission_outcome_uncertain');
      await dispatchService.transitionExecutionState(attempt.id, 'failed', { isOutcomeUncertain: true });

      // Mark step status to failed so it is eligible for retry check
      await db.query("UPDATE workflow_steps SET status = 'failed' WHERE id = $1;", [STEP_1]);

      // Calling scheduler.retryStep without authorization must be blocked
      await expect(
        scheduler.retryStep(STEP_1)
      ).rejects.toThrow(/UNCERTAIN_RETRY_BLOCKED/);
    });
  });
});
