import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { BackupService } from '../src/main/services/backupService';
import { ProjectService } from '../src/main/services/projectService';
import { TaskService } from '../src/main/services/taskService';
import { DecisionService } from '../src/main/services/decisionService';
import { EventService } from '../src/main/services/eventService';
import { KnowledgeGraphService } from '../src/main/services/knowledgeGraphService';
import { CrossProjectKnowledgeService } from '../src/main/services/crossProjectKnowledgeService';
import { AdaptiveIntelligenceService } from '../src/main/services/adaptiveIntelligenceService';
import { MultiAgentCollaborationService } from '../src/main/services/multiAgentCollaborationService';
import { PredictiveRiskService } from '../src/main/services/predictiveRiskService';
import { IntelligenceCenterService } from '../src/main/services/intelligenceCenterService';
import { RetrievalService } from '../src/main/services/retrievalService';
import { ToolRegistryService } from '../src/main/services/toolRegistryService';
import { WorkflowService } from '../src/main/services/workflowService';
import { WorkspaceFileService } from '../src/main/services/workspaceFileService';
import { CodeExecutionService } from '../src/main/services/codeExecutionService';
import { redactSensitiveData, isSafeExternalUrl } from '../src/shared/security';

describe('Phase 5 Prompt 7: Full Integration, Regression, Security & Hardening Suite', () => {
  const testDbPath = path.resolve(process.cwd(), 'test_p5_prompt7_hardening.sqlite');
  const testRestoreDbPath = path.resolve(process.cwd(), 'test_p5_prompt7_restore.sqlite');
  const testBackupDir = path.resolve(process.cwd(), 'test_p5_prompt7_backups');
  const testWorkspaceDir = path.resolve(process.cwd(), 'test_p5_prompt7_workspace');

  let db: SqliteDatabase;
  let migrator: SqliteMigrator;
  let eventService: EventService;
  let projectService: ProjectService;
  let taskService: TaskService;
  let decisionService: DecisionService;
  let graphService: KnowledgeGraphService;
  let sharingService: CrossProjectKnowledgeService;
  let adaptiveService: AdaptiveIntelligenceService;
  let collabService: MultiAgentCollaborationService;
  let riskService: PredictiveRiskService;
  let intelService: IntelligenceCenterService;
  let retrievalService: RetrievalService;
  let toolService: ToolRegistryService;
  let workflowService: WorkflowService;
  let backupService: BackupService;
  let wsService: WorkspaceFileService;
  let codeService: CodeExecutionService;

  beforeEach(async () => {
    // Clean up test paths
    if (fs.existsSync(testDbPath)) try { fs.unlinkSync(testDbPath); } catch {}
    if (fs.existsSync(testRestoreDbPath)) try { fs.unlinkSync(testRestoreDbPath); } catch {}
    if (fs.existsSync(testBackupDir)) try { fs.rmSync(testBackupDir, { recursive: true, force: true }); } catch {}
    if (fs.existsSync(testWorkspaceDir)) try { fs.rmSync(testWorkspaceDir, { recursive: true, force: true }); } catch {}

    fs.mkdirSync(testBackupDir, { recursive: true });
    fs.mkdirSync(testWorkspaceDir, { recursive: true });

    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(testDbPath);
    await db.initialize();
    migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    eventService = new EventService(db);
    projectService = new ProjectService(db, eventService);
    taskService = new TaskService(db, eventService);
    decisionService = new DecisionService(db, eventService);
    graphService = new KnowledgeGraphService(db, eventService);
    sharingService = new CrossProjectKnowledgeService(db, eventService);
    adaptiveService = new AdaptiveIntelligenceService(db, eventService);
    collabService = new MultiAgentCollaborationService(db, eventService);
    riskService = new PredictiveRiskService(db, eventService, graphService, adaptiveService);
    intelService = new IntelligenceCenterService(db);
    retrievalService = new RetrievalService(db, sharingService);
    toolService = new ToolRegistryService(db, eventService);
    workflowService = new WorkflowService(db, retrievalService);
    backupService = new BackupService(db, testBackupDir);
    wsService = new WorkspaceFileService(db, eventService);
    codeService = new CodeExecutionService(wsService);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
    if (fs.existsSync(testDbPath)) try { fs.unlinkSync(testDbPath); } catch {}
    if (fs.existsSync(testRestoreDbPath)) try { fs.unlinkSync(testRestoreDbPath); } catch {}
    if (fs.existsSync(testBackupDir)) try { fs.rmSync(testBackupDir, { recursive: true, force: true }); } catch {}
    if (fs.existsSync(testWorkspaceDir)) try { fs.rmSync(testWorkspaceDir, { recursive: true, force: true }); } catch {}
  });

  // =========================================================================
  // 1. Database Integrity & Migration Audit (Section 4)
  // =========================================================================
  describe('1. Database Integrity & Migration Audit', () => {
    it('initializes all migrations 001 through 013 cleanly in expected sequence', async () => {
      const status = await migrator.getStatus();
      expect(status.length).toBe(13);
      const expectedVersions = ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012', '013'];
      expect(status.map(m => m.version)).toEqual(expectedVersions);
      for (const m of status) {
        expect(m.applied).toBe(true);
      }
    });

    it('handles idempotent repeated migration calls without re-executing or corrupting', async () => {
      const secondRun = await migrator.migrateUp();
      expect(secondRun.length).toBe(0); // 0 new migrations executed
      const status = await migrator.getStatus();
      expect(status.every(m => m.applied)).toBe(true);
    });

    it('enforces foreign key constraints across Phase 5 relational tables', async () => {
      const now = new Date().toISOString();
      const fk = await db.query('PRAGMA foreign_keys;');
      console.log('PRAGMA foreign_keys is:', fk);
      // Attempt to insert knowledge graph node for non-existent project
      await expect(
        db.query(`
          INSERT INTO graph_nodes (id, project_id, entity_type, source_id, source_table, label, created_at, updated_at)
          VALUES ('node-orphan', 'proj-nonexistent', 'task', 'task-1', 'tasks', 'Orphan Node', $1, $2);
        `, [now, now])
      ).rejects.toThrow();

      // Attempt to insert predictive risk for non-existent project
      await expect(
        db.query(`
          INSERT INTO project_risks (id, project_id, fingerprint, risk_category, title, description, severity, likelihood, confidence, uncertainty, detection_method, status, first_detected_at, last_evaluated_at)
          VALUES ('risk-orphan', 'proj-nonexistent', 'fp-orphan', 'dependency', 'Orphan Risk', 'Test', 'high', 0.8, 0.9, 'low', 'deterministic_rule', 'detected', $1, $2);
        `, [now, now])
      ).rejects.toThrow();
    });

    it('supports atomic transaction rollback on failure', async () => {
      const proj = await projectService.createProject({ name: 'Rollback Test Project' });
      await expect(
        db.withTransaction(async () => {
          await taskService.createTask({ projectId: proj.id, title: 'Valid Task 1' });
          // Deliberate error: invalid foreign key project
          await db.query(`INSERT INTO tasks (id, project_id, title, created_at, updated_at) VALUES ('t-fail', 'invalid-proj-fk', 'Broken Task', '2026-01-01', '2026-01-01');`);
        })
      ).rejects.toThrow();

      // Verify zero tasks were written due to rollback
      const tasks = await taskService.getTasks(proj.id);
      expect(tasks.length).toBe(0);
    });
  });

  // =========================================================================
  // 2. Full Application Backup & Restoration Audit (Section 4 & 7 Scenario 7)
  // =========================================================================
  describe('2. Backup, Restoration & Cross-Table Persistence Audit', () => {
    it('backs up and restores full state across all Phase 1-5 domains', async () => {
      const now = new Date().toISOString();
      const projA = await projectService.createProject({ name: 'Alpha System' });
      const projB = await projectService.createProject({ name: 'Beta Client' });

      // 1. Tasks & Decisions
      const task1 = await taskService.createTask({ projectId: projA.id, title: 'Design Architecture' });
      const dec1 = await decisionService.proposeDecision({
        projectId: projA.id,
        title: 'Adopt SQLite WAL',
        description: 'Concurrency optimization for local storage',
        rationale: 'High throughput read/write'
      });
      await decisionService.updateDecisionStatus(dec1.id, 'approved');

      // 2. Knowledge Graph
      const nodeA = await graphService.registerNode({
        projectId: projA.id,
        entityType: 'task',
        sourceId: task1.id,
        sourceTable: 'tasks',
        label: task1.title
      });
      const nodeB = await graphService.registerNode({
        projectId: projA.id,
        entityType: 'decision',
        sourceId: dec1.id,
        sourceTable: 'decisions',
        label: dec1.title
      });
      await graphService.createEdge({
        projectId: projA.id,
        sourceNodeId: nodeB.id,
        targetNodeId: nodeA.id,
        relationshipType: 'IMPLEMENTS'
      });

      // 3. Cross-Project Knowledge Share
      const share = await sharingService.proposeShare({
        sourceProjectId: projA.id,
        entityType: 'solution',
        entityId: dec1.id,
        sharingCategory: 'design_decision',
        sharingScope: 'authorized_project_wide',
        title: 'Shared SQLite WAL Architecture',
        summary: 'High throughput configuration for SQLite',
        rawContent: 'PRAGMA journal_mode=WAL;'
      });
      await sharingService.approveShare({ shareId: share.id, approvedBy: 'lead_dev' });
      await sharingService.adoptShare({ projectId: projB.id, shareId: share.id, notes: 'Adopted' });

      // 4. Adaptive Learning Evidence
      await adaptiveService.recordEvidence({
        projectId: projA.id,
        taskId: task1.id,
        agentRole: 'coding',
        provider: 'chatgpt',
        taskCategory: 'architecture',
        taskComplexity: 'medium',
        trustLevel: 'test_verified',
        signalType: 'test_run',
        outcomeValue: 1.0,
        latencyMs: 450
      });

      // 5. Multi-Agent Collaboration Finding & Disagreement
      const wf = await collabService.createWorkflow({
        projectId: projA.id,
        taskId: task1.id,
        title: 'Architecture Review Workflow',
        workflowType: 'draft_and_critique',
        participatingAgents: ['agent-author', 'agent-reviewer']
      });
      const finding1 = await collabService.addFinding({
        collaborationId: wf.id,
        projectId: projA.id,
        taskId: task1.id,
        agentId: 'agent-author',
        agentRole: 'software_engineer',
        findingCategory: 'architecture',
        findingType: 'recommendation',
        severity: 'medium',
        claim: 'Page size should be 4096 bytes for SSD optimization'
      });
      const finding2 = await collabService.addFinding({
        collaborationId: wf.id,
        projectId: projA.id,
        taskId: task1.id,
        agentId: 'agent-reviewer',
        agentRole: 'code_reviewer',
        findingCategory: 'architecture',
        findingType: 'recommendation',
        severity: 'medium',
        claim: 'Page size should be 8192 bytes on NVMe'
      });
      await collabService.recordDisagreement({
        collaborationId: wf.id,
        projectId: projA.id,
        originalFindingId: finding1.id,
        challengingFindingId: finding2.id,
        originalAgentId: 'agent-author',
        challengingAgentId: 'agent-reviewer',
        disagreementCategory: 'conflicting_evidence',
        reason: 'Current benchmark shows 8192 bytes performs 15% better on NVMe',
        impactAssessment: 'Page size tuning'
      });

      // 6. Predictive Risk
      await db.query(`
        INSERT INTO project_risks (id, project_id, fingerprint, risk_category, title, description, severity, likelihood, confidence, uncertainty, detection_method, status, first_detected_at, last_evaluated_at)
        VALUES ('risk-1', $1, 'fp-arch-blocker', 'dependency', 'Architecture Review Blocker', 'Pending disagreement', 'high', 0.85, 0.9, 'low', 'dependency_graph_analysis', 'detected', $2, $2);
      `, [projA.id, now]);

      // 7. Intelligence Center Query Log & Benchmark Evaluation
      await db.query(`
        INSERT INTO retrieval_query_logs (id, project_id, retrieval_method, query_terms, duration_ms, items_retrieved_count, items_included_count, items_excluded_count, total_token_estimate, token_budget, cross_project_included, created_at)
        VALUES ('rql-1', $1, 'hybrid_keyword_vector', 'Find SQLite WAL configuration', 12, 5, 4, 1, 250, 3000, 0, $2);
      `, [projA.id, now]);
      await intelService.runRetrievalBenchmark({
        projectId: projA.id,
        datasetVersion: 'v1.0'
      });

      // Execute Backup
      const backup = await backupService.createBackup('phase5_full_state');
      expect(fs.existsSync(backup.filePath)).toBe(true);

      // Restore into fresh DB instance
      await SqliteDatabase.resetInstance();
      const restoreDb = SqliteDatabase.getInstance(testRestoreDbPath);
      await restoreDb.initialize();
      const restoreMigrator = new SqliteMigrator(restoreDb);
      await restoreMigrator.migrateUp();

      const restoreBackupService = new BackupService(restoreDb, testBackupDir);
      const restoreRes = await restoreBackupService.restoreBackup(backup.filePath);
      expect(restoreRes.success).toBe(true);

      // Verify Restored State
      const pCount = await restoreDb.query('SELECT COUNT(*) as c FROM projects;');
      expect((pCount.rows[0] as any).c).toBe(2);

      const nEdges = await restoreDb.query('SELECT COUNT(*) as c FROM graph_edges;');
      expect((nEdges.rows[0] as any).c).toBe(1);

      const nShares = await restoreDb.query('SELECT COUNT(*) as c FROM cross_project_shares;');
      expect((nShares.rows[0] as any).c).toBe(1);

      const nEvidence = await restoreDb.query('SELECT COUNT(*) as c FROM learning_evidence_records;');
      expect((nEvidence.rows[0] as any).c).toBe(1);

      const nDisagreements = await restoreDb.query('SELECT COUNT(*) as c FROM collaboration_disagreements;');
      expect((nDisagreements.rows[0] as any).c).toBe(1);

      const nRisks = await restoreDb.query('SELECT COUNT(*) as c FROM project_risks;');
      expect((nRisks.rows[0] as any).c).toBe(1);

      const nLogs = await restoreDb.query('SELECT COUNT(*) as c FROM retrieval_query_logs;');
      expect((nLogs.rows[0] as any).c).toBe(1);

      const nEvals = await restoreDb.query('SELECT COUNT(*) as c FROM retrieval_evaluations;');
      expect((nEvals.rows[0] as any).c).toBe(1);
    });
  });

  // =========================================================================
  // 3. Security Audit & Isolation Boundary Testing (Section 5)
  // =========================================================================
  describe('3. Security Audit & Isolation Verification', () => {
    it('strictly isolates cross-project data from direct and indirect retrieval', async () => {
      const projA = await projectService.createProject({ name: 'Secret Backend' });
      const projB = await projectService.createProject({ name: 'Public Client' });

      // Add confidential decision in Project A
      await decisionService.proposeDecision({
        projectId: projA.id,
        title: 'Master API Key Secret',
        description: 'Bearer token secret authorization',
        rationale: 'Private network only'
      });

      // 1. Context retrieval in Project B must not see Project A records
      const bContext = await retrievalService.retrieveContext(projB.id);
      expect(bContext.items.some(item => item.title.includes('Master API Key'))).toBe(false);

      // 2. Cross-project retrieval without explicit share must also exclude it
      const bSharedContext = await retrievalService.retrieveContext({
        projectId: projB.id,
        includeCrossProject: true
      });
      expect(bSharedContext.items.some(item => item.title.includes('Master API Key'))).toBe(false);
    });

    it('immediately purges revoked cross-project shares from retrieval', async () => {
      const projA = await projectService.createProject({ name: 'Vendor Core' });
      const projB = await projectService.createProject({ name: 'Vendor Consumer' });

      const share = await sharingService.proposeShare({
        sourceProjectId: projA.id,
        entityType: 'policy',
        entityId: 'pol-rate-limit',
        sharingCategory: 'technical_solution',
        sharingScope: 'authorized_project_wide',
        title: 'Rate Limiting Guardrail',
        summary: 'Enforces 100 req/min threshold',
        rawContent: 'rateLimit: 100/min'
      });
      await sharingService.approveShare({ shareId: share.id, approvedBy: 'sec_officer' });
      await sharingService.adoptShare({ projectId: projB.id, shareId: share.id, notes: 'Adopted' });

      // Verify it is retrievable
      let context = await retrievalService.retrieveContext({ projectId: projB.id, includeCrossProject: true });
      expect(context.items.some(i => i.title.includes('Rate Limiting Guardrail'))).toBe(true);

      // Revoke the share
      await sharingService.revokeShare({ shareId: share.id, reason: 'Security deprecation', revokedBy: 'sec_officer' });

      // Verify it is immediately excluded from Project B retrieval
      context = await retrievalService.retrieveContext({ projectId: projB.id, includeCrossProject: true });
      expect(context.items.some(i => i.title.includes('Rate Limiting Guardrail'))).toBe(false);
    });

    it('enforces tool registry permission levels and permanently blocks Level 4 tools', async () => {
      const proj = await projectService.createProject({ name: 'Security Test Proj' });

      // 1. Agent with Level 3 attempting Level 4 tool
      const l4Res = await toolService.invokeTool({
        projectId: proj.id,
        toolId: 'admin_execute_shell',
        input: { command: 'del *.*' },
        agentPermissionLevel: 3
      });
      expect(l4Res.success).toBe(false);
      expect(l4Res.error).toContain('Security Policy Violation');

      // 2. Agent with Level 1 attempting Level 3 tool
      const l3Res = await toolService.invokeTool({
        projectId: proj.id,
        toolId: 'fs_edit_file',
        input: { filePath: 'test.ts', proposedContent: 'bad' },
        agentPermissionLevel: 1
      });
      expect(l3Res.success).toBe(false);
      expect(l3Res.error).toContain('Permission Denied');
    });

    it('rejects Git commits without valid explicit human approval ID', async () => {
      const proj = await projectService.createProject({ name: 'Git Security Proj' });
      const ws = await wsService.addAuthorizedWorkspace({
        projectId: proj.id,
        name: 'Sec WS',
        workspacePath: testWorkspaceDir,
        permissionLevel: 'readwrite'
      });

      const commitRes = await codeService.commitGitChanges({
        workspaceId: ws.id,
        message: 'Bypass attempt',
        approvalId: ''
      });
      expect(commitRes.success).toBe(false);
      expect(commitRes.error).toContain('Missing required explicit approval reference');
    });

    it('redacts API keys and sensitive tokens from content payloads', () => {
      const sensitiveText = 'Authorization: Bearer sk-ant-api03-abcdef1234567890\nOpenAI Key: sk-proj-1234567890abcdef123456';
      const redacted = redactSensitiveData(sensitiveText);
      expect(redacted).not.toContain('sk-ant-api03');
      expect(redacted).not.toContain('sk-proj-1234567890');
      expect(redacted).toContain('***REDACTED***');
    });

    it('validates navigation URLs and blocks unsafe protocols', () => {
      expect(isSafeExternalUrl('https://github.com/mindmesh')).toBe(true);
      expect(isSafeExternalUrl('http://localhost:3000')).toBe(true);
      expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
      expect(isSafeExternalUrl('data:text/html;base64,...')).toBe(false);
      expect(isSafeExternalUrl('file:///C:/Windows/System32')).toBe(false);
    });
  });

  // =========================================================================
  // 4. Workflow Reliability & Interruption Recovery (Section 6)
  // =========================================================================
  describe('4. Workflow Reliability & Interruption Recovery', () => {
    it('persists workflow execution progress across service restarts and resumes safely', async () => {
      const proj = await projectService.createProject({ name: 'Restart Recovery Proj' });
      const task = await taskService.createTask({ projectId: proj.id, title: 'Workflow Recovery Task' });

      // 1. Create and start a draft_and_critique workflow
      const run = await workflowService.createRun({
        projectId: proj.id,
        taskId: task.id,
        templateType: 'draft_and_critique',
        name: 'Interrupted Workflow',
        assistantAssignments: { primary: 'chatgpt', reviewer: 'claude' }
      });
      await workflowService.startRun(run.id);

      let details = await workflowService.getRunDetails(run.id);
      expect(details!.run.status).toBe('waiting_for_assistant');
      expect(details!.steps[0].status).toBe('awaiting_input');

      // 2. Complete Step 1
      await workflowService.advanceStepWithResponse(details!.steps[0].id, 'Initial architecture draft for caching');

      // 3. Simulate sudden application crash & restart by re-instantiating WorkflowService
      const newWorkflowService = new WorkflowService(db, retrievalService);

      // 4. Inspect recovered state from database
      const recoveredDetails = await newWorkflowService.getRunDetails(run.id);
      expect(recoveredDetails!.run.status).toBe('waiting_for_assistant');
      expect(recoveredDetails!.steps[0].status).toBe('completed');
      expect(recoveredDetails!.steps[1].status).toBe('awaiting_input');
      expect(recoveredDetails!.steps[1].promptPrepared).toContain('Initial architecture draft for caching');

      // 5. Safely advance recovered Step 2
      await newWorkflowService.advanceStepWithResponse(recoveredDetails!.steps[1].id, 'Review: Approved with no changes needed.');

      const finalDetails = await newWorkflowService.getRunDetails(run.id);
      expect(finalDetails!.run.status).toBe('completed');
    });

    it('enforces maximum retry limits on failed workflow steps', async () => {
      const proj = await projectService.createProject({ name: 'Retry Limit Proj' });
      const task = await taskService.createTask({ projectId: proj.id, title: 'Step Retry Task' });

      const run = await workflowService.createRun({
        projectId: proj.id,
        taskId: task.id,
        templateType: 'single_assistant',
        assistantAssignments: { primary: 'claude' }
      });
      await workflowService.startRun(run.id);
      const details = await workflowService.getRunDetails(run.id);
      const step = details!.steps[0];

      // Fail and retry 3 times
      await db.query(`UPDATE workflow_steps SET status = 'failed', attempt_count = 1 WHERE id = $1;`, [step.id]);
      await workflowService.retryStep(step.id);

      await db.query(`UPDATE workflow_steps SET status = 'failed', attempt_count = 2 WHERE id = $1;`, [step.id]);
      await workflowService.retryStep(step.id);

      await db.query(`UPDATE workflow_steps SET status = 'failed', attempt_count = 3 WHERE id = $1;`, [step.id]);

      // 4th retry must throw and exceed limit
      await expect(workflowService.retryStep(step.id)).rejects.toThrow(/Maximum retry limit/);
    });
  });

  // =========================================================================
  // 5. End-to-End Scenarios (Section 7)
  // =========================================================================
  describe('5. End-to-End Integration Scenarios (1-7)', () => {
    // Scenario 1: Project Knowledge Lifecycle
    it('executes Scenario 1: Project Knowledge Lifecycle with graph relations and provenance', async () => {
      const proj = await projectService.createProject({ name: 'E2E Lifecycle Proj' });
      const task = await taskService.createTask({ projectId: proj.id, title: 'Configure Database Pool' });
      const dec = await decisionService.proposeDecision({
        projectId: proj.id,
        title: 'Use Max 10 Connections',
        description: 'Desktop RAM constraints',
        rationale: 'Prevent memory bloating'
      });
      await decisionService.updateDecisionStatus(dec.id, 'approved');

      // Knowledge Graph Nodes and Edges
      const taskNode = await graphService.registerNode({
        projectId: proj.id,
        entityType: 'task',
        sourceId: task.id,
        sourceTable: 'tasks',
        label: task.title
      });
      const decNode = await graphService.registerNode({
        projectId: proj.id,
        entityType: 'decision',
        sourceId: dec.id,
        sourceTable: 'decisions',
        label: dec.title
      });
      await graphService.createEdge({
        projectId: proj.id,
        sourceNodeId: decNode.id,
        targetNodeId: taskNode.id,
        relationshipType: 'IMPLEMENTS'
      });

      // Context Retrieval
      const context = await retrievalService.retrieveContext(proj.id);
      expect(context.items.some(i => i.title.includes('Use Max 10 Connections'))).toBe(true);

      // Supersede decision
      await decisionService.updateDecisionStatus(dec.id, 'superseded');

      // Retrieval must strictly exclude superseded decision
      const updatedContext = await retrievalService.retrieveContext(proj.id);
      expect(updatedContext.items.some(i => i.title.includes('Use Max 10 Connections'))).toBe(false);
    });

    // Scenario 2: Cross-Project Knowledge Reuse
    it('executes Scenario 2: Cross-Project Knowledge Reuse (Propose, Approve, Adopt, Exclude)', async () => {
      const projA = await projectService.createProject({ name: 'E2E Proj Alpha' });
      const projB = await projectService.createProject({ name: 'E2E Proj Beta' });

      const share = await sharingService.proposeShare({
        sourceProjectId: projA.id,
        entityType: 'pattern',
        entityId: 'pat-cache',
        sharingCategory: 'technical_solution',
        sharingScope: 'authorized_project_wide',
        title: 'LRU Cache Design Pattern',
        summary: 'Bounded 100-item in-memory cache',
        rawContent: 'class LRUCache { ... }'
      });
      await sharingService.approveShare({ shareId: share.id, approvedBy: 'lead' });
      await sharingService.adoptShare({ projectId: projB.id, shareId: share.id, notes: 'Adopted in Beta' });

      // Verify availability in Beta
      let bContext = await retrievalService.retrieveContext({ projectId: projB.id, includeCrossProject: true });
      expect(bContext.items.some(i => i.title.includes('LRU Cache Design Pattern'))).toBe(true);

      // Exclude in Beta
      await sharingService.excludeShare({ projectId: projB.id, shareId: share.id, reason: 'Not applicable' });
      bContext = await retrievalService.retrieveContext({ projectId: projB.id, includeCrossProject: true });
      expect(bContext.items.some(i => i.title.includes('LRU Cache Design Pattern'))).toBe(false);
    });

    // Scenario 3: Adaptive Agent Selection
    it('executes Scenario 3: Adaptive Agent Selection with evidence and deterministic fallback', async () => {
      const proj = await projectService.createProject({ name: 'Adaptive E2E Proj' });
      const task = await taskService.createTask({ projectId: proj.id, title: 'Implement JWT Auth' });

      // Record test-verified evidence
      await adaptiveService.recordEvidence({
        projectId: proj.id,
        taskId: task.id,
        agentRole: 'security_auditor',
        provider: 'claude',
        taskCategory: 'security',
        taskComplexity: 'high',
        trustLevel: 'test_verified',
        signalType: 'test_execution',
        outcomeValue: 1.0,
        latencyMs: 600
      });

      // Generate recommendation
      const rec = await adaptiveService.recommendRouting({
        projectId: proj.id,
        taskTitle: 'Implement JWT Auth',
        taskDescription: 'Secure user login using RS256 JWT tokens',
        taskCategory: 'security',
        taskComplexity: 'high'
      });

      expect(rec.recommendedAgentRole).toBeDefined();
      expect(rec.confidenceScore).toBeGreaterThan(0);

      // Record user override
      await adaptiveService.recordRoutingDecision({
        recommendationId: rec.id,
        decision: 'overridden',
        reason: 'Team preference'
      });

      const updatedRec = await db.query('SELECT user_action FROM routing_recommendations WHERE id = $1;', [rec.id]);
      expect((updatedRec.rows[0] as any).user_action).toBe('overridden');
    });

    // Scenario 4: Multi-Agent Collaboration
    it('executes Scenario 4: Multi-Agent Collaboration with findings, reviews, and disagreements', async () => {
      const proj = await projectService.createProject({ name: 'Collab E2E Proj' });
      const task = await taskService.createTask({ projectId: proj.id, title: 'Database Optimization' });

      const wf = await collabService.createWorkflow({
        projectId: proj.id,
        taskId: task.id,
        title: 'DB Review Cycle',
        workflowType: 'draft_and_critique',
        participatingAgents: ['agent-optim', 'agent-reviewer']
      });

      // Agent 1 produces finding
      const finding1 = await collabService.addFinding({
        collaborationId: wf.id,
        projectId: proj.id,
        taskId: task.id,
        agentId: 'agent-optim',
        agentRole: 'software_engineer',
        findingCategory: 'architecture',
        findingType: 'recommendation',
        severity: 'high',
        claim: 'Add Compound Index on (user_id, created_at)'
      });

      // Agent 2 produces finding and challenges
      const finding2 = await collabService.addFinding({
        collaborationId: wf.id,
        projectId: proj.id,
        taskId: task.id,
        agentId: 'agent-reviewer',
        agentRole: 'code_reviewer',
        findingCategory: 'architecture',
        findingType: 'recommendation',
        severity: 'medium',
        claim: 'Keep single index on created_at'
      });

      const disagreement = await collabService.recordDisagreement({
        collaborationId: wf.id,
        projectId: proj.id,
        originalFindingId: finding1.id,
        challengingFindingId: finding2.id,
        originalAgentId: 'agent-optim',
        challengingAgentId: 'agent-reviewer',
        disagreementCategory: 'conflicting_evidence',
        reason: 'Table only ever has 500 rows, index overhead exceeds sequential scan time',
        impactAssessment: 'Index maintenance vs lookup speed'
      });

      // User adjudicates disagreement
      await collabService.resolveDisagreement({
        disagreementId: disagreement.id,
        resolvedBy: 'tech_lead',
        resolutionDecision: 'compromise',
        resolutionNotes: 'Approved single index for now, reconsider when rows > 10,000'
      });

      const res = await db.query('SELECT status, resolution_decision FROM collaboration_disagreements WHERE id = $1;', [disagreement.id]);
      expect((res.rows[0] as any).status).toBe('resolved');
      expect((res.rows[0] as any).resolution_decision).toBe('compromise');
    });

    // Scenario 5: Predictive Project Intelligence
    it('executes Scenario 5: Predictive Project Intelligence with grounded risk detection', async () => {
      const proj = await projectService.createProject({ name: 'Predictive E2E Proj' });
      // Create an overdue task
      const pastDue = new Date(Date.now() - 3 * 86400000).toISOString();
      const pastCreated = new Date(Date.now() - 10 * 86400000).toISOString();
      await db.query(`
        INSERT INTO tasks (id, project_id, title, status, due_at, created_at, updated_at)
        VALUES ('task-stalled-e2e', $1, 'Blocked DB Migration', 'in_progress', $2, $3, $3);
      `, [proj.id, pastDue, pastCreated]);

      // Run risk detectors
      const risks = await riskService.detectProjectRisks(proj.id);
      expect(risks.length).toBeGreaterThan(0);

      const delayRisk = risks.find(r => r.riskCategory === 'task_delay');
      expect(delayRisk).toBeDefined();
      expect(delayRisk!.affectedRecords.length).toBeGreaterThan(0);
      expect(delayRisk!.affectedRecords[0].entityId).toBe('task-stalled-e2e');
      expect(delayRisk!.supportingEvidence.length).toBeGreaterThan(0);
    });

    // Scenario 6: Intelligence and Performance Center
    it('executes Scenario 6: Intelligence and Performance Center analytics and benchmark evaluations', async () => {
      const proj = await projectService.createProject({ name: 'Performance Center E2E' });

      // Seed 3 retrieval query logs
      const now = new Date().toISOString();
      for (let i = 1; i <= 3; i++) {
        await db.query(`
          INSERT INTO retrieval_query_logs (id, project_id, retrieval_method, query_terms, duration_ms, items_retrieved_count, items_included_count, items_excluded_count, total_token_estimate, token_budget, cross_project_included, created_at)
          VALUES ($1, $2, 'hybrid_keyword_vector', $3, $4, $5, $6, 1, $7, 3000, 0, $8);
        `, [`rql-${i}`, proj.id, `Query ${i}`, 10 + i * 5, i * 2 + 1, i * 2, 100 * i, now]);
      }

      // Run benchmark
      await intelService.runRetrievalBenchmark({
        projectId: proj.id,
        datasetVersion: 'v1.0'
      });

      const analytics = await intelService.getRetrievalAnalytics(proj.id, { preset: 'all' });
      expect(analytics.requestCount).toBe(3);
      expect(analytics.avgLatencyMs).toBeGreaterThan(0);
      expect(analytics.benchmarkEvaluations.length).toBeGreaterThanOrEqual(1);
    });
  });

  // =========================================================================
  // 6. Performance & Scalability Benchmarking (Section 8)
  // =========================================================================
  describe('6. Performance and Scalability Benchmark Suite', () => {
    it('benchmarks operational latencies across all Phase 5 subsystems', async () => {
      const proj = await projectService.createProject({ name: 'Benchmark Proj' });
      const now = new Date().toISOString();

      // Seed 20 synthetic tasks and nodes
      const nodeIds: string[] = [];
      for (let i = 1; i <= 20; i++) {
        const tId = `task-bench-${i}`;
        await db.query(`
          INSERT INTO tasks (id, project_id, title, description, status, created_at, updated_at)
          VALUES ($1, $2, $3, $4, 'todo', $5, $5);
        `, [tId, proj.id, `Benchmark Task ${i} with specialized keyword ${i}`, `Description for task ${i}`, now]);

        const n = await graphService.registerNode({
          projectId: proj.id,
          entityType: 'task',
          sourceId: tId,
          sourceTable: 'tasks',
          label: `Task ${i}`
        });
        nodeIds.push(n.id);
      }

      // Link in a chain
      for (let i = 0; i < nodeIds.length - 1; i++) {
        await graphService.createEdge({
          projectId: proj.id,
          sourceNodeId: nodeIds[i + 1],
          targetNodeId: nodeIds[i],
          relationshipType: 'DEPENDS_ON'
        });
      }

      // 1. Measure Graph Traversal Latency
      const tGraphStart = performance.now();
      const traverseRes = await graphService.traverse(proj.id, nodeIds[nodeIds.length - 1], { maxDepth: 5 });
      const tGraphMs = performance.now() - tGraphStart;
      expect(tGraphMs).toBeLessThan(100); // Sub-100ms requirement
      expect(traverseRes.hops.length).toBeGreaterThan(0);

      // 2. Measure Context Retrieval Latency (Hybrid & FTS)
      const tRetStart = performance.now();
      const context = await retrievalService.retrieveContext(proj.id);
      const tRetMs = performance.now() - tRetStart;
      expect(tRetMs).toBeLessThan(100);
      expect(context.items.length).toBeGreaterThan(0);

      // 3. Measure Risk Detection Latency
      const tRiskStart = performance.now();
      const risks = await riskService.detectProjectRisks(proj.id);
      const tRiskMs = performance.now() - tRiskStart;
      expect(tRiskMs).toBeLessThan(150);

      // 4. Measure Dashboard Loading Latency
      const tDashStart = performance.now();
      const overview = await intelService.getOverview(proj.id, { preset: 'all' });
      const tDashMs = performance.now() - tDashStart;
      expect(tDashMs).toBeLessThan(100);
      expect(overview.activeProjectsCount).toBeGreaterThanOrEqual(1);

      // 5. Measure Backup Creation Latency
      const tBackStart = performance.now();
      const backup = await backupService.createBackup('bench_backup');
      const tBackMs = performance.now() - tBackStart;
      expect(tBackMs).toBeLessThan(200);

      // 6. Measure Backup Restoration Latency
      const tRestStart = performance.now();
      const restoreRes = await backupService.restoreBackup(backup.filePath);
      const tRestMs = performance.now() - tRestStart;
      expect(tRestMs).toBeLessThan(300);
      expect(restoreRes.success).toBe(true);

      console.log(`[Phase 5 Benchmarks] Graph: ${tGraphMs.toFixed(2)}ms | Retrieval: ${tRetMs.toFixed(2)}ms | Risk: ${tRiskMs.toFixed(2)}ms | Dashboard: ${tDashMs.toFixed(2)}ms | Backup: ${tBackMs.toFixed(2)}ms | Restore: ${tRestMs.toFixed(2)}ms`);
    });
  });
});
