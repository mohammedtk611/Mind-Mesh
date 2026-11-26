import { SqliteDatabase } from '../db/sqliteConnection';
import { EventService } from './eventService';
import {
  GraphNode,
  GraphEdge,
  GraphEntityType,
  GraphRelationshipType,
  GraphTraversalHop,
  GraphTraversalResult,
  GraphStats
} from '../../shared/types';

export const VALID_GRAPH_ENTITY_TYPES: GraphEntityType[] = [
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
];

export const VALID_GRAPH_RELATIONSHIP_TYPES: GraphRelationshipType[] = [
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
];

export class KnowledgeGraphService {
  private db: SqliteDatabase;
  private eventService?: EventService;
  private readonly defaultMaxDepth = 3;
  private readonly absoluteMaxDepth = 5;

  constructor(db?: SqliteDatabase, eventService?: EventService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService;
  }

  // =========================================================================
  // Node Operations
  // =========================================================================

  /**
   * Registers a domain record as a node in the project knowledge graph.
   */
  public async registerNode(data: {
    projectId: string;
    entityType: GraphEntityType;
    sourceId: string;
    sourceTable: string;
    label: string;
    status?: string;
    verificationStatus?: string;
    provenance?: string;
    metadata?: Record<string, any>;
  }): Promise<GraphNode> {
    await this.db.initialize();

    if (!data.projectId || !data.sourceId || !data.label) {
      throw new Error('Missing required fields for graph node: projectId, sourceId, and label are mandatory.');
    }

    if (!VALID_GRAPH_ENTITY_TYPES.includes(data.entityType)) {
      throw new Error(`Invalid entity type "${data.entityType}". Valid types are: ${VALID_GRAPH_ENTITY_TYPES.join(', ')}`);
    }

    const now = new Date().toISOString();
    const nodeId = `node:${data.entityType}:${data.sourceId}`;
    const verificationStatus = data.verificationStatus || 'unverified';
    const provenance = data.provenance || 'system_projection';
    const metadataStr = JSON.stringify(data.metadata || {});

    // Check if node already exists
    const existing = await this.db.query<any>(
      'SELECT * FROM graph_nodes WHERE project_id = $1 AND entity_type = $2 AND source_id = $3;',
      [data.projectId, data.entityType, data.sourceId]
    );

    if (existing.rows.length > 0) {
      const existingId = existing.rows[0].id;
      await this.db.query(`
        UPDATE graph_nodes
        SET label = $1, status = $2, verification_status = $3, provenance = $4, metadata = $5, updated_at = $6
        WHERE id = $7;
      `, [data.label, data.status || null, verificationStatus, provenance, metadataStr, now, existingId]);

      return this.mapRowToNode({
        ...existing.rows[0],
        label: data.label,
        status: data.status || null,
        verification_status: verificationStatus,
        provenance,
        metadata: metadataStr,
        updated_at: now
      });
    }

    await this.db.query(`
      INSERT INTO graph_nodes (
        id, project_id, entity_type, source_id, source_table, label, status,
        verification_status, provenance, metadata, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12);
    `, [
      nodeId,
      data.projectId,
      data.entityType,
      data.sourceId,
      data.sourceTable,
      data.label,
      data.status || null,
      verificationStatus,
      provenance,
      metadataStr,
      now,
      now
    ]);

    return {
      id: nodeId,
      projectId: data.projectId,
      entityType: data.entityType,
      sourceId: data.sourceId,
      sourceTable: data.sourceTable,
      label: data.label,
      status: data.status,
      verificationStatus,
      provenance,
      metadata: data.metadata || {},
      createdAt: now,
      updatedAt: now
    };
  }

  public async getNode(projectId: string, nodeId: string): Promise<GraphNode | null> {
    await this.db.initialize();
    const res = await this.db.query<any>(
      'SELECT * FROM graph_nodes WHERE project_id = $1 AND id = $2;',
      [projectId, nodeId]
    );
    if (res.rows.length === 0) return null;
    return this.mapRowToNode(res.rows[0]);
  }

  public async getNodeBySource(projectId: string, entityType: GraphEntityType, sourceId: string): Promise<GraphNode | null> {
    await this.db.initialize();
    const res = await this.db.query<any>(
      'SELECT * FROM graph_nodes WHERE project_id = $1 AND entity_type = $2 AND source_id = $3;',
      [projectId, entityType, sourceId]
    );
    if (res.rows.length === 0) return null;
    return this.mapRowToNode(res.rows[0]);
  }

  public async deleteNode(projectId: string, nodeId: string): Promise<boolean> {
    await this.db.initialize();
    await this.db.query('DELETE FROM graph_nodes WHERE project_id = $1 AND id = $2;', [projectId, nodeId]);
    return true;
  }

  // =========================================================================
  // Edge Operations
  // =========================================================================

  /**
   * Creates a typed, validated relationship edge between two existing nodes.
   */
  public async createEdge(data: {
    projectId: string;
    sourceNodeId: string;
    targetNodeId: string;
    relationshipType: GraphRelationshipType;
    confidence?: number;
    weight?: number;
    provenance?: string;
    verificationStatus?: string;
    metadata?: Record<string, any>;
  }): Promise<GraphEdge> {
    await this.db.initialize();

    if (!data.projectId || !data.sourceNodeId || !data.targetNodeId || !data.relationshipType) {
      throw new Error('Missing required edge fields: projectId, sourceNodeId, targetNodeId, and relationshipType are required.');
    }

    if (!VALID_GRAPH_RELATIONSHIP_TYPES.includes(data.relationshipType)) {
      throw new Error(`Invalid relationship type "${data.relationshipType}". Valid types: ${VALID_GRAPH_RELATIONSHIP_TYPES.join(', ')}`);
    }

    if (data.sourceNodeId === data.targetNodeId) {
      throw new Error(`Invalid relationship: Self-loops are forbidden for type "${data.relationshipType}".`);
    }

    // Verify both nodes exist in the project
    const nodesRes = await this.db.query<any>(
      'SELECT id FROM graph_nodes WHERE project_id = $1 AND id IN ($2, $3);',
      [data.projectId, data.sourceNodeId, data.targetNodeId]
    );

    if (nodesRes.rows.length < 2) {
      const foundIds = nodesRes.rows.map(r => r.id);
      if (!foundIds.includes(data.sourceNodeId)) {
        throw new Error(`Source node "${data.sourceNodeId}" does not exist in project "${data.projectId}".`);
      }
      if (!foundIds.includes(data.targetNodeId)) {
        throw new Error(`Target node "${data.targetNodeId}" does not exist in project "${data.projectId}".`);
      }
    }

    const now = new Date().toISOString();
    const edgeId = `edge:${data.relationshipType}:${data.sourceNodeId}:${data.targetNodeId}`;
    const confidence = typeof data.confidence === 'number' ? Math.max(0, Math.min(1, data.confidence)) : 1.0;
    const weight = typeof data.weight === 'number' ? data.weight : 1.0;
    const provenance = data.provenance || 'system_projection';
    const verificationStatus = data.verificationStatus || 'unverified';
    const metadataStr = JSON.stringify(data.metadata || {});

    // Check if edge already exists
    const existingEdge = await this.db.query<any>(
      'SELECT id FROM graph_edges WHERE project_id = $1 AND source_node_id = $2 AND target_node_id = $3 AND relationship_type = $4;',
      [data.projectId, data.sourceNodeId, data.targetNodeId, data.relationshipType]
    );

    if (existingEdge.rows.length > 0) {
      const existingId = existingEdge.rows[0].id;
      await this.db.query(`
        UPDATE graph_edges
        SET confidence = $1, weight = $2, provenance = $3, verification_status = $4, metadata = $5, updated_at = $6
        WHERE id = $7;
      `, [confidence, weight, provenance, verificationStatus, metadataStr, now, existingId]);

      return {
        id: existingId,
        projectId: data.projectId,
        sourceNodeId: data.sourceNodeId,
        targetNodeId: data.targetNodeId,
        relationshipType: data.relationshipType,
        confidence,
        weight,
        provenance,
        verificationStatus,
        metadata: data.metadata || {},
        createdAt: now,
        updatedAt: now
      };
    }

    await this.db.query(`
      INSERT INTO graph_edges (
        id, project_id, source_node_id, target_node_id, relationship_type,
        confidence, weight, provenance, verification_status, metadata, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12);
    `, [
      edgeId,
      data.projectId,
      data.sourceNodeId,
      data.targetNodeId,
      data.relationshipType,
      confidence,
      weight,
      provenance,
      verificationStatus,
      metadataStr,
      now,
      now
    ]);

    return {
      id: edgeId,
      projectId: data.projectId,
      sourceNodeId: data.sourceNodeId,
      targetNodeId: data.targetNodeId,
      relationshipType: data.relationshipType,
      confidence,
      weight,
      provenance,
      verificationStatus,
      metadata: data.metadata || {},
      createdAt: now,
      updatedAt: now
    };
  }

  public async deleteEdge(projectId: string, edgeId: string): Promise<boolean> {
    await this.db.initialize();
    await this.db.query('DELETE FROM graph_edges WHERE project_id = $1 AND id = $2;', [projectId, edgeId]);
    return true;
  }

  // =========================================================================
  // Traversal & Multi-Hop Query Operations (Recursive CTEs)
  // =========================================================================

  /**
   * Retrieves a node and all of its 1-hop connected nodes and edges.
   */
  public async getConnectedNodes(
    projectId: string,
    nodeId: string,
    options: {
      relationshipTypes?: GraphRelationshipType[];
      direction?: 'outgoing' | 'incoming' | 'both';
    } = {}
  ): Promise<{ node: GraphNode; edges: GraphEdge[]; connectedNodes: GraphNode[] }> {
    await this.db.initialize();

    const node = await this.getNode(projectId, nodeId);
    if (!node) {
      throw new Error(`Node "${nodeId}" not found in project "${projectId}".`);
    }

    const direction = options.direction || 'both';
    let edgeSql = '';
    const params: any[] = [projectId, nodeId];

    if (direction === 'outgoing') {
      edgeSql = 'SELECT * FROM graph_edges WHERE project_id = $1 AND source_node_id = $2';
    } else if (direction === 'incoming') {
      edgeSql = 'SELECT * FROM graph_edges WHERE project_id = $1 AND target_node_id = $2';
    } else {
      edgeSql = 'SELECT * FROM graph_edges WHERE project_id = $1 AND (source_node_id = $2 OR target_node_id = $2)';
    }

    if (options.relationshipTypes && options.relationshipTypes.length > 0) {
      const typePlaceholders = options.relationshipTypes.map((_, i) => `$${params.length + 1 + i}`).join(', ');
      edgeSql += ` AND relationship_type IN (${typePlaceholders})`;
      params.push(...options.relationshipTypes);
    }

    const edgesRes = await this.db.query<any>(edgeSql, params);
    const edges: GraphEdge[] = edgesRes.rows.map(r => this.mapRowToEdge(r));

    const connectedNodeIds = new Set<string>();
    for (const e of edges) {
      if (e.sourceNodeId !== nodeId) connectedNodeIds.add(e.sourceNodeId);
      if (e.targetNodeId !== nodeId) connectedNodeIds.add(e.targetNodeId);
    }

    const connectedNodes: GraphNode[] = [];
    if (connectedNodeIds.size > 0) {
      const idList = Array.from(connectedNodeIds);
      const placeholders = idList.map((_, i) => `$${i + 2}`).join(', ');
      const nodesRes = await this.db.query<any>(
        `SELECT * FROM graph_nodes WHERE project_id = $1 AND id IN (${placeholders});`,
        [projectId, ...idList]
      );
      for (const r of nodesRes.rows) {
        connectedNodes.push(this.mapRowToNode(r));
      }
    }

    return {
      node,
      edges,
      connectedNodes
    };
  }

  /**
   * Traverses the knowledge graph up to maxDepth hops using SQLite Recursive CTEs.
   * Path tracking prevents cycles and infinite recursion.
   */
  public async traverse(
    projectId: string,
    startNodeId: string,
    options: {
      maxDepth?: number;
      relationshipTypes?: GraphRelationshipType[];
      direction?: 'outgoing' | 'incoming' | 'both';
    } = {}
  ): Promise<GraphTraversalResult> {
    await this.db.initialize();

    const startNode = await this.getNode(projectId, startNodeId);
    if (!startNode) {
      throw new Error(`Start node "${startNodeId}" not found in project "${projectId}".`);
    }

    const maxDepth = Math.min(this.absoluteMaxDepth, Math.max(1, options.maxDepth || this.defaultMaxDepth));
    const direction = options.direction || 'outgoing';

    // Base recursive query setup
    // Using string path '/nodeA/nodeB/' to prevent cycling back to already visited nodes
    let cteQuery = `
      WITH RECURSIVE graph_path(
        source_id,
        target_id,
        rel_type,
        depth,
        path
      ) AS (
        -- Anchor member: immediate edges from start node
        SELECT
          source_node_id,
          target_node_id,
          relationship_type,
          1,
          '/' || source_node_id || '/' || target_node_id || '/'
        FROM graph_edges
        WHERE project_id = $1
          AND ${direction === 'incoming' ? 'target_node_id' : 'source_node_id'} = $2

        UNION ALL

        -- Recursive member: follow outgoing edges from previous target
        SELECT
          e.source_node_id,
          e.target_node_id,
          e.relationship_type,
          gp.depth + 1,
          gp.path || e.target_node_id || '/'
        FROM graph_edges e
        JOIN graph_path gp ON ${
          direction === 'incoming'
            ? 'e.target_node_id = gp.source_id'
            : 'e.source_node_id = gp.target_id'
        }
        WHERE e.project_id = $1
          AND gp.depth < $3
          AND gp.path NOT LIKE '%/' || ${
            direction === 'incoming' ? 'e.source_node_id' : 'e.target_node_id'
          } || '/%'
      )
      SELECT DISTINCT source_id, target_id, rel_type, depth, path
      FROM graph_path
      ORDER BY depth ASC;
    `;

    const rawRows = await this.db.query<any>(cteQuery, [projectId, startNodeId, maxDepth]);

    const hops: GraphTraversalHop[] = [];
    const visitedNodeIds = new Set<string>([startNodeId]);
    const traversedEdgeIds = new Set<string>();
    let maxDepthReached = 0;
    let hasCycles = false;

    // Filter by relationship types if specified
    const filteredRows = options.relationshipTypes && options.relationshipTypes.length > 0
      ? rawRows.rows.filter(r => options.relationshipTypes!.includes(r.rel_type))
      : rawRows.rows;

    for (const r of filteredRows) {
      if (r.depth > maxDepthReached) maxDepthReached = r.depth;
      visitedNodeIds.add(r.source_id);
      visitedNodeIds.add(r.target_id);

      const targetId = direction === 'incoming' ? r.source_id : r.target_id;
      hops.push({
        sourceNodeId: r.source_id,
        targetNodeId: r.target_id,
        relationshipType: r.rel_type,
        depth: r.depth
      });
    }

    // Fetch all visited nodes details
    const nodesVisited: GraphNode[] = [];
    if (visitedNodeIds.size > 0) {
      const idList = Array.from(visitedNodeIds);
      const placeholders = idList.map((_, i) => `$${i + 2}`).join(', ');
      const nodesRes = await this.db.query<any>(
        `SELECT * FROM graph_nodes WHERE project_id = $1 AND id IN (${placeholders});`,
        [projectId, ...idList]
      );
      for (const r of nodesRes.rows) {
        nodesVisited.push(this.mapRowToNode(r));
      }
    }

    const nodeMap = new Map<string, GraphNode>(nodesVisited.map(n => [n.id, n]));

    // Fetch all traversed edges details
    const edgesTraversed: GraphEdge[] = [];
    if (hops.length > 0) {
      for (const h of hops) {
        h.targetNode = nodeMap.get(h.targetNodeId);
      }

      const edgesRes = await this.db.query<any>(
        'SELECT * FROM graph_edges WHERE project_id = $1;',
        [projectId]
      );
      const edgeLookup = new Map<string, GraphEdge>();
      for (const r of edgesRes.rows) {
        const edge = this.mapRowToEdge(r);
        const key = `${edge.relationshipType}:${edge.sourceNodeId}:${edge.targetNodeId}`;
        edgeLookup.set(key, edge);
      }

      for (const h of hops) {
        const key = `${h.relationshipType}:${h.sourceNodeId}:${h.targetNodeId}`;
        const edge = edgeLookup.get(key);
        if (edge) {
          h.edge = edge;
          if (!traversedEdgeIds.has(edge.id)) {
            traversedEdgeIds.add(edge.id);
            edgesTraversed.push(edge);
          }
        }
      }
    }

    return {
      startNodeId,
      hops,
      nodesVisited,
      edgesTraversed,
      maxDepthReached,
      hasCycles
    };
  }

  /**
   * Traverses all recursive dependencies for a task or decision following 'DEPENDS_ON'.
   */
  public async findDependencyChain(projectId: string, startNodeId: string): Promise<GraphTraversalHop[]> {
    const res = await this.traverse(projectId, startNodeId, {
      relationshipTypes: ['DEPENDS_ON'],
      direction: 'outgoing',
      maxDepth: this.absoluteMaxDepth
    });
    return res.hops;
  }

  /**
   * Finds all conflicting relationships in the project graph (CONTRADICTS or INVALIDATES).
   */
  public async findConflicts(projectId: string): Promise<Array<{ source: GraphNode; target: GraphNode; edge: GraphEdge }>> {
    await this.db.initialize();

    const edgesRes = await this.db.query<any>(
      `SELECT * FROM graph_edges 
       WHERE project_id = $1 AND relationship_type IN ('CONTRADICTS', 'INVALIDATES');`,
      [projectId]
    );

    const results: Array<{ source: GraphNode; target: GraphNode; edge: GraphEdge }> = [];

    for (const row of edgesRes.rows) {
      const edge = this.mapRowToEdge(row);
      const source = await this.getNode(projectId, edge.sourceNodeId);
      const target = await this.getNode(projectId, edge.targetNodeId);
      if (source && target) {
        results.push({ source, target, edge });
      }
    }

    return results;
  }

  /**
   * Identifies orphaned graph nodes whose source domain record no longer exists.
   */
  public async findOrphans(projectId: string): Promise<GraphNode[]> {
    await this.db.initialize();
    const allNodesRes = await this.db.query<any>(
      'SELECT * FROM graph_nodes WHERE project_id = $1;',
      [projectId]
    );

    const orphans: GraphNode[] = [];

    for (const r of allNodesRes.rows) {
      const node = this.mapRowToNode(r);
      let exists = false;

      switch (node.entityType) {
        case 'project': {
          const q = await this.db.query('SELECT id FROM projects WHERE id = $1;', [node.sourceId]);
          exists = q.rows.length > 0;
          break;
        }
        case 'task': {
          const q = await this.db.query('SELECT id FROM tasks WHERE id = $1;', [node.sourceId]);
          exists = q.rows.length > 0;
          break;
        }
        case 'decision': {
          const q = await this.db.query('SELECT id FROM decisions WHERE id = $1;', [node.sourceId]);
          exists = q.rows.length > 0;
          break;
        }
        case 'fact': {
          const q = await this.db.query('SELECT id FROM project_facts WHERE id = $1;', [node.sourceId]);
          exists = q.rows.length > 0;
          break;
        }
        case 'artifact': {
          const q = await this.db.query('SELECT id FROM artifacts WHERE id = $1;', [node.sourceId]);
          exists = q.rows.length > 0;
          break;
        }
        case 'event': {
          const q = await this.db.query('SELECT id FROM events WHERE id = $1;', [node.sourceId]);
          exists = q.rows.length > 0;
          break;
        }
        case 'agent': {
          const q = await this.db.query('SELECT id FROM agents WHERE id = $1;', [node.sourceId]);
          exists = q.rows.length > 0;
          break;
        }
        case 'agent_run': {
          const q = await this.db.query('SELECT id FROM agent_executions WHERE id = $1;', [node.sourceId]);
          exists = q.rows.length > 0;
          break;
        }
        case 'workflow': {
          const q = await this.db.query('SELECT id FROM workflow_runs WHERE id = $1;', [node.sourceId]);
          exists = q.rows.length > 0;
          break;
        }
        case 'workflow_step': {
          const q = await this.db.query('SELECT id FROM workflow_steps WHERE id = $1;', [node.sourceId]);
          exists = q.rows.length > 0;
          break;
        }
        case 'outcome': {
          const q = await this.db.query('SELECT id FROM workflow_evaluations WHERE id = $1;', [node.sourceId]);
          exists = q.rows.length > 0;
          break;
        }
        default:
          exists = true;
      }

      if (!exists) {
        orphans.push(node);
      }
    }

    return orphans;
  }

  /**
   * Cleans orphaned graph nodes and their cascading edges.
   */
  public async cleanOrphans(projectId: string): Promise<{ deletedCount: number }> {
    const orphans = await this.findOrphans(projectId);
    for (const orphan of orphans) {
      await this.deleteNode(projectId, orphan.id);
    }
    return { deletedCount: orphans.length };
  }

  // =========================================================================
  // Idempotent Projection Rebuild from Authoritative SQLite Records
  // =========================================================================

  /**
   * Synchronizes and projects all authoritative relational domain records into
   * knowledge graph entities and relationship edges.
   */
  public async rebuildGraph(projectId: string): Promise<{ nodesCreated: number; edgesCreated: number; durationMs: number }> {
    await this.db.initialize();
    const startTime = Date.now();

    let nodesCreated = 0;
    let edgesCreated = 0;

    // 1. Project Node
    const projRes = await this.db.query<any>('SELECT * FROM projects WHERE id = $1;', [projectId]);
    if (projRes.rows.length === 0) {
      throw new Error(`Project "${projectId}" not found.`);
    }
    const project = projRes.rows[0];
    const projNode = await this.registerNode({
      projectId,
      entityType: 'project',
      sourceId: project.id,
      sourceTable: 'projects',
      label: project.name,
      status: project.status,
      verificationStatus: 'verified',
      provenance: 'system'
    });
    nodesCreated++;

    // 2. Tasks
    const tasksRes = await this.db.query<any>('SELECT * FROM tasks WHERE project_id = $1;', [projectId]);
    const taskNodeMap = new Map<string, GraphNode>();
    for (const t of tasksRes.rows) {
      const node = await this.registerNode({
        projectId,
        entityType: 'task',
        sourceId: t.id,
        sourceTable: 'tasks',
        label: t.title,
        status: t.status,
        verificationStatus: t.status === 'completed' ? 'verified' : 'unverified',
        provenance: t.created_by || 'user'
      });
      taskNodeMap.set(t.id, node);
      nodesCreated++;

      // Edge: project CONTAINS task
      await this.createEdge({
        projectId,
        sourceNodeId: projNode.id,
        targetNodeId: node.id,
        relationshipType: 'CONTAINS',
        provenance: 'system_projection'
      });
      edgesCreated++;
    }

    // 3. Task Dependencies
    const depsRes = await this.db.query<any>(`
      SELECT td.* FROM task_dependencies td
      JOIN tasks t ON td.task_id = t.id
      WHERE t.project_id = $1;
    `, [projectId]);
    for (const dep of depsRes.rows) {
      const srcNode = taskNodeMap.get(dep.task_id);
      const tgtNode = taskNodeMap.get(dep.depends_on_task_id);
      if (srcNode && tgtNode) {
        await this.createEdge({
          projectId,
          sourceNodeId: srcNode.id,
          targetNodeId: tgtNode.id,
          relationshipType: 'DEPENDS_ON',
          provenance: 'system_projection'
        });
        edgesCreated++;
      }
    }

    // 4. Decisions
    const decRes = await this.db.query<any>('SELECT * FROM decisions WHERE project_id = $1;', [projectId]);
    const decNodeMap = new Map<string, GraphNode>();
    for (const d of decRes.rows) {
      const node = await this.registerNode({
        projectId,
        entityType: 'decision',
        sourceId: d.id,
        sourceTable: 'decisions',
        label: d.title,
        status: d.status,
        verificationStatus: d.status === 'approved' ? 'user_approved' : 'claimed',
        provenance: d.proposed_by_id || d.proposed_by_type || 'user'
      });
      decNodeMap.set(d.id, node);
      nodesCreated++;

      // Edge: project CONTAINS decision
      await this.createEdge({
        projectId,
        sourceNodeId: projNode.id,
        targetNodeId: node.id,
        relationshipType: 'CONTAINS',
        provenance: 'system_projection'
      });
      edgesCreated++;

      // If supersedes another decision
      if (d.supersedes_decision_id && decNodeMap.has(d.supersedes_decision_id)) {
        const supersededNode = decNodeMap.get(d.supersedes_decision_id)!;
        await this.createEdge({
          projectId,
          sourceNodeId: node.id,
          targetNodeId: supersededNode.id,
          relationshipType: 'SUPERSEDES',
          provenance: 'system_projection',
          verificationStatus: 'user_approved'
        });
        edgesCreated++;
      }
    }

    // 5. Project Facts
    const factsRes = await this.db.query<any>('SELECT * FROM project_facts WHERE project_id = $1;', [projectId]);
    for (const f of factsRes.rows) {
      const node = await this.registerNode({
        projectId,
        entityType: 'fact',
        sourceId: f.id,
        sourceTable: 'project_facts',
        label: `${f.fact_type.toUpperCase()}: ${f.content.substring(0, 50)}`,
        status: f.status,
        verificationStatus: f.status === 'confirmed' ? 'verified' : 'unverified',
        provenance: f.source_id || f.source_type || 'user'
      });
      nodesCreated++;

      // Edge: project CONTAINS fact
      await this.createEdge({
        projectId,
        sourceNodeId: projNode.id,
        targetNodeId: node.id,
        relationshipType: 'CONTAINS',
        provenance: 'system_projection'
      });
      edgesCreated++;
    }

    // 6. Artifacts
    const artRes = await this.db.query<any>('SELECT * FROM artifacts WHERE project_id = $1;', [projectId]);
    for (const a of artRes.rows) {
      const node = await this.registerNode({
        projectId,
        entityType: 'artifact',
        sourceId: a.id,
        sourceTable: 'artifacts',
        label: a.name,
        verificationStatus: 'verified',
        provenance: a.created_by_id || a.created_by_type || 'user'
      });
      nodesCreated++;

      // If produced by a task
      if (a.task_id && taskNodeMap.has(a.task_id)) {
        const taskNode = taskNodeMap.get(a.task_id)!;
        await this.createEdge({
          projectId,
          sourceNodeId: taskNode.id,
          targetNodeId: node.id,
          relationshipType: 'PRODUCES',
          provenance: 'system_projection'
        });
        edgesCreated++;
      }
    }

    // 7. Agents & Agent Executions
    const agentsRes = await this.db.query<any>('SELECT * FROM agents WHERE project_id = $1;', [projectId]);
    const agentNodeMap = new Map<string, GraphNode>();
    for (const ag of agentsRes.rows) {
      const node = await this.registerNode({
        projectId,
        entityType: 'agent',
        sourceId: ag.id,
        sourceTable: 'agents',
        label: ag.name,
        verificationStatus: 'verified',
        provenance: 'user'
      });
      agentNodeMap.set(ag.id, node);
      nodesCreated++;

      await this.createEdge({
        projectId,
        sourceNodeId: projNode.id,
        targetNodeId: node.id,
        relationshipType: 'CONTAINS',
        provenance: 'system_projection'
      });
      edgesCreated++;
    }

    const execsRes = await this.db.query<any>('SELECT * FROM agent_executions WHERE project_id = $1;', [projectId]);
    for (const ex of execsRes.rows) {
      const node = await this.registerNode({
        projectId,
        entityType: 'agent_run',
        sourceId: ex.id,
        sourceTable: 'agent_executions',
        label: `Execution: ${ex.id.substring(0, 10)}`,
        status: ex.status,
        verificationStatus: ex.status === 'completed' ? 'verified' : 'unverified',
        provenance: ex.agent_id
      });
      nodesCreated++;

      if (agentNodeMap.has(ex.agent_id)) {
        const agNode = agentNodeMap.get(ex.agent_id)!;
        await this.createEdge({
          projectId,
          sourceNodeId: agNode.id,
          targetNodeId: node.id,
          relationshipType: 'CONTRIBUTED_TO',
          provenance: 'system_projection'
        });
        edgesCreated++;
      }

      if (ex.task_id && taskNodeMap.has(ex.task_id)) {
        const taskNode = taskNodeMap.get(ex.task_id)!;
        await this.createEdge({
          projectId,
          sourceNodeId: node.id,
          targetNodeId: taskNode.id,
          relationshipType: 'IMPLEMENTS',
          provenance: 'system_projection'
        });
        edgesCreated++;
      }
    }

    // 8. Conflicts
    const confRes = await this.db.query<any>('SELECT * FROM conflicts WHERE project_id = $1;', [projectId]);
    for (const cf of confRes.rows) {
      const srcNode = await this.getNodeBySource(projectId, cf.entity_a_type as GraphEntityType, cf.entity_a_id);
      const tgtNode = await this.getNodeBySource(projectId, cf.entity_b_type as GraphEntityType, cf.entity_b_id);
      if (srcNode && tgtNode) {
        await this.createEdge({
          projectId,
          sourceNodeId: srcNode.id,
          targetNodeId: tgtNode.id,
          relationshipType: 'CONTRADICTS',
          provenance: 'conflict_detector',
          verificationStatus: cf.status === 'resolved' ? 'user_approved' : 'unverified',
          metadata: { description: cf.description, severity: cf.severity }
        });
        edgesCreated++;
      }
    }

    // 9. Workflow Evaluations / Outcomes
    const evalsRes = await this.db.query<any>('SELECT * FROM workflow_evaluations WHERE project_id = $1;', [projectId]);
    for (const ev of evalsRes.rows) {
      const node = await this.registerNode({
        projectId,
        entityType: 'outcome',
        sourceId: ev.id,
        sourceTable: 'workflow_evaluations',
        label: `Outcome: ${ev.completion_type}`,
        verificationStatus: ev.is_verified ? 'test_verified' : 'claimed',
        provenance: 'evaluation_metrics'
      });
      nodesCreated++;

      if (ev.task_id && taskNodeMap.has(ev.task_id)) {
        const taskNode = taskNodeMap.get(ev.task_id)!;
        await this.createEdge({
          projectId,
          sourceNodeId: node.id,
          targetNodeId: taskNode.id,
          relationshipType: ev.is_verified ? 'VALIDATES' : 'INVALIDATES',
          provenance: 'system_projection',
          verificationStatus: ev.is_verified ? 'test_verified' : 'unverified'
        });
        edgesCreated++;
      }
    }

    return {
      nodesCreated,
      edgesCreated,
      durationMs: Date.now() - startTime
    };
  }

  /**
   * Retrieves summary statistics for the project knowledge graph.
   */
  public async getGraphStats(projectId: string): Promise<GraphStats> {
    await this.db.initialize();

    const nodesRes = await this.db.query<any>(
      'SELECT entity_type, count(*) as count FROM graph_nodes WHERE project_id = $1 GROUP BY entity_type;',
      [projectId]
    );

    const edgesRes = await this.db.query<any>(
      'SELECT relationship_type, count(*) as count FROM graph_edges WHERE project_id = $1 GROUP BY relationship_type;',
      [projectId]
    );

    const nodesByType: Record<GraphEntityType, number> = {
      project: 0,
      task: 0,
      decision: 0,
      fact: 0,
      artifact: 0,
      event: 0,
      agent: 0,
      agent_run: 0,
      workflow: 0,
      workflow_step: 0,
      outcome: 0
    };

    let totalNodes = 0;
    for (const r of nodesRes.rows) {
      if (r.entity_type in nodesByType) {
        nodesByType[r.entity_type as GraphEntityType] = r.count;
      }
      totalNodes += r.count;
    }

    const edgesByType: Record<GraphRelationshipType, number> = {
      CONTAINS: 0,
      DEPENDS_ON: 0,
      PRODUCES: 0,
      IMPLEMENTS: 0,
      SUPPORTS: 0,
      CONTRADICTS: 0,
      SUPERSEDES: 0,
      CONTRIBUTED_TO: 0,
      DERIVED_FROM: 0,
      VALIDATES: 0,
      INVALIDATES: 0,
      ORIGINATES_FROM: 0
    };

    let totalEdges = 0;
    for (const r of edgesRes.rows) {
      if (r.relationship_type in edgesByType) {
        edgesByType[r.relationship_type as GraphRelationshipType] = r.count;
      }
      totalEdges += r.count;
    }

    return {
      totalNodes,
      totalEdges,
      nodesByType,
      edgesByType
    };
  }

  // =========================================================================
  // Helper Mappers
  // =========================================================================

  private mapRowToNode(r: any): GraphNode {
    return {
      id: r.id,
      projectId: r.project_id,
      entityType: r.entity_type as GraphEntityType,
      sourceId: r.source_id,
      sourceTable: r.source_table,
      label: r.label,
      status: r.status,
      verificationStatus: r.verification_status,
      provenance: r.provenance,
      metadata: typeof r.metadata === 'string' ? JSON.parse(r.metadata || '{}') : (r.metadata || {}),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  private mapRowToEdge(r: any): GraphEdge {
    return {
      id: r.id,
      projectId: r.project_id,
      sourceNodeId: r.source_node_id,
      targetNodeId: r.target_node_id,
      relationshipType: r.relationship_type as GraphRelationshipType,
      confidence: r.confidence,
      weight: r.weight,
      provenance: r.provenance,
      verificationStatus: r.verification_status,
      metadata: typeof r.metadata === 'string' ? JSON.parse(r.metadata || '{}') : (r.metadata || {}),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }
}
