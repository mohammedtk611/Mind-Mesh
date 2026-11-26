-- MindMesh Phase 5: Adaptive Intelligence & Evidence-Based Learning
-- Migration 006: Adaptive Learning, Performance Profiling, Routing & Configuration Management

CREATE TABLE IF NOT EXISTS learning_evidence_records (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
  agent_role TEXT NOT NULL,
  agent_version TEXT NOT NULL DEFAULT '1.0.0',
  provider TEXT NOT NULL,
  task_category TEXT NOT NULL CHECK (task_category IN ('coding', 'testing', 'security', 'review', 'architecture', 'planning', 'general')),
  task_complexity TEXT NOT NULL CHECK (task_complexity IN ('low', 'medium', 'high', 'critical')) DEFAULT 'medium',
  trust_level TEXT NOT NULL CHECK (trust_level IN ('user_confirmed', 'application_executed', 'test_verified', 'externally_verified', 'reviewer_assessed', 'assistant_reported', 'inferred')),
  signal_type TEXT NOT NULL,
  outcome_value REAL NOT NULL,
  latency_ms INTEGER DEFAULT 0,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS routing_recommendations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  task_category TEXT NOT NULL,
  task_complexity TEXT NOT NULL,
  recommended_agent_role TEXT NOT NULL,
  recommended_agent_id TEXT,
  recommended_provider TEXT NOT NULL,
  recommended_workflow_template TEXT,
  recommended_retrieval_strategy TEXT,
  requires_independent_reviewer INTEGER NOT NULL DEFAULT 0,
  confidence_score REAL NOT NULL,
  sample_size INTEGER NOT NULL DEFAULT 0,
  reasoning TEXT NOT NULL,
  is_cold_start INTEGER NOT NULL DEFAULT 0,
  user_action TEXT NOT NULL CHECK (user_action IN ('pending', 'accepted', 'rejected', 'overridden')) DEFAULT 'pending',
  overridden_agent_id TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE TABLE IF NOT EXISTS adaptive_config_proposals (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  proposal_type TEXT NOT NULL CHECK (proposal_type IN ('agent_instructions', 'routing_weights', 'workflow_rules', 'reviewer_selection', 'retrieval_params')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  current_version INTEGER NOT NULL DEFAULT 1,
  proposed_version INTEGER NOT NULL,
  current_config TEXT NOT NULL,
  proposed_config TEXT NOT NULL,
  evidence_summary TEXT NOT NULL,
  expected_benefits TEXT NOT NULL,
  possible_risks TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('proposed', 'under_evaluation', 'ready_for_approval', 'approved', 'rejected', 'applied', 'rolled_back')),
  approved_by TEXT,
  approved_at TEXT,
  approval_hash TEXT,
  applied_by TEXT,
  applied_at TEXT,
  rollback_reference_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS adaptive_config_versions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  proposal_id TEXT REFERENCES adaptive_config_proposals(id) ON DELETE SET NULL,
  config_type TEXT NOT NULL,
  version INTEGER NOT NULL,
  config_data TEXT NOT NULL,
  applied_by TEXT NOT NULL,
  applied_at TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  rollback_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_ler_project ON learning_evidence_records(project_id);
CREATE INDEX IF NOT EXISTS idx_ler_agent ON learning_evidence_records(agent_role, provider, task_category);
CREATE INDEX IF NOT EXISTS idx_ler_trust ON learning_evidence_records(trust_level);
CREATE INDEX IF NOT EXISTS idx_rr_project ON routing_recommendations(project_id);
CREATE INDEX IF NOT EXISTS idx_rr_task ON routing_recommendations(task_id);
CREATE INDEX IF NOT EXISTS idx_rr_action ON routing_recommendations(user_action);
CREATE INDEX IF NOT EXISTS idx_acp_project ON adaptive_config_proposals(project_id);
CREATE INDEX IF NOT EXISTS idx_acp_status ON adaptive_config_proposals(status);
CREATE INDEX IF NOT EXISTS idx_acv_project_type ON adaptive_config_versions(project_id, config_type, active);
