-- MindMesh Phase 5: Intelligence and Performance Center
-- Migration 009: Metric Definitions, Retrieval Query Logs, Retrieval Evaluations, and Performance Snapshots

CREATE TABLE IF NOT EXISTS performance_metric_definitions (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN (
    'overview',
    'retrieval',
    'agent',
    'adaptive_routing',
    'collaboration',
    'predictive',
    'workflow',
    'security_tool',
    'system_health'
  )),
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  calculation_method TEXT NOT NULL,
  data_source TEXT NOT NULL,
  trust_tier TEXT NOT NULL CHECK (trust_tier IN (
    'assistant_reported',
    'application_executed',
    'test_verified',
    'user_approved',
    'externally_verified',
    'system_measured'
  )),
  time_window_default TEXT NOT NULL DEFAULT '30d',
  aggregation_behavior TEXT NOT NULL,
  exclusion_rules TEXT NOT NULL DEFAULT '',
  known_limitations TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '1.0.0',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS retrieval_query_logs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  retrieval_method TEXT NOT NULL DEFAULT 'lexical_graph_hybrid',
  query_terms TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  items_retrieved_count INTEGER NOT NULL DEFAULT 0,
  items_included_count INTEGER NOT NULL DEFAULT 0,
  items_excluded_count INTEGER NOT NULL DEFAULT 0,
  total_token_estimate INTEGER NOT NULL DEFAULT 0,
  token_budget INTEGER NOT NULL DEFAULT 3000,
  cross_project_included INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS retrieval_evaluations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  dataset_version TEXT NOT NULL,
  configuration_version TEXT NOT NULL DEFAULT 'v1.0',
  sample_size INTEGER NOT NULL,
  sample_size_sufficient INTEGER NOT NULL DEFAULT 1,
  precision_at_k REAL NOT NULL,
  recall_at_k REAL NOT NULL,
  ndcg_at_k REAL NOT NULL,
  k_value INTEGER NOT NULL DEFAULT 5,
  evaluation_notes TEXT,
  evaluated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS performance_snapshots (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  snapshot_date TEXT NOT NULL,
  category TEXT NOT NULL,
  metrics_payload TEXT NOT NULL,
  calculation_version TEXT NOT NULL DEFAULT 'v1.0',
  created_at TEXT NOT NULL,
  UNIQUE(project_id, snapshot_date, category)
);

-- Compound and foreign-key indexes for efficient operational querying
CREATE INDEX IF NOT EXISTS idx_metric_defs_category ON performance_metric_definitions(category);
CREATE INDEX IF NOT EXISTS idx_retrieval_logs_project_time ON retrieval_query_logs(project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_retrieval_evals_project_time ON retrieval_evaluations(project_id, evaluated_at);
CREATE INDEX IF NOT EXISTS idx_perf_snapshots_project_date ON performance_snapshots(project_id, snapshot_date);

-- Seed authoritative metric definitions
INSERT OR IGNORE INTO performance_metric_definitions (
  id, category, name, description, calculation_method, data_source, trust_tier, time_window_default, aggregation_behavior, exclusion_rules, known_limitations, version, created_at, updated_at
) VALUES 
(
  'agent_test_verified_rate',
  'agent',
  'Test-Verified Completion Rate',
  'Percentage of agent task completions that were verified by actual automated test execution returning exit code 0.',
  'COUNT(test_verified_completions) / COUNT(total_executions)',
  'workflow_evaluations(completion_type = "test_verified", is_verified = 1)',
  'test_verified',
  '30d',
  'SUM verified / SUM total across selected time window',
  'Excludes executions without an associated automated test suite',
  'Requires tests to exist for the task - does not measure code elegance or performance',
  '1.0.0',
  '2026-11-18T00:00:00.000Z',
  '2026-11-18T00:00:00.000Z'
),
(
  'agent_assistant_claimed_rate',
  'agent',
  'Assistant-Claimed Completion Rate',
  'Percentage of tasks claimed as completed by the assistant without independent programmatic verification.',
  'COUNT(claimed_completions) / COUNT(total_executions)',
  'workflow_evaluations(completion_type = "claimed")',
  'assistant_reported',
  '30d',
  'SUM claimed / SUM total across selected time window',
  'Never treated as proof of actual success',
  'Prone to hallucination - self-reported completions must not be used for routing without test verification',
  '1.0.0',
  '2026-11-18T00:00:00.000Z',
  '2026-11-18T00:00:00.000Z'
),
(
  'retrieval_precision_at_k',
  'retrieval',
  'Retrieval Precision@K',
  'Proportion of top-K retrieved context items that are relevant to the targeted task.',
  'COUNT(relevant_retrieved_in_top_k) / K',
  'retrieval_evaluations(precision_at_k, k_value)',
  'system_measured',
  '30d',
  'Average precision across benchmark queries',
  'Evaluated on labeled evaluation sets, not inferred from raw retrieval volume',
  'Requires labeled ground-truth relevance judgements in evaluation datasets',
  '1.0.0',
  '2026-11-18T00:00:00.000Z',
  '2026-11-18T00:00:00.000Z'
),
(
  'workflow_completion_rate',
  'workflow',
  'Workflow Completion Rate',
  'Percentage of initiated workflow executions that successfully executed all steps to completion.',
  'COUNT(workflow_runs WHERE status = "completed") / COUNT(workflow_runs)',
  'workflow_runs(status)',
  'application_executed',
  '30d',
  'Ratio of completed to total workflow runs',
  'Incomplete, running, and cancelled workflows are strictly not counted as completed',
  'Does not evaluate whether workflow output was approved by user',
  '1.0.0',
  '2026-11-18T00:00:00.000Z',
  '2026-11-18T00:00:00.000Z'
),
(
  'collaboration_unresolved_disagreements',
  'collaboration',
  'Unresolved Disagreement Count',
  'Number of multi-agent collaboration disputes that remain open or escalated without user resolution.',
  'COUNT(collaboration_disagreements WHERE status IN ("open", "escalated"))',
  'collaboration_disagreements(status)',
  'system_measured',
  'all',
  'Current count of active open/escalated disagreements',
  'Excludes resolved agreements (accepted_original, accept_challenge, compromise)',
  'Disagreements are valuable signals and should not be artificially suppressed to zero',
  '1.0.0',
  '2026-11-18T00:00:00.000Z',
  '2026-11-18T00:00:00.000Z'
),
(
  'predictive_risk_accuracy',
  'predictive',
  'Predictive Risk Precision',
  'Ratio of predicted risks that materialized or were mitigated before occurrence relative to all predicted risks.',
  '(true_positives + mitigated_before_occurrence) / (true_positives + false_positives)',
  'risk_evaluation_runs(precision_score, sample_size)',
  'system_measured',
  '30d',
  'Average precision across time-aware backtesting evaluation runs',
  'Requires chronological train/eval split to avoid future-data leakage - requires N >= 3',
  'If sample size N < 3, marked as insufficient data to avoid misleading metrics',
  '1.0.0',
  '2026-11-18T00:00:00.000Z',
  '2026-11-18T00:00:00.000Z'
),
(
  'tool_permission_denial_rate',
  'security_tool',
  'Tool Permission Denial Rate',
  'Proportion of tool invocations or actions rejected due to permission levels or unapproved execution.',
  'COUNT(tool_invocations WHERE status = "rejected") / COUNT(tool_invocations)',
  'tool_invocations(status, permission_level)',
  'system_measured',
  '30d',
  'Ratio of rejected invocations to total invocations',
  'Includes unauthorized file, network, command, or git executions',
  'High denial rates may indicate misconfigured agent capability envelopes',
  '1.0.0',
  '2026-11-18T00:00:00.000Z',
  '2026-11-18T00:00:00.000Z'
),
(
  'scheduler_uptime_health',
  'system_health',
  'Scheduler Job Health Rate',
  'Percentage of active scheduled monitoring operations with no consecutive failures in recent execution.',
  'COUNT(scheduled_operations WHERE status = "active" AND (last_status = "success" OR last_status IS NULL)) / COUNT(scheduled_operations WHERE status = "active")',
  'scheduled_operations(status, last_status)',
  'system_measured',
  '30d',
  'Ratio of healthy active jobs to total active jobs',
  'Excludes disabled or paused jobs',
  'Tracks schedule compliance and execution window health',
  '1.0.0',
  '2026-11-18T00:00:00.000Z',
  '2026-11-18T00:00:00.000Z'
);
