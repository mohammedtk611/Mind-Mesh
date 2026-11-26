-- Phase 4: Controlled Agent Execution, Local Intelligence, Advanced Automation, and Continuous Project Operations
-- Migration: 003_phase4_agent_execution.sql

CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  role_type TEXT NOT NULL DEFAULT 'custom',
  assigned_provider TEXT NOT NULL DEFAULT 'chatgpt',
  assigned_assistant_id TEXT REFERENCES project_assistants(id) ON DELETE SET NULL,
  role_instructions TEXT NOT NULL DEFAULT '',
  permission_level INTEGER NOT NULL DEFAULT 1,
  allowed_capabilities TEXT NOT NULL DEFAULT '[]',
  allowed_tools TEXT NOT NULL DEFAULT '[]',
  max_execution_steps INTEGER NOT NULL DEFAULT 10,
  timeout_seconds INTEGER NOT NULL DEFAULT 180,
  retry_policy TEXT NOT NULL DEFAULT '{"maxRetries": 3, "backoffMs": 1000}',
  required_approval_conditions TEXT NOT NULL DEFAULT '["file_modify", "file_delete", "code_execute", "git_commit"]',
  output_requirements TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_executions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  workflow_run_id TEXT REFERENCES workflow_runs(id) ON DELETE SET NULL,
  parent_execution_id TEXT REFERENCES agent_executions(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'created',
  current_step_index INTEGER NOT NULL DEFAULT 0,
  max_steps INTEGER NOT NULL DEFAULT 10,
  plan TEXT NOT NULL DEFAULT '{}',
  context_package TEXT NOT NULL DEFAULT '{}',
  started_at TEXT,
  completed_at TEXT,
  paused_at TEXT,
  cancellation_reason TEXT,
  error_message TEXT,
  result_summary TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_execution_steps (
  id TEXT PRIMARY KEY,
  execution_id TEXT NOT NULL REFERENCES agent_executions(id) ON DELETE CASCADE,
  step_index INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  tool_id TEXT,
  tool_input TEXT NOT NULL DEFAULT '{}',
  tool_output TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  approval_status TEXT NOT NULL DEFAULT 'none',
  approval_id TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unverified',
  error_message TEXT,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS authorized_workspaces (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  workspace_path TEXT NOT NULL,
  permission_level TEXT NOT NULL DEFAULT 'readonly',
  included_patterns TEXT NOT NULL DEFAULT '["**/*"]',
  excluded_patterns TEXT NOT NULL DEFAULT '["node_modules/**", ".git/**", "dist/**"]',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS file_change_history (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  execution_id TEXT REFERENCES agent_executions(id) ON DELETE SET NULL,
  step_id TEXT REFERENCES agent_execution_steps(id) ON DELETE SET NULL,
  workspace_id TEXT REFERENCES authorized_workspaces(id) ON DELETE SET NULL,
  file_path TEXT NOT NULL,
  operation TEXT NOT NULL,
  before_hash TEXT,
  after_hash TEXT,
  before_content TEXT,
  diff_patch TEXT,
  reason TEXT NOT NULL DEFAULT '',
  approval_id TEXT,
  rollback_status TEXT NOT NULL DEFAULT 'available',
  rolled_back_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tool_invocations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  execution_id TEXT REFERENCES agent_executions(id) ON DELETE SET NULL,
  step_id TEXT REFERENCES agent_execution_steps(id) ON DELETE SET NULL,
  agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
  tool_id TEXT NOT NULL,
  tool_version TEXT NOT NULL DEFAULT '1.0.0',
  permission_level INTEGER NOT NULL DEFAULT 1,
  risk_level TEXT NOT NULL DEFAULT 'low',
  input_summary TEXT NOT NULL DEFAULT '',
  raw_input TEXT NOT NULL DEFAULT '{}',
  output_summary TEXT NOT NULL DEFAULT '',
  raw_output TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'running',
  error_message TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  approved_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS approval_requests (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  execution_id TEXT REFERENCES agent_executions(id) ON DELETE CASCADE,
  step_id TEXT REFERENCES agent_execution_steps(id) ON DELETE SET NULL,
  request_type TEXT NOT NULL,
  description TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  requested_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS scheduled_operations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  operation_type TEXT NOT NULL,
  interval_seconds INTEGER NOT NULL DEFAULT 3600,
  max_iterations INTEGER NOT NULL DEFAULT 0,
  current_iteration INTEGER NOT NULL DEFAULT 0,
  execution_window_seconds INTEGER NOT NULL DEFAULT 300,
  permission_level INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  next_run_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  last_status TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS local_index_metadata (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  term_vector TEXT NOT NULL DEFAULT '{}',
  dense_embedding TEXT NOT NULL DEFAULT '[]',
  model_name TEXT NOT NULL DEFAULT 'local_lexical_semantic_v1',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workflow_evaluations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  execution_id TEXT REFERENCES agent_executions(id) ON DELETE SET NULL,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  completion_type TEXT NOT NULL,
  is_verified INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  steps_taken INTEGER NOT NULL DEFAULT 0,
  tool_failures INTEGER NOT NULL DEFAULT 0,
  unsupported_claims_count INTEGER NOT NULL DEFAULT 0,
  evaluation_notes TEXT,
  evaluated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agents_project ON agents(project_id);
CREATE INDEX IF NOT EXISTS idx_agent_executions_project ON agent_executions(project_id);
CREATE INDEX IF NOT EXISTS idx_agent_executions_status ON agent_executions(status);
CREATE INDEX IF NOT EXISTS idx_execution_steps_exec ON agent_execution_steps(execution_id);
CREATE INDEX IF NOT EXISTS idx_file_history_project ON file_change_history(project_id);
CREATE INDEX IF NOT EXISTS idx_tool_invocations_exec ON tool_invocations(execution_id);
CREATE INDEX IF NOT EXISTS idx_approval_requests_exec ON approval_requests(execution_id);
CREATE INDEX IF NOT EXISTS idx_approval_requests_status ON approval_requests(status);
CREATE INDEX IF NOT EXISTS idx_scheduled_ops_next ON scheduled_operations(next_run_at, status);
CREATE INDEX IF NOT EXISTS idx_local_index_project ON local_index_metadata(project_id, record_id);
CREATE INDEX IF NOT EXISTS idx_workflow_evals_project ON workflow_evaluations(project_id);
