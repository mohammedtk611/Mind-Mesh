-- Phase 3: Orchestration, Reviews, and Conflicts
CREATE TABLE IF NOT EXISTS workflow_definitions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  template_type TEXT NOT NULL,
  config TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workflow_runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  workflow_definition_id TEXT REFERENCES workflow_definitions(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  template_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  current_step_index INTEGER NOT NULL DEFAULT 0,
  context_snapshot_id TEXT REFERENCES context_snapshots(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  error_message TEXT
);

CREATE TABLE IF NOT EXISTS workflow_steps (
  id TEXT PRIMARY KEY,
  workflow_run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  step_index INTEGER NOT NULL,
  name TEXT NOT NULL,
  step_type TEXT NOT NULL,
  assigned_assistant_id TEXT,
  provider TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  depends_on_step_ids TEXT NOT NULL DEFAULT '[]',
  prompt_prepared TEXT NOT NULL DEFAULT '',
  context_package TEXT NOT NULL DEFAULT '{}',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  created_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT,
  error_message TEXT
);

CREATE TABLE IF NOT EXISTS assistant_responses (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  workflow_run_id TEXT REFERENCES workflow_runs(id) ON DELETE SET NULL,
  workflow_step_id TEXT REFERENCES workflow_steps(id) ON DELETE SET NULL,
  provider TEXT NOT NULL,
  assistant_id TEXT,
  capture_method TEXT NOT NULL DEFAULT 'manual_paste',
  raw_content TEXT NOT NULL,
  structured_output TEXT NOT NULL DEFAULT '{}',
  verification_status TEXT NOT NULL DEFAULT 'unverified',
  review_status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  workflow_run_id TEXT REFERENCES workflow_runs(id) ON DELETE SET NULL,
  workflow_step_id TEXT REFERENCES workflow_steps(id) ON DELETE SET NULL,
  response_id TEXT REFERENCES assistant_responses(id) ON DELETE CASCADE,
  reviewer_assistant_id TEXT,
  reviewer_provider TEXT NOT NULL,
  criteria_version TEXT NOT NULL DEFAULT '1.0',
  status TEXT NOT NULL DEFAULT 'pending',
  findings TEXT NOT NULL DEFAULT '[]',
  unsupported_claims TEXT NOT NULL DEFAULT '[]',
  conflict_ids TEXT NOT NULL DEFAULT '[]',
  human_approval_status TEXT NOT NULL DEFAULT 'pending',
  human_notes TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conflicts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  entity_a_type TEXT NOT NULL,
  entity_a_id TEXT NOT NULL,
  entity_b_type TEXT NOT NULL,
  entity_b_id TEXT NOT NULL,
  description TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning',
  status TEXT NOT NULL DEFAULT 'open',
  resolution TEXT,
  resolved_by TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_workflow_runs_project ON workflow_runs(project_id);
CREATE INDEX IF NOT EXISTS idx_workflow_steps_run ON workflow_steps(workflow_run_id);
CREATE INDEX IF NOT EXISTS idx_responses_project ON assistant_responses(project_id);
CREATE INDEX IF NOT EXISTS idx_responses_task ON assistant_responses(task_id);
CREATE INDEX IF NOT EXISTS idx_reviews_response ON reviews(response_id);
CREATE INDEX IF NOT EXISTS idx_conflicts_project ON conflicts(project_id);
