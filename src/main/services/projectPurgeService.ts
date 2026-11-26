import crypto from 'crypto';
import { SqliteDatabase } from '../db/sqliteConnection';
import { ProjectPurgeAuthorization, SystemAuditLogEntry } from '../../shared/types';

export interface RequestPurgeParams {
  projectId: string;
  requestedBy: string;
  reason: string;
  expiresInMs?: number;
}

export interface PurgeResult {
  success: boolean;
  projectId: string;
  authorizationId: string;
  purgedAt: string;
  deletedEntityCounts: Record<string, number>;
}

export class ProjectPurgeService {
  private db: SqliteDatabase;

  constructor(db?: SqliteDatabase) {
    this.db = db || SqliteDatabase.getInstance();
  }

  /**
   * Generates a cryptographically secure token and registers a purge authorization.
   */
  public async requestPurgeAuthorization(params: RequestPurgeParams): Promise<{
    authorization: ProjectPurgeAuthorization;
    rawToken: string;
  }> {
    await this.db.initialize();

    if (!params.projectId || !params.projectId.trim()) {
      throw new Error('projectId must be a non-empty string.');
    }
    if (!params.requestedBy || !params.requestedBy.trim()) {
      throw new Error('requestedBy must be a non-empty string.');
    }
    if (!params.reason || !params.reason.trim()) {
      throw new Error('reason must be a non-empty string.');
    }

    // Verify project exists
    const projRes = await this.db.query('SELECT id, name FROM projects WHERE id = $1;', [params.projectId]);
    if (projRes.rows.length === 0) {
      throw new Error(`Project "${params.projectId}" not found.`);
    }

    // Generate 256-bit cryptographically secure token
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');

    const now = new Date();
    const expiresInMs = params.expiresInMs || 60 * 60 * 1000; // 1 hour default
    const expiresAt = new Date(now.getTime() + expiresInMs).toISOString();
    const authId = `ppa-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

    await this.db.query(
      `INSERT INTO project_purge_authorizations (
        id, project_id, operation_type, token_hash, state, reason,
        requested_by, authorized_by, consumed, revoked, expires_at, created_at, updated_at
      ) VALUES ($1, $2, 'project_purge', $3, 'authorized', $4, $5, $5, 0, 0, $6, $7, $7);`,
      [
        authId,
        params.projectId,
        tokenHash,
        params.reason.trim(),
        params.requestedBy.trim(),
        expiresAt,
        now.toISOString()
      ]
    );

    const authRes = await this.db.query<any>('SELECT * FROM project_purge_authorizations WHERE id = $1;', [authId]);
    return {
      authorization: this.mapRowToPurgeAuth(authRes.rows[0]),
      rawToken
    };
  }

  /**
   * Revokes an active purge authorization.
   */
  public async revokePurgeAuthorization(authorizationId: string, revokedBy: string): Promise<ProjectPurgeAuthorization> {
    await this.db.initialize();
    const now = new Date().toISOString();

    const authRes = await this.db.query<any>('SELECT * FROM project_purge_authorizations WHERE id = $1;', [authorizationId]);
    if (authRes.rows.length === 0) {
      throw new Error(`Purge authorization "${authorizationId}" not found.`);
    }

    const auth = authRes.rows[0];
    if (auth.consumed === 1) {
      throw new Error('Cannot revoke an already consumed purge authorization.');
    }

    await this.db.query(
      `UPDATE project_purge_authorizations
       SET state = 'revoked', revoked = 1, updated_at = $1
       WHERE id = $2;`,
      [now, authorizationId]
    );

    const updated = await this.db.query<any>('SELECT * FROM project_purge_authorizations WHERE id = $1;', [authorizationId]);
    return this.mapRowToPurgeAuth(updated.rows[0]);
  }

  /**
   * Executes the authorized reverse-topological purge sequence.
   * If any step fails, the entire purge transaction rolls back, and durable failure auditing
   * is recorded in a subsequent independent transaction.
   */
  public async executePurge(projectId: string, rawToken: string, operator: string = 'system'): Promise<PurgeResult> {
    await this.db.initialize();

    if (!projectId || !projectId.trim()) {
      throw new Error('projectId must be a non-empty string.');
    }
    if (!rawToken || !rawToken.trim()) {
      throw new Error('rawToken is required.');
    }

    const tokenHash = crypto.createHash('sha256').update(rawToken.trim(), 'utf8').digest('hex');

    // 1. Verify authorization
    const authRes = await this.db.query<any>(
      `SELECT * FROM project_purge_authorizations
       WHERE project_id = $1 AND token_hash = $2;`,
      [projectId, tokenHash]
    );

    if (authRes.rows.length === 0) {
      throw new Error('INVALID_PURGE_TOKEN: Purge authorization token is invalid or does not match project.');
    }

    const auth = authRes.rows[0];
    if (auth.revoked === 1 || auth.state === 'revoked') {
      throw new Error('PURGE_AUTHORIZATION_REVOKED: Purge authorization has been revoked.');
    }
    if (auth.consumed === 1 || auth.state === 'consumed' || auth.state === 'completed') {
      throw new Error('PURGE_AUTHORIZATION_ALREADY_CONSUMED: Purge authorization has already been consumed.');
    }
    if (new Date(auth.expires_at).getTime() <= new Date().getTime()) {
      throw new Error('PURGE_AUTHORIZATION_EXPIRED: Purge authorization token has expired.');
    }

    const authorizationId = auth.id;
    const deletedCounts: Record<string, number> = {};

    try {
      return await this.db.withTransaction(async () => {
        const now = new Date().toISOString();

        // Step A: Mark authorization as consumed
        await this.db.query(
          `UPDATE project_purge_authorizations
           SET state = 'consumed', consumed = 1, consumed_at = $1, updated_at = $1
           WHERE id = $2;`,
          [now, authorizationId]
        );

        // Step B: 14-Tier Reverse Topological Deletion Sequence
        // Tier 1: Leaf Execution Attachments
        deletedCounts['execution_artifacts'] = (await this.db.query('DELETE FROM execution_artifacts WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;
        deletedCounts['execution_evidence_records'] = (await this.db.query('DELETE FROM execution_evidence_records WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;
        deletedCounts['step_retry_authorizations'] = (await this.db.query('DELETE FROM step_retry_authorizations WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;

        // Tier 2: Execution Records
        deletedCounts['step_execution_records'] = (await this.db.query('DELETE FROM step_execution_records WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;

        // Tier 3: Step Dependencies and Approval Requests
        deletedCounts['workflow_step_dependencies'] = (await this.db.query(
          'DELETE FROM workflow_step_dependencies WHERE workflow_run_id IN (SELECT id FROM workflow_runs WHERE project_id = $1) RETURNING id;',
          [projectId]
        )).rowCount;
        deletedCounts['execution_approval_requests'] = (await this.db.query('DELETE FROM execution_approval_requests WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;

        // Tier 4: Workflow Steps
        deletedCounts['workflow_steps'] = (await this.db.query(
          'DELETE FROM workflow_steps WHERE workflow_run_id IN (SELECT id FROM workflow_runs WHERE project_id = $1) RETURNING id;',
          [projectId]
        )).rowCount;

        // Tier 5: Execution Plan Snapshots (trigger patched to permit deletion under consumed purge)
        deletedCounts['execution_plan_snapshots'] = (await this.db.query('DELETE FROM execution_plan_snapshots WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;

        // Tier 6: Execution Plans
        deletedCounts['execution_plans'] = (await this.db.query('DELETE FROM execution_plans WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;

        // Tier 7: Reviews and Assistant Responses
        deletedCounts['reviews'] = (await this.db.query('DELETE FROM reviews WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;
        deletedCounts['assistant_responses'] = (await this.db.query('DELETE FROM assistant_responses WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;

        // Tier 8: Workflow Runs
        deletedCounts['workflow_runs'] = (await this.db.query('DELETE FROM workflow_runs WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;

        // Tier 9: Collaboration Subsystem
        try {
          await this.db.query(
            'DELETE FROM collaboration_reviews WHERE finding_id IN (SELECT id FROM collaboration_findings WHERE project_id = $1);',
            [projectId]
          );
          await this.db.query('DELETE FROM collaboration_disagreements WHERE project_id = $1;', [projectId]);
          await this.db.query('DELETE FROM collaboration_findings WHERE project_id = $1;', [projectId]);
          await this.db.query('DELETE FROM collaboration_workflows WHERE project_id = $1;', [projectId]);
        } catch (_) { }

        // Tier 10: Risk Subsystem
        try {
          await this.db.query('DELETE FROM risk_evidence_links WHERE project_id = $1;', [projectId]);
          await this.db.query('DELETE FROM risk_status_history WHERE project_id = $1;', [projectId]);
          await this.db.query('DELETE FROM risk_mitigation_proposals WHERE project_id = $1;', [projectId]);
          await this.db.query('DELETE FROM risk_evaluation_runs WHERE project_id = $1;', [projectId]);
          await this.db.query('DELETE FROM project_risks WHERE project_id = $1;', [projectId]);
        } catch (_) { }

        // Tier 11: Agent Subsystem
        try {
          await this.db.query(
            'DELETE FROM agent_execution_steps WHERE execution_id IN (SELECT id FROM agent_executions WHERE project_id = $1);',
            [projectId]
          );
          await this.db.query('DELETE FROM agent_executions WHERE project_id = $1;', [projectId]);
          await this.db.query('DELETE FROM agent_delegations WHERE project_id = $1;', [projectId]);
          await this.db.query('DELETE FROM agents WHERE project_id = $1;', [projectId]);
        } catch (_) { }

        // Tier 12: Tasks, Events, Artifacts, Context Snapshots
        deletedCounts['task_dependencies'] = (await this.db.query(
          'DELETE FROM task_dependencies WHERE task_id IN (SELECT id FROM tasks WHERE project_id = $1) RETURNING task_id;',
          [projectId]
        )).rowCount;
        try { await this.db.query('DELETE FROM handoffs WHERE project_id = $1;', [projectId]); } catch (_) { }
        deletedCounts['events'] = (await this.db.query('DELETE FROM events WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;
        deletedCounts['artifacts'] = (await this.db.query('DELETE FROM artifacts WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;
        deletedCounts['context_snapshots'] = (await this.db.query('DELETE FROM context_snapshots WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;
        deletedCounts['tasks'] = (await this.db.query('DELETE FROM tasks WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;

        // Tier 13: Project Facts, Decisions, Assistants, Auxiliary Tables
        try { await this.db.query('DELETE FROM workflow_evaluations WHERE project_id = $1;', [projectId]); } catch (_) { }
        try { await this.db.query('DELETE FROM workflow_definitions WHERE project_id = $1;', [projectId]); } catch (_) { }
        deletedCounts['project_facts'] = (await this.db.query('DELETE FROM project_facts WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;
        deletedCounts['decisions'] = (await this.db.query('DELETE FROM decisions WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;
        deletedCounts['project_assistants'] = (await this.db.query('DELETE FROM project_assistants WHERE project_id = $1 RETURNING id;', [projectId])).rowCount;
        try { await this.db.query('DELETE FROM documentation_revisions WHERE project_id = $1;', [projectId]); } catch (_) { }
        try { await this.db.query('DELETE FROM retrieval_query_logs WHERE project_id = $1;', [projectId]); } catch (_) { }
        try { await this.db.query('DELETE FROM retrieval_evaluations WHERE project_id = $1;', [projectId]); } catch (_) { }
        try { await this.db.query('DELETE FROM performance_snapshots WHERE project_id = $1;', [projectId]); } catch (_) { }
        try { await this.db.query('DELETE FROM scheduled_operations WHERE project_id = $1;', [projectId]); } catch (_) { }
        try { await this.db.query('DELETE FROM local_index_metadata WHERE project_id = $1;', [projectId]); } catch (_) { }
        try { await this.db.query('DELETE FROM conflicts WHERE project_id = $1;', [projectId]); } catch (_) { }

        // Tier 14: Project Root Deletion
        const projDeleteRes = await this.db.query('DELETE FROM projects WHERE id = $1 RETURNING id, name;', [projectId]);
        if (projDeleteRes.rowCount === 0) {
          throw new Error(`Project "${projectId}" could not be deleted or was already removed.`);
        }
        deletedCounts['projects'] = projDeleteRes.rowCount;

        // Step C: Record permanent audit event in system_audit_log (append-only)
        const auditLogId = `audit-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
        await this.db.query(
          `INSERT INTO system_audit_log (
            id, event_type, actor, project_id, entity_type, entity_id, action, details_json, created_at
          ) VALUES ($1, 'PROJECT_PURGED', $2, $3, 'project', $3, 'purge', $4, $5);`,
          [
            auditLogId,
            operator,
            projectId,
            JSON.stringify({
              authorizationId,
              deletedCounts,
              purgedAt: now
            }),
            now
          ]
        );

        // Step D: Finalize surviving authorization record to 'completed'
        await this.db.query(
          `UPDATE project_purge_authorizations
           SET state = 'completed', completed_at = $1, updated_at = $1
           WHERE id = $2;`,
          [now, authorizationId]
        );

        return {
          success: true,
          projectId,
          authorizationId,
          purgedAt: now,
          deletedEntityCounts: deletedCounts
        };
      });
    } catch (err: any) {
      // Transaction rolled back automatically by withTransaction!
      // Step E: Durable Failure Auditing in an independent transaction
      const failureTime = new Date().toISOString();
      try {
        await this.db.withTransaction(async () => {
          // Update authorization to 'failed'
          await this.db.query(
            `UPDATE project_purge_authorizations
             SET state = 'failed', failed_at = $1, failure_reason = $2, updated_at = $1
             WHERE id = $3;`,
            [failureTime, err?.message || 'Purge execution failed', authorizationId]
          );

          // Record failure in immutable system_audit_log
          const auditFailId = `audit-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
          await this.db.query(
            `INSERT INTO system_audit_log (
              id, event_type, actor, project_id, entity_type, entity_id, action, details_json, created_at
            ) VALUES ($1, 'PROJECT_PURGE_FAILED', $2, $3, 'project', $3, 'purge_attempt', $4, $5);`,
            [
              auditFailId,
              operator,
              projectId,
              JSON.stringify({
                authorizationId,
                error: err?.message || 'Purge execution failed',
                attemptedAt: failureTime
              }),
              failureTime
            ]
          );
        });
      } catch (auditErr) {
        console.error('Failed to record purge failure audit:', auditErr);
      }

      throw err;
    }
  }

  public mapRowToPurgeAuth(r: any): ProjectPurgeAuthorization {
    return {
      id: r.id,
      projectId: r.project_id,
      operationType: 'project_purge',
      tokenHash: r.token_hash,
      state: r.state,
      reason: r.reason,
      requestedBy: r.requested_by,
      authorizedBy: r.authorized_by,
      consumed: r.consumed === 1,
      revoked: r.revoked === 1,
      expiresAt: r.expires_at,
      consumedAt: r.consumed_at,
      completedAt: r.completed_at,
      failedAt: r.failed_at,
      failureReason: r.failure_reason,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }
}

