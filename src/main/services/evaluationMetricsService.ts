import { SqliteDatabase } from '../db/sqliteConnection';
import {
  WorkflowEvaluation,
  ProjectPerformanceDashboard
} from '../../shared/types';

export class EvaluationMetricsService {
  private db: SqliteDatabase;

  constructor(db?: SqliteDatabase) {
    this.db = db || SqliteDatabase.getInstance();
  }

  public async recordEvaluation(data: {
    projectId: string;
    executionId?: string;
    taskId?: string;
    completionType: 'claimed' | 'application_executed' | 'test_verified' | 'user_approved';
    isVerified: boolean;
    durationMs: number;
    stepsTaken: number;
    toolFailures: number;
    unsupportedClaimsCount: number;
    evaluationNotes?: string;
  }): Promise<WorkflowEvaluation> {
    await this.db.initialize();
    const id = `eval-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    await this.db.query(`
      INSERT INTO workflow_evaluations (
        id, project_id, execution_id, task_id, completion_type, is_verified,
        duration_ms, steps_taken, tool_failures, unsupported_claims_count,
        evaluation_notes, evaluated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12);
    `, [
      id,
      data.projectId,
      data.executionId || null,
      data.taskId || null,
      data.completionType,
      data.isVerified ? 1 : 0,
      data.durationMs,
      data.stepsTaken,
      data.toolFailures,
      data.unsupportedClaimsCount,
      data.evaluationNotes || null,
      now
    ]);

    return {
      id,
      projectId: data.projectId,
      executionId: data.executionId,
      taskId: data.taskId,
      completionType: data.completionType,
      isVerified: data.isVerified,
      durationMs: data.durationMs,
      stepsTaken: data.stepsTaken,
      toolFailures: data.toolFailures,
      unsupportedClaimsCount: data.unsupportedClaimsCount,
      evaluationNotes: data.evaluationNotes,
      evaluatedAt: now
    };
  }

  public async getProjectPerformanceDashboard(projectId: string): Promise<ProjectPerformanceDashboard> {
    await this.db.initialize();
    const res = await this.db.query<any>(
      'SELECT * FROM workflow_evaluations WHERE project_id = $1 ORDER BY evaluated_at DESC LIMIT 100;',
      [projectId]
    );

    const evals: WorkflowEvaluation[] = res.rows.map(r => ({
      id: r.id,
      projectId: r.project_id,
      executionId: r.execution_id,
      taskId: r.task_id,
      completionType: r.completion_type,
      isVerified: Boolean(r.is_verified),
      durationMs: r.duration_ms,
      stepsTaken: r.steps_taken,
      toolFailures: r.tool_failures,
      unsupportedClaimsCount: r.unsupported_claims_count,
      evaluationNotes: r.evaluation_notes,
      evaluatedAt: r.evaluated_at
    }));

    const total = evals.length;
    let claimed = 0;
    let appExecuted = 0;
    let testVerified = 0;
    let userApproved = 0;
    let totalDuration = 0;
    let totalToolFailures = 0;
    let totalUnsupportedClaims = 0;

    for (const e of evals) {
      if (e.completionType === 'claimed') claimed++;
      if (e.completionType === 'application_executed') appExecuted++;
      if (e.completionType === 'test_verified') testVerified++;
      if (e.completionType === 'user_approved') userApproved++;
      totalDuration += e.durationMs;
      totalToolFailures += e.toolFailures;
      totalUnsupportedClaims += e.unsupportedClaimsCount;
    }

    return {
      totalExecutions: total,
      claimedCompletions: claimed,
      applicationExecutedCompletions: appExecuted,
      testVerifiedCompletions: testVerified,
      userApprovedCompletions: userApproved,
      overallVerifiedRate: total > 0 ? Math.round((testVerified / total) * 100) / 100 : 0,
      avgDurationMs: total > 0 ? Math.round(totalDuration / total) : 0,
      toolFailureRate: total > 0 ? Math.round((totalToolFailures / total) * 100) / 100 : 0,
      unsupportedClaimsRate: total > 0 ? Math.round((totalUnsupportedClaims / total) * 100) / 100 : 0,
      recentEvaluations: evals.slice(0, 20)
    };
  }
}
