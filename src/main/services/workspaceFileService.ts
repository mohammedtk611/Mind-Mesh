import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { SqliteDatabase } from '../db/sqliteConnection';
import { EventService } from './eventService';
import {
  AuthorizedWorkspace,
  FileChangeHistoryRecord,
  FileDiffPreview
} from '../../shared/types';
import { isPathSafe, computeUnifiedDiff } from '../../shared/security';

export class WorkspaceFileService {
  private db: SqliteDatabase;
  private eventService?: EventService;

  constructor(db?: SqliteDatabase, eventService?: EventService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService;
  }

  public async getAuthorizedWorkspaces(projectId: string): Promise<AuthorizedWorkspace[]> {
    await this.db.initialize();
    const res = await this.db.query<any>(
      'SELECT * FROM authorized_workspaces WHERE project_id = $1 ORDER BY created_at ASC;',
      [projectId]
    );

    return res.rows.map(r => ({
      id: r.id,
      projectId: r.project_id,
      name: r.name,
      workspacePath: r.workspace_path,
      permissionLevel: r.permission_level,
      includedPatterns: JSON.parse(r.included_patterns || '["**/*"]'),
      excludedPatterns: JSON.parse(r.excluded_patterns || '["node_modules/**", ".git/**", "dist/**"]'),
      isActive: Boolean(r.is_active),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  public async addAuthorizedWorkspace(data: {
    projectId: string;
    name: string;
    workspacePath: string;
    permissionLevel?: 'readonly' | 'readwrite';
    includedPatterns?: string[];
    excludedPatterns?: string[];
  }): Promise<AuthorizedWorkspace> {
    await this.db.initialize();

    const resolvedPath = path.resolve(data.workspacePath);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error(`Workspace path does not exist: "${resolvedPath}"`);
    }

    const stat = fs.statSync(resolvedPath);
    if (!stat.isDirectory()) {
      throw new Error(`Workspace path must be a directory: "${resolvedPath}"`);
    }

    const id = `ws-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const inc = JSON.stringify(data.includedPatterns || ['**/*']);
    const exc = JSON.stringify(data.excludedPatterns || ['node_modules/**', '.git/**', 'dist/**']);
    const permLevel = data.permissionLevel || 'readwrite';

    await this.db.query(`
      INSERT INTO authorized_workspaces (
        id, project_id, name, workspace_path, permission_level, included_patterns,
        excluded_patterns, is_active, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8, $9);
    `, [id, data.projectId, data.name, resolvedPath, permLevel, inc, exc, now, now]);

    return {
      id,
      projectId: data.projectId,
      name: data.name,
      workspacePath: resolvedPath,
      permissionLevel: permLevel,
      includedPatterns: JSON.parse(inc),
      excludedPatterns: JSON.parse(exc),
      isActive: true,
      createdAt: now,
      updatedAt: now
    };
  }

  public async removeAuthorizedWorkspace(workspaceId: string): Promise<boolean> {
    await this.db.initialize();
    await this.db.query('DELETE FROM authorized_workspaces WHERE id = $1;', [workspaceId]);
    return true;
  }

  public async getWorkspaceById(workspaceId: string): Promise<AuthorizedWorkspace> {
    await this.db.initialize();
    const res = await this.db.query<any>('SELECT * FROM authorized_workspaces WHERE id = $1;', [workspaceId]);
    if (res.rows.length === 0) {
      throw new Error(`Authorized workspace "${workspaceId}" not found`);
    }
    const r = res.rows[0];
    return {
      id: r.id,
      projectId: r.project_id,
      name: r.name,
      workspacePath: r.workspace_path,
      permissionLevel: r.permission_level,
      includedPatterns: JSON.parse(r.included_patterns || '["**/*"]'),
      excludedPatterns: JSON.parse(r.excluded_patterns || '["node_modules/**", ".git/**", "dist/**"]'),
      isActive: Boolean(r.is_active),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  /**
   * Safely resolves a relative path within an authorized workspace root,
   * enforcing strict path traversal protection.
   */
  public resolveSafePath(workspace: AuthorizedWorkspace, relativePath: string): string {
    if (!isPathSafe(relativePath)) {
      throw new Error(`Security Exception: Directory traversal attempt detected in path "${relativePath}"`);
    }

    const root = path.resolve(workspace.workspacePath);
    const resolved = path.resolve(root, relativePath);

    // Verify canonical boundary
    if (!resolved.startsWith(root) && resolved !== root) {
      throw new Error(`Security Exception: Resolved path "${resolved}" escapes authorized workspace root "${root}"`);
    }

    // Verify symlinks/junctions do not escape root
    if (fs.existsSync(resolved)) {
      const realTarget = fs.realpathSync(resolved);
      const realRoot = fs.realpathSync(root);
      if (!realTarget.startsWith(realRoot) && realTarget !== realRoot) {
        throw new Error(`Security Exception: Symlink target "${realTarget}" points outside authorized workspace`);
      }
    }

    return resolved;
  }

  public async readFile(workspaceId: string, relativePath: string): Promise<{ content: string; hash: string; sizeBytes: number }> {
    const ws = await this.getWorkspaceById(workspaceId);
    const safePath = this.resolveSafePath(ws, relativePath);

    if (!fs.existsSync(safePath)) {
      throw new Error(`File not found: "${relativePath}" in workspace "${ws.name}"`);
    }

    const stat = fs.statSync(safePath);
    if (!stat.isFile()) {
      throw new Error(`Target is not a file: "${relativePath}"`);
    }

    const content = fs.readFileSync(safePath, 'utf8');
    const hash = crypto.createHash('sha256').update(content).digest('hex');

    return { content, hash, sizeBytes: stat.size };
  }

  public async searchFiles(workspaceId: string, options?: { pattern?: string; keyword?: string }): Promise<string[]> {
    const ws = await this.getWorkspaceById(workspaceId);
    const root = path.resolve(ws.workspacePath);
    const results: string[] = [];

    const walk = (dir: string, depth: number) => {
      if (depth > 8) return;
      let entries: string[] = [];
      try {
        entries = fs.readdirSync(dir);
      } catch {
        return;
      }

      for (const entry of entries) {
        if (entry === 'node_modules' || entry === '.git' || entry === 'dist') continue;
        const full = path.join(dir, entry);
        try {
          const st = fs.statSync(full);
          if (st.isDirectory()) {
            walk(full, depth + 1);
          } else if (st.isFile()) {
            const rel = path.relative(root, full).replace(/\\/g, '/');
            if (options?.keyword) {
              if (rel.toLowerCase().includes(options.keyword.toLowerCase())) {
                results.push(rel);
              } else {
                try {
                  const content = fs.readFileSync(full, 'utf8');
                  if (content.toLowerCase().includes(options.keyword.toLowerCase())) {
                    results.push(rel);
                  }
                } catch {}
              }
            } else {
              results.push(rel);
            }
          }
        } catch {}
      }
    };

    walk(root, 0);
    return results.slice(0, 50);
  }

  public async getFileDiffPreview(data: {
    workspaceId: string;
    filePath: string;
    proposedContent: string;
    operation: 'create' | 'modify' | 'delete';
    reason: string;
  }): Promise<FileDiffPreview> {
    const ws = await this.getWorkspaceById(data.workspaceId);
    const safePath = this.resolveSafePath(ws, data.filePath);

    let originalContent = '';
    if (fs.existsSync(safePath) && data.operation !== 'create') {
      originalContent = fs.readFileSync(safePath, 'utf8');
    }

    const beforeHash = originalContent ? crypto.createHash('sha256').update(originalContent).digest('hex') : '';
    const afterHash = data.operation === 'delete' ? '' : crypto.createHash('sha256').update(data.proposedContent).digest('hex');
    const diffPatch = computeUnifiedDiff(data.filePath, originalContent, data.operation === 'delete' ? '' : data.proposedContent);

    return {
      filePath: data.filePath,
      operation: data.operation,
      originalContent,
      proposedContent: data.operation === 'delete' ? '' : data.proposedContent,
      diffPatch,
      beforeHash,
      afterHash,
      reason: data.reason,
      requiresApproval: data.operation !== 'create' || ws.permissionLevel === 'readonly'
    };
  }

  public async applyFileChange(data: {
    workspaceId: string;
    filePath: string;
    proposedContent: string;
    operation: 'create' | 'modify' | 'delete';
    reason: string;
    executionId?: string;
    stepId?: string;
    approvalId?: string;
  }): Promise<FileChangeHistoryRecord> {
    const ws = await this.getWorkspaceById(data.workspaceId);
    if (ws.permissionLevel === 'readonly') {
      throw new Error(`Permission Denied: Workspace "${ws.name}" is configured as read-only.`);
    }

    const safePath = this.resolveSafePath(ws, data.filePath);
    let beforeContent: string | null = null;
    let beforeHash: string | null = null;

    if (fs.existsSync(safePath)) {
      beforeContent = fs.readFileSync(safePath, 'utf8');
      beforeHash = crypto.createHash('sha256').update(beforeContent).digest('hex');
    }

    if (data.operation === 'create' && fs.existsSync(safePath)) {
      throw new Error(`File already exists: "${data.filePath}". Use operation "modify" to overwrite.`);
    }

    let afterHash: string | null = null;
    let diffPatch = '';

    // Apply the operation safely
    if (data.operation === 'delete') {
      if (fs.existsSync(safePath)) {
        fs.unlinkSync(safePath);
      }
      diffPatch = computeUnifiedDiff(data.filePath, beforeContent || '', '');
    } else {
      // Ensure parent directory exists
      const parentDir = path.dirname(safePath);
      if (!fs.existsSync(parentDir)) {
        fs.mkdirSync(parentDir, { recursive: true });
      }

      // Write atomically via temporary file
      const tmpPath = `${safePath}.tmp.${Date.now()}`;
      fs.writeFileSync(tmpPath, data.proposedContent, 'utf8');
      try {
        fs.renameSync(tmpPath, safePath);
      } catch {
        fs.copyFileSync(tmpPath, safePath);
        fs.unlinkSync(tmpPath);
      }

      afterHash = crypto.createHash('sha256').update(data.proposedContent).digest('hex');
      diffPatch = computeUnifiedDiff(data.filePath, beforeContent || '', data.proposedContent);
    }

    const changeId = `fch-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    await this.db.query(`
      INSERT INTO file_change_history (
        id, project_id, execution_id, step_id, workspace_id, file_path, operation,
        before_hash, after_hash, before_content, diff_patch, reason, approval_id,
        rollback_status, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'available', $14);
    `, [
      changeId,
      ws.projectId,
      data.executionId || null,
      data.stepId || null,
      ws.id,
      data.filePath,
      data.operation,
      beforeHash,
      afterHash,
      beforeContent,
      diffPatch,
      data.reason,
      data.approvalId || null,
      now
    ]);

    if (this.eventService) {
      await this.eventService.recordEvent({
        projectId: ws.projectId,
        eventType: 'file_changed',
        actorType: 'system',
        actorId: data.executionId || 'workspace_service',
        summary: `File ${data.operation}: ${data.filePath}`,
        details: {
          filePath: data.filePath,
          operation: data.operation,
          beforeHash,
          afterHash,
          reason: data.reason
        },
        verificationStatus: 'verified'
      });
    }

    return {
      id: changeId,
      projectId: ws.projectId,
      executionId: data.executionId,
      stepId: data.stepId,
      workspaceId: ws.id,
      filePath: data.filePath,
      operation: data.operation,
      beforeHash,
      afterHash,
      beforeContent,
      diffPatch,
      reason: data.reason,
      approvalId: data.approvalId,
      rollbackStatus: 'available',
      createdAt: now
    };
  }

  public async getFileChangeHistory(projectId: string): Promise<FileChangeHistoryRecord[]> {
    await this.db.initialize();
    const res = await this.db.query<any>(
      'SELECT * FROM file_change_history WHERE project_id = $1 ORDER BY created_at DESC LIMIT 100;',
      [projectId]
    );

    return res.rows.map(r => ({
      id: r.id,
      projectId: r.project_id,
      executionId: r.execution_id,
      stepId: r.step_id,
      workspaceId: r.workspace_id,
      filePath: r.file_path,
      operation: r.operation,
      beforeHash: r.before_hash,
      afterHash: r.after_hash,
      beforeContent: r.before_content,
      diffPatch: r.diff_patch,
      reason: r.reason,
      approvalId: r.approval_id,
      rollbackStatus: r.rollback_status,
      rolledBackAt: r.rolled_back_at,
      createdAt: r.created_at
    }));
  }

  public async rollbackFileChange(changeId: string): Promise<{ success: boolean; message: string }> {
    await this.db.initialize();
    const res = await this.db.query<any>('SELECT * FROM file_change_history WHERE id = $1;', [changeId]);
    if (res.rows.length === 0) {
      throw new Error(`File change record "${changeId}" not found`);
    }

    const r = res.rows[0];
    if (r.rollback_status === 'rolled_back') {
      return { success: false, message: 'This file change has already been rolled back.' };
    }

    if (!r.workspace_id) {
      throw new Error('Cannot rollback change without associated workspace ID');
    }

    const ws = await this.getWorkspaceById(r.workspace_id);
    const safePath = this.resolveSafePath(ws, r.file_path);

    if (r.operation === 'create') {
      // Rollback creation = delete the created file
      if (fs.existsSync(safePath)) {
        fs.unlinkSync(safePath);
      }
    } else if (r.operation === 'modify' || r.operation === 'delete') {
      // Rollback modify/delete = restore original content
      if (r.before_content === null) {
        throw new Error('Original content before modification is missing; cannot safely rollback');
      }
      fs.writeFileSync(safePath, r.before_content, 'utf8');
    }

    const now = new Date().toISOString();
    await this.db.query(`
      UPDATE file_change_history
      SET rollback_status = 'rolled_back', rolled_back_at = $1
      WHERE id = $2;
    `, [now, changeId]);

    if (this.eventService) {
      await this.eventService.recordEvent({
        projectId: r.project_id,
        eventType: 'file_rolled_back',
        actorType: 'user',
        summary: `Rolled back file change ${r.file_path}`,
        details: { changeId, filePath: r.file_path, operation: r.operation },
        verificationStatus: 'verified'
      });
    }

    return { success: true, message: `Successfully rolled back change to ${r.file_path}` };
  }
}
