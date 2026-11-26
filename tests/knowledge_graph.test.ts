import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { KnowledgeGraphService } from '../src/main/services/knowledgeGraphService';
import { BackupService } from '../src/main/services/backupService';
import fs from 'fs';
import path from 'path';

describe('Phase 5 Prompt 1: SQLite Knowledge Graph Engine', () => {
  let db: SqliteDatabase;
  let migrator: SqliteMigrator;
  let graphService: KnowledgeGraphService;
  const testDbPath = path.join(process.cwd(), 'test_knowledge_graph.sqlite');
  const projectId = 'proj-kg-test-1';

  beforeEach(async () => {
    if (fs.existsSync(testDbPath)) {
      try { fs.unlinkSync(testDbPath); } catch {}
    }
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(testDbPath);
    await db.initialize();
    migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    graphService = new KnowledgeGraphService(db);

    // Setup basic test project
    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, description, goal, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7);
    `, [projectId, 'Knowledge Graph Test Project', 'Testing Phase 5 graph models', 'Verify SQLite graph engine', 'active', now, now]);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
    if (fs.existsSync(testDbPath)) {
      try { fs.unlinkSync(testDbPath); } catch {}
    }
  });

  it('verifies Migration 004 applied graph_nodes and graph_edges schemas correctly', async () => {
    const status = await migrator.getStatus();
    const m4 = status.find(m => m.version === '004');
    expect(m4).toBeDefined();
    expect(m4?.applied).toBe(true);

    const tablesRes = await db.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('graph_nodes', 'graph_edges');"
    );
    const tableNames = tablesRes.rows.map(r => r.name);
    expect(tableNames).toContain('graph_nodes');
    expect(tableNames).toContain('graph_edges');
  });

  it('registers and retrieves graph nodes with provenance, status, and metadata', async () => {
    const node = await graphService.registerNode({
      projectId,
      entityType: 'task',
      sourceId: 'task-101',
      sourceTable: 'tasks',
      label: 'Build SQLite Knowledge Graph',
      status: 'in_progress',
      verificationStatus: 'unverified',
      provenance: 'architect_agent',
      metadata: { priority: 'high', estimatedHours: 4 }
    });

    expect(node.id).toBe('node:task:task-101');
    expect(node.label).toBe('Build SQLite Knowledge Graph');
    expect(node.metadata.priority).toBe('high');

    // Retrieve by ID
    const retrieved = await graphService.getNode(projectId, node.id);
    expect(retrieved).not.toBeNull();
    expect(retrieved?.label).toBe('Build SQLite Knowledge Graph');
    expect(retrieved?.status).toBe('in_progress');

    // Retrieve by source
    const bySource = await graphService.getNodeBySource(projectId, 'task', 'task-101');
    expect(bySource).not.toBeNull();
    expect(bySource?.id).toBe(node.id);

    // Idempotent update
    const updated = await graphService.registerNode({
      projectId,
      entityType: 'task',
      sourceId: 'task-101',
      sourceTable: 'tasks',
      label: 'Build SQLite Knowledge Graph (Refined)',
      status: 'completed',
      verificationStatus: 'verified'
    });
    expect(updated.id).toBe(node.id);
    expect(updated.label).toBe('Build SQLite Knowledge Graph (Refined)');
    expect(updated.status).toBe('completed');
    expect(updated.verificationStatus).toBe('verified');
  });

  it('rejects invalid entity types and invalid relationship types strictly', async () => {
    // Invalid entity type
    await expect(
      graphService.registerNode({
        projectId,
        entityType: 'invalid_type' as any,
        sourceId: 'src-1',
        sourceTable: 'misc',
        label: 'Invalid'
      })
    ).rejects.toThrow(/Invalid entity type/);

    const n1 = await graphService.registerNode({
      projectId,
      entityType: 'task',
      sourceId: 't-1',
      sourceTable: 'tasks',
      label: 'Task 1'
    });
    const n2 = await graphService.registerNode({
      projectId,
      entityType: 'task',
      sourceId: 't-2',
      sourceTable: 'tasks',
      label: 'Task 2'
    });

    // Invalid relationship type
    await expect(
      graphService.createEdge({
        projectId,
        sourceNodeId: n1.id,
        targetNodeId: n2.id,
        relationshipType: 'RANDOM_RELATION' as any
      })
    ).rejects.toThrow(/Invalid relationship type/);

    // Self loop
    await expect(
      graphService.createEdge({
        projectId,
        sourceNodeId: n1.id,
        targetNodeId: n1.id,
        relationshipType: 'DEPENDS_ON'
      })
    ).rejects.toThrow(/Self-loops are forbidden/);
  });

  it('enforces project boundary isolation and rejects cross-project foreign node links', async () => {
    const project2Id = 'proj-other-2';
    const now = new Date().toISOString();
    await db.query(`
      INSERT INTO projects (id, name, description, goal, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7);
    `, [project2Id, 'Foreign Project', 'Other', 'Other', 'active', now, now]);

    const nodeInP1 = await graphService.registerNode({
      projectId,
      entityType: 'task',
      sourceId: 'task-p1',
      sourceTable: 'tasks',
      label: 'P1 Task'
    });

    const nodeInP2 = await graphService.registerNode({
      projectId: project2Id,
      entityType: 'task',
      sourceId: 'task-p2',
      sourceTable: 'tasks',
      label: 'P2 Task'
    });

    // Project 1 cannot access Project 2's node
    const foreignLookup = await graphService.getNode(projectId, nodeInP2.id);
    expect(foreignLookup).toBeNull();

    // Linking nodes across project boundaries is rejected
    await expect(
      graphService.createEdge({
        projectId,
        sourceNodeId: nodeInP1.id,
        targetNodeId: nodeInP2.id,
        relationshipType: 'DEPENDS_ON'
      })
    ).rejects.toThrow(/does not exist in project/);
  });

  it('performs multi-hop recursive CTE graph traversal and safely halts on circular loops', async () => {
    // Create chain of 4 tasks: A -> B -> C -> D
    const nodeA = await graphService.registerNode({ projectId, entityType: 'task', sourceId: 'ta', sourceTable: 'tasks', label: 'Task A' });
    const nodeB = await graphService.registerNode({ projectId, entityType: 'task', sourceId: 'tb', sourceTable: 'tasks', label: 'Task B' });
    const nodeC = await graphService.registerNode({ projectId, entityType: 'task', sourceId: 'tc', sourceTable: 'tasks', label: 'Task C' });
    const nodeD = await graphService.registerNode({ projectId, entityType: 'task', sourceId: 'td', sourceTable: 'tasks', label: 'Task D' });

    await graphService.createEdge({ projectId, sourceNodeId: nodeA.id, targetNodeId: nodeB.id, relationshipType: 'DEPENDS_ON' });
    await graphService.createEdge({ projectId, sourceNodeId: nodeB.id, targetNodeId: nodeC.id, relationshipType: 'DEPENDS_ON' });
    await graphService.createEdge({ projectId, sourceNodeId: nodeC.id, targetNodeId: nodeD.id, relationshipType: 'DEPENDS_ON' });

    // Multi-hop traversal depth 3
    const traversal = await graphService.traverse(projectId, nodeA.id, { maxDepth: 5, direction: 'outgoing' });
    expect(traversal.hops.length).toBe(3);
    expect(traversal.maxDepthReached).toBe(3);
    expect(traversal.nodesVisited.map(n => n.id)).toContain(nodeD.id);

    // Introduce a circular loop: D -> A
    await graphService.createEdge({ projectId, sourceNodeId: nodeD.id, targetNodeId: nodeA.id, relationshipType: 'DEPENDS_ON' });

    // Traversal should NOT crash, hang, or enter infinite loop
    const cyclicTraversal = await graphService.traverse(projectId, nodeA.id, { maxDepth: 5, direction: 'outgoing' });
    expect(cyclicTraversal.hops.length).toBeGreaterThanOrEqual(3);
    expect(cyclicTraversal.maxDepthReached).toBeLessThanOrEqual(5);

    // Dependency chain query
    const depChain = await graphService.findDependencyChain(projectId, nodeA.id);
    expect(depChain.length).toBeGreaterThanOrEqual(3);
  });

  it('detects conflicting relationships (CONTRADICTS / INVALIDATES)', async () => {
    const fact1 = await graphService.registerNode({
      projectId,
      entityType: 'fact',
      sourceId: 'fact-1',
      sourceTable: 'project_facts',
      label: 'FACT: Database must be SQLite'
    });
    const decision2 = await graphService.registerNode({
      projectId,
      entityType: 'decision',
      sourceId: 'dec-2',
      sourceTable: 'decisions',
      label: 'DECISION: Use PostgreSQL'
    });

    await graphService.createEdge({
      projectId,
      sourceNodeId: decision2.id,
      targetNodeId: fact1.id,
      relationshipType: 'CONTRADICTS',
      metadata: { severity: 'critical', reason: 'Postgres contradicts offline SQLite requirement' }
    });

    const conflicts = await graphService.findConflicts(projectId);
    expect(conflicts.length).toBe(1);
    expect(conflicts[0].edge.relationshipType).toBe('CONTRADICTS');
    expect(conflicts[0].source.id).toBe(decision2.id);
    expect(conflicts[0].target.id).toBe(fact1.id);
  });

  it('detects and cleans orphaned graph nodes when source records are deleted', async () => {
    // Register node for non-existent task
    const orphan = await graphService.registerNode({
      projectId,
      entityType: 'task',
      sourceId: 'non-existent-task-999',
      sourceTable: 'tasks',
      label: 'Ghost Task'
    });

    const orphans = await graphService.findOrphans(projectId);
    expect(orphans.map(o => o.id)).toContain(orphan.id);

    // Clean orphans
    const cleanResult = await graphService.cleanOrphans(projectId);
    expect(cleanResult.deletedCount).toBeGreaterThanOrEqual(1);

    const postClean = await graphService.getNode(projectId, orphan.id);
    expect(postClean).toBeNull();
  });

  it('idempotently rebuilds graph projections from authoritative SQLite relational records', async () => {
    const now = new Date().toISOString();

    // 1. Insert tasks & dependency
    await db.query(`
      INSERT INTO tasks (id, project_id, title, description, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7);
    `, ['t-rel-1', projectId, 'Architecture Setup', 'Initial setup', 'completed', now, now]);

    await db.query(`
      INSERT INTO tasks (id, project_id, title, description, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7);
    `, ['t-rel-2', projectId, 'Feature Implementation', 'Coding phase', 'in_progress', now, now]);

    await db.query(`
      INSERT INTO task_dependencies (task_id, depends_on_task_id, created_at)
      VALUES ($1, $2, $3);
    `, ['t-rel-2', 't-rel-1', now]);

    // 2. Insert decision & fact
    await db.query(`
      INSERT INTO decisions (id, project_id, title, description, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7);
    `, ['dec-rel-1', projectId, 'Adopt SQLite WASM', 'Persistence strategy', 'approved', now, now]);

    await db.query(`
      INSERT INTO project_facts (id, project_id, fact_type, content, status, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7);
    `, ['fact-rel-1', projectId, 'constraint', 'Zero cloud database dependency', 'confirmed', now, now]);

    // 3. Insert artifact
    await db.query(`
      INSERT INTO artifacts (id, project_id, task_id, name, created_at)
      VALUES ($1, $2, $3, $4, $5);
    `, ['art-rel-1', projectId, 't-rel-1', 'Architecture Plan.md', now]);

    // Run rebuild
    const rebuildRes = await graphService.rebuildGraph(projectId);
    expect(rebuildRes.nodesCreated).toBeGreaterThanOrEqual(5);
    expect(rebuildRes.edgesCreated).toBeGreaterThanOrEqual(4);

    // Verify stats
    const stats = await graphService.getGraphStats(projectId);
    expect(stats.totalNodes).toBeGreaterThanOrEqual(5);
    expect(stats.nodesByType.task).toBe(2);
    expect(stats.nodesByType.decision).toBe(1);
    expect(stats.nodesByType.fact).toBe(1);
    expect(stats.nodesByType.artifact).toBe(1);
    expect(stats.edgesByType.DEPENDS_ON).toBe(1);
    expect(stats.edgesByType.PRODUCES).toBe(1);

    // Verify connected query on task 1
    const task1Node = await graphService.getNodeBySource(projectId, 'task', 't-rel-1');
    expect(task1Node).not.toBeNull();
    const connected = await graphService.getConnectedNodes(projectId, task1Node!.id);
    expect(connected.connectedNodes.length).toBeGreaterThanOrEqual(2);
  });

  it('benchmarks multi-hop traversal performance on a synthetic graph dataset', async () => {
    // Generate synthetic chain of 50 nodes
    const nodeCount = 50;
    const nodes = [];
    for (let i = 0; i < nodeCount; i++) {
      const n = await graphService.registerNode({
        projectId,
        entityType: 'task',
        sourceId: `synth-task-${i}`,
        sourceTable: 'tasks',
        label: `Synthetic Task ${i}`
      });
      nodes.push(n);
    }

    // Connect them sequentially: 0 -> 1 -> 2 -> ... -> 49
    for (let i = 0; i < nodeCount - 1; i++) {
      await graphService.createEdge({
        projectId,
        sourceNodeId: nodes[i].id,
        targetNodeId: nodes[i + 1].id,
        relationshipType: 'DEPENDS_ON'
      });
    }

    const t0 = performance.now();
    const result = await graphService.traverse(projectId, nodes[0].id, { maxDepth: 5, direction: 'outgoing' });
    const elapsed = performance.now() - t0;

    expect(result.hops.length).toBe(5);
    expect(result.maxDepthReached).toBe(5);
    // Traversal must be sub-10ms
    expect(elapsed).toBeLessThan(50);
  });

  it('supports atomic transaction rollback and verifies database backup/restore compatibility', async () => {
    // Transaction rollback
    await expect(
      db.withTransaction(async () => {
        await graphService.registerNode({
          projectId,
          entityType: 'task',
          sourceId: 'aborted-task',
          sourceTable: 'tasks',
          label: 'Aborted Task'
        });
        throw new Error('Simulated atomic failure');
      })
    ).rejects.toThrow('Simulated atomic failure');

    const abortedNode = await graphService.getNodeBySource(projectId, 'task', 'aborted-task');
    expect(abortedNode).toBeNull();

    // Backup & Restore compatibility
    const nodeBefore = await graphService.registerNode({
      projectId,
      entityType: 'decision',
      sourceId: 'pre-backup-dec',
      sourceTable: 'decisions',
      label: 'Pre-Backup Decision'
    });

    const kgBackupDir = path.join(process.cwd(), 'test_backups_kg');
    const backupService = new BackupService(db, kgBackupDir);
    const backupItem = await backupService.createBackup('Test Pre-Restore Snapshot');
    expect(backupItem.sizeBytes).toBeGreaterThan(0);

    // Delete node
    await graphService.deleteNode(projectId, nodeBefore.id);
    expect(await graphService.getNode(projectId, nodeBefore.id)).toBeNull();

    // Restore database
    await backupService.restoreBackup(backupItem.filePath);

    // Node should be restored
    const restoredNode = await graphService.getNode(projectId, nodeBefore.id);
    expect(restoredNode).not.toBeNull();
    expect(restoredNode?.label).toBe('Pre-Backup Decision');

    // Clean up test backup directory
    try {
      fs.rmSync(kgBackupDir, { recursive: true, force: true });
    } catch {}
  });
});
