import { spawn } from 'child_process';
import path from 'path';
import crypto from 'crypto';
import { WorkspaceFileService } from './workspaceFileService';
import { SqliteDatabase } from '../db/sqliteConnection';
import {
  CodeExecutionResult,
  TestVerificationResult,
  GitStatusResult
} from '../../shared/types';
import { redactSensitiveData } from '../../shared/security';

export class CodeExecutionService {
  private workspaceFileService: WorkspaceFileService;
  private db?: SqliteDatabase;

  constructor(workspaceFileService: WorkspaceFileService, db?: SqliteDatabase) {
    this.workspaceFileService = workspaceFileService;
    this.db = db;
  }

  /**
   * Sanitizes environment variables to prevent leaking credentials or host secrets to child processes.
   */
  private getSanitizedEnv(): NodeJS.ProcessEnv {
    const allowedKeys = [
      'PATH',
      'Path',
      'SYSTEMROOT',
      'SystemRoot',
      'TEMP',
      'TMP',
      'COMSPEC',
      'ComSpec',
      'PATHEXT',
      'pathext',
      'USERPROFILE',
      'APPDATA',
      'LOCALAPPDATA',
      'SystemDrive',
      'HOMEDRIVE',
      'HOMEPATH',
      'NODE_ENV'
    ];

    const cleanEnv: NodeJS.ProcessEnv = {};
    for (const key of allowedKeys) {
      if (process.env[key]) {
        cleanEnv[key] = process.env[key];
      }
    }
    return cleanEnv;
  }

  /**
   * Executes a command within the authorized workspace directory with timeout and output limits.
   */
  public async executeRestrictedCommand(data: {
    workspaceId: string;
    command: string;
    args?: string[];
    timeoutMs?: number;
  }): Promise<CodeExecutionResult> {
    const ws = await this.workspaceFileService.getWorkspaceById(data.workspaceId);
    const cwd = path.resolve(ws.workspacePath);
    const timeoutMs = Math.min(data.timeoutMs || 30000, 120000);
    const startTime = Date.now();

    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      const MAX_OUTPUT = 100 * 1024; // 100KB limit

      const isWin = process.platform === 'win32';
      const shellExecutable = isWin ? process.env.COMSPEC || 'cmd.exe' : '/bin/sh';
      const shellFlag = isWin ? '/d /s /c' : '-c';

      const fullCommand = data.args && data.args.length > 0
        ? `${data.command} ${data.args.join(' ')}`
        : data.command;

      let child: any;
      try {
        child = spawn(shellExecutable, isWin ? ['/c', fullCommand] : ['-c', fullCommand], {
          cwd,
          env: this.getSanitizedEnv(),
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        });
      } catch (err: any) {
        resolve({
          exitCode: -1,
          stdout: '',
          stderr: `Failed to spawn process: ${err.message}`,
          durationMs: Date.now() - startTime,
          timedOut: false,
          environmentSanitized: true
        });
        return;
      }

      const timer = setTimeout(() => {
        timedOut = true;
        if (child.pid) {
          if (isWin) {
            spawn('taskkill', ['/F', '/T', '/PID', child.pid.toString()]);
          } else {
            child.kill('SIGKILL');
          }
        }
      }, timeoutMs);

      child.stdout.on('data', (chunk: Buffer) => {
        if (stdout.length < MAX_OUTPUT) {
          stdout += chunk.toString('utf8');
        }
      });

      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < MAX_OUTPUT) {
          stderr += chunk.toString('utf8');
        }
      });

      child.on('close', (code: number | null) => {
        clearTimeout(timer);
        const durationMs = Date.now() - startTime;
        resolve({
          exitCode: timedOut ? -1 : (code ?? 0),
          stdout: redactSensitiveData(stdout.slice(0, MAX_OUTPUT)),
          stderr: redactSensitiveData(stderr.slice(0, MAX_OUTPUT)),
          durationMs,
          timedOut,
          environmentSanitized: true
        });
      });

      child.on('error', (err: any) => {
        clearTimeout(timer);
        resolve({
          exitCode: -1,
          stdout: redactSensitiveData(stdout),
          stderr: redactSensitiveData(`Process execution error: ${err.message}`),
          durationMs: Date.now() - startTime,
          timedOut: false,
          environmentSanitized: true
        });
      });
    });
  }

  /**
   * Executes tests in an authorized workspace and parses pass/fail results.
   * Truthfulness rule: Only marked verified when command returns exitCode === 0.
   */
  public async runProjectTests(data: {
    workspaceId: string;
    testCommand?: string;
  }): Promise<TestVerificationResult> {
    const command = data.testCommand || (process.platform === 'win32' ? 'npm.cmd test' : 'npm test');
    const execRes = await this.executeRestrictedCommand({
      workspaceId: data.workspaceId,
      command,
      timeoutMs: 90000
    });

    const output = `${execRes.stdout}\n${execRes.stderr}`;
    let passed = 0;
    let failed = 0;
    let skipped = 0;

    // Pattern matching for Vitest / Jest / Pytest / Mocha
    const vitestMatch = output.match(/Tests\s+(\d+)\s+passed(?:,\s+(\d+)\s+failed)?/i);
    if (vitestMatch) {
      passed = parseInt(vitestMatch[1], 10) || 0;
      failed = parseInt(vitestMatch[2], 10) || 0;
    } else {
      const passMatch = output.match(/(\d+)\s+passing/i);
      const failMatch = output.match(/(\d+)\s+failing/i);
      if (passMatch) passed = parseInt(passMatch[1], 10);
      if (failMatch) failed = parseInt(failMatch[1], 10);
    }

    const totalTests = passed + failed + skipped;
    const isVerified = execRes.exitCode === 0 && !execRes.timedOut;

    return {
      runner: 'vitest/npm',
      command,
      exitCode: execRes.exitCode,
      totalTests: totalTests > 0 ? totalTests : (isVerified ? 1 : 0),
      passed: passed > 0 ? passed : (isVerified ? 1 : 0),
      failed,
      skipped,
      durationMs: execRes.durationMs,
      isVerified,
      stdoutSummary: execRes.stdout.slice(-1000),
      executedAt: new Date().toISOString()
    };
  }

  /**
   * Inspects Git status within an authorized workspace.
   */
  public async getGitStatus(workspaceId: string): Promise<GitStatusResult> {
    const ws = await this.workspaceFileService.getWorkspaceById(workspaceId);
    const branchRes = await this.executeRestrictedCommand({
      workspaceId,
      command: 'git rev-parse --abbrev-ref HEAD'
    });

    if (branchRes.exitCode !== 0) {
      return {
        isRepo: false,
        currentBranch: '',
        modifiedFiles: [],
        untrackedFiles: [],
        stagedFiles: [],
        diffSummary: ''
      };
    }

    const statusRes = await this.executeRestrictedCommand({
      workspaceId,
      command: 'git status --porcelain'
    });

    const modifiedFiles: string[] = [];
    const untrackedFiles: string[] = [];
    const stagedFiles: string[] = [];

    const lines = statusRes.stdout.split('\n');
    for (const line of lines) {
      if (!line.trim()) continue;
      const indexCode = line.charAt(0);
      const workCode = line.charAt(1);
      const filePath = line.slice(3).trim();

      if (indexCode === 'M' || indexCode === 'A' || indexCode === 'D') {
        stagedFiles.push(filePath);
      }
      if (workCode === 'M' || workCode === 'D') {
        modifiedFiles.push(filePath);
      } else if (indexCode === '?' && workCode === '?') {
        untrackedFiles.push(filePath);
      }
    }

    const diffRes = await this.executeRestrictedCommand({
      workspaceId,
      command: 'git diff --stat'
    });

    return {
      isRepo: true,
      currentBranch: branchRes.stdout.trim(),
      modifiedFiles,
      untrackedFiles,
      stagedFiles,
      diffSummary: diffRes.stdout.trim()
    };
  }

  /**
   * Commits staged changes with an explicit approval ID.
   * Push to remote is strictly blocked to prevent accidental leaks.
   */
  public async commitGitChanges(data: {
    workspaceId: string;
    message: string;
    approvalId: string;
  }): Promise<{ success: boolean; commitHash?: string; error?: string }> {
    if (!data.approvalId) {
      return { success: false, error: 'Commit rejected: Missing required explicit approval reference.' };
    }

    // Cryptographic and database verification of the approval record
    if (this.db) {
      await this.db.initialize();
      const approvalRes = await this.db.query<any>(
        'SELECT * FROM approval_requests WHERE id = $1;',
        [data.approvalId]
      );

      if (!approvalRes.rows || approvalRes.rows.length === 0) {
        return { success: false, error: `Commit rejected: Approval record "${data.approvalId}" does not exist.` };
      }

      const approval = approvalRes.rows[0];
      if (approval.status !== 'approved') {
        return { success: false, error: `Commit rejected: Approval "${data.approvalId}" is currently "${approval.status}", not approved.` };
      }

      if (!approval.decided_by) {
        return { success: false, error: `Commit rejected: Approval "${data.approvalId}" lacks verified human authorizer attribution.` };
      }

      if (approval.request_type !== 'git_commit') {
        return { success: false, error: `Commit rejected: Approval "${data.approvalId}" is for operation "${approval.request_type}", not "git_commit".` };
      }

      let payload: any = {};
      try {
        payload = JSON.parse(approval.payload || '{}');
      } catch {
        payload = {};
      }

      if (payload.consumed) {
        return { success: false, error: `Commit rejected: Approval "${data.approvalId}" has already been consumed.` };
      }

      if (payload.workspaceId && payload.workspaceId !== data.workspaceId) {
        return { success: false, error: 'Commit rejected: Approval is bound to a different workspace.' };
      }

      // Check current staged diff hash against approved staged hash if provided
      const currentDiffRes = await this.executeRestrictedCommand({
        workspaceId: data.workspaceId,
        command: 'git diff --cached'
      });
      const currentStagedHash = crypto.createHash('sha256').update(currentDiffRes.stdout || '').digest('hex');

      if (payload.stagedHash && payload.stagedHash !== currentStagedHash) {
        return { success: false, error: 'Commit rejected: Staged content has materially changed since approval was granted. New approval required.' };
      }

      // Execute the git commit
      const commitRes = await this.executeRestrictedCommand({
        workspaceId: data.workspaceId,
        command: `git commit -m "${data.message.replace(/"/g, '\\"')}"`
      });

      if (commitRes.exitCode !== 0) {
        return { success: false, error: commitRes.stderr || commitRes.stdout };
      }

      const hashRes = await this.executeRestrictedCommand({
        workspaceId: data.workspaceId,
        command: 'git rev-parse HEAD'
      });

      // Mark approval as consumed
      payload.consumed = true;
      payload.consumedAt = new Date().toISOString();
      payload.resultCommitHash = hashRes.stdout.trim();
      await this.db.query(
        'UPDATE approval_requests SET payload = $1, status = $2 WHERE id = $3;',
        [JSON.stringify(payload), 'consumed', data.approvalId]
      );

      return {
        success: true,
        commitHash: hashRes.stdout.trim()
      };
    }

    const commitRes = await this.executeRestrictedCommand({
      workspaceId: data.workspaceId,
      command: `git commit -m "${data.message.replace(/"/g, '\\"')}"`
    });

    if (commitRes.exitCode !== 0) {
      return { success: false, error: commitRes.stderr || commitRes.stdout };
    }

    const hashRes = await this.executeRestrictedCommand({
      workspaceId: data.workspaceId,
      command: 'git rev-parse HEAD'
    });

    return {
      success: true,
      commitHash: hashRes.stdout.trim()
    };
  }
}
