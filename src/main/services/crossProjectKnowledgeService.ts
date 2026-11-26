import * as crypto from 'crypto';
import { SqliteDatabase } from '../db/sqliteConnection';
import { EventService } from './eventService';
import {
  CrossProjectShare,
  CrossProjectShareHistory,
  ProjectKnowledgeAdoption,
  CrossProjectRetrievalResult,
  SharingCategory,
  SharingScope,
  SharingStatus,
  CompatibilityRating,
  CompatibilityMetadata,
  SanitizationIssue
} from '../../shared/types';

export const ELIGIBLE_SHARING_CATEGORIES: SharingCategory[] = [
  'architectural_pattern',
  'technical_solution',
  'design_decision',
  'implementation_pattern',
  'troubleshooting_procedure',
  'lesson_learned',
  'project_template',
  'workflow_pattern',
  'testing_procedure'
];

export const VALID_SHARING_SCOPES: SharingScope[] = [
  'project_private',
  'selected_projects',
  'authorized_project_wide',
  'revoked'
];

export class CrossProjectKnowledgeService {
  private db: SqliteDatabase;
  private eventService?: EventService;

  constructor(db?: SqliteDatabase, eventService?: EventService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService;
  }

  // =========================================================================
  // Secret Scanning & Sanitization Engine
  // =========================================================================

  /**
   * Scans text for credentials, API keys, private keys, database passwords,
   * and high-entropy strings, redacting them and producing a detailed audit log.
   */
  public scanAndRedactSecrets(content: string): {
    sanitizedContent: string;
    detectedSecrets: SanitizationIssue[];
    isSafe: boolean;
  } {
    if (!content) {
      return { sanitizedContent: '', detectedSecrets: [], isSafe: true };
    }

    let sanitized = content;
    const detected: SanitizationIssue[] = [];

    // 1. Private RSA / OpenSSH / EC Keys
    const privateKeyRegex = /-----BEGIN (?:[A-Z0-9_-]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z0-9_-]+ )?PRIVATE KEY-----/g;
    sanitized = sanitized.replace(privateKeyRegex, (match, offset) => {
      detected.push({
        type: 'private_key',
        pattern: '-----BEGIN PRIVATE KEY-----',
        redactedPreview: match.slice(0, 30) + '...',
        charIndex: offset
      });
      return '[REDACTED_SECRET:PRIVATE_KEY]';
    });

    // 2. Anthropic API Keys (sk-ant-...) - check before generic sk-
    const anthropicRegex = /\bsk-ant-[A-Za-z0-9_-]{20,96}\b/g;
    sanitized = sanitized.replace(anthropicRegex, (match, offset) => {
      detected.push({
        type: 'anthropic_api_key',
        pattern: 'sk-ant-...',
        redactedPreview: match.slice(0, 11) + '...',
        charIndex: offset
      });
      return '[REDACTED_SECRET:ANTHROPIC_API_KEY]';
    });

    // 3. OpenAI API Keys (sk-...)
    const openAiRegex = /\bsk-(?!ant-)[A-Za-z0-9_-]{20,64}\b/g;
    sanitized = sanitized.replace(openAiRegex, (match, offset) => {
      detected.push({
        type: 'openai_api_key',
        pattern: 'sk-...',
        redactedPreview: match.slice(0, 7) + '...',
        charIndex: offset
      });
      return '[REDACTED_SECRET:OPENAI_API_KEY]';
    });

    // 4. GitHub Tokens (ghp_, gho_, ghu_, ghs_, ghr_)
    const githubRegex = /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,255}\b/g;
    sanitized = sanitized.replace(githubRegex, (match, offset) => {
      detected.push({
        type: 'github_token',
        pattern: 'gh*_...',
        redactedPreview: match.slice(0, 8) + '...',
        charIndex: offset
      });
      return '[REDACTED_SECRET:GITHUB_TOKEN]';
    });

    // 5. AWS Access Key IDs (AKIA...)
    const awsKeyRegex = /\bAKIA[0-9A-Z]{16}\b/g;
    sanitized = sanitized.replace(awsKeyRegex, (match, offset) => {
      detected.push({
        type: 'aws_access_key',
        pattern: 'AKIA...',
        redactedPreview: match.slice(0, 8) + '...',
        charIndex: offset
      });
      return '[REDACTED_SECRET:AWS_ACCESS_KEY]';
    });

    // 6. Database Connection URLs with Passwords (e.g. postgres://user:password@host:port/db)
    const dbUrlRegex = /((?:postgres|postgresql|mysql|mongodb|redis):\/\/[a-zA-Z0-9_.-]+:)([^@\s/]+)(@[a-zA-Z0-9_.-]+)/gi;
    sanitized = sanitized.replace(dbUrlRegex, (_match, prefix, pass, suffix, offset) => {
      detected.push({
        type: 'database_password',
        pattern: 'connection_uri_password',
        redactedPreview: pass.slice(0, 2) + '***',
        charIndex: offset
      });
      return `${prefix}[REDACTED_SECRET:DB_PASSWORD]${suffix}`;
    });

    // 7. Authorization Bearer Tokens
    const bearerRegex = /\b(Bearer\s+)([A-Za-z0-9_\-.+=]{24,})\b/gi;
    sanitized = sanitized.replace(bearerRegex, (_match, prefix, token, offset) => {
      detected.push({
        type: 'bearer_token',
        pattern: 'Bearer <token>',
        redactedPreview: token.slice(0, 6) + '...',
        charIndex: offset
      });
      return `${prefix}[REDACTED_SECRET:BEARER_TOKEN]`;
    });

    // 8. Explicit Key/Secret Assignments (e.g. api_key = "...", secret = "...")
    const assignmentRegex = /\b((?:api_key|apikey|secret|password|auth_token|client_secret)\s*[:=]\s*["']?)([A-Za-z0-9+/=_\-.]{16,})(["']?)/gi;
    sanitized = sanitized.replace(assignmentRegex, (_match, prefix, val, suffix, offset) => {
      // Don't re-redact already redacted tokens
      if (val.startsWith('[REDACTED_')) return _match;
      detected.push({
        type: 'explicit_secret_assignment',
        pattern: 'secret_assignment',
        redactedPreview: val.slice(0, 4) + '...',
        charIndex: offset
      });
      return `${prefix}[REDACTED_SECRET:ASSIGNMENT]${suffix}`;
    });

    // 9. Shannon Entropy Scanning for High-Entropy Random Strings (Tokens/Hashes)
    // Scan words of length between 24 and 80 that are alphanumeric
    const tokenWordsRegex = /\b[A-Za-z0-9_/-]{24,80}\b/g;
    sanitized = sanitized.replace(tokenWordsRegex, (word, offset) => {
      if (word.startsWith('[REDACTED_')) return word;
      const entropy = this.calculateShannonEntropy(word);
      // High entropy threshold: random base64 or alphanumeric strings typically score > 3.8
      if (entropy > 3.85) {
        detected.push({
          type: 'high_entropy_secret',
          pattern: `entropy=${entropy.toFixed(2)}`,
          redactedPreview: word.slice(0, 6) + '...',
          charIndex: offset
        });
        return '[REDACTED_SECRET:HIGH_ENTROPY_TOKEN]';
      }
      return word;
    });

    return {
      sanitizedContent: sanitized,
      detectedSecrets: detected,
      isSafe: detected.length === 0
    };
  }

  /**
   * Computes the Shannon entropy of a string (in bits per symbol).
   */
  private calculateShannonEntropy(str: string): number {
    if (!str || str.length === 0) return 0;
    const freqs: Record<string, number> = {};
    for (let i = 0; i < str.length; i++) {
      const char = str[i];
      freqs[char] = (freqs[char] || 0) + 1;
    }

    let entropy = 0;
    const len = str.length;
    for (const char in freqs) {
      const p = freqs[char] / len;
      entropy -= p * Math.log2(p);
    }
    return entropy;
  }

  // =========================================================================
  // Share Lifecycle Operations
  // =========================================================================

  /**
   * Proposes a project record for cross-project sharing with automatic secret scanning.
   */
  public async proposeShare(data: {
    sourceProjectId: string;
    entityType: string;
    entityId: string;
    sharingCategory: SharingCategory;
    sharingScope: SharingScope;
    targetProjectIds?: string[];
    title: string;
    summary: string;
    rawContent: string;
    proposedBy?: string;
    compatibilityMetadata?: CompatibilityMetadata;
  }): Promise<CrossProjectShare> {
    await this.db.initialize();

    if (!data.sourceProjectId || !data.title || !data.rawContent) {
      throw new Error('sourceProjectId, title, and rawContent are mandatory for proposing a share.');
    }

    // 1. Validate Source Project
    const projRes = await this.db.query<{ id: string; name: string }>(
      'SELECT id, name FROM projects WHERE id = $1;',
      [data.sourceProjectId]
    );
    if (projRes.rows.length === 0) {
      throw new Error(`Source project "${data.sourceProjectId}" does not exist.`);
    }
    const sourceProject = projRes.rows[0];

    // 2. Validate Eligibility Category
    if (!ELIGIBLE_SHARING_CATEGORIES.includes(data.sharingCategory)) {
      throw new Error(
        `Invalid sharing category "${data.sharingCategory}". Eligible categories are: ${ELIGIBLE_SHARING_CATEGORIES.join(', ')}`
      );
    }

    // 3. Validate Sharing Scope
    if (!VALID_SHARING_SCOPES.includes(data.sharingScope)) {
      throw new Error(`Invalid sharing scope "${data.sharingScope}".`);
    }

    // 4. Validate Target Projects for 'selected_projects'
    const targetProjectIds = data.targetProjectIds || [];
    if (data.sharingScope === 'selected_projects' && targetProjectIds.length === 0) {
      throw new Error('Scope "selected_projects" requires at least one target project ID.');
    }

    // 5. Verify source entity eligibility
    await this.verifySourceEntityEligibility(data.sourceProjectId, data.entityType, data.entityId);

    // 6. Scan and Sanitize Secrets
    const scanResult = this.scanAndRedactSecrets(data.rawContent);
    const summaryScan = this.scanAndRedactSecrets(data.summary || data.title);
    const combinedLog = [...scanResult.detectedSecrets, ...summaryScan.detectedSecrets];

    const rawContentHash = crypto.createHash('sha256').update(data.rawContent).digest('hex');
    const shareId = `cps_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const proposedBy = data.proposedBy || 'user';
    const initialStatus: SharingStatus = 'proposed';

    await this.db.withTransaction(async () => {
      await this.db.query(`
        INSERT INTO cross_project_shares (
          id, source_project_id, entity_type, entity_id, sharing_scope, target_project_ids,
          sharing_category, title, summary, sanitized_content, raw_content_hash,
          sanitization_log, status, proposed_by, compatibility_metadata, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17);
      `, [
        shareId,
        data.sourceProjectId,
        data.entityType,
        data.entityId,
        data.sharingScope,
        JSON.stringify(targetProjectIds),
        data.sharingCategory,
        data.title,
        summaryScan.sanitizedContent,
        scanResult.sanitizedContent,
        rawContentHash,
        JSON.stringify(combinedLog),
        initialStatus,
        proposedBy,
        JSON.stringify(data.compatibilityMetadata || {}),
        now,
        now
      ]);

      await this.db.query(`
        INSERT INTO cross_project_share_history (
          id, share_id, transition, from_status, to_status, actor_id, reason, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8);
      `, [
        `cph_${crypto.randomUUID()}`,
        shareId,
        'proposed',
        null,
        initialStatus,
        proposedBy,
        'Initial proposal for cross-project sharing',
        now
      ]);
    });

    if (this.eventService) {
      await this.eventService.recordEvent({
        projectId: data.sourceProjectId,
        eventType: 'KNOWLEDGE_SHARE_PROPOSED',
        summary: `Proposed cross-project share "${data.title}"`,
        actorType: 'user',
        actorId: proposedBy,
        details: {
          shareId,
          title: data.title,
          category: data.sharingCategory,
          scope: data.sharingScope,
          secretsRedactedCount: combinedLog.length
        }
      });
    }

    return (await this.getShareById(shareId))!;
  }

  /**
   * Approves a proposed share, transitioning it to 'shared' (or 'approved') status.
   */
  public async approveShare(data: {
    shareId: string;
    approvedBy: string;
    approvalNotes?: string;
    sharingScope?: SharingScope;
    targetProjectIds?: string[];
  }): Promise<CrossProjectShare> {
    await this.db.initialize();

    const existing = await this.getShareById(data.shareId);
    if (!existing) {
      throw new Error(`Cross-project share "${data.shareId}" not found.`);
    }

    if (existing.status === 'revoked') {
      throw new Error('Cannot approve a revoked share. Please propose a new share.');
    }

    const now = new Date().toISOString();
    const newScope = data.sharingScope || existing.sharingScope;
    const newTargetProjects = data.targetProjectIds || existing.targetProjectIds;

    if (newScope === 'selected_projects' && newTargetProjects.length === 0) {
      throw new Error('Scope "selected_projects" requires at least one target project ID.');
    }

    const targetStatus: SharingStatus = 'shared';

    await this.db.withTransaction(async () => {
      await this.db.query(`
        UPDATE cross_project_shares
        SET status = $1,
            approved_by = $2,
            approved_at = $3,
            approval_notes = $4,
            sharing_scope = $5,
            target_project_ids = $6,
            updated_at = $7
        WHERE id = $8;
      `, [
        targetStatus,
        data.approvedBy,
        now,
        data.approvalNotes || null,
        newScope,
        JSON.stringify(newTargetProjects),
        now,
        data.shareId
      ]);

      await this.db.query(`
        INSERT INTO cross_project_share_history (
          id, share_id, transition, from_status, to_status, actor_id, reason, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8);
      `, [
        `cph_${crypto.randomUUID()}`,
        data.shareId,
        'approved',
        existing.status,
        targetStatus,
        data.approvedBy,
        data.approvalNotes || 'Approved for cross-project sharing',
        now
      ]);
    });

    if (this.eventService) {
      await this.eventService.recordEvent({
        projectId: existing.sourceProjectId,
        eventType: 'KNOWLEDGE_SHARE_APPROVED',
        summary: `Approved cross-project share "${existing.title}"`,
        actorType: 'user',
        actorId: data.approvedBy,
        details: {
          shareId: data.shareId,
          scope: newScope,
          targetProjectsCount: newTargetProjects.length
        }
      });
    }

    return (await this.getShareById(data.shareId))!;
  }

  /**
   * Immediately revokes a share, cutting off all cross-project access instantly.
   */
  public async revokeShare(data: {
    shareId: string;
    revokedBy: string;
    reason: string;
  }): Promise<CrossProjectShare> {
    await this.db.initialize();

    const existing = await this.getShareById(data.shareId);
    if (!existing) {
      throw new Error(`Cross-project share "${data.shareId}" not found.`);
    }

    const now = new Date().toISOString();

    await this.db.withTransaction(async () => {
      await this.db.query(`
        UPDATE cross_project_shares
        SET status = 'revoked',
            sharing_scope = 'revoked',
            revoked_by = $1,
            revoked_at = $2,
            revocation_reason = $3,
            updated_at = $4
        WHERE id = $5;
      `, [
        data.revokedBy,
        now,
        data.reason,
        now,
        data.shareId
      ]);

      await this.db.query(`
        INSERT INTO cross_project_share_history (
          id, share_id, transition, from_status, to_status, actor_id, reason, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8);
      `, [
        `cph_${crypto.randomUUID()}`,
        data.shareId,
        'revoked',
        existing.status,
        'revoked',
        data.revokedBy,
        data.reason,
        now
      ]);
    });

    if (this.eventService) {
      await this.eventService.recordEvent({
        projectId: existing.sourceProjectId,
        eventType: 'KNOWLEDGE_SHARE_REVOKED',
        summary: `Revoked cross-project share "${existing.title}"`,
        actorType: 'user',
        actorId: data.revokedBy,
        details: {
          shareId: data.shareId,
          reason: data.reason
        }
      });
    }

    return (await this.getShareById(data.shareId))!;
  }

  /**
   * Updates an existing share record. Re-scans for secrets if content changes.
   */
  public async updateShare(data: {
    shareId: string;
    updatedBy: string;
    title?: string;
    summary?: string;
    rawContent?: string;
    sharingScope?: SharingScope;
    targetProjectIds?: string[];
    compatibilityMetadata?: CompatibilityMetadata;
  }): Promise<CrossProjectShare> {
    await this.db.initialize();

    const existing = await this.getShareById(data.shareId);
    if (!existing) {
      throw new Error(`Cross-project share "${data.shareId}" not found.`);
    }

    if (existing.status === 'revoked') {
      throw new Error('Cannot update a revoked share.');
    }

    const now = new Date().toISOString();
    let sanitizedContent = existing.sanitizedContent;
    let rawContentHash = existing.rawContentHash;
    let sanitizationLog = existing.sanitizationLog;

    if (data.rawContent && data.rawContent !== existing.sanitizedContent) {
      const scan = this.scanAndRedactSecrets(data.rawContent);
      sanitizedContent = scan.sanitizedContent;
      rawContentHash = crypto.createHash('sha256').update(data.rawContent).digest('hex');
      sanitizationLog = scan.detectedSecrets;
    }

    const newTitle = data.title ?? existing.title;
    const newSummary = data.summary ?? existing.summary;
    const newScope = data.sharingScope ?? existing.sharingScope;
    const newTargets = data.targetProjectIds ?? existing.targetProjectIds;
    const newCompat = data.compatibilityMetadata ?? existing.compatibilityMetadata;

    await this.db.withTransaction(async () => {
      await this.db.query(`
        UPDATE cross_project_shares
        SET title = $1,
            summary = $2,
            sanitized_content = $3,
            raw_content_hash = $4,
            sanitization_log = $5,
            sharing_scope = $6,
            target_project_ids = $7,
            compatibility_metadata = $8,
            status = 'updated',
            updated_at = $9
        WHERE id = $10;
      `, [
        newTitle,
        newSummary,
        sanitizedContent,
        rawContentHash,
        JSON.stringify(sanitizationLog),
        newScope,
        JSON.stringify(newTargets),
        JSON.stringify(newCompat),
        now,
        data.shareId
      ]);

      await this.db.query(`
        INSERT INTO cross_project_share_history (
          id, share_id, transition, from_status, to_status, actor_id, reason, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8);
      `, [
        `cph_${crypto.randomUUID()}`,
        data.shareId,
        'updated',
        existing.status,
        'updated',
        data.updatedBy,
        'Updated share content / configuration',
        now
      ]);
    });

    return (await this.getShareById(data.shareId))!;
  }

  // =========================================================================
  // Querying & Retrieval for Target Projects
  // =========================================================================

  /**
   * Retrieves all shared knowledge authorized for consumption by a target project.
   * Strictly enforces permission boundaries, excludes revoked shares, and evaluates compatibility.
   */
  public async getSharedForProject(
    targetProjectId: string,
    options?: {
      category?: SharingCategory;
      includeAdopted?: boolean;
    }
  ): Promise<CrossProjectRetrievalResult[]> {
    await this.db.initialize();

    // 1. Verify target project exists
    const targetProjRes = await this.db.query<{
      id: string;
      name: string;
      goal: string;
      description: string;
    }>('SELECT id, name, goal, description FROM projects WHERE id = $1;', [targetProjectId]);

    if (targetProjRes.rows.length === 0) {
      throw new Error(`Target project "${targetProjectId}" not found.`);
    }
    const targetProject = targetProjRes.rows[0];

    // 2. Fetch facts/constraints of target project for compatibility analysis
    const targetFactsRes = await this.db.query<{ content: string; fact_type: string }>(
      'SELECT content, fact_type FROM project_facts WHERE project_id = $1 AND status = $2;',
      [targetProjectId, 'confirmed']
    );

    // 3. Query all potentially authorized active shares from OTHER projects
    // Scope check:
    // - status IN ('shared', 'approved')
    // - sharing_scope != 'revoked'
    // - source_project_id != targetProjectId
    let sql = `
      SELECT 
        cps.*,
        p.name AS source_project_name,
        pka.adoption_status,
        pka.notes AS adoption_notes
      FROM cross_project_shares cps
      JOIN projects p ON cps.source_project_id = p.id
      LEFT JOIN project_knowledge_adoptions pka 
        ON pka.share_id = cps.id AND pka.project_id = $1
      WHERE cps.status IN ('shared', 'approved')
        AND cps.sharing_scope != 'revoked'
        AND cps.source_project_id != $1
    `;
    const params: any[] = [targetProjectId];

    if (options?.category) {
      sql += ' AND cps.sharing_category = $2';
      params.push(options.category);
    }

    sql += ' ORDER BY cps.updated_at DESC;';

    const res = await this.db.query<any>(sql, params);
    const results: CrossProjectRetrievalResult[] = [];

    for (const row of res.rows) {
      const scope: SharingScope = row.sharing_scope;
      const targetIds: string[] = JSON.parse(row.target_project_ids || '[]');

      // Enforce Scope Boundaries:
      // - project_private: NEVER shared outside source project
      if (scope === 'project_private') continue;
      // - selected_projects: must explicitly contain targetProjectId
      if (scope === 'selected_projects' && !targetIds.includes(targetProjectId)) continue;
      // - authorized_project_wide: allowed across all user workspace projects

      // Check adoption status: if marked 'excluded', filter out unless specifically requested
      const adoptionStatus = row.adoption_status || null;
      if (adoptionStatus === 'excluded') {
        continue;
      }

      // Evaluate Compatibility
      const compatMetadata: CompatibilityMetadata = JSON.parse(row.compatibility_metadata || '{}');
      const compatEval = this.evaluateCompatibility(
        compatMetadata,
        row.sanitized_content,
        targetProject,
        targetFactsRes.rows
      );

      const share: CrossProjectShare = {
        id: row.id,
        sourceProjectId: row.source_project_id,
        sourceProjectName: row.source_project_name,
        entityType: row.entity_type,
        entityId: row.entity_id,
        sharingScope: row.sharing_scope,
        targetProjectIds: targetIds,
        sharingCategory: row.sharing_category,
        title: row.title,
        summary: row.summary,
        sanitizedContent: row.sanitized_content,
        rawContentHash: row.raw_content_hash,
        sanitizationLog: JSON.parse(row.sanitization_log || '[]'),
        status: row.status,
        proposedBy: row.proposed_by,
        approvedBy: row.approved_by,
        approvedAt: row.approved_at,
        approvalNotes: row.approval_notes,
        revokedBy: row.revoked_by,
        revokedAt: row.revoked_at,
        revocationReason: row.revocation_reason,
        compatibilityMetadata: compatMetadata,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      };

      results.push({
        ...share,
        compatibilityRating: compatEval.rating,
        compatibilityReasons: compatEval.reasons,
        relevanceScore: compatEval.score,
        adoptionStatus
      });
    }

    return results;
  }

  /**
   * Adopts a shared knowledge item for a target project.
   */
  public async adoptShare(data: {
    projectId: string;
    shareId: string;
    notes?: string;
  }): Promise<ProjectKnowledgeAdoption> {
    await this.db.initialize();

    const now = new Date().toISOString();
    const id = `pka_${crypto.randomUUID()}`;

    await this.db.query(`
      INSERT INTO project_knowledge_adoptions (id, project_id, share_id, adoption_status, notes, updated_at)
      VALUES ($1, $2, $3, 'adopted', $4, $5)
      ON CONFLICT(project_id, share_id) DO UPDATE SET
        adoption_status = 'adopted',
        notes = $4,
        updated_at = $5;
    `, [id, data.projectId, data.shareId, data.notes || '', now]);

    return {
      id,
      projectId: data.projectId,
      shareId: data.shareId,
      adoptionStatus: 'adopted',
      notes: data.notes || '',
      updatedAt: now
    };
  }

  /**
   * Excludes a shared knowledge item so it will never be retrieved or injected into this project.
   */
  public async excludeShare(data: {
    projectId: string;
    shareId: string;
    reason?: string;
  }): Promise<ProjectKnowledgeAdoption> {
    await this.db.initialize();

    const now = new Date().toISOString();
    const id = `pka_${crypto.randomUUID()}`;

    await this.db.query(`
      INSERT INTO project_knowledge_adoptions (id, project_id, share_id, adoption_status, notes, updated_at)
      VALUES ($1, $2, $3, 'excluded', $4, $5)
      ON CONFLICT(project_id, share_id) DO UPDATE SET
        adoption_status = 'excluded',
        notes = $4,
        updated_at = $5;
    `, [id, data.projectId, data.shareId, data.reason || 'User excluded knowledge item', now]);

    return {
      id,
      projectId: data.projectId,
      shareId: data.shareId,
      adoptionStatus: 'excluded',
      notes: data.reason || 'User excluded knowledge item',
      updatedAt: now
    };
  }

  /**
   * Gets all shares originated by a specific project.
   */
  public async getProjectShares(projectId: string): Promise<CrossProjectShare[]> {
    await this.db.initialize();

    const res = await this.db.query<any>(`
      SELECT cps.*, p.name AS source_project_name
      FROM cross_project_shares cps
      JOIN projects p ON cps.source_project_id = p.id
      WHERE cps.source_project_id = $1
      ORDER BY cps.created_at DESC;
    `, [projectId]);

    return res.rows.map(this.mapDbRowToShare);
  }

  /**
   * Gets transition audit history for a share.
   */
  public async getShareHistory(shareId: string): Promise<CrossProjectShareHistory[]> {
    await this.db.initialize();

    const res = await this.db.query<any>(`
      SELECT * FROM cross_project_share_history
      WHERE share_id = $1
      ORDER BY created_at ASC;
    `, [shareId]);

    return res.rows.map((r) => ({
      id: r.id,
      shareId: r.share_id,
      transition: r.transition,
      fromStatus: r.from_status,
      toStatus: r.to_status,
      actorId: r.actor_id,
      reason: r.reason,
      createdAt: r.created_at
    }));
  }

  /**
   * Fetches a share by ID.
   */
  public async getShareById(shareId: string): Promise<CrossProjectShare | null> {
    await this.db.initialize();

    const res = await this.db.query<any>(`
      SELECT cps.*, p.name AS source_project_name
      FROM cross_project_shares cps
      JOIN projects p ON cps.source_project_id = p.id
      WHERE cps.id = $1;
    `, [shareId]);

    if (res.rows.length === 0) return null;
    return this.mapDbRowToShare(res.rows[0]);
  }

  // =========================================================================
  // Internal Helpers
  // =========================================================================

  private async verifySourceEntityEligibility(projectId: string, entityType: string, entityId: string): Promise<void> {
    if (entityType === 'decision') {
      const decRes = await this.db.query<{ status: string }>(
        'SELECT status FROM decisions WHERE id = $1 AND project_id = $2;',
        [entityId, projectId]
      );
      if (decRes.rows.length === 0) {
        throw new Error(`Source decision "${entityId}" not found in project "${projectId}".`);
      }
      if (decRes.rows[0].status !== 'approved') {
        throw new Error(`Only approved decisions can be shared cross-project. Decision status is "${decRes.rows[0].status}".`);
      }
    } else if (entityType === 'fact') {
      const factRes = await this.db.query<{ status: string }>(
        'SELECT status FROM project_facts WHERE id = $1 AND project_id = $2;',
        [entityId, projectId]
      );
      if (factRes.rows.length === 0) {
        throw new Error(`Source fact "${entityId}" not found in project "${projectId}".`);
      }
      if (factRes.rows[0].status !== 'confirmed') {
        throw new Error(`Only confirmed facts can be shared cross-project. Fact status is "${factRes.rows[0].status}".`);
      }
    }
  }

  /**
   * Evaluates compatibility of a shared knowledge item with target project environment.
   */
  public evaluateCompatibility(
    compatMetadata: CompatibilityMetadata,
    content: string,
    targetProject: { name: string; goal: string; description: string },
    targetFacts: Array<{ content: string; fact_type: string }>
  ): { rating: CompatibilityRating; reasons: string[]; score: number } {
    const reasons: string[] = [];
    let rating: CompatibilityRating = 'needs_review';
    let score = 65;

    const targetContextStr = `${targetProject.name} ${targetProject.goal} ${targetProject.description} ${targetFacts.map((f) => f.content).join(' ')}`.toLowerCase();

    // 1. Tech stack checks
    if (compatMetadata.techStack && compatMetadata.techStack.length > 0) {
      let matches = 0;
      let conflicts = 0;

      for (const tech of compatMetadata.techStack) {
        const lowerTech = tech.toLowerCase();
        if (targetContextStr.includes(lowerTech)) {
          matches++;
        }
      }

      // Check known opposing tech stacks (e.g. React vs Vue vs Angular)
      const opposingStacks: Record<string, string[]> = {
        react: ['vue', 'angular', 'svelte'],
        vue: ['react', 'angular', 'svelte'],
        angular: ['react', 'vue', 'svelte'],
        postgres: ['mongodb', 'dynamodb'],
        mongodb: ['postgres', 'mysql', 'sqlite']
      };

      for (const tech of compatMetadata.techStack) {
        const lower = tech.toLowerCase();
        const opposing = opposingStacks[lower] || [];
        for (const opp of opposing) {
          if (targetContextStr.includes(opp) && !targetContextStr.includes(lower)) {
            conflicts++;
            reasons.push(`Target project uses ${opp.toUpperCase()} whereas pattern is designed for ${tech.toUpperCase()}`);
          }
        }
      }

      if (conflicts > 0) {
        rating = 'incompatible';
        score = 25;
        reasons.push('Detected conflicting technology framework in target project constraints.');
        return { rating, reasons, score };
      }

      if (matches > 0) {
        rating = 'compatible';
        score += Math.min(matches * 15, 30);
        reasons.push(`Target project matches ${matches} technology prerequisites: [${compatMetadata.techStack.join(', ')}]`);
      }
    }

    // 2. Outdated / Superseded check
    if (content.toLowerCase().includes('deprecated') || content.toLowerCase().includes('superseded')) {
      rating = 'outdated';
      score = 40;
      reasons.push('Knowledge item contains deprecation or supersession notices.');
    }

    // 3. General compatibility fallback
    if (reasons.length === 0) {
      reasons.push('Generic architectural pattern; target project requirements should be reviewed before application.');
    }

    return { rating, reasons, score: Math.min(score, 95) };
  }

  private mapDbRowToShare(row: any): CrossProjectShare {
    return {
      id: row.id,
      sourceProjectId: row.source_project_id,
      sourceProjectName: row.source_project_name,
      entityType: row.entity_type,
      entityId: row.entity_id,
      sharingScope: row.sharing_scope,
      targetProjectIds: JSON.parse(row.target_project_ids || '[]'),
      sharingCategory: row.sharing_category,
      title: row.title,
      summary: row.summary,
      sanitizedContent: row.sanitized_content,
      rawContentHash: row.raw_content_hash,
      sanitizationLog: JSON.parse(row.sanitization_log || '[]'),
      status: row.status,
      proposedBy: row.proposed_by,
      approvedBy: row.approved_by,
      approvedAt: row.approved_at,
      approvalNotes: row.approval_notes,
      revokedBy: row.revoked_by,
      revokedAt: row.revoked_at,
      revocationReason: row.revocation_reason,
      compatibilityMetadata: JSON.parse(row.compatibility_metadata || '{}'),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }
}
