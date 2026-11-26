-- MindMesh Phase 5: Adaptive Intelligence & Cross-Project Knowledge
-- Migration 005: Controlled Cross-Project Knowledge Sharing Engine

CREATE TABLE IF NOT EXISTS cross_project_shares (
  id TEXT PRIMARY KEY,
  source_project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  sharing_scope TEXT NOT NULL CHECK (sharing_scope IN ('project_private', 'selected_projects', 'authorized_project_wide', 'revoked')),
  target_project_ids TEXT NOT NULL DEFAULT '[]',
  sharing_category TEXT NOT NULL CHECK (sharing_category IN (
    'architectural_pattern',
    'technical_solution',
    'design_decision',
    'implementation_pattern',
    'troubleshooting_procedure',
    'lesson_learned',
    'project_template',
    'workflow_pattern',
    'testing_procedure'
  )),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  sanitized_content TEXT NOT NULL,
  raw_content_hash TEXT NOT NULL,
  sanitization_log TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL CHECK (status IN ('private', 'proposed', 'approved', 'shared', 'updated', 'revoked', 'archived')),
  proposed_by TEXT NOT NULL DEFAULT 'user',
  approved_by TEXT,
  approved_at TEXT,
  approval_notes TEXT,
  revoked_by TEXT,
  revoked_at TEXT,
  revocation_reason TEXT,
  compatibility_metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cross_project_share_history (
  id TEXT PRIMARY KEY,
  share_id TEXT NOT NULL REFERENCES cross_project_shares(id) ON DELETE CASCADE,
  transition TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_knowledge_adoptions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  share_id TEXT NOT NULL REFERENCES cross_project_shares(id) ON DELETE CASCADE,
  adoption_status TEXT NOT NULL CHECK (adoption_status IN ('adopted', 'excluded', 'reviewed')),
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  CONSTRAINT uq_project_adoption UNIQUE (project_id, share_id)
);

CREATE INDEX IF NOT EXISTS idx_cps_source ON cross_project_shares(source_project_id);
CREATE INDEX IF NOT EXISTS idx_cps_status ON cross_project_shares(status);
CREATE INDEX IF NOT EXISTS idx_cps_scope ON cross_project_shares(sharing_scope);
CREATE INDEX IF NOT EXISTS idx_cps_category ON cross_project_shares(sharing_category);
CREATE INDEX IF NOT EXISTS idx_cps_history_share ON cross_project_share_history(share_id);
CREATE INDEX IF NOT EXISTS idx_pka_project ON project_knowledge_adoptions(project_id);
