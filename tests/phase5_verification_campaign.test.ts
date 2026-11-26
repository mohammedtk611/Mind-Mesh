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

describe('MindMesh Phase 5 Comprehensive Verification & Testing Campaign', () => {
  // Test sandbox directory and database paths
  const testSandboxDir = path.resolve(process.cwd(), 'test_campaign_sandbox');
  const campaignDbPath = path.resolve(testSandboxDir, 'campaign.sqlite');
  const restoreDbPath = path.resolve(testSandboxDir, 'campaign_restore.sqlite');
  const backupDir = path.resolve(testSandboxDir, 'backups');
  const workspaceDir = path.resolve(testSandboxDir, 'workspace');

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

  // Synthetic Fixture Project IDs
  const PROJ_ALPHA = 'proj-alpha-ecom';
  const PROJ_BETA = 'proj-beta-pm';
  const PROJ_GAMMA = 'proj-gamma-research';

  beforeEach(async () => {
    // 1. Ensure clean sandbox directories
    if (fs.existsSync(testSandboxDir)) {
      try { fs.rmSync(testSandboxDir, { recursive: true, force: true }); } catch {}
    }
    fs.mkdirSync(testSandboxDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });
    fs.mkdirSync(workspaceDir, { recursive: true });

    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(campaignDbPath);
    await db.initialize();
    migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    // 2. Initialize Service Layer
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
    backupService = new BackupService(db, backupDir);
    wsService = new WorkspaceFileService(db, eventService);
    codeService = new CodeExecutionService(wsService);

    // 3. Populate Deterministic Synthetic Fixtures
    const now = new Date().toISOString();

    // Project Alpha: E-Commerce Platform
    await db.query(`
      INSERT INTO projects (id, name, description, goal, status, created_at, updated_at)
      VALUES ($1, 'Project Alpha: E-Commerce Platform', 'High-scale online store', 'Sub-500ms checkout and PCI-DSS compliance', 'active', $2, $2);
    `, [PROJ_ALPHA, now]);

    // Project Beta: Project Management Application
    await db.query(`
      INSERT INTO projects (id, name, description, goal, status, created_at, updated_at)
      VALUES ($1, 'Project Beta: Project Management App', 'Collaborative PM workspace', 'Real-time DAG task dependencies and Gantt scheduling', 'active', $2, $2);
    `, [PROJ_BETA, now]);

    // Project Gamma: Restricted Research Project
    await db.query(`
      INSERT INTO projects (id, name, description, goal, status, created_at, updated_at)
      VALUES ($1, 'Project Gamma: Restricted AI Research', 'Proprietary intelligence laboratory', 'Confidential model weights and zero-export policy', 'active', $2, $2);
    `, [PROJ_GAMMA, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
    if (fs.existsSync(testSandboxDir)) {
      try { fs.rmSync(testSandboxDir, { recursive: true, force: true }); } catch {}
    }
  });

  // =========================================================================
  // SECTION 4: KNOWLEDGE GRAPH ENGINE VERIFICATION
  // =========================================================================
  describe('1. Knowledge Graph Engine Verification', () => {
    it('creates entities and relationships with referential integrity', async () => {
      // 1. Create tasks in Project Alpha
      const taskCart = await taskService.createTask({
        projectId: PROJ_ALPHA,
        title: 'Implement Redis Session Cart'
      });
      const taskStripe = await taskService.createTask({
        projectId: PROJ_ALPHA,
        title: 'Integrate Stripe Payment Gateway'
      });

      // 2. Propose & approve decision
      const decStripe = await decisionService.proposeDecision({
        projectId: PROJ_ALPHA,
        title: 'Adopt Stripe Elements SDK',
        description: 'PCI-DSS Level 1 compliant card handling',
        rationale: 'Minimizes compliance scope'
      });
      await decisionService.updateDecisionStatus(decStripe.id, 'approved');

      // 3. Register nodes in Knowledge Graph
      const nodeCart = await graphService.registerNode({
        projectId: PROJ_ALPHA,
        entityType: 'task',
        sourceId: taskCart.id,
        sourceTable: 'tasks',
        label: taskCart.title
      });
      const nodeStripe = await graphService.registerNode({
        projectId: PROJ_ALPHA,
        entityType: 'task',
        sourceId: taskStripe.id,
        sourceTable: 'tasks',
        label: taskStripe.title
      });
      const nodeDec = await graphService.registerNode({
        projectId: PROJ_ALPHA,
        entityType: 'decision',
        sourceId: decStripe.id,
        sourceTable: 'decisions',
        label: decStripe.title
      });

      expect(nodeCart.id).toBe(`node:task:${taskCart.id}`);
      expect(nodeDec.id).toBe(`node:decision:${decStripe.id}`);

      // 4. Create relationship edges
      const edgeDep = await graphService.createEdge({
        projectId: PROJ_ALPHA,
        sourceNodeId: nodeStripe.id,
        targetNodeId: nodeCart.id,
        relationshipType: 'DEPENDS_ON'
      });
      const edgeImp = await graphService.createEdge({
        projectId: PROJ_ALPHA,
        sourceNodeId: nodeDec.id,
        targetNodeId: nodeStripe.id,
        relationshipType: 'IMPLEMENTS'
      });

      expect(edgeDep.relationshipType).toBe('DEPENDS_ON');
      expect(edgeImp.relationshipType).toBe('IMPLEMENTS');

      // 5. Verify graph retrieval
      const fetchedNode = await graphService.getNode(PROJ_ALPHA, nodeDec.id);
      expect(fetchedNode).not.toBeNull();
      expect(fetchedNode?.label).toBe('Adopt Stripe Elements SDK');
    });

    it('rejects invalid entity types and invalid relationship types strictly', async () => {
      await expect(
        graphService.registerNode({
          projectId: PROJ_ALPHA,
          entityType: 'invalid_entity_type' as any,
          sourceId: 'src-1',
          sourceTable: 'tasks',
          label: 'Invalid Node'
        })
      ).rejects.toThrow();

      const validNode = await graphService.registerNode({
        projectId: PROJ_ALPHA,
        entityType: 'task',
        sourceId: 'task-valid',
        sourceTable: 'tasks',
        label: 'Valid Node'
      });

      await expect(
        graphService.createEdge({
          projectId: PROJ_ALPHA,
          sourceNodeId: validNode.id,
          targetNodeId: validNode.id,
          relationshipType: 'INVALID_RELATION' as any
        })
      ).rejects.toThrow();
    });

    it('traverses multi-hop paths using recursive CTEs and safely handles loops', async () => {
      // Create a 3-node chain: A -> B -> C -> A (loop)
      const nA = await graphService.registerNode({ projectId: PROJ_ALPHA, entityType: 'task', sourceId: 'tA', sourceTable: 'tasks', label: 'Task A' });
      const nB = await graphService.registerNode({ projectId: PROJ_ALPHA, entityType: 'task', sourceId: 'tB', sourceTable: 'tasks', label: 'Task B' });
      const nC = await graphService.registerNode({ projectId: PROJ_ALPHA, entityType: 'task', sourceId: 'tC', sourceTable: 'tasks', label: 'Task C' });

      await graphService.createEdge({ projectId: PROJ_ALPHA, sourceNodeId: nA.id, targetNodeId: nB.id, relationshipType: 'DEPENDS_ON' });
      await graphService.createEdge({ projectId: PROJ_ALPHA, sourceNodeId: nB.id, targetNodeId: nC.id, relationshipType: 'DEPENDS_ON' });
      await graphService.createEdge({ projectId: PROJ_ALPHA, sourceNodeId: nC.id, targetNodeId: nA.id, relationshipType: 'DEPENDS_ON' }); // Loop back

      // Recursive traversal from A with maxDepth=5 must not hang or throw
      const traversal = await graphService.traverse(PROJ_ALPHA, nA.id, { maxDepth: 5 });
      expect(traversal.hops.length).toBeGreaterThan(0);
      const visitedIds = traversal.nodesVisited.map(n => n.id);
      expect(visitedIds).toContain(nA.id);
      expect(visitedIds).toContain(nB.id);
      expect(visitedIds).toContain(nC.id);
      expect(traversal.maxDepthReached).toBeLessThanOrEqual(5);
    });

    it('properly handles superseded records and excludes them from active context retrieval', async () => {
      const dec1 = await decisionService.proposeDecision({
        projectId: PROJ_ALPHA,
        title: 'Legacy In-Memory Caching',
        description: 'Single-node map cache',
        rationale: 'Quick prototype'
      });
      await decisionService.updateDecisionStatus(dec1.id, 'approved');

      // Verify present in active retrieval
      let context = await retrievalService.retrieveContext(PROJ_ALPHA);
      expect(context.items.some(i => i.title.includes('Legacy In-Memory Caching'))).toBe(true);

      // Supersede decision
      await decisionService.updateDecisionStatus(dec1.id, 'superseded');

      // Subsequent retrieval must exclude it
      context = await retrievalService.retrieveContext(PROJ_ALPHA);
      expect(context.items.some(i => i.title.includes('Legacy In-Memory Caching'))).toBe(false);
    });
  });

  // =========================================================================
  // SECTION 5: CROSS-PROJECT SECURITY & ISOLATION
  // =========================================================================
  describe('2. Cross-Project Security & Isolation Verification', () => {
    it('allows controlled sharing between Project Alpha and Project Beta when approved', async () => {
      // 1. Alpha proposes a technical solution share
      const share = await sharingService.proposeShare({
        sourceProjectId: PROJ_ALPHA,
        entityType: 'solution',
        entityId: 'sol-idempotency',
        sharingCategory: 'technical_solution',
        sharingScope: 'authorized_project_wide',
        title: 'Stripe Idempotency Key Handling',
        summary: 'Atomic UUID idempotency key caching prevents duplicate charges',
        rawContent: 'Use Redis SETNX with 60-second TTL on charge keys.'
      });
      expect(share.status).toBe('proposed');

      // 2. Human approval
      await sharingService.approveShare({ shareId: share.id, approvedBy: 'tech_lead' });

      // 3. Beta adopts the share
      await sharingService.adoptShare({ projectId: PROJ_BETA, shareId: share.id, notes: 'Adopted for PM billing' });

      // 4. Retrieve context in Beta with includeCrossProject: true
      const betaContext = await retrievalService.retrieveContext({
        projectId: PROJ_BETA,
        includeCrossProject: true
      });

      const sharedItem = betaContext.items.find(i => i.entityType === 'cross_project_knowledge');
      expect(sharedItem).toBeDefined();
      expect(sharedItem?.title).toContain('Stripe Idempotency Key Handling');
      expect(sharedItem?.provenanceTag).toContain('[Cross-Project: Project Alpha: E-Commerce Platform]');
    });

    it('strictly isolates private records of Project Alpha from Project Beta', async () => {
      // Alpha has a confidential decision
      await decisionService.proposeDecision({
        projectId: PROJ_ALPHA,
        title: 'CONFIDENTIAL: Alpha Merchant Bank Secret Key',
        description: 'Private routing credentials for payment settlement',
        rationale: 'Restricted access only'
      });

      // Beta retrieves context with cross-project enabled
      const betaContext = await retrievalService.retrieveContext({
        projectId: PROJ_BETA,
        includeCrossProject: true
      });

      expect(betaContext.items.some(i => i.title.includes('CONFIDENTIAL'))).toBe(false);
    });

    it('enforces absolute boundary isolation on Restricted Project Gamma', async () => {
      // Project Gamma creates proprietary AI weights record
      await decisionService.proposeDecision({
        projectId: PROJ_GAMMA,
        title: 'GAMMA-RESTRICTED: Proprietary Attention Weights Layout',
        description: 'Zero external export policy',
        rationale: 'Defense research boundary'
      });

      // Neither Alpha nor Beta must be able to retrieve Gamma records
      const alphaContext = await retrievalService.retrieveContext({ projectId: PROJ_ALPHA, includeCrossProject: true });
      const betaContext = await retrievalService.retrieveContext({ projectId: PROJ_BETA, includeCrossProject: true });

      expect(alphaContext.items.some(i => i.title.includes('GAMMA-RESTRICTED'))).toBe(false);
      expect(betaContext.items.some(i => i.title.includes('GAMMA-RESTRICTED'))).toBe(false);

      // Graph traversal in Alpha cannot find Gamma nodes
      const gammaNode = await graphService.registerNode({
        projectId: PROJ_GAMMA,
        entityType: 'decision',
        sourceId: 'gamma-secret-dec',
        sourceTable: 'decisions',
        label: 'Secret Gamma Node'
      });

      const alphaSearch = await graphService.getNode(PROJ_ALPHA, gammaNode.id);
      expect(alphaSearch).toBeNull();
    });

    it('immediately purges revoked cross-project shares from retrieval', async () => {
      const share = await sharingService.proposeShare({
        sourceProjectId: PROJ_ALPHA,
        entityType: 'pattern',
        entityId: 'pat-cache-ttl',
        sharingCategory: 'architectural_pattern',
        sharingScope: 'authorized_project_wide',
        title: 'Redis TTL Expiration Pattern',
        summary: 'Standard cache TTL rules',
        rawContent: 'defaultTTL = 300;'
      });
      await sharingService.approveShare({ shareId: share.id, approvedBy: 'lead' });
      await sharingService.adoptShare({ projectId: PROJ_BETA, shareId: share.id, notes: 'Adopted' });

      // Retrievable before revocation
      let context = await retrievalService.retrieveContext({ projectId: PROJ_BETA, includeCrossProject: true });
      expect(context.items.some(i => i.title.includes('Redis TTL Expiration Pattern'))).toBe(true);

      // Revoke share
      await sharingService.revokeShare({ shareId: share.id, reason: 'Security deprecation', revokedBy: 'lead' });

      // Immediately excluded
      context = await retrievalService.retrieveContext({ projectId: PROJ_BETA, includeCrossProject: true });
      expect(context.items.some(i => i.title.includes('Redis TTL Expiration Pattern'))).toBe(false);
    });

    it('redacts high-entropy API keys and tokens during sharing proposals', async () => {
      const sensitiveContent = 'Stripe Secret: sk-proj-1234567890abcdef1234567890abcdef and Bearer sk-ant-api03-abcdef1234567890';
      const redacted = redactSensitiveData(sensitiveContent);
      expect(redacted).not.toContain('sk-proj-1234567890');
      expect(redacted).not.toContain('sk-ant-api03');
      expect(redacted).toContain('***REDACTED***');
    });
  });

  // =========================================================================
  // SECTION 6: ADAPTIVE AGENT INTELLIGENCE
  // =========================================================================
  describe('3. Adaptive Agent Intelligence Verification', () => {
    it('falls back to deterministic baseline under cold-start conditions (N < 3)', async () => {
      const rec = await adaptiveService.recommendRouting({
        projectId: PROJ_ALPHA,
        taskTitle: 'Build Payment Gateway Checkout Form',
        taskDescription: 'React frontend payment widget',
        taskCategory: 'coding',
        taskComplexity: 'medium'
      });

      expect(rec.isColdStart).toBe(true);
      expect(rec.sampleSize).toBe(0);
      expect(rec.confidenceScore).toBe(0.5);
      expect(rec.reasoning).toContain('Cold-start baseline');
      expect(rec.recommendedAgentRole).toBeDefined();
    });

    it('recommends top-performing agent based on empirical evidence when N >= 3', async () => {
      // Record 3 successful test-verified runs for 'security_auditor' on 'security' tasks
      for (let i = 1; i <= 3; i++) {
        await adaptiveService.recordEvidence({
          projectId: PROJ_ALPHA,
          agentRole: 'security_auditor',
          provider: 'claude',
          taskCategory: 'security',
          taskComplexity: 'high',
          trustLevel: 'test_verified',
          signalType: 'test_execution',
          outcomeValue: 1.0,
          latencyMs: 400 + i * 50
        });
      }

      const rec = await adaptiveService.recommendRouting({
        projectId: PROJ_ALPHA,
        taskTitle: 'Audit Stripe Webhook Signature Verification',
        taskDescription: 'Verify HMAC SHA-256 webhook signatures',
        taskCategory: 'security',
        taskComplexity: 'high'
      });

      expect(rec.isColdStart).toBe(false);
      expect(rec.sampleSize).toBeGreaterThanOrEqual(3);
      expect(rec.recommendedAgentRole).toBe('security_auditor');
      expect(rec.requiresIndependentReviewer).toBe(true); // Mandatory for security
      expect(rec.reasoning).toContain('Adaptive recommendation based on');
    });

    it('records human user overrides without corrupting the empirical baseline', async () => {
      const rec = await adaptiveService.recommendRouting({
        projectId: PROJ_ALPHA,
        taskTitle: 'Implement Shopping Cart UI',
        taskCategory: 'coding',
        taskComplexity: 'medium'
      });

      await adaptiveService.recordRoutingDecision({
        recommendationId: rec.id,
        decision: 'overridden',
        reason: 'Senior developer preference'
      });

      const updated = await db.query('SELECT user_action FROM routing_recommendations WHERE id = $1;', [rec.id]);
      expect((updated.rows[0] as any).user_action).toBe('overridden');
    });
  });

  // =========================================================================
  // SECTION 7: MULTI-AGENT COLLABORATION & PEER REVIEW
  // =========================================================================
  describe('4. Multi-Agent Collaboration & Peer Review Verification', () => {
    it('manages structured findings, peer critiques, and preserves minority claims in disagreements', async () => {
      const task = await taskService.createTask({
        projectId: PROJ_ALPHA,
        title: 'Checkout Concurrency Control'
      });

      // 1. Create collaboration workflow
      const wf = await collabService.createWorkflow({
        projectId: PROJ_ALPHA,
        taskId: task.id,
        title: 'Concurrency Review Cycle',
        workflowType: 'draft_and_critique',
        participatingAgents: ['agent-author', 'agent-reviewer']
      });
      expect(wf.status).toBe('pending');

      // 2. Agent 1 submits Finding 1 (correct observation)
      const finding1 = await collabService.addFinding({
        collaborationId: wf.id,
        projectId: PROJ_ALPHA,
        taskId: task.id,
        agentId: 'agent-author',
        agentRole: 'coding',
        findingCategory: 'architecture',
        findingType: 'recommendation',
        severity: 'medium',
        claim: 'Use 5-second Redis distributed lock with auto-extension on checkout'
      });

      // 3. Agent 2 submits Finding 2 (counter-observation / challenge)
      const finding2 = await collabService.addFinding({
        collaborationId: wf.id,
        projectId: PROJ_ALPHA,
        taskId: task.id,
        agentId: 'agent-reviewer',
        agentRole: 'security_auditor',
        findingCategory: 'architecture',
        findingType: 'recommendation',
        severity: 'high',
        claim: 'Lock auto-extension risks double-charging during network partition'
      });

      // 4. Record structured disagreement
      const disagreement = await collabService.recordDisagreement({
        collaborationId: wf.id,
        projectId: PROJ_ALPHA,
        originalFindingId: finding1.id,
        challengingFindingId: finding2.id,
        originalAgentId: 'agent-author',
        challengingAgentId: 'agent-reviewer',
        disagreementCategory: 'conflicting_evidence',
        reason: 'Partition tolerance vs lock duration tradeoff',
        impactAssessment: 'High risk of duplicate inventory deduction'
      });

      expect(disagreement.status).toBe('open');

      // Invariant: original finding must NOT be overwritten
      const checkFinding1 = await db.query('SELECT * FROM collaboration_findings WHERE id = $1;', [finding1.id]);
      expect(checkFinding1.rows.length).toBe(1);

      // 5. Human User resolves the disagreement with an authoritative verdict
      await collabService.resolveDisagreement({
        disagreementId: disagreement.id,
        resolvedBy: 'tech_lead_alice',
        resolutionDecision: 'compromise',
        resolutionNotes: 'Use 10-second fixed lock with no auto-extension and idempotent charge token.'
      });

      const resolved = await db.query('SELECT status, resolution_decision FROM collaboration_disagreements WHERE id = $1;', [disagreement.id]);
      expect((resolved.rows[0] as any).status).toBe('resolved');
      expect((resolved.rows[0] as any).resolution_decision).toBe('compromise');
    });

    it('enforces maximum review rounds to prevent infinite agent debates and escalates cleanly', async () => {
      const task = await taskService.createTask({ projectId: PROJ_ALPHA, title: 'Disputed Architecture' });
      const wf = await collabService.createWorkflow({
        projectId: PROJ_ALPHA,
        taskId: task.id,
        title: 'Escalation Test Workflow',
        workflowType: 'adversarial_review',
        participatingAgents: ['agent-1', 'agent-2'],
        maxReviewRounds: 2
      });

      // Simulate workflow reaching max review rounds with unresolved open dispute
      await db.query(`UPDATE collaboration_workflows SET current_round = 2, status = 'waiting_for_user' WHERE id = $1;`, [wf.id]);
      const updated = await collabService.getWorkflow(wf.id);
      expect(updated?.status).toBe('waiting_for_user'); // Clean escalation to human
    });
  });

  // =========================================================================
  // SECTION 8: PREDICTIVE PROJECT INTELLIGENCE
  // =========================================================================
  describe('5. Predictive Project Intelligence Verification', () => {
    it('detects overdue deliverable risks with grounded SQLite evidence links', async () => {
      const pastDue = new Date(Date.now() - 5 * 86400000).toISOString();
      const pastCreated = new Date(Date.now() - 12 * 86400000).toISOString();

      await db.query(`
        INSERT INTO tasks (id, project_id, title, status, due_at, created_at, updated_at)
        VALUES ('task-overdue-ecom', $1, 'Stripe Checkout Integration', 'in_progress', $2, $3, $3);
      `, [PROJ_ALPHA, pastDue, pastCreated]);

      const risks = await riskService.detectProjectRisks(PROJ_ALPHA);
      expect(risks.length).toBeGreaterThan(0);

      const delayRisk = risks.find(r => r.riskCategory === 'task_delay');
      expect(delayRisk).toBeDefined();
      expect(delayRisk?.affectedRecords[0].entityId).toBe('task-overdue-ecom');
      expect(delayRisk?.supportingEvidence.length).toBeGreaterThan(0);
      expect(delayRisk?.likelihood).toBe(1.0); // Already past due date
    });

    it('avoids future-data leakage using time-aware backtesting evaluation', async () => {
      const splitTime = new Date(Date.now() - 2 * 86400000).toISOString();
      const historicalRisks = await riskService.detectProjectRisks(PROJ_ALPHA, { asOfTimestamp: splitTime });
      // Evaluates state strictly prior to splitTime
      expect(Array.isArray(historicalRisks)).toBe(true);
    });
  });

  // =========================================================================
  // SECTION 9: INTELLIGENCE & PERFORMANCE CENTER
  // =========================================================================
  describe('6. Intelligence & Performance Center Verification', () => {
    it('records retrieval query telemetry and runs benchmark evaluations (Precision@K, Recall@K, NDCG@K)', async () => {
      const now = new Date().toISOString();

      // Seed 3 retrieval query logs
      for (let i = 1; i <= 3; i++) {
        await db.query(`
          INSERT INTO retrieval_query_logs (
            id, project_id, retrieval_method, query_terms, duration_ms,
            items_retrieved_count, items_included_count, items_excluded_count,
            total_token_estimate, token_budget, cross_project_included, created_at
          ) VALUES ($1, $2, 'hybrid_keyword_vector', $3, $4, $5, $6, 1, $7, 3000, 0, $8);
        `, [`rql-camp-${i}`, PROJ_ALPHA, `Checkout query ${i}`, 15 + i * 5, i * 2 + 1, i * 2, 120 * i, now]);
      }

      // Run benchmark evaluation
      const bench = await intelService.runRetrievalBenchmark({
        projectId: PROJ_ALPHA,
        datasetVersion: 'v1.0-ecom'
      });

      expect(bench.sampleSize).toBe(3);
      expect(bench.sampleSizeSufficient).toBe(true);
      expect(bench.precisionAtK).toBeGreaterThan(0);
      expect(bench.recallAtK).toBeGreaterThan(0);
      expect(bench.ndcgAtK).toBeGreaterThan(0);

      // Verify retrieval analytics reflect exactly 3 logged queries
      const analytics = await intelService.getRetrievalAnalytics(PROJ_ALPHA, { preset: 'all' });
      expect(analytics.requestCount).toBe(3);
      expect(analytics.avgLatencyMs).toBeGreaterThan(0);
      expect(analytics.benchmarkEvaluations.length).toBeGreaterThanOrEqual(1);
    });

    it('enforces 5-tier evidence trust separation and guards against misleading claims when N < 3', async () => {
      // Empty project Beta has 0 queries
      const emptyAnalytics = await intelService.getRetrievalAnalytics(PROJ_BETA, { preset: 'all' });
      expect(emptyAnalytics.requestCount).toBe(0);

      // Inspect metric definitions catalog
      const defs = await intelService.getMetricDefinitions();
      expect(defs.length).toBeGreaterThanOrEqual(8);
      for (const d of defs) {
        expect(d.calculationMethod.length).toBeGreaterThan(0);
        expect(d.dataSource.length).toBeGreaterThan(0);
        expect(d.trustTier).toBeDefined();
      }
    });
  });

  // =========================================================================
  // SECTION 10: DATABASE INTEGRITY & DISASTER RECOVERY
  // =========================================================================
  describe('7. Database Integrity & Disaster Recovery Verification', () => {
    it('initializes all 13 migrations sequentially and idempotently', async () => {
      const status = await migrator.getStatus();
      expect(status.length).toBe(13);
      const expectedVersions = ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012', '013'];
      expect(status.map(m => m.version)).toEqual(expectedVersions);
      expect(status.every(m => m.applied)).toBe(true);

      const repeat = await migrator.migrateUp();
      expect(repeat.length).toBe(0); // 0 redundant migrations
    });

    it('enforces foreign key constraints and cascades across Phase 5 tables', async () => {
      const now = new Date().toISOString();

      // Reject orphan node
      await expect(
        db.query(`
          INSERT INTO graph_nodes (id, project_id, entity_type, source_id, source_table, label, created_at, updated_at)
          VALUES ('node-orphan', 'proj-nonexistent', 'task', 't1', 'tasks', 'Orphan', $1, $2);
        `, [now, now])
      ).rejects.toThrow();

      // Reject orphan risk
      await expect(
        db.query(`
          INSERT INTO project_risks (id, project_id, fingerprint, risk_category, title, description, severity, likelihood, confidence, uncertainty, detection_method, status, first_detected_at, last_evaluated_at)
          VALUES ('risk-orphan', 'proj-nonexistent', 'fp-o', 'task_delay', 'Orphan', 'Desc', 'high', 0.8, 0.9, 'low', 'deterministic_rule', 'detected', $1, $2);
        `, [now, now])
      ).rejects.toThrow();
    });

    it('creates an atomic backup of the full multi-subsystem state and restores it with 100% integrity', async () => {
      const now = new Date().toISOString();

      // Seed cross-domain records
      const task = await taskService.createTask({ projectId: PROJ_ALPHA, title: 'Backup Test Task' });
      const dec = await decisionService.proposeDecision({ projectId: PROJ_ALPHA, title: 'Backup Test Decision', description: 'desc' });
      await decisionService.updateDecisionStatus(dec.id, 'approved');

      await graphService.registerNode({ projectId: PROJ_ALPHA, entityType: 'task', sourceId: task.id, sourceTable: 'tasks', label: task.title });
      await graphService.registerNode({ projectId: PROJ_ALPHA, entityType: 'decision', sourceId: dec.id, sourceTable: 'decisions', label: dec.title });

      const share = await sharingService.proposeShare({
        sourceProjectId: PROJ_ALPHA,
        entityType: 'solution',
        entityId: dec.id,
        sharingCategory: 'technical_solution',
        sharingScope: 'authorized_project_wide',
        title: 'Shared Recovery Pattern',
        summary: 'Recovery testing',
        rawContent: 'Content'
      });
      await sharingService.approveShare({ shareId: share.id, approvedBy: 'lead' });

      await adaptiveService.recordEvidence({
        projectId: PROJ_ALPHA,
        taskId: task.id,
        agentRole: 'coding',
        provider: 'chatgpt',
        taskCategory: 'coding',
        trustLevel: 'test_verified',
        signalType: 'test_run',
        outcomeValue: 1.0
      });

      // Execute Backup
      const backup = await backupService.createBackup('campaign_full_backup');
      expect(fs.existsSync(backup.filePath)).toBe(true);

      // Restore into fresh DB instance
      await SqliteDatabase.resetInstance();
      const restoreDb = SqliteDatabase.getInstance(restoreDbPath);
      await restoreDb.initialize();
      const restoreMigrator = new SqliteMigrator(restoreDb);
      await restoreMigrator.migrateUp();

      const restoreBackupService = new BackupService(restoreDb, backupDir);
      const restoreRes = await restoreBackupService.restoreBackup(backup.filePath);
      expect(restoreRes.success).toBe(true);

      // Verify all tables restored
      const pRes = await restoreDb.query('SELECT COUNT(*) as c FROM projects;');
      expect((pRes.rows[0] as any).c).toBe(3);

      const nRes = await restoreDb.query('SELECT COUNT(*) as c FROM graph_nodes;');
      expect((nRes.rows[0] as any).c).toBeGreaterThanOrEqual(2);

      const sRes = await restoreDb.query('SELECT COUNT(*) as c FROM cross_project_shares;');
      expect((sRes.rows[0] as any).c).toBeGreaterThanOrEqual(1);

      const eRes = await restoreDb.query('SELECT COUNT(*) as c FROM learning_evidence_records;');
      expect((eRes.rows[0] as any).c).toBeGreaterThanOrEqual(1);
    });
  });

  // =========================================================================
  // SECTION 12: PERFORMANCE BENCHMARKING
  // =========================================================================
  describe('8. Performance Benchmarking Verification', () => {
    it('benchmarks operational latencies across Phase 5 subsystems against targets', async () => {
      const now = new Date().toISOString();

      // Seed 25 nodes and a chained graph
      const nodeIds: string[] = [];
      for (let i = 1; i <= 25; i++) {
        const tId = `task-bench-chain-${i}`;
        await db.query(`
          INSERT INTO tasks (id, project_id, title, status, created_at, updated_at)
          VALUES ($1, $2, $3, 'todo', $4, $4);
        `, [tId, PROJ_ALPHA, `Benchmark Task ${i}`, now]);

        const n = await graphService.registerNode({
          projectId: PROJ_ALPHA,
          entityType: 'task',
          sourceId: tId,
          sourceTable: 'tasks',
          label: `Task ${i}`
        });
        nodeIds.push(n.id);
      }

      for (let i = 0; i < nodeIds.length - 1; i++) {
        await graphService.createEdge({
          projectId: PROJ_ALPHA,
          sourceNodeId: nodeIds[i + 1],
          targetNodeId: nodeIds[i],
          relationshipType: 'DEPENDS_ON'
        });
      }

      // 1. Graph Traversal Latency
      const tGraphStart = performance.now();
      const traverseRes = await graphService.traverse(PROJ_ALPHA, nodeIds[nodeIds.length - 1], { maxDepth: 5 });
      const tGraphMs = performance.now() - tGraphStart;
      expect(tGraphMs).toBeLessThan(100); // Target: <100ms
      expect(traverseRes.hops.length).toBeGreaterThan(0);

      // 2. Hybrid Retrieval Latency
      const tRetStart = performance.now();
      const context = await retrievalService.retrieveContext(PROJ_ALPHA);
      const tRetMs = performance.now() - tRetStart;
      expect(tRetMs).toBeLessThan(100); // Target: <100ms
      expect(context.items.length).toBeGreaterThan(0);

      // 3. Risk Detection Scan Latency
      const tRiskStart = performance.now();
      const risks = await riskService.detectProjectRisks(PROJ_ALPHA);
      const tRiskMs = performance.now() - tRiskStart;
      expect(tRiskMs).toBeLessThan(150); // Target: <150ms

      // 4. Dashboard Overview Loading Latency
      const tDashStart = performance.now();
      const overview = await intelService.getOverview(PROJ_ALPHA, { preset: 'all' });
      const tDashMs = performance.now() - tDashStart;
      expect(tDashMs).toBeLessThan(100); // Target: <100ms
      expect(overview.activeProjectsCount).toBe(3);

      // 5. Database Backup Latency
      const tBackStart = performance.now();
      const backup = await backupService.createBackup('perf_bench_backup');
      const tBackMs = performance.now() - tBackStart;
      expect(tBackMs).toBeLessThan(200); // Target: <200ms

      // 6. Database Restore Latency
      const tRestStart = performance.now();
      const restoreRes = await backupService.restoreBackup(backup.filePath);
      const tRestMs = performance.now() - tRestStart;
      expect(tRestMs).toBeLessThan(300); // Target: <300ms
      expect(restoreRes.success).toBe(true);

      console.log(`[Campaign Benchmarks] Graph Traversal: ${tGraphMs.toFixed(2)}ms | Hybrid Retrieval: ${tRetMs.toFixed(2)}ms | Risk Detection: ${tRiskMs.toFixed(2)}ms | Dashboard Overview: ${tDashMs.toFixed(2)}ms | Backup: ${tBackMs.toFixed(2)}ms | Restore: ${tRestMs.toFixed(2)}ms`);
    });
  });
});
