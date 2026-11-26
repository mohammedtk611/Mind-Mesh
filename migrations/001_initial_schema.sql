-- MindMesh Phase 2: PostgreSQL Memory and Context Management
-- Migration 001: Initial Schema

-- Enable UUID extension if needed (pgcrypto or uuid-ossp, gen_random_uuid is built-in in PG 13+)
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Projects Table
CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  description TEXT DEFAULT '',
  goal TEXT DEFAULT '',
  status VARCHAR(50) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'completed')),
  selected_providers TEXT[] NOT NULL DEFAULT '{}',
  pane_layout VARCHAR(50) NOT NULL DEFAULT 'single' CHECK (pane_layout IN ('single', 'split-2', 'split-3')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  archived_at TIMESTAMPTZ,
  search_vector tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(name, '') || ' ' || coalesce(goal, '') || ' ' || coalesce(description, ''))
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status);
CREATE INDEX IF NOT EXISTS idx_projects_created_at ON projects(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_search ON projects USING GIN(search_vector);

-- 2. Project Assistants Table
CREATE TABLE IF NOT EXISTS project_assistants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  provider VARCHAR(50) NOT NULL,
  display_name VARCHAR(100) NOT NULL,
  selected BOOLEAN NOT NULL DEFAULT true,
  role VARCHAR(100) NOT NULL DEFAULT 'General Assistant',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_project_assistant UNIQUE (project_id, provider)
);

CREATE INDEX IF NOT EXISTS idx_project_assistants_project_id ON project_assistants(project_id);

-- 3. Tasks Table
CREATE TABLE IF NOT EXISTS tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL,
  description TEXT DEFAULT '',
  status VARCHAR(50) NOT NULL DEFAULT 'backlog' CHECK (status IN ('backlog', 'ready', 'in_progress', 'blocked', 'review', 'completed', 'cancelled')),
  priority VARCHAR(50) NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  assigned_assistant_id UUID REFERENCES project_assistants(id) ON DELETE SET NULL,
  created_by VARCHAR(100) NOT NULL DEFAULT 'user',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  due_at TIMESTAMPTZ,
  search_vector tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, ''))
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_tasks_project_id ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_assigned_assistant ON tasks(assigned_assistant_id);
CREATE INDEX IF NOT EXISTS idx_tasks_search ON tasks USING GIN(search_vector);

-- 4. Task Dependencies Table
CREATE TABLE IF NOT EXISTS task_dependencies (
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  depends_on_task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (task_id, depends_on_task_id),
  CONSTRAINT chk_no_self_dependency CHECK (task_id != depends_on_task_id)
);

CREATE INDEX IF NOT EXISTS idx_task_deps_depends_on ON task_dependencies(depends_on_task_id);

-- 5. Events Table (Append-only Chronological Audit Log)
CREATE TABLE IF NOT EXISTS events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  event_type VARCHAR(100) NOT NULL,
  actor_type VARCHAR(50) NOT NULL DEFAULT 'user' CHECK (actor_type IN ('user', 'assistant', 'system')),
  actor_id VARCHAR(100),
  task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
  assistant_id UUID REFERENCES project_assistants(id) ON DELETE SET NULL,
  summary TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  search_vector tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(summary, ''))
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_events_project_id_created ON events(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_event_type ON events(event_type);
CREATE INDEX IF NOT EXISTS idx_events_task_id ON events(task_id);
CREATE INDEX IF NOT EXISTS idx_events_details_gin ON events USING GIN(details);
CREATE INDEX IF NOT EXISTS idx_events_search ON events USING GIN(search_vector);

-- 6. Decisions Table
CREATE TABLE IF NOT EXISTS decisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status VARCHAR(50) NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected', 'superseded')),
  proposed_by_type VARCHAR(50) NOT NULL DEFAULT 'user' CHECK (proposed_by_type IN ('user', 'assistant')),
  proposed_by_id VARCHAR(100),
  rationale TEXT,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  approved_at TIMESTAMPTZ,
  supersedes_decision_id UUID REFERENCES decisions(id) ON DELETE SET NULL,
  search_vector tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, '') || ' ' || coalesce(rationale, ''))
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_decisions_project_id_status ON decisions(project_id, status);
CREATE INDEX IF NOT EXISTS idx_decisions_supersedes ON decisions(supersedes_decision_id);
CREATE INDEX IF NOT EXISTS idx_decisions_search ON decisions USING GIN(search_vector);

-- 7. Project Facts Table
CREATE TABLE IF NOT EXISTS project_facts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  fact_type VARCHAR(50) NOT NULL DEFAULT 'fact' CHECK (fact_type IN ('fact', 'constraint', 'assumption', 'requirement')),
  content TEXT NOT NULL,
  source_type VARCHAR(50) NOT NULL DEFAULT 'user' CHECK (source_type IN ('user', 'assistant', 'external_doc')),
  source_id VARCHAR(100),
  confidence NUMERIC(3, 2),
  status VARCHAR(50) NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'disputed', 'rejected', 'superseded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  search_vector tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(content, ''))
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_facts_project_id_status ON project_facts(project_id, status);
CREATE INDEX IF NOT EXISTS idx_facts_search ON project_facts USING GIN(search_vector);

-- 8. Artifacts Table
CREATE TABLE IF NOT EXISTS artifacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
  name VARCHAR(255) NOT NULL,
  description TEXT,
  artifact_type VARCHAR(50) NOT NULL DEFAULT 'note' CHECK (artifact_type IN ('note', 'document', 'link', 'code', 'file_reference')),
  storage_location TEXT,
  content_text TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by_type VARCHAR(50) NOT NULL DEFAULT 'user' CHECK (created_by_type IN ('user', 'assistant')),
  created_by_id VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_artifacts_project_id ON artifacts(project_id);
CREATE INDEX IF NOT EXISTS idx_artifacts_task_id ON artifacts(task_id);

-- 9. Handoffs Table
CREATE TABLE IF NOT EXISTS handoffs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
  source_assistant_id UUID REFERENCES project_assistants(id) ON DELETE SET NULL,
  target_assistant_id UUID NOT NULL REFERENCES project_assistants(id) ON DELETE CASCADE,
  status VARCHAR(50) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ready', 'approved', 'completed', 'cancelled')),
  purpose TEXT NOT NULL,
  context_package JSONB NOT NULL DEFAULT '{}'::jsonb,
  prepared_prompt TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  approved_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_handoffs_project_id_status ON handoffs(project_id, status);

-- 10. Context Snapshots Table
CREATE TABLE IF NOT EXISTS context_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1,
  summary_text TEXT NOT NULL,
  structured_context JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_by_type VARCHAR(50) NOT NULL DEFAULT 'system',
  source_event_id UUID REFERENCES events(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_snapshots_project_id_version ON context_snapshots(project_id, version DESC);
