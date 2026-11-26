-- MindMesh Phase 5: Advanced Multi-Agent Collaboration and Evidence-Based Review
-- Migration 007: Collaboration Workflows, Findings, Structured Disagreements, Reviews & Persistent Delegations

CREATE TABLE IF NOT EXISTS collaboration_workflows (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  workflow_type TEXT NOT NULL CHECK (workflow_type IN (
    'independent_analysis',
    'draft_and_critique',
    'specialist_review',
    'adversarial_review',
    'consensus_escalation'
  )),
  status TEXT NOT NULL CHECK (status IN (
    'pending',
    'running',
    'completed',
    'waiting_for_review',
    'waiting_for_user',
    'escalated',
    'cancelled',
    'failed'
  )),
  participating_agents TEXT NOT NULL DEFAULT '[]',
  max_review_rounds INTEGER NOT NULL DEFAULT 3,
  current_round INTEGER NOT NULL DEFAULT 1,
  config TEXT NOT NULL DEFAULT '{}',
  summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collaboration_findings (
  id TEXT PRIMARY KEY,
  collaboration_id TEXT NOT NULL REFERENCES collaboration_workflows(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  agent_id TEXT NOT NULL,
  agent_role TEXT NOT NULL,
  round_number INTEGER NOT NULL DEFAULT 1,
  finding_category TEXT NOT NULL CHECK (finding_category IN (
    'architecture',
    'security',
    'code_quality',
    'correctness',
    'performance',
    'testing',
    'documentation'
  )),
  finding_type TEXT NOT NULL CHECK (finding_type IN (
    'direct_observation',
    'source_derived',
    'inference',
    'assumption',
    'recommendation',
    'unverified_claim'
  )),
  claim TEXT NOT NULL,
  supporting_evidence TEXT NOT NULL DEFAULT '[]',
  counter_evidence TEXT NOT NULL DEFAULT '[]',
  confidence REAL NOT NULL DEFAULT 0.8,
  limitations TEXT NOT NULL DEFAULT '[]',
  severity TEXT NOT NULL CHECK (severity IN ('info', 'low', 'medium', 'high', 'critical')) DEFAULT 'info',
  review_status TEXT NOT NULL CHECK (review_status IN ('unreviewed', 'challenged', 'verified', 'accepted', 'rejected')) DEFAULT 'unreviewed',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collaboration_disagreements (
  id TEXT PRIMARY KEY,
  collaboration_id TEXT NOT NULL REFERENCES collaboration_workflows(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  original_finding_id TEXT NOT NULL REFERENCES collaboration_findings(id) ON DELETE CASCADE,
  challenging_finding_id TEXT NOT NULL REFERENCES collaboration_findings(id) ON DELETE CASCADE,
  original_agent_id TEXT NOT NULL,
  challenging_agent_id TEXT NOT NULL,
  disagreement_category TEXT NOT NULL CHECK (disagreement_category IN (
    'incorrect_fact',
    'unsupported_claim',
    'missing_evidence',
    'conflicting_evidence',
    'outdated_information',
    'incomplete_implementation',
    'failed_verification',
    'reasonable_uncertainty'
  )),
  reason TEXT NOT NULL,
  impact_assessment TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'open',
    'under_review',
    'resolved',
    'rejected',
    'escalated',
    'insufficient_evidence',
    'superseded'
  )) DEFAULT 'open',
  resolution_decision TEXT CHECK (resolution_decision IN (
    'accept_original',
    'accept_challenge',
    'compromise',
    'user_override',
    'unresolved'
  )),
  resolution_notes TEXT,
  resolved_by TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collaboration_reviews (
  id TEXT PRIMARY KEY,
  collaboration_id TEXT NOT NULL REFERENCES collaboration_workflows(id) ON DELETE CASCADE,
  finding_id TEXT NOT NULL REFERENCES collaboration_findings(id) ON DELETE CASCADE,
  reviewer_agent_id TEXT NOT NULL,
  reviewer_role TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('verified', 'disputed', 'needs_evidence', 'rejected')),
  critique_notes TEXT NOT NULL,
  missing_evidence TEXT NOT NULL DEFAULT '[]',
  recommended_revisions TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_delegations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  coordinator_agent_id TEXT NOT NULL,
  target_agent_id TEXT NOT NULL,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  objective TEXT NOT NULL,
  scope TEXT NOT NULL,
  required_output TEXT NOT NULL,
  depth INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('proposed', 'running', 'completed', 'failed', 'rejected')),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cw_project ON collaboration_workflows(project_id);
CREATE INDEX IF NOT EXISTS idx_cw_status ON collaboration_workflows(status);
CREATE INDEX IF NOT EXISTS idx_cf_collab ON collaboration_findings(collaboration_id);
CREATE INDEX IF NOT EXISTS idx_cf_agent ON collaboration_findings(agent_id);
CREATE INDEX IF NOT EXISTS idx_cd_collab ON collaboration_disagreements(collaboration_id);
CREATE INDEX IF NOT EXISTS idx_cd_status ON collaboration_disagreements(status);
CREATE INDEX IF NOT EXISTS idx_cr_collab ON collaboration_reviews(collaboration_id);
CREATE INDEX IF NOT EXISTS idx_cr_finding ON collaboration_reviews(finding_id);
CREATE INDEX IF NOT EXISTS idx_ad_project ON agent_delegations(project_id);
