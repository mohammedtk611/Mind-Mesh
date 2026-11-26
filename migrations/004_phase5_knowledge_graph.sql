-- MindMesh Phase 5: Knowledge Graph
-- Migration 004: SQLite Knowledge Graph Engine

CREATE TABLE IF NOT EXISTS graph_nodes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN (
    'project',
    'task',
    'decision',
    'fact',
    'artifact',
    'event',
    'agent',
    'agent_run',
    'workflow',
    'workflow_step',
    'outcome'
  )),
  source_id TEXT NOT NULL,
  source_table TEXT NOT NULL,
  label TEXT NOT NULL,
  status TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unverified',
  provenance TEXT NOT NULL DEFAULT '',
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CONSTRAINT uq_graph_node UNIQUE (project_id, entity_type, source_id)
);

CREATE TABLE IF NOT EXISTS graph_edges (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_node_id TEXT NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
  target_node_id TEXT NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
  relationship_type TEXT NOT NULL CHECK (relationship_type IN (
    'CONTAINS',
    'DEPENDS_ON',
    'PRODUCES',
    'IMPLEMENTS',
    'SUPPORTS',
    'CONTRADICTS',
    'SUPERSEDES',
    'CONTRIBUTED_TO',
    'DERIVED_FROM',
    'VALIDATES',
    'INVALIDATES',
    'ORIGINATES_FROM'
  )),
  confidence REAL NOT NULL DEFAULT 1.0,
  weight REAL NOT NULL DEFAULT 1.0,
  provenance TEXT NOT NULL DEFAULT '',
  verification_status TEXT NOT NULL DEFAULT 'unverified',
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CONSTRAINT uq_graph_edge UNIQUE (project_id, source_node_id, target_node_id, relationship_type)
);

CREATE INDEX IF NOT EXISTS idx_graph_nodes_project ON graph_nodes(project_id);
CREATE INDEX IF NOT EXISTS idx_graph_nodes_lookup ON graph_nodes(project_id, entity_type, source_id);
CREATE INDEX IF NOT EXISTS idx_graph_edges_project ON graph_edges(project_id);
CREATE INDEX IF NOT EXISTS idx_graph_edges_source ON graph_edges(source_node_id, relationship_type);
CREATE INDEX IF NOT EXISTS idx_graph_edges_target ON graph_edges(target_node_id, relationship_type);
