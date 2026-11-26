import { SqliteDatabase } from './sqliteConnection';

export interface MigrationFile {
  version: string;
  name: string;
  up: string;
}

export const SQLITE_MIGRATIONS: MigrationFile[] = [
  {
    version: '001',
    name: 'initial_schema',
    up: `
      CREATE TABLE IF NOT EXISTS _migrations (
        version TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        goal TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        selected_providers TEXT NOT NULL DEFAULT '[]',
        pane_layout TEXT NOT NULL DEFAULT 'single',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        archived_at TEXT
      );

      CREATE TABLE IF NOT EXISTS project_assistants (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        display_name TEXT NOT NULL,
        selected INTEGER NOT NULL DEFAULT 1,
        role TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(project_id, provider)
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'backlog',
        priority TEXT NOT NULL DEFAULT 'medium',
        assigned_assistant_id TEXT REFERENCES project_assistants(id) ON DELETE SET NULL,
        created_by TEXT NOT NULL DEFAULT 'user',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        due_at TEXT
      );

      CREATE TABLE IF NOT EXISTS task_dependencies (
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        depends_on_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        PRIMARY KEY(task_id, depends_on_task_id)
      );

      CREATE TABLE IF NOT EXISTS decisions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'proposed',
        proposed_by_type TEXT NOT NULL DEFAULT 'user',
        proposed_by_id TEXT,
        rationale TEXT,
        evidence TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        approved_at TEXT,
        supersedes_decision_id TEXT REFERENCES decisions(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS project_facts (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        fact_type TEXT NOT NULL DEFAULT 'fact',
        content TEXT NOT NULL,
        source_type TEXT NOT NULL DEFAULT 'user',
        source_id TEXT,
        confidence REAL,
        status TEXT NOT NULL DEFAULT 'confirmed',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        description TEXT,
        artifact_type TEXT NOT NULL DEFAULT 'note',
        storage_location TEXT,
        content_text TEXT,
        metadata TEXT NOT NULL DEFAULT '{}',
        created_by_type TEXT NOT NULL DEFAULT 'user',
        created_by_id TEXT,
        created_at TEXT NOT NULL,
        content_hash TEXT
      );

      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        event_type TEXT NOT NULL,
        actor_type TEXT NOT NULL DEFAULT 'user',
        actor_id TEXT,
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        assistant_id TEXT,
        summary TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '{}',
        source TEXT,
        correlation_id TEXT,
        verification_status TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS handoffs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        source_assistant_id TEXT,
        target_assistant_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        purpose TEXT NOT NULL,
        context_package TEXT NOT NULL DEFAULT '{}',
        prepared_prompt TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        approved_at TEXT,
        completed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS context_snapshots (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        version INTEGER NOT NULL DEFAULT 1,
        summary_text TEXT NOT NULL,
        structured_context TEXT NOT NULL,
        created_by_type TEXT NOT NULL DEFAULT 'system',
        source_event_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS documentation_revisions (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        revision_number INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        error_message TEXT,
        created_at TEXT NOT NULL,
        published_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
      CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
      CREATE INDEX IF NOT EXISTS idx_events_project ON events(project_id);
      CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at);
      CREATE INDEX IF NOT EXISTS idx_decisions_project ON decisions(project_id);
      CREATE INDEX IF NOT EXISTS idx_facts_project ON project_facts(project_id);
      CREATE INDEX IF NOT EXISTS idx_artifacts_project ON artifacts(project_id);
    `
  },
  {
    version: '002',
    name: 'phase3_orchestration',
    up: `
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
    `
  },
  {
    version: '003',
    name: 'phase4_agent_execution',
    up: `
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
    `
  },
  {
    version: '004',
    name: 'phase5_knowledge_graph',
    up: `
      CREATE TABLE IF NOT EXISTS graph_nodes (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        entity_type TEXT NOT NULL,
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
        relationship_type TEXT NOT NULL,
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
    `
  },
  {
    version: '005',
    name: 'phase5_cross_project_sharing',
    up: `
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
    `
  },
  {
    version: '006',
    name: 'phase5_adaptive_intelligence',
    up: `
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
    `
  },
  {
    version: '007',
    name: 'phase5_advanced_collaboration',
    up: `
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
    `
  },
  {
    version: '008',
    name: 'phase5_predictive_intelligence',
    up: `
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
    `
  },
  {
    version: '009',
    name: 'phase5_intelligence_center',
    up: `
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

      CREATE INDEX IF NOT EXISTS idx_metric_defs_category ON performance_metric_definitions(category);
      CREATE INDEX IF NOT EXISTS idx_retrieval_logs_project_time ON retrieval_query_logs(project_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_retrieval_evals_project_time ON retrieval_evaluations(project_id, evaluated_at);
      CREATE INDEX IF NOT EXISTS idx_perf_snapshots_project_date ON performance_snapshots(project_id, snapshot_date);

      INSERT OR IGNORE INTO performance_metric_definitions (
        id, category, name, description, calculation_method, data_source, trust_tier, time_window_default, aggregation_behavior, exclusion_rules, known_limitations, version, created_at, updated_at
      ) VALUES 
      (
        'agent_test_verified_rate',
        'agent',
        'Test-Verified Completion Rate',
        'Percentage of agent task completions verified by automated test execution returning exit code 0.',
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
    `
  },
  {
    version: '010',
    name: 'prompt_driven_planning',
    up: `
      CREATE TABLE IF NOT EXISTS execution_plans (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        prompt TEXT NOT NULL,
        analysis_json TEXT NOT NULL DEFAULT '{}',
        tasks_json TEXT NOT NULL DEFAULT '[]',
        validation_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
          'draft',
          'validated',
          'approved',
          'executing',
          'executed',
          'cancelled',
          'failed'
        )),
        version INTEGER NOT NULL DEFAULT 1,
        approved_version INTEGER,
        workflow_run_id TEXT REFERENCES workflow_runs(id) ON DELETE SET NULL,
        approved_by TEXT,
        approved_at TEXT,
        execution_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS execution_plan_snapshots (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        plan_id TEXT NOT NULL REFERENCES execution_plans(id) ON DELETE NO ACTION,
        version INTEGER NOT NULL,
        snapshot_data TEXT NOT NULL,
        approved_by TEXT NOT NULL,
        approved_at TEXT NOT NULL,
        change_summary TEXT,
        created_at TEXT NOT NULL,
        CONSTRAINT uq_plan_snapshot_version UNIQUE (plan_id, version)
      );

      CREATE INDEX IF NOT EXISTS idx_execution_plans_project ON execution_plans(project_id);
      CREATE INDEX IF NOT EXISTS idx_execution_plans_status ON execution_plans(status);
      CREATE INDEX IF NOT EXISTS idx_execution_plan_snapshots_plan_ver ON execution_plan_snapshots(plan_id, version);
      CREATE INDEX IF NOT EXISTS idx_execution_plan_snapshots_project ON execution_plan_snapshots(project_id);
    `
  },
  {
    version: '011',
    name: 'snapshot_integrity_triggers',
    up: `
      -- Trigger preventing in-place modification of approved snapshots
      CREATE TRIGGER IF NOT EXISTS trg_prevent_snapshot_update
      BEFORE UPDATE ON execution_plan_snapshots
      BEGIN
        SELECT RAISE(ABORT, 'Execution plan snapshots are immutable and cannot be updated.');
      END;

      -- Trigger preventing unauthorized deletion of approved snapshots while the project exists
      CREATE TRIGGER IF NOT EXISTS trg_prevent_snapshot_delete
      BEFORE DELETE ON execution_plan_snapshots
      WHEN (SELECT id FROM projects WHERE id = OLD.project_id) IS NOT NULL
      BEGIN
        SELECT RAISE(ABORT, 'Direct deletion of execution plan snapshots is prohibited while project exists.');
      END;
    `
  },
  {
    version: '012',
    name: 'phase6_execution_orchestration',
    up: `
      -- 1. Link workflow runs to execution plans and snapshots
      ALTER TABLE workflow_runs ADD COLUMN execution_plan_id TEXT REFERENCES execution_plans(id) ON DELETE SET NULL;
      ALTER TABLE workflow_runs ADD COLUMN plan_snapshot_id TEXT REFERENCES execution_plan_snapshots(id) ON DELETE SET NULL;
      ALTER TABLE workflow_runs ADD COLUMN max_parallel_steps INTEGER NOT NULL DEFAULT 2;
      ALTER TABLE workflow_runs ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'semi_automatic';

      -- Unique constraint on workflow_runs(plan_snapshot_id) for snapshot compilation idempotency
      CREATE UNIQUE INDEX IF NOT EXISTS uq_workflow_runs_plan_snapshot 
      ON workflow_runs(plan_snapshot_id) WHERE plan_snapshot_id IS NOT NULL;

      -- 2. Enhance workflow steps for DAG scheduling and provider execution
      ALTER TABLE workflow_steps ADD COLUMN planned_task_id TEXT;
      ALTER TABLE workflow_steps ADD COLUMN title TEXT;
      ALTER TABLE workflow_steps ADD COLUMN description TEXT;
      ALTER TABLE workflow_steps ADD COLUMN agent_role TEXT;
      ALTER TABLE workflow_steps ADD COLUMN model_id TEXT;
      ALTER TABLE workflow_steps ADD COLUMN permission_level INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE workflow_steps ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'semi_automatic';
      ALTER TABLE workflow_steps ADD COLUMN reviewer_required INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE workflow_steps ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE workflow_steps ADD COLUMN error_details TEXT;

      -- 3. Dedicated DAG step dependencies table
      CREATE TABLE IF NOT EXISTS workflow_step_dependencies (
        id TEXT PRIMARY KEY,
        workflow_run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
        step_id TEXT NOT NULL REFERENCES workflow_steps(id) ON DELETE CASCADE,
        depends_on_step_id TEXT NOT NULL REFERENCES workflow_steps(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        CHECK (step_id != depends_on_step_id),
        UNIQUE(step_id, depends_on_step_id)
      );

      CREATE INDEX IF NOT EXISTS idx_wf_step_deps_lookup 
      ON workflow_step_dependencies(step_id, depends_on_step_id);

      CREATE INDEX IF NOT EXISTS idx_wf_step_deps_run 
      ON workflow_step_dependencies(workflow_run_id);

      -- Prevent cross-workflow step dependencies on insert
      CREATE TRIGGER IF NOT EXISTS trg_wf_step_deps_cross_run_insert
      BEFORE INSERT ON workflow_step_dependencies
      BEGIN
        SELECT RAISE(ABORT, 'step_id does not belong to the specified workflow_run_id.')
        WHERE (SELECT workflow_run_id FROM workflow_steps WHERE id = NEW.step_id) != NEW.workflow_run_id;

        SELECT RAISE(ABORT, 'depends_on_step_id does not belong to the specified workflow_run_id.')
        WHERE (SELECT workflow_run_id FROM workflow_steps WHERE id = NEW.depends_on_step_id) != NEW.workflow_run_id;
      END;

      -- Prevent cross-workflow step dependencies on update
      CREATE TRIGGER IF NOT EXISTS trg_wf_step_deps_cross_run_update
      BEFORE UPDATE ON workflow_step_dependencies
      BEGIN
        SELECT RAISE(ABORT, 'step_id does not belong to the specified workflow_run_id.')
        WHERE (SELECT workflow_run_id FROM workflow_steps WHERE id = NEW.step_id) != NEW.workflow_run_id;

        SELECT RAISE(ABORT, 'depends_on_step_id does not belong to the specified workflow_run_id.')
        WHERE (SELECT workflow_run_id FROM workflow_steps WHERE id = NEW.depends_on_step_id) != NEW.workflow_run_id;
      END;

      -- 4. Single-use consequential tool approval requests
      CREATE TABLE IF NOT EXISTS execution_approval_requests (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
        workflow_run_id TEXT REFERENCES workflow_runs(id) ON DELETE CASCADE,
        workflow_step_id TEXT NOT NULL REFERENCES workflow_steps(id) ON DELETE CASCADE,
        tool_name TEXT NOT NULL,
        parameters_json TEXT NOT NULL,
        change_set_hash TEXT NOT NULL,
        permission_level INTEGER NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending', 'approved', 'rejected', 'expired', 'revoked')),
        consumed INTEGER NOT NULL DEFAULT 0,
        consumed_at TEXT,
        expires_at TEXT,
        revoked_at TEXT,
        revocation_reason TEXT,
        requested_at TEXT NOT NULL,
        decided_at TEXT,
        decided_by TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_exec_approvals_step 
      ON execution_approval_requests(workflow_step_id);
      CREATE INDEX IF NOT EXISTS idx_exec_approvals_status 
      ON execution_approval_requests(status);
      CREATE INDEX IF NOT EXISTS idx_exec_approvals_project 
      ON execution_approval_requests(project_id);
    `
  },
  {
    version: '013',
    name: 'execution_dispatch_integrity_and_governance',
    up: `
      -- 1. Composite Unique Key on workflow_steps for Relational Child Foreign Keys
      CREATE UNIQUE INDEX IF NOT EXISTS uq_workflow_steps_run_step
        ON workflow_steps(workflow_run_id, id);

      -- 2. Workflow Steps Status Validation Trigger (Accommodates 'stowed' state)
      CREATE TRIGGER IF NOT EXISTS trg_workflow_steps_status_validate
      BEFORE UPDATE OF status ON workflow_steps
      FOR EACH ROW
      WHEN NEW.status NOT IN (
        'pending', 'ready', 'claimed', 'awaiting_input', 'in_progress', 'stowed',
        'awaiting_review', 'approved', 'rejected', 'completed', 'failed', 'blocked', 'skipped', 'cancelled'
      )
      BEGIN
        SELECT RAISE(ABORT, 'workflow_steps.status violation: invalid status value');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_workflow_steps_insert_status_validate
      BEFORE INSERT ON workflow_steps
      FOR EACH ROW
      WHEN NEW.status NOT IN (
        'pending', 'ready', 'claimed', 'awaiting_input', 'in_progress', 'stowed',
        'awaiting_review', 'approved', 'rejected', 'completed', 'failed', 'blocked', 'skipped', 'cancelled'
      )
      BEGIN
        SELECT RAISE(ABORT, 'workflow_steps.status violation: invalid status value');
      END;

      -- 3. Corrected Snapshot Deletion Trigger (Permits Authorized Project Purge)
      DROP TRIGGER IF EXISTS trg_prevent_snapshot_delete;
      CREATE TRIGGER IF NOT EXISTS trg_prevent_snapshot_delete
      BEFORE DELETE ON execution_plan_snapshots
      WHEN (SELECT id FROM projects WHERE id = OLD.project_id) IS NOT NULL
        AND (
          SELECT count(*) FROM project_purge_authorizations
          WHERE project_id = OLD.project_id
            AND state = 'consumed'
            AND consumed = 1
            AND revoked = 0
            AND expires_at > CURRENT_TIMESTAMP
        ) = 0
      BEGIN
        SELECT RAISE(ABORT, 'Direct deletion of execution plan snapshots is prohibited while project exists unless authorized purge is active.');
      END;

      -- 4. Project Purge Authorizations Table (Independent Governance Entity)
      CREATE TABLE IF NOT EXISTS project_purge_authorizations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        operation_type TEXT NOT NULL DEFAULT 'project_purge' CHECK (operation_type = 'project_purge'),
        token_hash TEXT NOT NULL,
        state TEXT NOT NULL CHECK (
          state IN ('requested', 'authorized', 'consumed', 'completed', 'failed', 'revoked', 'expired')
        ),
        reason TEXT NOT NULL,
        requested_by TEXT NOT NULL,
        authorized_by TEXT,
        consumed INTEGER NOT NULL DEFAULT 0 CHECK (consumed IN (0, 1)),
        revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1)),
        expires_at TEXT NOT NULL,
        consumed_at TEXT,
        completed_at TEXT,
        failed_at TEXT,
        failure_reason TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_purge_auth_project_state
        ON project_purge_authorizations(project_id, state);

      CREATE INDEX IF NOT EXISTS idx_purge_auth_token_hash
        ON project_purge_authorizations(token_hash);

      -- 5. Immutable System Audit Log Table
      CREATE TABLE IF NOT EXISTS system_audit_log (
        id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        actor TEXT NOT NULL,
        project_id TEXT,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        action TEXT NOT NULL,
        details_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_audit_log_project_entity
        ON system_audit_log(project_id, entity_type, entity_id);

      CREATE INDEX IF NOT EXISTS idx_audit_log_created_at
        ON system_audit_log(created_at);

      CREATE TRIGGER IF NOT EXISTS trg_system_audit_prevent_update
      BEFORE UPDATE ON system_audit_log
      BEGIN
        SELECT RAISE(ABORT, 'system_audit_log is append-only and strictly immutable: UPDATE forbidden');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_system_audit_prevent_delete
      BEFORE DELETE ON system_audit_log
      BEGIN
        SELECT RAISE(ABORT, 'system_audit_log is append-only and strictly immutable: DELETE forbidden');
      END;

      -- 6. Step Retry Authorizations Table (Uncertainty Gating)
      CREATE TABLE IF NOT EXISTS step_retry_authorizations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        workflow_run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE RESTRICT,
        workflow_step_id TEXT NOT NULL,
        prior_execution_record_id TEXT NOT NULL REFERENCES step_execution_records(id) ON DELETE RESTRICT,
        authorized_by TEXT NOT NULL,
        acknowledge_uncertainty INTEGER NOT NULL CHECK (acknowledge_uncertainty = 1),
        risk_acceptance_rationale TEXT NOT NULL CHECK (length(trim(risk_acceptance_rationale)) > 0),
        state TEXT NOT NULL CHECK (state IN ('authorized', 'consumed', 'revoked', 'expired')),
        consumed INTEGER NOT NULL DEFAULT 0 CHECK (consumed IN (0, 1)),
        expires_at TEXT NOT NULL,
        consumed_at TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

        FOREIGN KEY (workflow_run_id, workflow_step_id)
          REFERENCES workflow_steps(workflow_run_id, id)
          ON DELETE RESTRICT
      );

      CREATE UNIQUE INDEX IF NOT EXISTS uq_retry_auth_prior_attempt
        ON step_retry_authorizations(prior_execution_record_id)
        WHERE state IN ('authorized', 'consumed');

      CREATE TRIGGER IF NOT EXISTS trg_retry_auth_validate_hierarchy_insert
      BEFORE INSERT ON step_retry_authorizations
      FOR EACH ROW
      BEGIN
        SELECT RAISE(ABORT, 'step_retry_authorizations: prior_execution_record hierarchy mismatch')
        WHERE (
          SELECT count(*) FROM step_execution_records
          WHERE id = NEW.prior_execution_record_id
            AND project_id = NEW.project_id
            AND workflow_run_id = NEW.workflow_run_id
            AND workflow_step_id = NEW.workflow_step_id
        ) = 0;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_retry_auth_prevent_relational_mutation
      BEFORE UPDATE OF project_id, workflow_run_id, workflow_step_id, prior_execution_record_id ON step_retry_authorizations
      BEGIN
        SELECT RAISE(ABORT, 'step_retry_authorizations relational fields are immutable: UPDATE forbidden');
      END;

      -- 7. Step Execution Records Table (Ten-Field Dispatch Identity & Idempotency)
      CREATE TABLE IF NOT EXISTS step_execution_records (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        workflow_run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE RESTRICT,
        workflow_step_id TEXT NOT NULL,
        execution_type TEXT NOT NULL CHECK (execution_type IN ('manual_handoff', 'local_ollama')),
        provider TEXT NOT NULL,
        model_id TEXT NOT NULL,
        context_snapshot_id TEXT NOT NULL REFERENCES context_snapshots(id) ON DELETE RESTRICT,
        context_content_hash TEXT NOT NULL,
        prompt_content_hash TEXT NOT NULL,
        consent_hash TEXT NOT NULL,
        retry_authorization_id TEXT REFERENCES step_retry_authorizations(id) ON DELETE SET NULL,
        idempotency_key TEXT UNIQUE NOT NULL,
        attempt_number INTEGER NOT NULL CHECK (attempt_number >= 1),
        prompt_content TEXT NOT NULL,
        execution_state TEXT NOT NULL CHECK (
          execution_state IN (
            'prepared',
            'handoff_presented',
            'clipboard_copied',
            'user_submitted',
            'local_dispatching',
            'local_dispatched',
            'submission_outcome_uncertain',
            'response_imported',
            'validation_failed',
            'completed',
            'failed',
            'cancelled'
          )
        ),
        is_outcome_uncertain INTEGER NOT NULL DEFAULT 0 CHECK (
          (execution_state = 'submission_outcome_uncertain' AND is_outcome_uncertain = 1) OR
          (execution_state != 'submission_outcome_uncertain' AND is_outcome_uncertain = 0) OR
          (execution_state = 'failed' AND is_outcome_uncertain = 1)
        ),
        prepared_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        handoff_presented_at TEXT,
        clipboard_copied_at TEXT,
        user_submitted_at TEXT,
        dispatched_at TEXT,
        response_imported_at TEXT,
        completed_at TEXT,
        failed_at TEXT,
        cancelled_at TEXT,
        uncertainty_reason TEXT,
        failure_reason TEXT,
        cancel_reason TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

        FOREIGN KEY (workflow_run_id, workflow_step_id)
          REFERENCES workflow_steps(workflow_run_id, id)
          ON DELETE RESTRICT
      );

      CREATE UNIQUE INDEX IF NOT EXISTS uq_active_step_execution
        ON step_execution_records(workflow_run_id, workflow_step_id)
        WHERE execution_state NOT IN ('completed', 'failed', 'cancelled');

      CREATE UNIQUE INDEX IF NOT EXISTS uq_step_execution_attempt
        ON step_execution_records(workflow_run_id, workflow_step_id, attempt_number);

      CREATE INDEX IF NOT EXISTS idx_step_exec_lookup
        ON step_execution_records(project_id, workflow_run_id, workflow_step_id, execution_state);

      CREATE INDEX IF NOT EXISTS idx_step_exec_idempotency
        ON step_execution_records(idempotency_key);

      CREATE UNIQUE INDEX IF NOT EXISTS uq_step_exec_retry_auth
        ON step_execution_records(retry_authorization_id)
        WHERE retry_authorization_id IS NOT NULL;

      CREATE TRIGGER IF NOT EXISTS trg_step_exec_validate_contiguous_attempts
      BEFORE INSERT ON step_execution_records
      FOR EACH ROW
      BEGIN
        SELECT RAISE(ABORT, 'step_execution_records: attempt_number must be contiguous and strictly sequential')
        WHERE NEW.attempt_number != (
          SELECT COALESCE(MAX(attempt_number), 0) + 1
          FROM step_execution_records
          WHERE workflow_run_id = NEW.workflow_run_id
            AND workflow_step_id = NEW.workflow_step_id
        );
      END;

      CREATE TRIGGER IF NOT EXISTS trg_step_exec_validate_state_transition
      BEFORE UPDATE OF execution_state ON step_execution_records
      FOR EACH ROW
      WHEN OLD.execution_state != NEW.execution_state
      BEGIN
        SELECT RAISE(ABORT, 'Illegal execution_state transition from terminal state')
        WHERE OLD.execution_state IN ('completed', 'failed', 'cancelled');

        SELECT RAISE(ABORT, 'Illegal execution_state transition')
        WHERE NOT (
          (OLD.execution_state = 'prepared' AND NEW.execution_state IN ('handoff_presented', 'local_dispatching', 'cancelled')) OR
          (OLD.execution_state = 'handoff_presented' AND NEW.execution_state IN ('clipboard_copied', 'cancelled')) OR
          (OLD.execution_state = 'clipboard_copied' AND NEW.execution_state IN ('user_submitted', 'cancelled')) OR
          (OLD.execution_state = 'user_submitted' AND NEW.execution_state IN ('submission_outcome_uncertain', 'response_imported', 'failed', 'cancelled')) OR
          (OLD.execution_state = 'local_dispatching' AND NEW.execution_state IN ('local_dispatched', 'submission_outcome_uncertain', 'failed', 'cancelled')) OR
          (OLD.execution_state = 'local_dispatched' AND NEW.execution_state IN ('submission_outcome_uncertain', 'response_imported', 'failed', 'cancelled')) OR
          (OLD.execution_state = 'submission_outcome_uncertain' AND NEW.execution_state IN ('response_imported', 'failed')) OR
          (OLD.execution_state = 'response_imported' AND NEW.execution_state IN ('completed', 'validation_failed', 'failed')) OR
          (OLD.execution_state = 'validation_failed' AND NEW.execution_state IN ('failed'))
        );
      END;

      -- 8. Execution Evidence Records Table
      CREATE TABLE IF NOT EXISTS execution_evidence_records (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        workflow_run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE RESTRICT,
        workflow_step_id TEXT NOT NULL,
        execution_record_id TEXT NOT NULL REFERENCES step_execution_records(id) ON DELETE RESTRICT,
        response_id TEXT REFERENCES assistant_responses(id) ON DELETE RESTRICT,
        evidence_tier TEXT NOT NULL CHECK (
          evidence_tier IN (
            'unattested',
            'user_reported',
            'client_captured_text',
            'structured_session_capture',
            'application_executed',
            'cryptographically_signed'
          )
        ),
        provenance_summary TEXT NOT NULL,
        raw_payload_hash TEXT NOT NULL,
        validation_passed INTEGER NOT NULL CHECK (validation_passed IN (0, 1)),
        validation_details_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

        FOREIGN KEY (workflow_run_id, workflow_step_id)
          REFERENCES workflow_steps(workflow_run_id, id)
          ON DELETE RESTRICT
      );

      CREATE INDEX IF NOT EXISTS idx_evidence_execution_record
        ON execution_evidence_records(execution_record_id);

      CREATE INDEX IF NOT EXISTS idx_evidence_step_lookup
        ON execution_evidence_records(workflow_run_id, workflow_step_id);

      -- 9. Execution Artifacts Table (Composite Relational Binding)
      CREATE TABLE IF NOT EXISTS execution_artifacts (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
        workflow_run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE RESTRICT,
        workflow_step_id TEXT NOT NULL,
        execution_record_id TEXT NOT NULL REFERENCES step_execution_records(id) ON DELETE RESTRICT,
        artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE RESTRICT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

        FOREIGN KEY (workflow_run_id, workflow_step_id)
          REFERENCES workflow_steps(workflow_run_id, id)
          ON DELETE RESTRICT
      );

      CREATE UNIQUE INDEX IF NOT EXISTS uq_exec_artifacts_binding
        ON execution_artifacts(execution_record_id, artifact_id);

      CREATE INDEX IF NOT EXISTS idx_exec_artifacts_lookup
        ON execution_artifacts(project_id, workflow_run_id, workflow_step_id);

      -- 10. Cross-Table Relational Ownership Triggers
      CREATE TRIGGER IF NOT EXISTS trg_step_exec_validate_ownership_insert
      BEFORE INSERT ON step_execution_records
      FOR EACH ROW
      BEGIN
        SELECT RAISE(ABORT, 'step_execution_records: project_id does not match workflow_runs.project_id')
        WHERE NEW.project_id != (SELECT project_id FROM workflow_runs WHERE id = NEW.workflow_run_id);

        SELECT RAISE(ABORT, 'step_execution_records: project_id does not match context_snapshots.project_id')
        WHERE NEW.project_id != (SELECT project_id FROM context_snapshots WHERE id = NEW.context_snapshot_id);
      END;

      CREATE TRIGGER IF NOT EXISTS trg_step_exec_validate_ownership_update
      BEFORE UPDATE OF project_id, workflow_run_id, workflow_step_id, context_snapshot_id ON step_execution_records
      FOR EACH ROW
      BEGIN
        SELECT RAISE(ABORT, 'step_execution_records: project_id does not match workflow_runs.project_id')
        WHERE NEW.project_id != (SELECT project_id FROM workflow_runs WHERE id = NEW.workflow_run_id);

        SELECT RAISE(ABORT, 'step_execution_records: project_id does not match context_snapshots.project_id')
        WHERE NEW.project_id != (SELECT project_id FROM context_snapshots WHERE id = NEW.context_snapshot_id);
      END;

      CREATE TRIGGER IF NOT EXISTS trg_evidence_validate_hierarchy_insert
      BEFORE INSERT ON execution_evidence_records
      FOR EACH ROW
      BEGIN
        SELECT RAISE(ABORT, 'execution_evidence_records: hierarchy mismatch with step_execution_records')
        WHERE (
          SELECT count(*) FROM step_execution_records
          WHERE id = NEW.execution_record_id
            AND project_id = NEW.project_id
            AND workflow_run_id = NEW.workflow_run_id
            AND workflow_step_id = NEW.workflow_step_id
        ) = 0;

        SELECT RAISE(ABORT, 'execution_evidence_records: response_id project_id mismatch')
        WHERE NEW.response_id IS NOT NULL AND (
          SELECT project_id FROM assistant_responses WHERE id = NEW.response_id
        ) != NEW.project_id;

        SELECT RAISE(ABORT, 'execution_evidence_records: response_id workflow_run_id mismatch')
        WHERE NEW.response_id IS NOT NULL AND (
          SELECT workflow_run_id FROM assistant_responses WHERE id = NEW.response_id
        ) IS NOT NULL AND (
          SELECT workflow_run_id FROM assistant_responses WHERE id = NEW.response_id
        ) != NEW.workflow_run_id;

        SELECT RAISE(ABORT, 'execution_evidence_records: response_id workflow_step_id mismatch')
        WHERE NEW.response_id IS NOT NULL AND (
          SELECT workflow_step_id FROM assistant_responses WHERE id = NEW.response_id
        ) IS NOT NULL AND (
          SELECT workflow_step_id FROM assistant_responses WHERE id = NEW.response_id
        ) != NEW.workflow_step_id;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_evidence_prevent_update
      BEFORE UPDATE ON execution_evidence_records
      BEGIN
        SELECT RAISE(ABORT, 'execution_evidence_records are immutable: UPDATE forbidden');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_exec_artifacts_validate_hierarchy_insert
      BEFORE INSERT ON execution_artifacts
      FOR EACH ROW
      BEGIN
        SELECT RAISE(ABORT, 'execution_artifacts: hierarchy mismatch with step_execution_records')
        WHERE (
          SELECT count(*) FROM step_execution_records
          WHERE id = NEW.execution_record_id
            AND project_id = NEW.project_id
            AND workflow_run_id = NEW.workflow_run_id
            AND workflow_step_id = NEW.workflow_step_id
        ) = 0;

        SELECT RAISE(ABORT, 'execution_artifacts: artifact_id project_id mismatch')
        WHERE (
          SELECT project_id FROM artifacts WHERE id = NEW.artifact_id
        ) != NEW.project_id;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_exec_artifacts_prevent_update
      BEFORE UPDATE ON execution_artifacts
      BEGIN
        SELECT RAISE(ABORT, 'execution_artifacts are immutable: UPDATE forbidden');
      END;

      -- 11. Uncertainty Retry Gating Trigger
      CREATE TRIGGER IF NOT EXISTS trg_step_exec_prevent_unauthorized_retry_after_uncertainty
      BEFORE INSERT ON step_execution_records
      FOR EACH ROW
      WHEN NEW.attempt_number > 1
      BEGIN
        SELECT RAISE(ABORT, 'UNCERTAIN_RETRY_BLOCKED: Prior attempt had unresolved outcome uncertainty. A valid, consumed retry authorization linked to that attempt is mandatory.')
        WHERE EXISTS (
          SELECT 1 FROM step_execution_records
          WHERE workflow_run_id = NEW.workflow_run_id
            AND workflow_step_id = NEW.workflow_step_id
            AND attempt_number = NEW.attempt_number - 1
            AND is_outcome_uncertain = 1
        )
        AND (
          NEW.retry_authorization_id IS NULL OR
          NOT EXISTS (
            SELECT 1 FROM step_retry_authorizations sra
            JOIN step_execution_records prior_exec ON prior_exec.id = sra.prior_execution_record_id
            WHERE sra.id = NEW.retry_authorization_id
              AND sra.workflow_run_id = NEW.workflow_run_id
              AND sra.workflow_step_id = NEW.workflow_step_id
              AND sra.project_id = NEW.project_id
              AND sra.state = 'consumed'
              AND sra.consumed = 1
              AND prior_exec.workflow_run_id = NEW.workflow_run_id
              AND prior_exec.workflow_step_id = NEW.workflow_step_id
              AND prior_exec.attempt_number = NEW.attempt_number - 1
          )
        );
      END;

      -- 12. Immutability & Purge Protection Triggers
      CREATE TRIGGER IF NOT EXISTS trg_step_exec_prevent_terminal_mutation
      BEFORE UPDATE ON step_execution_records
      FOR EACH ROW
      WHEN OLD.execution_state IN ('completed', 'failed', 'cancelled')
      BEGIN
        SELECT RAISE(ABORT, 'Terminal execution records are strictly immutable: UPDATE forbidden')
        WHERE (
          SELECT count(*) FROM project_purge_authorizations
          WHERE project_id = OLD.project_id
            AND state = 'consumed'
            AND consumed = 1
            AND revoked = 0
            AND expires_at > CURRENT_TIMESTAMP
        ) = 0;

        SELECT RAISE(ABORT, 'Terminal execution records: unauthorized update during purge')
        WHERE (
          NEW.id != OLD.id OR
          NEW.project_id != OLD.project_id OR
          NEW.workflow_run_id != OLD.workflow_run_id OR
          NEW.workflow_step_id != OLD.workflow_step_id OR
          NEW.execution_type != OLD.execution_type OR
          NEW.provider != OLD.provider OR
          NEW.model_id != OLD.model_id OR
          NEW.context_snapshot_id != OLD.context_snapshot_id OR
          NEW.context_content_hash != OLD.context_content_hash OR
          NEW.prompt_content_hash != OLD.prompt_content_hash OR
          NEW.consent_hash != OLD.consent_hash OR
          NEW.idempotency_key != OLD.idempotency_key OR
          NEW.attempt_number != OLD.attempt_number OR
          NEW.prompt_content != OLD.prompt_content OR
          NEW.execution_state != OLD.execution_state OR
          NEW.is_outcome_uncertain != OLD.is_outcome_uncertain OR
          (NEW.retry_authorization_id IS NOT NULL AND NEW.retry_authorization_id != OLD.retry_authorization_id)
        );
      END;

      CREATE TRIGGER IF NOT EXISTS trg_step_exec_prevent_ordinary_delete
      BEFORE DELETE ON step_execution_records
      FOR EACH ROW
      BEGIN
        SELECT RAISE(ABORT, 'step_execution_records deletion forbidden without active authorized project purge')
        WHERE (
          SELECT count(*) FROM project_purge_authorizations
          WHERE project_id = OLD.project_id
            AND state = 'consumed'
            AND consumed = 1
            AND revoked = 0
            AND expires_at > CURRENT_TIMESTAMP
        ) = 0;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_retry_auth_prevent_ordinary_delete
      BEFORE DELETE ON step_retry_authorizations
      FOR EACH ROW
      BEGIN
        SELECT RAISE(ABORT, 'step_retry_authorizations deletion forbidden without active authorized project purge')
        WHERE (
          SELECT count(*) FROM project_purge_authorizations
          WHERE project_id = OLD.project_id
            AND state = 'consumed'
            AND consumed = 1
            AND revoked = 0
            AND expires_at > CURRENT_TIMESTAMP
        ) = 0;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_evidence_prevent_ordinary_delete
      BEFORE DELETE ON execution_evidence_records
      FOR EACH ROW
      BEGIN
        SELECT RAISE(ABORT, 'execution_evidence_records deletion forbidden without active authorized project purge')
        WHERE (
          SELECT count(*) FROM project_purge_authorizations
          WHERE project_id = OLD.project_id
            AND state = 'consumed'
            AND consumed = 1
            AND revoked = 0
            AND expires_at > CURRENT_TIMESTAMP
        ) = 0;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_exec_artifacts_prevent_ordinary_delete
      BEFORE DELETE ON execution_artifacts
      FOR EACH ROW
      BEGIN
        SELECT RAISE(ABORT, 'execution_artifacts deletion forbidden without active authorized project purge')
        WHERE (
          SELECT count(*) FROM project_purge_authorizations
          WHERE project_id = OLD.project_id
            AND state = 'consumed'
            AND consumed = 1
            AND revoked = 0
            AND expires_at > CURRENT_TIMESTAMP
        ) = 0;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_prevent_executed_run_delete
      BEFORE DELETE ON workflow_runs
      FOR EACH ROW
      WHEN (SELECT count(*) FROM step_execution_records WHERE workflow_run_id = OLD.id) > 0
      BEGIN
        SELECT RAISE(ABORT, 'workflow_runs deletion forbidden when execution records exist unless authorized purge active')
        WHERE (
          SELECT count(*) FROM project_purge_authorizations
          WHERE project_id = OLD.project_id
            AND state = 'consumed'
            AND consumed = 1
            AND revoked = 0
            AND expires_at > CURRENT_TIMESTAMP
        ) = 0;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_prevent_executed_step_delete
      BEFORE DELETE ON workflow_steps
      FOR EACH ROW
      WHEN (SELECT count(*) FROM step_execution_records WHERE workflow_run_id = OLD.workflow_run_id AND workflow_step_id = OLD.id) > 0
      BEGIN
        SELECT RAISE(ABORT, 'workflow_steps deletion forbidden when execution records exist unless authorized purge active')
        WHERE (
          SELECT count(*) FROM project_purge_authorizations ppa
          JOIN workflow_runs wr ON wr.id = OLD.workflow_run_id
          WHERE ppa.project_id = wr.project_id
            AND ppa.state = 'consumed'
            AND ppa.consumed = 1
            AND ppa.revoked = 0
            AND ppa.expires_at > CURRENT_TIMESTAMP
        ) = 0;
      END;
    `
  }
];

export class SqliteMigrator {
  private db: SqliteDatabase;

  constructor(db?: SqliteDatabase) {
    this.db = db || SqliteDatabase.getInstance();
  }

  private splitSqlStatements(sql: string): string[] {
    const statements: string[] = [];
    const current: string[] = [];
    let inTrigger = false;

    for (const rawLine of sql.split('\n')) {
      const line = rawLine.trim();
      if (!line || line.startsWith('--')) continue;

      current.push(rawLine);
      const upper = line.toUpperCase();
      if (upper.includes('BEGIN')) {
        inTrigger = true;
      }
      if (inTrigger && (upper.includes('END;') || upper === 'END')) {
        statements.push(current.join('\n').trim());
        current.length = 0;
        inTrigger = false;
      } else if (!inTrigger && line.endsWith(';')) {
        statements.push(current.join('\n').trim());
        current.length = 0;
      }
    }
    if (current.length > 0) {
      const rem = current.join('\n').trim();
      if (rem) statements.push(rem);
    }
    return statements.filter(s => s.length > 0);
  }

  public async migrateUp(): Promise<string[]> {
    await this.db.initialize();

    // Create migrations table if not exists
    await this.db.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        version TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRes = await this.db.query<{ version: string }>('SELECT version FROM _migrations;');
    const appliedSet = new Set(appliedRes.rows.map(r => r.version));

    const newlyApplied: string[] = [];

    for (const migration of SQLITE_MIGRATIONS) {
      if (!appliedSet.has(migration.version)) {
        console.log(`[SQLite Migrations] Applying migration ${migration.version}_${migration.name}...`);
        await this.db.withTransaction(async () => {
          // Execute migration SQL statements handling both regular statements and BEGIN...END triggers
          const statements = this.splitSqlStatements(migration.up);

          for (const stmt of statements) {
            await this.db.query(stmt);
          }

          await this.db.query(
            'INSERT INTO _migrations (version, name, applied_at) VALUES ($1, $2, $3);',
            [migration.version, migration.name, new Date().toISOString()]
          );
        });

        newlyApplied.push(`${migration.version}_${migration.name}`);
      }
    }

    return newlyApplied;
  }

  public async getStatus(): Promise<Array<{ version: string; name: string; applied: boolean }>> {
    await this.db.initialize();
    try {
      const appliedRes = await this.db.query<{ version: string }>('SELECT version FROM _migrations;');
      const appliedSet = new Set(appliedRes.rows.map(r => r.version));

      return SQLITE_MIGRATIONS.map(m => ({
        version: m.version,
        name: m.name,
        applied: appliedSet.has(m.version)
      }));
    } catch {
      return SQLITE_MIGRATIONS.map(m => ({
        version: m.version,
        name: m.name,
        applied: false
      }));
    }
  }
}
