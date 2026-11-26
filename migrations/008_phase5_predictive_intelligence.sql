-- MindMesh Phase 5: Predictive Project Intelligence and Risk Detection
-- Migration 008: Project Risks, Evidence Links, Status History, Mitigation Proposals, and Evaluation Runs

CREATE TABLE IF NOT EXISTS project_risks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL,
  risk_category TEXT NOT NULL CHECK (risk_category IN (
    'task_delay',
    'dependency',
    'workflow',
    'quality_regression',
    'decision_knowledge',
    'resource_coordination'
  )),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN (
    'informational',
    'low',
    'medium',
    'high',
    'critical'
  )),
  likelihood REAL NOT NULL DEFAULT 0.5,
  confidence REAL NOT NULL DEFAULT 0.8,
  uncertainty TEXT NOT NULL DEFAULT 'low' CHECK (uncertainty IN ('low', 'medium', 'high')),
  detection_method TEXT NOT NULL CHECK (detection_method IN (
    'deterministic_rule',
    'dependency_graph_analysis',
    'statistical_trend',
    'multi_agent_assessment'
  )),
  detection_rule_version TEXT NOT NULL DEFAULT 'v1.0',
  status TEXT NOT NULL CHECK (status IN (
    'detected',
    'under_review',
    'acknowledged',
    'mitigation_proposed',
    'mitigation_in_progress',
    'resolved',
    'dismissed',
    'expired',
    'reopened'
  )) DEFAULT 'detected',
  affected_records TEXT NOT NULL DEFAULT '[]',
  supporting_evidence TEXT NOT NULL DEFAULT '[]',
  recommended_mitigation TEXT NOT NULL DEFAULT '{}',
  evaluation_outcome TEXT CHECK (evaluation_outcome IN (
    'true_positive',
    'false_positive',
    'mitigated_before_occurrence',
    'unobserved',
    'pending'
  )) DEFAULT 'pending',
  first_detected_at TEXT NOT NULL,
  last_evaluated_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT,
  resolution_notes TEXT,
  dismissed_reason TEXT
);

CREATE TABLE IF NOT EXISTS risk_evidence_links (
  id TEXT PRIMARY KEY,
  risk_id TEXT NOT NULL REFERENCES project_risks(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  evidence_type TEXT NOT NULL,
  source_table TEXT NOT NULL,
  source_id TEXT NOT NULL,
  snippet TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS risk_status_history (
  id TEXT PRIMARY KEY,
  risk_id TEXT NOT NULL REFERENCES project_risks(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  changed_by_type TEXT NOT NULL CHECK (changed_by_type IN ('user', 'system', 'agent')),
  changed_by_id TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  evidence TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS risk_mitigation_proposals (
  id TEXT PRIMARY KEY,
  risk_id TEXT NOT NULL REFERENCES project_risks(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  action_summary TEXT NOT NULL,
  expected_benefit TEXT NOT NULL,
  potential_downside TEXT NOT NULL,
  required_permission TEXT NOT NULL,
  requires_user_approval INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('proposed', 'accepted', 'rejected', 'executed', 'superseded')) DEFAULT 'proposed',
  decided_by TEXT,
  decided_at TEXT,
  decision_notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS risk_evaluation_runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  eval_split_timestamp TEXT NOT NULL,
  total_risks_evaluated INTEGER NOT NULL DEFAULT 0,
  true_positives INTEGER NOT NULL DEFAULT 0,
  false_positives INTEGER NOT NULL DEFAULT 0,
  mitigated_count INTEGER NOT NULL DEFAULT 0,
  precision_rate REAL NOT NULL DEFAULT 0.0,
  recall_rate REAL NOT NULL DEFAULT 0.0,
  false_positive_rate REAL NOT NULL DEFAULT 0.0,
  lead_time_avg_hours REAL NOT NULL DEFAULT 0.0,
  category_breakdown TEXT NOT NULL DEFAULT '{}',
  sample_size_sufficient INTEGER NOT NULL DEFAULT 0,
  limitations_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pr_project ON project_risks(project_id);
CREATE INDEX IF NOT EXISTS idx_pr_status ON project_risks(status);
CREATE INDEX IF NOT EXISTS idx_pr_category ON project_risks(risk_category);
CREATE INDEX IF NOT EXISTS idx_pr_fingerprint ON project_risks(project_id, fingerprint);
CREATE INDEX IF NOT EXISTS idx_rel_risk ON risk_evidence_links(risk_id);
CREATE INDEX IF NOT EXISTS idx_rel_project ON risk_evidence_links(project_id);
CREATE INDEX IF NOT EXISTS idx_rsh_risk ON risk_status_history(risk_id);
CREATE INDEX IF NOT EXISTS idx_rmp_risk ON risk_mitigation_proposals(risk_id);
CREATE INDEX IF NOT EXISTS idx_rer_project ON risk_evaluation_runs(project_id);
