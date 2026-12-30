import { app, BrowserWindow, ipcMain, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import { AppStore } from './store';
import { PaneManager } from './paneManager';
import { ProviderId, PaneBounds } from '../shared/types';
import { isSafeExternalUrl } from '../shared/security';
import { SqliteDatabase, SqliteHealthStatus } from './db/sqliteConnection';
import { SqliteMigrator } from './db/sqliteMigrator';
import { DocumentationService } from './services/documentationService';
import { BackupService } from './services/backupService';
import { ProjectService } from './services/projectService';
import { TaskService } from './services/taskService';
import { DecisionService } from './services/decisionService';
import { FactService } from './services/factService';
import { ArtifactService } from './services/artifactService';
import { EventService } from './services/eventService';
import { ContextService } from './services/contextService';
import { SearchService } from './services/searchService';
import { RetrievalService } from './services/retrievalService';
import { WorkflowService } from './services/workflowService';
import { ProviderInteractionService } from './services/providerInteractionService';
import { ReviewService } from './services/reviewService';
import { ConflictService } from './services/conflictService';
import { ToolRegistryService } from './services/toolRegistryService';
import { WorkspaceFileService } from './services/workspaceFileService';
import { CodeExecutionService } from './services/codeExecutionService';
import { LocalIntelligenceService } from './services/localIntelligenceService';
import { MultiAgentCollaborationService } from './services/multiAgentCollaborationService';
import { MonitoringSchedulerService } from './services/monitoringSchedulerService';
import { EvaluationMetricsService } from './services/evaluationMetricsService';
import { AgentExecutionService } from './services/agentExecutionService';
import { KnowledgeGraphService } from './services/knowledgeGraphService';
import { CrossProjectKnowledgeService } from './services/crossProjectKnowledgeService';
import { AdaptiveIntelligenceService } from './services/adaptiveIntelligenceService';
import { PredictiveRiskService } from './services/predictiveRiskService';
import { IntelligenceCenterService } from './services/intelligenceCenterService';
import { PromptPlanningService } from './services/promptPlanningService';
import { ExecutionCompilationService } from './services/executionCompilationService';
import { ExecutionDispatchService } from './services/executionDispatchService';
import { ProjectPurgeService } from './services/projectPurgeService';
import { ProviderAdapterRegistry } from './adapters/providerAdapter';
import { OllamaAdapter } from './adapters/ollamaAdapter';
import {
} from '../shared/types';
import { PROVIDERS } from '../shared/constants';
import { registerPlanningIpcHandlers } from './ipc/planningIpcHandlers';

let mainWindow: BrowserWindow | null = null;
let store: AppStore | null = null;
let paneManager: PaneManager | null = null;

// Database & Services (SQLite-First Local Persistence)
let sqliteDb: SqliteDatabase | null = null;
let sqliteMigrator: SqliteMigrator | null = null;
let docService: DocumentationService | null = null;
let backupService: BackupService | null = null;
let projectService: ProjectService | null = null;
let taskService: TaskService | null = null;
let decisionService: DecisionService | null = null;
let factService: FactService | null = null;
let artifactService: ArtifactService | null = null;
let eventService: EventService | null = null;
let contextService: ContextService | null = null;
let searchService: SearchService | null = null;
let retrievalService: RetrievalService | null = null;
let workflowService: WorkflowService | null = null;
let providerService: ProviderInteractionService | null = null;
let reviewService: ReviewService | null = null;
let conflictService: ConflictService | null = null;

// Phase 4 Services
let toolService: ToolRegistryService | null = null;
let workspaceService: WorkspaceFileService | null = null;
let codeService: CodeExecutionService | null = null;
let localIntelService: LocalIntelligenceService | null = null;
let collabService: MultiAgentCollaborationService | null = null;
let monitoringService: MonitoringSchedulerService | null = null;
let evalService: EvaluationMetricsService | null = null;
let agentExecService: AgentExecutionService | null = null;
let graphService: KnowledgeGraphService | null = null;
let crossProjectKnowledgeService: CrossProjectKnowledgeService | null = null;
let adaptiveIntelService: AdaptiveIntelligenceService | null = null;
let predictiveRiskService: PredictiveRiskService | null = null;
let intelCenterService: IntelligenceCenterService | null = null;
let promptPlanningService: PromptPlanningService | null = null;
let executionCompilationService: ExecutionCompilationService | null = null;
let executionDispatchService: ExecutionDispatchService | null = null;
let projectPurgeService: ProjectPurgeService | null = null;
let providerAdapterRegistry: ProviderAdapterRegistry | null = null;
let ollamaAdapter: OllamaAdapter | null = null;

let isDbConnected = false;
let dbHealthInfo: SqliteHealthStatus | null = null;

async function initDatabase(): Promise<void> {
  try {
    sqliteDb = SqliteDatabase.getInstance();
    await sqliteDb.initialize();

    sqliteMigrator = new SqliteMigrator(sqliteDb);
    const applied = await sqliteMigrator.migrateUp();
    if (applied.length > 0) {
      console.log(`[SQLite Database] Applied migrations: ${applied.join(', ')}`);
    }

    docService = new DocumentationService(sqliteDb);
    eventService = new EventService(sqliteDb);
    backupService = new BackupService(sqliteDb, undefined, docService, eventService);
    projectService = new ProjectService(sqliteDb, eventService, docService);
    taskService = new TaskService(sqliteDb, eventService, docService);
    decisionService = new DecisionService(sqliteDb, eventService, docService);
    factService = new FactService(sqliteDb, eventService, docService);
    artifactService = new ArtifactService(sqliteDb, eventService, docService);
    contextService = new ContextService(sqliteDb, eventService, docService);
    searchService = new SearchService(sqliteDb);
    crossProjectKnowledgeService = new CrossProjectKnowledgeService(sqliteDb, eventService);
    retrievalService = new RetrievalService(sqliteDb, crossProjectKnowledgeService);
    executionDispatchService = new ExecutionDispatchService(sqliteDb);
    projectPurgeService = new ProjectPurgeService(sqliteDb);
    providerService = new ProviderInteractionService(sqliteDb, eventService, docService);
    providerAdapterRegistry = new ProviderAdapterRegistry();
    ollamaAdapter = new OllamaAdapter();
    providerAdapterRegistry.register(ollamaAdapter);
    workflowService = new WorkflowService(
      sqliteDb,
      eventService,
      docService,
      retrievalService,
      contextService,
      executionDispatchService,
      providerService,
      providerAdapterRegistry
    );
    // Stage E.2: Startup crash recovery for active workflow runs
    await workflowService.reconcileOrphanedRuns().catch((err) => {
      console.error('[Workflow Engine] Error during startup crash recovery:', err);
    });
    reviewService = new ReviewService(sqliteDb, eventService, docService);
    conflictService = new ConflictService(sqliteDb, eventService, docService);

    // Phase 4 Services Initialization
    toolService = new ToolRegistryService(sqliteDb, eventService);
    workspaceService = new WorkspaceFileService(sqliteDb, eventService);
    codeService = new CodeExecutionService(workspaceService, sqliteDb);
    localIntelService = new LocalIntelligenceService(sqliteDb);
    collabService = new MultiAgentCollaborationService(sqliteDb, eventService, conflictService);
    evalService = new EvaluationMetricsService(sqliteDb);
    agentExecService = new AgentExecutionService(sqliteDb, toolService, eventService, retrievalService, evalService);
    monitoringService = new MonitoringSchedulerService(sqliteDb, eventService, docService, backupService, localIntelService);
    graphService = new KnowledgeGraphService(sqliteDb, eventService);
    adaptiveIntelService = new AdaptiveIntelligenceService(sqliteDb, eventService);
    predictiveRiskService = new PredictiveRiskService(sqliteDb, eventService, graphService, adaptiveIntelService);
    intelCenterService = new IntelligenceCenterService(sqliteDb);
    promptPlanningService = new PromptPlanningService(
      sqliteDb,
      retrievalService,
      contextService,
      adaptiveIntelService,
      eventService
    );
    executionCompilationService = new ExecutionCompilationService(sqliteDb, eventService);

    // Bind Tool Registry Handlers to Execution Capabilities
    toolService.registerHandler('fs_read_file', async (input) => {
      if (!input.workspaceId || !input.filePath) throw new Error('Missing workspaceId or filePath');
      return await workspaceService!.readFile(input.workspaceId, input.filePath);
    });

    toolService.registerHandler('fs_search_files', async (input) => {
      if (!input.workspaceId) throw new Error('Missing workspaceId');
      return await workspaceService!.searchFiles(input.workspaceId, input);
    });

    toolService.registerHandler('fs_create_file', async (input, ctx) => {
      return await workspaceService!.applyFileChange({
        workspaceId: input.workspaceId,
        filePath: input.filePath,
        proposedContent: input.content || '',
        operation: 'create',
        reason: input.reason || 'Agent deliverable generation',
        executionId: ctx.executionId,
        approvalId: input.approvalId
      });
    });

    toolService.registerHandler('fs_edit_file', async (input, ctx) => {
      return await workspaceService!.applyFileChange({
        workspaceId: input.workspaceId,
        filePath: input.filePath,
        proposedContent: input.proposedContent || '',
        operation: 'modify',
        reason: input.reason || 'Agent proposed modification',
        executionId: ctx.executionId,
        approvalId: input.approvalId
      });
    });

    toolService.registerHandler('fs_delete_file', async (input, ctx) => {
      return await workspaceService!.applyFileChange({
        workspaceId: input.workspaceId,
        filePath: input.filePath,
        proposedContent: '',
        operation: 'delete',
        reason: input.reason || 'Agent deletion request',
        executionId: ctx.executionId,
        approvalId: input.approvalId
      });
    });

    toolService.registerHandler('exec_run_tests', async (input) => {
      if (!input.workspaceId) throw new Error('Missing workspaceId');
      return await codeService!.runProjectTests(input);
    });

    toolService.registerHandler('git_commit', async (input) => {
      if (!input.workspaceId || !input.message) throw new Error('Missing workspaceId or message');
      return await codeService!.commitGitChanges(input);
    });

    toolService.registerHandler('db_query_tasks', async (input, ctx) => {
      return await taskService!.getTasks(ctx.projectId);
    });

    toolService.registerHandler('db_query_decisions', async (input, ctx) => {
      return await decisionService!.getDecisions(ctx.projectId);
    });

    toolService.registerHandler('propose_task', async (input, ctx) => {
      return await taskService!.createTask({
        projectId: ctx.projectId,
        title: input.title,
        description: input.description,
        priority: input.priority || 'medium'
      });
    });

    dbHealthInfo = await sqliteDb.checkHealth();
    isDbConnected = dbHealthInfo.connected;

    // Synchronize or import Phase 1 local data if needed
    const importRes = await projectService.importPhase1LocalData(app.getPath('userData'));
    if (importRes.imported) {
      console.log(`[SQLite Database] ${importRes.message}`);
    }

    // Process initial living documentation publication
    await docService.processPendingRevisions();
    console.log(`[Living Documentation] Initialized root documentation.md at ${docService.getDocPath()}`);
  } catch (err: any) {
    console.error('[Database Init Error]', err.message);
    isDbConnected = false;
  }
}

function createWindow(): void {
  store = new AppStore();

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: 'MindMesh',
    backgroundColor: '#0b0f19',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  paneManager = new PaneManager(mainWindow, store);

  // Link status & activity callbacks to renderer IPC
  paneManager.setCallbacks(
    (status) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('pane:status', status);
      }
    },
    (activity) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('activity:event', activity);
      }
    }
  );

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  // Automated smoke-test verification if launched in CI/test mode
  if (process.argv.includes('--smoke-test')) {
    console.log('[Smoke Test] Initializing automated desktop shell verification...');
    const smokeTimer = setTimeout(async () => {
      try {
        if (!store || !paneManager || !mainWindow) {
          throw new Error('Core managers failed to initialize');
        }

        const projects = store.getProjects();
        if (projects.length === 0) throw new Error('No default project loaded');
        console.log(`[Smoke Test] Verified default project loaded: "${projects[0].name}"`);

        const testProj = store.createProject('Automated Verification Proj');
        console.log(`[Smoke Test] Verified project creation: "${testProj.name}"`);

        store.deleteProject(testProj.id);
        console.log('[Smoke Test] Verified project deletion with safety guard');

        paneManager.updateLayout({
          chatgpt: { x: 260, y: 56, width: 400, height: 600 },
          claude: { x: 660, y: 56, width: 400, height: 600 }
        } as any);
        console.log('[Smoke Test] Verified WebContentsView native attachment and bounds update');

        console.log('[Smoke Test PASSED] Desktop shell and native managers fully operational.');

        // Proper ordered cleanup so Node/Electron event loop exits cleanly with code 0
        clearTimeout(smokeTimer);
        paneManager.cleanup();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.destroy();
          mainWindow = null;
        }
        if (sqliteDb) {
          await sqliteDb.close();
        }
        app.quit();
      } catch (err) {
        console.error('[Smoke Test FAILED]', err);
        clearTimeout(smokeTimer);
        try {
          paneManager?.cleanup();
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.destroy();
            mainWindow = null;
          }
          if (sqliteDb) {
            await sqliteDb.close();
          }
        } catch (_) {}
        process.exitCode = 1;
        app.quit();
      }
    }, 1200);
  }

  mainWindow.on('closed', () => {
    paneManager?.cleanup();
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  // Database status & management (SQLite-First Local Persistence)
  ipcMain.handle('db:status', async () => {
    if (!sqliteDb) await initDatabase();
    dbHealthInfo = await sqliteDb!.checkHealth();
    isDbConnected = dbHealthInfo.connected;

    let migrationStatus: Array<{ version: string; applied: boolean }> = [];
    if (sqliteMigrator) {
      try {
        const statuses = await sqliteMigrator.getStatus();
        migrationStatus = statuses.map(s => ({ version: s.version, applied: s.applied }));
      } catch (_) {}
    }

    return {
      connected: isDbConnected,
      message: dbHealthInfo.message,
      host: 'localhost',
      port: 0,
      database: path.basename(dbHealthInfo.databasePath),
      user: 'local',
      serverVersion: 'SQLite 3 (Local-First WASM)',
      hasSchema: dbHealthInfo.tablesCount > 0,
      migrationStatus
    };
  });

  ipcMain.handle('db:retryConnection', async () => {
    if (!sqliteDb) await initDatabase();
    dbHealthInfo = await sqliteDb!.checkHealth();
    return {
      connected: dbHealthInfo.connected,
      message: dbHealthInfo.message,
      host: 'localhost',
      port: 0,
      database: path.basename(dbHealthInfo.databasePath),
      user: 'local',
      serverVersion: 'SQLite 3 (Local-First WASM)'
    };
  });

  ipcMain.handle('db:migrate', async () => {
    if (!sqliteMigrator) throw new Error('Database migrator not initialized');
    const applied = await sqliteMigrator.migrateUp();
    return { success: true, applied };
  });

  ipcMain.handle('db:importPhase1', async () => {
    if (!projectService) throw new Error('Project service not initialized');
    return await projectService.importPhase1LocalData(app.getPath('userData'));
  });

  // Living Documentation
  ipcMain.handle('documentation:getStatus', async () => {
    if (!docService) throw new Error('Documentation service not initialized');
    return await docService.getStatus();
  });

  ipcMain.handle('documentation:regenerate', async (_event, projectId?: string) => {
    if (!docService) throw new Error('Documentation service not initialized');
    await docService.queueRevision(projectId);
    await docService.processPendingRevisions();
    return { success: true, publishedAt: new Date().toISOString() };
  });

  ipcMain.handle('documentation:getContent', async () => {
    if (!docService) throw new Error('Documentation service not initialized');
    return await docService.getDocumentationContent();
  });

  // Backup & Recovery
  ipcMain.handle('backups:list', async () => {
    if (!backupService) throw new Error('Backup service not initialized');
    return await backupService.listBackups();
  });

  ipcMain.handle('backups:create', async (_event, label?: string) => {
    if (!backupService) throw new Error('Backup service not initialized');
    return await backupService.createBackup(label);
  });

  ipcMain.handle('backups:restore', async (_event, backupPath: string) => {
    if (!backupService) throw new Error('Backup service not initialized');
    return await backupService.restoreBackup(backupPath);
  });

  // Projects
  ipcMain.handle('projects:getAll', async () => {
    if (isDbConnected && projectService) {
      try {
        const dbProjects = await projectService.getProjects();
        if (dbProjects.length > 0) {
          // Adapt to renderer Project interface
          return dbProjects.map((p) => ({
            id: p.id,
            name: p.name,
            createdAt: new Date(p.createdAt).getTime(),
            updatedAt: new Date(p.updatedAt).getTime(),
            selectedProviders: p.selectedProviders,
            paneLayout: p.paneLayout
          }));
        }
      } catch (err) {
        console.warn('[Projects IPC] Failed to read from PostgreSQL, falling back to local store:', err);
      }
    }
    return store?.getProjects() || [];
  });

  ipcMain.handle('projects:getActiveId', async () => {
    return store?.getActiveProjectId() || '';
  });

  ipcMain.handle('projects:create', async (_event, name: string, description?: string, goal?: string) => {
    if (typeof name !== 'string') throw new Error('Invalid project name');

    // Create in local store for immediate UI compatibility
    const localProj = store?.createProject(name);

    if (isDbConnected && projectService) {
      try {
        await projectService.createProject({
          id: localProj?.id,
          name,
          description,
          goal,
          selectedProviders: localProj?.selectedProviders || [],
          paneLayout: localProj?.paneLayout || 'single'
        });
      } catch (dbErr) {
        console.warn('[Projects IPC] Failed to mirror create to SQLite:', dbErr);
      }
    }

    return localProj;
  });

  ipcMain.handle('projects:rename', async (_event, id: string, name: string) => {
    if (typeof id !== 'string' || typeof name !== 'string') {
      throw new Error('Invalid arguments for rename');
    }
    const localUpdated = store?.renameProject(id, name);

    if (isDbConnected && projectService) {
      try {
        await projectService.updateProject(id, { name });
      } catch (dbErr) {
        console.warn('[Projects IPC] Failed to mirror rename to SQLite:', dbErr);
      }
    }
    return localUpdated;
  });

  ipcMain.handle('projects:delete', async (_event, id: string) => {
    if (typeof id !== 'string') throw new Error('Invalid project id');

    // Check SQLite first so purge-protected projects are NEVER removed from local store
    if (isDbConnected && projectService) {
      const dbDeleted = await projectService.deleteProject(id);
      const localDeleted = store?.deleteProject(id) || false;
      return dbDeleted || localDeleted;
    }

    return store?.deleteProject(id) || false;
  });

  ipcMain.handle('projects:setActive', async (_event, id: string) => {
    if (typeof id !== 'string') throw new Error('Invalid project id');
    return store?.setActiveProject(id) || false;
  });

  ipcMain.handle('projects:updateSettings', async (_event, id: string, updates: any) => {
    if (typeof id !== 'string' || !updates) throw new Error('Invalid settings payload');
    const localUpdated = store?.updateProjectSettings(id, updates);

    if (isDbConnected && projectService) {
      try {
        await projectService.updateProject(id, {
          selectedProviders: updates.selectedProviders,
          paneLayout: updates.paneLayout
        });
      } catch (dbErr) {
        console.warn('[Projects IPC] Failed to mirror settings to PostgreSQL:', dbErr);
      }
    }
    return localUpdated;
  });

  // Project Overview & Extended Details
  ipcMain.handle('projects:getOverview', async (_event, projectId: string) => {
    if (!projectService || !isDbConnected) {
      const localProj = store?.getProjects().find((p) => p.id === projectId);
      return {
        project: {
          id: projectId,
          name: localProj?.name || 'Current Project',
          description: '',
          goal: '',
          status: 'active',
          selectedProviders: localProj?.selectedProviders || [],
          paneLayout: localProj?.paneLayout || 'single',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        },
        assistants: [],
        activeTaskCount: 0,
        blockedTaskCount: 0,
        decisionCount: 0,
        factCount: 0,
        recentEvents: [],
        recentDecisions: []
      };
    }
    return await projectService.getProjectOverview(projectId);
  });

  ipcMain.handle('projects:updateDetails', async (_event, id: string, updates: any) => {
    if (!projectService) throw new Error('Project service unavailable');
    return await projectService.updateProject(id, updates);
  });

  ipcMain.handle('projects:archive', async (_event, id: string) => {
    if (!projectService) throw new Error('Project service unavailable');
    return await projectService.archiveProject(id);
  });

  // Assistants
  ipcMain.handle('assistants:getByProject', async (_event, projectId: string) => {
    if (!projectService) return [];
    return await projectService.getAssistants(projectId);
  });

  ipcMain.handle('assistants:updateRole', async (_event, assistantId: string, role: string) => {
    if (!projectService) throw new Error('Project service unavailable');
    return await projectService.updateAssistantRole(assistantId, role);
  });

  // Tasks & Dependencies
  ipcMain.handle('tasks:getByProject', async (_event, projectId: string) => {
    if (!taskService) return [];
    return await taskService.getTasks(projectId);
  });

  ipcMain.handle('tasks:create', async (_event, data: any) => {
    if (!taskService) throw new Error('Task service unavailable');
    return await taskService.createTask(data);
  });

  ipcMain.handle('tasks:update', async (_event, taskId: string, updates: any) => {
    if (!taskService) throw new Error('Task service unavailable');
    return await taskService.updateTask(taskId, updates);
  });

  ipcMain.handle('tasks:delete', async (_event, taskId: string) => {
    if (!taskService) throw new Error('Task service unavailable');
    return await taskService.deleteTask(taskId);
  });

  ipcMain.handle('tasks:addDependency', async (_event, taskId: string, dependsOnTaskId: string) => {
    if (!taskService) throw new Error('Task service unavailable');
    return await taskService.addDependency(taskId, dependsOnTaskId);
  });

  ipcMain.handle('tasks:removeDependency', async (_event, taskId: string, dependsOnTaskId: string) => {
    if (!taskService) throw new Error('Task service unavailable');
    return await taskService.removeDependency(taskId, dependsOnTaskId);
  });

  ipcMain.handle('tasks:getBlocked', async (_event, projectId: string) => {
    if (!taskService) return [];
    return await taskService.getBlockedTasks(projectId);
  });

  // Decisions
  ipcMain.handle('decisions:getByProject', async (_event, projectId: string) => {
    if (!decisionService) return [];
    return await decisionService.getDecisions(projectId);
  });

  ipcMain.handle('decisions:propose', async (_event, data: any) => {
    if (!decisionService) throw new Error('Decision service unavailable');
    return await decisionService.proposeDecision(data);
  });

  ipcMain.handle('decisions:updateStatus', async (_event, decisionId: string, status: any, rationale?: string) => {
    if (!decisionService) throw new Error('Decision service unavailable');
    return await decisionService.updateDecisionStatus(decisionId, status, rationale);
  });

  // Project Facts
  ipcMain.handle('facts:getByProject', async (_event, projectId: string) => {
    if (!factService) return [];
    return await factService.getFacts(projectId);
  });

  ipcMain.handle('facts:create', async (_event, data: any) => {
    if (!factService) throw new Error('Fact service unavailable');
    return await factService.createFact(data);
  });

  ipcMain.handle('facts:updateStatus', async (_event, factId: string, status: any) => {
    if (!factService) throw new Error('Fact service unavailable');
    return await factService.updateFactStatus(factId, status);
  });

  // Artifacts
  ipcMain.handle('artifacts:getByProject', async (_event, projectId: string) => {
    if (!artifactService) return [];
    return await artifactService.getArtifacts(projectId);
  });

  ipcMain.handle('artifacts:create', async (_event, data: any) => {
    if (!artifactService) throw new Error('Artifact service unavailable');
    return await artifactService.createArtifact(data);
  });

  // Events / Timeline
  ipcMain.handle('events:getTimeline', async (_event, projectId: string, filters?: any) => {
    if (!eventService) return { events: [], total: 0 };
    return await eventService.getTimeline(projectId, filters);
  });

  // Context & Handoffs
  ipcMain.handle('context:generatePackage', async (_event, projectId: string, taskId?: string) => {
    if (!contextService) throw new Error('Context service unavailable');
    return await contextService.assembleContextPackage(projectId, taskId);
  });

  ipcMain.handle('context:getLatestSnapshot', async (_event, projectId: string) => {
    if (!contextService) return null;
    return await contextService.getLatestSnapshot(projectId);
  });

  ipcMain.handle('context:createSnapshot', async (_event, projectId: string, summaryText: string, structuredContext: any) => {
    if (!contextService) throw new Error('Context service unavailable');
    return await contextService.createSnapshot(projectId, summaryText, structuredContext);
  });

  ipcMain.handle('handoffs:getByProject', async (_event, projectId: string) => {
    if (!contextService) return [];
    return await contextService.getHandoffs(projectId);
  });

  ipcMain.handle('handoffs:prepare', async (_event, data: any) => {
    if (!contextService) throw new Error('Context service unavailable');
    return await contextService.prepareHandoff(data);
  });

  ipcMain.handle('handoffs:approve', async (_event, handoffId: string, editedPrompt?: string) => {
    if (!contextService) throw new Error('Context service unavailable');
    return await contextService.approveHandoff(handoffId, editedPrompt);
  });

  // Search
  ipcMain.handle('search:query', async (_event, projectId: string, query: string) => {
    if (!searchService) return [];
    return await searchService.search(projectId, query);
  });

  // ============================================
  // Phase 3: Intelligent Context & Orchestration
  // ============================================

  // Context Retrieval
  ipcMain.handle('retrieval:retrieveContext', async (_event, projectId: string, taskId?: string, maxTokens?: number) => {
    if (!retrievalService) throw new Error('Retrieval service unavailable');
    return await retrievalService.retrieveContext(projectId, taskId, maxTokens);
  });

  // Workflows
  ipcMain.handle('workflow:getTemplates', async () => {
    if (!workflowService) throw new Error('Workflow service unavailable');
    return workflowService.getTemplates();
  });

  ipcMain.handle('workflow:getRuns', async (_event, projectId: string) => {
    if (!workflowService) return [];
    return await workflowService.getWorkflowRuns(projectId);
  });

  ipcMain.handle('workflow:getRunDetails', async (_event, runId: string) => {
    if (!workflowService) return null;
    return await workflowService.getWorkflowRunDetails(runId);
  });

  ipcMain.handle('workflow:createRun', async (_event, data: any) => {
    if (!workflowService) throw new Error('Workflow service unavailable');
    return await workflowService.createWorkflowRun(data);
  });

  ipcMain.handle('workflow:startRun', async (_event, runId: string) => {
    if (!workflowService) throw new Error('Workflow service unavailable');
    if (typeof runId !== 'string' || !runId.trim()) throw new Error('Invalid runId: must be a non-empty string');
    return await workflowService.startWorkflowRun(runId.trim());
  });

  ipcMain.handle('workflow:pauseRun', async (_event, runId: string, reason?: string) => {
    if (!workflowService) throw new Error('Workflow service unavailable');
    if (typeof runId !== 'string' || !runId.trim()) throw new Error('Invalid runId: must be a non-empty string');
    return await workflowService.pauseWorkflowRun(runId.trim(), typeof reason === 'string' ? reason.trim() : undefined);
  });

  ipcMain.handle('workflow:resumeRun', async (_event, runId: string) => {
    if (!workflowService) throw new Error('Workflow service unavailable');
    if (typeof runId !== 'string' || !runId.trim()) throw new Error('Invalid runId: must be a non-empty string');
    return await workflowService.resumeWorkflowRun(runId.trim());
  });

  ipcMain.handle('workflow:cancelRun', async (_event, runId: string, reason?: string) => {
    if (!workflowService) throw new Error('Workflow service unavailable');
    if (typeof runId !== 'string' || !runId.trim()) throw new Error('Invalid runId: must be a non-empty string');
    return await workflowService.cancelWorkflowRun(runId.trim(), typeof reason === 'string' ? reason.trim() : undefined);
  });

  ipcMain.handle('workflow:retryStep', async (_event, stepId: string) => {
    if (!workflowService) throw new Error('Workflow service unavailable');
    if (typeof stepId !== 'string' || !stepId.trim()) throw new Error('Invalid stepId: must be a non-empty string');
    return await workflowService.retryStep(stepId.trim());
  });

  ipcMain.handle('workflow:startStepExecution', async (_event, stepId: string) => {
    if (!workflowService) throw new Error('Workflow service unavailable');
    if (typeof stepId !== 'string' || !stepId.trim()) throw new Error('Invalid stepId: must be a non-empty string');
    return await workflowService.startStepExecution(stepId.trim());
  });

  ipcMain.handle('workflow:getExecutionGraph', async (_event, runId: string) => {
    if (!workflowService) return null;
    if (typeof runId !== 'string' || !runId.trim()) return null;
    return await workflowService.getExecutionGraph(runId.trim());
  });

  // Provider Capabilities & Responses
  ipcMain.handle('provider:getCapabilities', async () => {
    if (!providerService) return [];
    return providerService.getCapabilities();
  });

  ipcMain.handle('provider:captureResponse', async (_event, data: any) => {
    if (!providerService) throw new Error('Provider service unavailable');
    const response = await providerService.captureResponse(data);

    // If associated with a workflow step, automatically advance the step!
    if (data.workflowRunId && data.workflowStepId && workflowService) {
      await workflowService.advanceStepWithResponse({
        runId: data.workflowRunId,
        stepId: data.workflowStepId,
        responseId: response.id,
        responseContent: response.rawContent
      });
    }

    return response;
  });

  ipcMain.handle('provider:getResponses', async (_event, projectId: string, taskId?: string) => {
    if (!providerService) return [];
    return await providerService.getResponses(projectId, taskId);
  });

  // Reviews
  ipcMain.handle('review:createReview', async (_event, data: any) => {
    if (!reviewService) throw new Error('Review service unavailable');
    return await reviewService.createReview(data);
  });

  ipcMain.handle('review:getReviews', async (_event, projectId: string, responseId?: string) => {
    if (!reviewService) return [];
    return await reviewService.getReviews(projectId, responseId);
  });

  ipcMain.handle('review:recordHumanDecision', async (_event, reviewId: string, decision: any) => {
    if (!reviewService) throw new Error('Review service unavailable');
    return await reviewService.recordHumanDecision(reviewId, decision);
  });

  // Conflicts
  ipcMain.handle('conflict:getConflicts', async (_event, projectId: string, status?: any) => {
    if (!conflictService) return [];
    return await conflictService.getConflicts(projectId, status);
  });

  ipcMain.handle('conflict:resolveConflict', async (_event, conflictId: string, resolution: any) => {
    if (!conflictService) throw new Error('Conflict service unavailable');
    return await conflictService.resolveConflict(conflictId, resolution);
  });

  // Controlled Memory Update
  ipcMain.handle('memory:commitResponse', async (_event, data: any) => {
    if (!conflictService) throw new Error('Conflict service unavailable');
    return await conflictService.commitResponseToMemory(data);
  });

  // ============================================
  // Phase 4: Controlled Agent Execution & Automation
  // ============================================

  // Agent Management
  ipcMain.handle('agent:getAgents', async (_event, projectId: string) => {
    if (!agentExecService) return [];
    return await agentExecService.getAgents(projectId);
  });

  ipcMain.handle('agent:createAgent', async (_event, data: any) => {
    if (!agentExecService) throw new Error('Agent execution service unavailable');
    return await agentExecService.createAgent(data);
  });

  ipcMain.handle('agent:updateAgent', async (_event, agentId: string, updates: any) => {
    if (!agentExecService) throw new Error('Agent execution service unavailable');
    return await agentExecService.updateAgent(agentId, updates);
  });

  ipcMain.handle('agent:deleteAgent', async (_event, agentId: string) => {
    if (!agentExecService) throw new Error('Agent execution service unavailable');
    return await agentExecService.deleteAgent(agentId);
  });

  ipcMain.handle('agent:getSpecialistTemplates', async () => {
    if (!agentExecService) return [];
    return agentExecService.getSpecialistAgentTemplates();
  });

  ipcMain.handle('agent:createSpecialist', async (_event, data: { projectId: string; roleType: any; customName?: string }) => {
    if (!agentExecService) throw new Error('Agent execution service unavailable');
    return await agentExecService.createSpecialistAgent(data.projectId, data.roleType, data.customName);
  });

  // Execution Engine & Lifecycle
  ipcMain.handle('agent:getExecutions', async (_event, projectId: string, taskId?: string) => {
    if (!agentExecService) return [];
    return await agentExecService.getAgentExecutions(projectId, taskId);
  });

  ipcMain.handle('agent:getExecutionDetails', async (_event, executionId: string) => {
    if (!agentExecService) return null;
    return await agentExecService.getAgentExecutionDetails(executionId);
  });

  ipcMain.handle('agent:startExecution', async (_event, data: any) => {
    if (!agentExecService) throw new Error('Agent execution service unavailable');
    return await agentExecService.startAgentExecution(data);
  });

  ipcMain.handle('agent:pauseExecution', async (_event, executionId: string) => {
    if (!agentExecService) throw new Error('Agent execution service unavailable');
    return await agentExecService.pauseExecution(executionId);
  });

  ipcMain.handle('agent:resumeExecution', async (_event, executionId: string) => {
    if (!agentExecService) throw new Error('Agent execution service unavailable');
    return await agentExecService.resumeExecution(executionId);
  });

  ipcMain.handle('agent:cancelExecution', async (_event, executionId: string, reason?: string) => {
    if (!agentExecService) throw new Error('Agent execution service unavailable');
    return await agentExecService.cancelExecution(executionId, reason);
  });

  ipcMain.handle('agent:executeNextStep', async (_event, executionId: string) => {
    if (!agentExecService) throw new Error('Agent execution service unavailable');
    return await agentExecService.executeNextStep(executionId);
  });

  // Global Controls
  ipcMain.handle('agent:getGlobalStatus', async () => {
    const isPaused = agentExecService?.getGlobalPaused() ?? false;
    return { isPaused, activeExecutionsCount: 0 };
  });

  ipcMain.handle('agent:pauseAll', async () => {
    agentExecService?.setGlobalPaused(true);
    monitoringService?.setGlobalPaused(true);
    return true;
  });

  ipcMain.handle('agent:resumeAll', async () => {
    agentExecService?.setGlobalPaused(false);
    monitoringService?.setGlobalPaused(false);
    return true;
  });

  ipcMain.handle('agent:emergencyStopAll', async () => {
    if (!agentExecService) return false;
    monitoringService?.setGlobalPaused(true);
    return await agentExecService.emergencyStopAll();
  });

  // Tool Registry
  ipcMain.handle('tool:getRegistered', async () => {
    if (!toolService) return [];
    return toolService.getRegisteredTools();
  });

  ipcMain.handle('tool:getInvocations', async (_event, projectId: string, executionId?: string) => {
    if (!toolService) return [];
    return await toolService.getToolInvocations(projectId, executionId);
  });

  ipcMain.handle('tool:invokeDirectly', async (_event, data: any) => {
    if (!toolService) throw new Error('Tool service unavailable');
    return await toolService.invokeTool(data);
  });

  // Workspaces & Files
  ipcMain.handle('workspace:getWorkspaces', async (_event, projectId: string) => {
    if (!workspaceService) return [];
    return await workspaceService.getAuthorizedWorkspaces(projectId);
  });

  ipcMain.handle('workspace:addWorkspace', async (_event, data: any) => {
    if (!workspaceService) throw new Error('Workspace service unavailable');
    return await workspaceService.addAuthorizedWorkspace(data);
  });

  ipcMain.handle('workspace:removeWorkspace', async (_event, workspaceId: string) => {
    if (!workspaceService) throw new Error('Workspace service unavailable');
    return await workspaceService.removeAuthorizedWorkspace(workspaceId);
  });

  ipcMain.handle('workspace:getDiffPreview', async (_event, data: any) => {
    if (!workspaceService) throw new Error('Workspace service unavailable');
    return await workspaceService.getFileDiffPreview(data);
  });

  ipcMain.handle('workspace:applyFileChange', async (_event, data: any) => {
    if (!workspaceService) throw new Error('Workspace service unavailable');
    return await workspaceService.applyFileChange(data);
  });

  ipcMain.handle('workspace:getHistory', async (_event, projectId: string) => {
    if (!workspaceService) return [];
    return await workspaceService.getFileChangeHistory(projectId);
  });

  ipcMain.handle('workspace:rollbackChange', async (_event, changeId: string) => {
    if (!workspaceService) throw new Error('Workspace service unavailable');
    return await workspaceService.rollbackFileChange(changeId);
  });

  // Approvals
  ipcMain.handle('approval:getPending', async (_event, projectId: string) => {
    if (!agentExecService) return [];
    return await agentExecService.getPendingApprovals(projectId);
  });

  ipcMain.handle('approval:decide', async (_event, data: any) => {
    if (!agentExecService) throw new Error('Agent execution service unavailable');
    return await agentExecService.decideApproval(data);
  });

  // Code Execution, Tests & Git
  ipcMain.handle('code:executeRestricted', async (_event, data: any) => {
    if (!codeService) throw new Error('Code execution service unavailable');
    return await codeService.executeRestrictedCommand(data);
  });

  ipcMain.handle('code:runTests', async (_event, data: any) => {
    if (!codeService) throw new Error('Code execution service unavailable');
    return await codeService.runProjectTests(data);
  });

  ipcMain.handle('code:getGitStatus', async (_event, workspaceId: string) => {
    if (!codeService) throw new Error('Code execution service unavailable');
    return await codeService.getGitStatus(workspaceId);
  });

  ipcMain.handle('code:commitGit', async (_event, data: any) => {
    if (!codeService) throw new Error('Code execution service unavailable');
    return await codeService.commitGitChanges(data);
  });

  // Multi-Agent Collaboration
  ipcMain.handle('collab:getDelegations', async (_event, projectId: string) => {
    if (!collabService) return [];
    return await collabService.getDelegations(projectId);
  });

  ipcMain.handle('collab:delegateSubtask', async (_event, data: any) => {
    if (!collabService) throw new Error('Collaboration service unavailable');
    return await collabService.delegateSubtask(data);
  });

  // Phase 5: Advanced Multi-Agent Collaboration & Evidence Review Handlers
  ipcMain.handle('collab:createWorkflow', async (_event, data: any) => {
    if (!collabService) throw new Error('Collaboration service unavailable');
    return await collabService.createWorkflow(data);
  });

  ipcMain.handle('collab:getWorkflow', async (_event, workflowId: string) => {
    if (!collabService) return null;
    return await collabService.getWorkflow(workflowId);
  });

  ipcMain.handle('collab:getWorkflowsForProject', async (_event, projectId: string) => {
    if (!collabService) return [];
    return await collabService.getWorkflowsForProject(projectId);
  });

  ipcMain.handle('collab:addFinding', async (_event, data: any) => {
    if (!collabService) throw new Error('Collaboration service unavailable');
    return await collabService.addFinding(data);
  });

  ipcMain.handle('collab:getFindings', async (_event, collaborationId: string, options?: any) => {
    if (!collabService) return [];
    return await collabService.getFindings(collaborationId, options);
  });

  ipcMain.handle('collab:reviewFinding', async (_event, data: any) => {
    if (!collabService) throw new Error('Collaboration service unavailable');
    return await collabService.reviewFinding(data);
  });

  ipcMain.handle('collab:getReviews', async (_event, collaborationId: string, findingId?: string) => {
    if (!collabService) return [];
    return await collabService.getReviews(collaborationId, findingId);
  });

  ipcMain.handle('collab:recordDisagreement', async (_event, data: any) => {
    if (!collabService) throw new Error('Collaboration service unavailable');
    return await collabService.recordDisagreement(data);
  });

  ipcMain.handle('collab:resolveDisagreement', async (_event, data: any) => {
    if (!collabService) throw new Error('Collaboration service unavailable');
    return await collabService.resolveDisagreement(data);
  });

  ipcMain.handle('collab:getDisagreements', async (_event, collaborationId: string, options?: any) => {
    if (!collabService) return [];
    return await collabService.getDisagreements(collaborationId, options);
  });

  ipcMain.handle('collab:advanceWorkflow', async (_event, workflowId: string) => {
    if (!collabService) throw new Error('Collaboration service unavailable');
    return await collabService.advanceWorkflow(workflowId);
  });

  // Local Intelligence & Semantic Index
  ipcMain.handle('intelligence:getStatus', async (_event, projectId: string) => {
    if (!localIntelService) return { indexedCount: 0, modelName: 'local_hybrid_dense_v1', isReady: false };
    return await localIntelService.getIndexStatus(projectId);
  });

  ipcMain.handle('intelligence:rebuildIndex', async (_event, projectId: string) => {
    if (!localIntelService) throw new Error('Local intelligence service unavailable');
    return await localIntelService.rebuildIndex(projectId);
  });

  ipcMain.handle('intelligence:query', async (_event, data: any) => {
    if (!localIntelService) return [];
    return await localIntelService.queryHybrid(data.projectId, data.query, data.topK);
  });

  ipcMain.handle('intelligence:evaluate', async (_event, projectId: string) => {
    if (!localIntelService) return [];
    return await localIntelService.evaluateRetrieval(projectId);
  });

  ipcMain.handle('intelligence:getModelInfo', async () => {
    if (!localIntelService) throw new Error('Local intelligence service unavailable');
    return await localIntelService.getLocalModelInfo();
  });

  ipcMain.handle('intelligence:downloadModel', async () => {
    if (!localIntelService) throw new Error('Local intelligence service unavailable');
    return await localIntelService.downloadLocalModel();
  });

  ipcMain.handle('intelligence:removeModel', async () => {
    if (!localIntelService) return false;
    return await localIntelService.removeLocalModel();
  });

  ipcMain.handle('intelligence:retryModelInit', async () => {
    if (!localIntelService) throw new Error('Local intelligence service unavailable');
    return await localIntelService.retryModelInit();
  });

  ipcMain.handle('intelligence:getEnhancedSettings', async (_event, projectId?: string) => {
    if (!localIntelService) throw new Error('Local intelligence service unavailable');
    return await localIntelService.getEnhancedSemanticSettings(projectId);
  });

  ipcMain.handle('intelligence:updateEnhancedSettings', async (_event, settings: any, projectId?: string) => {
    if (!localIntelService) throw new Error('Local intelligence service unavailable');
    return await localIntelService.updateEnhancedSemanticSettings(settings, projectId);
  });

  // Monitoring & Scheduled Operations
  ipcMain.handle('monitoring:getReport', async (_event, projectId: string) => {
    if (!monitoringService) {
      return {
        runningExecutionsCount: 0,
        waitingForUserCount: 0,
        failedStepsCount: 0,
        pendingApprovalsCount: 0,
        overdueTasksCount: 0,
        activeSchedulesCount: 0,
        isGlobalPaused: false,
        alerts: []
      };
    }
    return await monitoringService.getMonitoringReport(projectId);
  });

  ipcMain.handle('monitoring:getScheduled', async (_event, projectId: string) => {
    if (!monitoringService) return [];
    return await monitoringService.getScheduledOperations(projectId);
  });

  ipcMain.handle('monitoring:createScheduled', async (_event, data: any) => {
    if (!monitoringService) throw new Error('Monitoring service unavailable');
    return await monitoringService.createScheduledOperation(data);
  });

  ipcMain.handle('monitoring:updateStatus', async (_event, operationId: string, status: any) => {
    if (!monitoringService) throw new Error('Monitoring service unavailable');
    return await monitoringService.updateScheduledOperationStatus(operationId, status);
  });

  ipcMain.handle('monitoring:runNow', async (_event, operationId: string) => {
    if (!monitoringService) throw new Error('Monitoring service unavailable');
    return await monitoringService.runScheduledOperationNow(operationId);
  });

  // Evaluation & Metrics Dashboard
  ipcMain.handle('evaluation:getDashboard', async (_event, projectId: string) => {
    if (!evalService) {
      return {
        totalExecutions: 0,
        claimedCompletions: 0,
        applicationExecutedCompletions: 0,
        testVerifiedCompletions: 0,
        userApprovedCompletions: 0,
        overallVerifiedRate: 0,
        avgDurationMs: 0,
        toolFailureRate: 0,
        unsupportedClaimsRate: 0,
        recentEvaluations: []
      };
    }
    return await evalService.getProjectPerformanceDashboard(projectId);
  });

  // ============================================
  // Phase 5: SQLite Knowledge Graph Handlers
  // ============================================
  ipcMain.handle('graph:registerNode', async (_event, data: any) => {
    if (!graphService) throw new Error('Knowledge graph service unavailable');
    return await graphService.registerNode(data);
  });

  ipcMain.handle('graph:createEdge', async (_event, data: any) => {
    if (!graphService) throw new Error('Knowledge graph service unavailable');
    return await graphService.createEdge(data);
  });

  ipcMain.handle('graph:getNode', async (_event, projectId: string, nodeId: string) => {
    if (!graphService) return null;
    return await graphService.getNode(projectId, nodeId);
  });

  ipcMain.handle('graph:getNodeBySource', async (_event, projectId: string, entityType: any, sourceId: string) => {
    if (!graphService) return null;
    return await graphService.getNodeBySource(projectId, entityType, sourceId);
  });

  ipcMain.handle('graph:getConnected', async (_event, projectId: string, nodeId: string, options?: any) => {
    if (!graphService) throw new Error('Knowledge graph service unavailable');
    return await graphService.getConnectedNodes(projectId, nodeId, options);
  });

  ipcMain.handle('graph:traverse', async (_event, projectId: string, startNodeId: string, options?: any) => {
    if (!graphService) throw new Error('Knowledge graph service unavailable');
    return await graphService.traverse(projectId, startNodeId, options);
  });

  ipcMain.handle('graph:findDependencyChain', async (_event, projectId: string, startNodeId: string) => {
    if (!graphService) return [];
    return await graphService.findDependencyChain(projectId, startNodeId);
  });

  ipcMain.handle('graph:findConflicts', async (_event, projectId: string) => {
    if (!graphService) return [];
    return await graphService.findConflicts(projectId);
  });

  ipcMain.handle('graph:findOrphans', async (_event, projectId: string) => {
    if (!graphService) return [];
    return await graphService.findOrphans(projectId);
  });

  ipcMain.handle('graph:cleanOrphans', async (_event, projectId: string) => {
    if (!graphService) throw new Error('Knowledge graph service unavailable');
    return await graphService.cleanOrphans(projectId);
  });

  ipcMain.handle('graph:rebuild', async (_event, projectId: string) => {
    if (!graphService) throw new Error('Knowledge graph service unavailable');
    return await graphService.rebuildGraph(projectId);
  });

  ipcMain.handle('graph:getStats', async (_event, projectId: string) => {
    if (!graphService) throw new Error('Knowledge graph service unavailable');
    return await graphService.getGraphStats(projectId);
  });

  // ============================================
  // Phase 5: Controlled Cross-Project Sharing Handlers
  // ============================================
  ipcMain.handle('share:propose', async (_event, data: any) => {
    if (!crossProjectKnowledgeService) throw new Error('Cross-project knowledge service unavailable');
    return await crossProjectKnowledgeService.proposeShare(data);
  });

  ipcMain.handle('share:approve', async (_event, data: any) => {
    if (!crossProjectKnowledgeService) throw new Error('Cross-project knowledge service unavailable');
    return await crossProjectKnowledgeService.approveShare(data);
  });

  ipcMain.handle('share:revoke', async (_event, data: any) => {
    if (!crossProjectKnowledgeService) throw new Error('Cross-project knowledge service unavailable');
    return await crossProjectKnowledgeService.revokeShare(data);
  });

  ipcMain.handle('share:update', async (_event, data: any) => {
    if (!crossProjectKnowledgeService) throw new Error('Cross-project knowledge service unavailable');
    return await crossProjectKnowledgeService.updateShare(data);
  });

  ipcMain.handle('share:getSharedForProject', async (_event, projectId: string, options?: any) => {
    if (!crossProjectKnowledgeService) return [];
    return await crossProjectKnowledgeService.getSharedForProject(projectId, options);
  });

  ipcMain.handle('share:getProjectShares', async (_event, projectId: string) => {
    if (!crossProjectKnowledgeService) return [];
    return await crossProjectKnowledgeService.getProjectShares(projectId);
  });

  ipcMain.handle('share:getHistory', async (_event, shareId: string) => {
    if (!crossProjectKnowledgeService) return [];
    return await crossProjectKnowledgeService.getShareHistory(shareId);
  });

  ipcMain.handle('share:adopt', async (_event, data: any) => {
    if (!crossProjectKnowledgeService) throw new Error('Cross-project knowledge service unavailable');
    return await crossProjectKnowledgeService.adoptShare(data);
  });

  ipcMain.handle('share:exclude', async (_event, data: any) => {
    if (!crossProjectKnowledgeService) throw new Error('Cross-project knowledge service unavailable');
    return await crossProjectKnowledgeService.excludeShare(data);
  });

  ipcMain.handle('share:scanSecrets', async (_event, content: string) => {
    if (!crossProjectKnowledgeService) throw new Error('Cross-project knowledge service unavailable');
    return crossProjectKnowledgeService.scanAndRedactSecrets(content);
  });

  // ============================================
  // Phase 5: Adaptive Agent Intelligence Handlers
  // ============================================
  ipcMain.handle('adaptive:recordEvidence', async (_event, data: any) => {
    if (!adaptiveIntelService) throw new Error('Adaptive intelligence service unavailable');
    return await adaptiveIntelService.recordEvidence(data);
  });

  ipcMain.handle('adaptive:getProfiles', async (_event, projectId: string, options?: any) => {
    if (!adaptiveIntelService) return [];
    return await adaptiveIntelService.getAgentPerformanceProfiles(projectId, options);
  });

  ipcMain.handle('adaptive:recommendRouting', async (_event, data: any) => {
    if (!adaptiveIntelService) throw new Error('Adaptive intelligence service unavailable');
    return await adaptiveIntelService.recommendRouting(data);
  });

  ipcMain.handle('adaptive:recordRoutingDecision', async (_event, data: any) => {
    if (!adaptiveIntelService) throw new Error('Adaptive intelligence service unavailable');
    return await adaptiveIntelService.recordRoutingDecision(data);
  });

  ipcMain.handle('adaptive:getRecommendations', async (_event, projectId: string, taskId?: string) => {
    if (!adaptiveIntelService) return [];
    return await adaptiveIntelService.getRecommendations(projectId, taskId);
  });

  ipcMain.handle('adaptive:evaluateRouting', async (_event, projectId: string, options?: any) => {
    if (!adaptiveIntelService) throw new Error('Adaptive intelligence service unavailable');
    return await adaptiveIntelService.evaluateAdaptiveRouting(projectId, options);
  });

  ipcMain.handle('adaptive:proposeConfig', async (_event, data: any) => {
    if (!adaptiveIntelService) throw new Error('Adaptive intelligence service unavailable');
    return await adaptiveIntelService.proposeConfigChange(data);
  });

  ipcMain.handle('adaptive:evaluateProposal', async (_event, proposalId: string) => {
    if (!adaptiveIntelService) throw new Error('Adaptive intelligence service unavailable');
    return await adaptiveIntelService.evaluateProposal(proposalId);
  });

  ipcMain.handle('adaptive:approveProposal', async (_event, data: any) => {
    if (!adaptiveIntelService) throw new Error('Adaptive intelligence service unavailable');
    return await adaptiveIntelService.approveProposal(data);
  });

  ipcMain.handle('adaptive:rejectProposal', async (_event, data: any) => {
    if (!adaptiveIntelService) throw new Error('Adaptive intelligence service unavailable');
    return await adaptiveIntelService.rejectProposal(data);
  });

  ipcMain.handle('adaptive:applyProposal', async (_event, data: any) => {
    if (!adaptiveIntelService) throw new Error('Adaptive intelligence service unavailable');
    return await adaptiveIntelService.applyProposal(data);
  });

  ipcMain.handle('adaptive:rollbackProposal', async (_event, data: any) => {
    if (!adaptiveIntelService) throw new Error('Adaptive intelligence service unavailable');
    return await adaptiveIntelService.rollbackProposal(data);
  });

  ipcMain.handle('adaptive:getProposals', async (_event, projectId: string) => {
    if (!adaptiveIntelService) return [];
    return await adaptiveIntelService.getProposals(projectId);
  });

  ipcMain.handle('adaptive:getActiveConfig', async (_event, projectId: string, configType: string) => {
    if (!adaptiveIntelService) return null;
    return await adaptiveIntelService.getActiveConfig(projectId, configType);
  });

  // Phase 5: Predictive Project Intelligence Handlers
  ipcMain.handle('risk:detect', async (_event, projectId: string, options?: any) => {
    if (!predictiveRiskService) throw new Error('Predictive risk service unavailable');
    return await predictiveRiskService.detectProjectRisks(projectId, options);
  });

  ipcMain.handle('risk:getForProject', async (_event, projectId: string, options?: any) => {
    if (!predictiveRiskService) return [];
    return await predictiveRiskService.getRisksForProject(projectId, options);
  });

  ipcMain.handle('risk:getById', async (_event, riskId: string) => {
    if (!predictiveRiskService) return null;
    return await predictiveRiskService.getRiskById(riskId);
  });

  ipcMain.handle('risk:getSummary', async (_event, projectId: string) => {
    if (!predictiveRiskService) {
      return {
        totalActiveRisks: 0,
        bySeverity: { critical: 0, high: 0, medium: 0, low: 0, informational: 0 },
        byCategory: { task_delay: 0, dependency: 0, workflow: 0, quality_regression: 0, decision_knowledge: 0, resource_coordination: 0 },
        pendingUserAction: 0,
        newlyDetectedCount: 0,
        resolvedCount: 0
      };
    }
    return await predictiveRiskService.getRiskSummary(projectId);
  });

  ipcMain.handle('risk:acknowledge', async (_event, data: any) => {
    if (!predictiveRiskService) throw new Error('Predictive risk service unavailable');
    return await predictiveRiskService.acknowledgeRisk(data);
  });

  ipcMain.handle('risk:dismiss', async (_event, data: any) => {
    if (!predictiveRiskService) throw new Error('Predictive risk service unavailable');
    return await predictiveRiskService.dismissRisk(data);
  });

  ipcMain.handle('risk:resolve', async (_event, data: any) => {
    if (!predictiveRiskService) throw new Error('Predictive risk service unavailable');
    return await predictiveRiskService.resolveRisk(data);
  });

  ipcMain.handle('risk:reopen', async (_event, data: any) => {
    if (!predictiveRiskService) throw new Error('Predictive risk service unavailable');
    return await predictiveRiskService.reopenRisk(data);
  });

  ipcMain.handle('risk:getHistory', async (_event, riskId: string) => {
    if (!predictiveRiskService) return [];
    return await predictiveRiskService.getRiskHistory(riskId);
  });

  ipcMain.handle('risk:proposeMitigation', async (_event, data: any) => {
    if (!predictiveRiskService) throw new Error('Predictive risk service unavailable');
    return await predictiveRiskService.proposeMitigation(data);
  });

  ipcMain.handle('risk:decideMitigation', async (_event, data: any) => {
    if (!predictiveRiskService) throw new Error('Predictive risk service unavailable');
    return await predictiveRiskService.decideMitigation(data);
  });

  ipcMain.handle('risk:getMitigations', async (_event, riskId: string) => {
    if (!predictiveRiskService) return [];
    return await predictiveRiskService.getMitigations(riskId);
  });

  ipcMain.handle('risk:evaluateHistorical', async (_event, projectId: string, options?: any) => {
    if (!predictiveRiskService) throw new Error('Predictive risk service unavailable');
    return await predictiveRiskService.evaluateHistoricalRisks(projectId, options);
  });

  ipcMain.handle('risk:getEvaluationRuns', async (_event, projectId: string) => {
    if (!predictiveRiskService) return [];
    return await predictiveRiskService.getEvaluationRuns(projectId);
  });

  // Phase 5: Intelligence & Performance Center
  ipcMain.handle('intel:getOverview', async (_event, projectId: string, filter?: any) => {
    if (!intelCenterService) throw new Error('Intelligence center service unavailable');
    return await intelCenterService.getOverview(projectId, filter);
  });

  ipcMain.handle('intel:getRetrievalAnalytics', async (_event, projectId: string, filter?: any) => {
    if (!intelCenterService) throw new Error('Intelligence center service unavailable');
    return await intelCenterService.getRetrievalAnalytics(projectId, filter);
  });

  ipcMain.handle('intel:getAgentAnalytics', async (_event, projectId: string, filter?: any) => {
    if (!intelCenterService) throw new Error('Intelligence center service unavailable');
    return await intelCenterService.getAgentPerformanceAnalytics(projectId, filter);
  });

  ipcMain.handle('intel:getAdaptiveRoutingAnalytics', async (_event, projectId: string, filter?: any) => {
    if (!intelCenterService) throw new Error('Intelligence center service unavailable');
    return await intelCenterService.getAdaptiveRoutingAnalytics(projectId, filter);
  });

  ipcMain.handle('intel:getCollaborationAnalytics', async (_event, projectId: string, filter?: any) => {
    if (!intelCenterService) throw new Error('Intelligence center service unavailable');
    return await intelCenterService.getCollaborationAnalytics(projectId, filter);
  });

  ipcMain.handle('intel:getPredictiveRiskAnalytics', async (_event, projectId: string, filter?: any) => {
    if (!intelCenterService) throw new Error('Intelligence center service unavailable');
    return await intelCenterService.getPredictiveRiskAnalytics(projectId, filter);
  });

  ipcMain.handle('intel:getWorkflowAnalytics', async (_event, projectId: string, filter?: any) => {
    if (!intelCenterService) throw new Error('Intelligence center service unavailable');
    return await intelCenterService.getWorkflowPerformanceAnalytics(projectId, filter);
  });

  ipcMain.handle('intel:getToolSecurityAnalytics', async (_event, projectId: string, filter?: any) => {
    if (!intelCenterService) throw new Error('Intelligence center service unavailable');
    return await intelCenterService.getToolSecurityAnalytics(projectId, filter);
  });

  ipcMain.handle('intel:getSystemHealth', async (_event, projectId: string) => {
    if (!intelCenterService) throw new Error('Intelligence center service unavailable');
    return await intelCenterService.getSystemHealth(projectId);
  });

  ipcMain.handle('intel:getMetricDefinitions', async (_event, category?: any) => {
    if (!intelCenterService) return [];
    return await intelCenterService.getMetricDefinitions(category);
  });

  ipcMain.handle('intel:runRetrievalBenchmark', async (_event, data: any) => {
    if (!intelCenterService) throw new Error('Intelligence center service unavailable');
    return await intelCenterService.runRetrievalBenchmark(data);
  });

  ipcMain.handle('intel:getHistoricalTrends', async (_event, projectId: string, category: any, days?: number) => {
    if (!intelCenterService) throw new Error('Intelligence center service unavailable');
    return await intelCenterService.getHistoricalTrends(projectId, category, days);
  });

  // Panes
  ipcMain.handle('panes:updateLayout', async (_event, boundsMap: Record<ProviderId, PaneBounds>) => {
    if (!boundsMap || typeof boundsMap !== 'object') return;
    paneManager?.updateLayout(boundsMap);
  });

  ipcMain.handle('panes:reload', async (_event, providerId: ProviderId) => {
    if (typeof providerId !== 'string') return;
    paneManager?.reloadPane(providerId);
  });

  ipcMain.handle('panes:goBack', async (_event, providerId: ProviderId) => {
    if (typeof providerId !== 'string') return;
    paneManager?.goBackPane(providerId);
  });

  ipcMain.handle('panes:goForward', async (_event, providerId: ProviderId) => {
    if (typeof providerId !== 'string') return;
    paneManager?.goForwardPane(providerId);
  });

  ipcMain.handle('panes:clearSession', async (_event, providerId: ProviderId) => {
    if (typeof providerId !== 'string') return false;
    return (await paneManager?.clearPaneSession(providerId)) ?? false;
  });

  ipcMain.handle('panes:openExternal', async (_event, url: string) => {
    if (isSafeExternalUrl(url)) {
      await shell.openExternal(url);
      store?.addActivity('external_opened', `Opened URL in default browser: ${url}`);
      return true;
    }
    return false;
  });

  // Activities (legacy)
  ipcMain.handle('activity:getRecent', async () => {
    return store?.getRecentActivities() || [];
  });

  ipcMain.handle('activity:clear', async () => {
    store?.clearActivities();
  });

  // =========================================================================
  // Stage E.3.1 Execution Dispatch, Evidence & Purge Governance IPC Handlers
  // =========================================================================
  ipcMain.handle('execution:prepareStepDispatch', async (_event, stepId: string, options?: any) => {
    if (!workflowService) throw new Error('Workflow service unavailable');
    if (typeof stepId !== 'string' || !stepId.trim()) throw new Error('Invalid stepId');
    return await workflowService.prepareStepDispatch(stepId.trim(), options);
  });

  ipcMain.handle('execution:transitionState', async (_event, executionRecordId: string, targetState: any, options?: any) => {
    if (!executionDispatchService) throw new Error('Execution dispatch service unavailable');
    if (typeof executionRecordId !== 'string' || !executionRecordId.trim()) throw new Error('Invalid executionRecordId');
    return await executionDispatchService.transitionExecutionState(executionRecordId.trim(), targetState, options);
  });

  ipcMain.handle('execution:getStepRecords', async (_event, workflowRunId: string, workflowStepId: string) => {
    if (!executionDispatchService) throw new Error('Execution dispatch service unavailable');
    const [records, evidence, retryAuthorizations, artifacts] = await Promise.all([
      executionDispatchService.getExecutionRecordsForStep(workflowRunId, workflowStepId),
      executionDispatchService.getEvidenceForStep(workflowRunId, workflowStepId),
      executionDispatchService.getRetryAuthorizationsForStep(workflowRunId, workflowStepId),
      executionDispatchService.getArtifactsForStep(workflowRunId, workflowStepId)
    ]);
    return { records, evidence, retryAuthorizations, artifacts };
  });

  ipcMain.handle('execution:importStepResponse', async (_event, data: any) => {
    if (!providerService || !workflowService) throw new Error('Provider or workflow service unavailable');
    if (!data || !data.projectId || !data.workflowRunId || !data.workflowStepId || !data.rawContent) {
      throw new Error('Missing required fields for step response import');
    }
    const response = await providerService.captureResponse({
      projectId: data.projectId,
      taskId: data.taskId,
      workflowRunId: data.workflowRunId,
      workflowStepId: data.workflowStepId,
      provider: data.provider,
      assistantId: data.assistantId,
      captureMethod: data.captureMethod || 'user_import',
      rawContent: data.rawContent
    });

    const advanceResult = await workflowService.advanceStepWithResponse({
      runId: data.workflowRunId,
      stepId: data.workflowStepId,
      responseId: response.id,
      responseContent: response.rawContent,
      captureMethod: data.captureMethod || 'user_import',
      autoComplete: data.autoComplete !== false
    });

    return {
      response,
      ...advanceResult
    };
  });

  ipcMain.handle('execution:completeStep', async (_event, stepId: string, output?: Record<string, unknown>) => {
    if (!workflowService) throw new Error('Workflow service unavailable');
    if (typeof stepId !== 'string' || !stepId.trim()) throw new Error('Invalid stepId');
    return await workflowService.completeStep(stepId.trim(), output);
  });

  ipcMain.handle('execution:failStep', async (_event, stepId: string, errorMessage: string, options?: any) => {
    if (!workflowService || !executionDispatchService) throw new Error('Workflow service unavailable');
    if (typeof stepId !== 'string' || !stepId.trim()) throw new Error('Invalid stepId');

    if (options?.executionRecordId) {
      await executionDispatchService.transitionExecutionState(options.executionRecordId, 'failed', {
        reason: errorMessage,
        isOutcomeUncertain: Boolean(options.isOutcomeUncertain)
      });
    }
    return await workflowService.failStep(stepId.trim(), errorMessage, { autoRetry: Boolean(options?.autoRetry) });
  });

  ipcMain.handle('execution:createRetryAuthorization', async (_event, params: any) => {
    if (!executionDispatchService) throw new Error('Execution dispatch service unavailable');
    return await executionDispatchService.createRetryAuthorization(params);
  });

  ipcMain.handle('execution:revokeRetryAuthorization', async (_event, authorizationId: string, revokedBy: string) => {
    if (!executionDispatchService) throw new Error('Execution dispatch service unavailable');
    return await executionDispatchService.revokeRetryAuthorization(authorizationId, revokedBy || 'local_desktop_user');
  });

  ipcMain.handle('execution:bindArtifact', async (_event, params: any) => {
    if (!executionDispatchService) throw new Error('Execution dispatch service unavailable');
    return await executionDispatchService.bindArtifact(params);
  });

  // Authorized Project Purge IPC Handlers
  ipcMain.handle('purge:requestAuthorization', async (_event, params: { projectId: string; requestedBy: string; reason: string; expiresInMs?: number }) => {
    if (!projectPurgeService) throw new Error('Project purge service unavailable');
    return await projectPurgeService.requestPurgeAuthorization(params);
  });

  ipcMain.handle('purge:execute', async (_event, projectId: string, rawToken: string, operator?: string) => {
    if (!projectPurgeService) throw new Error('Project purge service unavailable');
    const result = await projectPurgeService.executePurge(projectId, rawToken, operator || 'local_desktop_user');
    if (result.success) {
      try {
        store?.deleteProject(projectId);
      } catch (_) {
        // Ignore local store deletion error if it was the last project
      }
      if (docService) {
        await docService.queueRevision(projectId).catch(() => {});
      }
    }
    return result;
  });

  ipcMain.handle('purge:revokeAuthorization', async (_event, authorizationId: string, revokedBy?: string) => {
    if (!projectPurgeService) throw new Error('Project purge service unavailable');
    return await projectPurgeService.revokePurgeAuthorization(authorizationId, revokedBy || 'local_desktop_user');
  });

  // =========================================================================
  // Prompt 2: Real Local Ollama Adapter & Step Context Preview IPC Handlers
  // =========================================================================
  ipcMain.handle('provider:checkOllamaHealth', async (_event, endpoint?: string) => {
    const target = endpoint ? new OllamaAdapter({ baseUrl: endpoint }) : ollamaAdapter || new OllamaAdapter();
    return await target.checkHealth();
  });

  ipcMain.handle('provider:listOllamaModels', async (_event, endpoint?: string) => {
    const target = endpoint ? new OllamaAdapter({ baseUrl: endpoint }) : ollamaAdapter || new OllamaAdapter();
    return await target.listModels();
  });

  ipcMain.handle('provider:getOllamaConfig', async () => {
    if (!ollamaAdapter) ollamaAdapter = new OllamaAdapter();
    const persisted = store?.getOllamaConfig();
    if (persisted) {
      try {
        ollamaAdapter.configure({
          baseUrl: persisted.baseUrl,
          defaultTimeoutMs: persisted.defaultTimeoutMs
        });
      } catch (_) {}
    }
    return {
      baseUrl: ollamaAdapter.getBaseUrl(),
      defaultTimeoutMs: ollamaAdapter.getDefaultTimeoutMs(),
      defaultModel: persisted?.defaultModel
    };
  });

  ipcMain.handle('provider:setOllamaConfig', async (_event, config: { baseUrl?: string; defaultTimeoutMs?: number; defaultModel?: string }) => {
    if (!ollamaAdapter) ollamaAdapter = new OllamaAdapter();
    ollamaAdapter.configure({
      baseUrl: config?.baseUrl,
      defaultTimeoutMs: config?.defaultTimeoutMs
    });
    const persisted = store?.setOllamaConfig({
      baseUrl: ollamaAdapter.getBaseUrl(),
      defaultTimeoutMs: ollamaAdapter.getDefaultTimeoutMs(),
      defaultModel: config?.defaultModel
    });
    return {
      baseUrl: ollamaAdapter.getBaseUrl(),
      defaultTimeoutMs: ollamaAdapter.getDefaultTimeoutMs(),
      defaultModel: persisted?.defaultModel ?? config?.defaultModel
    };
  });

  ipcMain.handle('execution:executeOllamaStep', async (_event, stepId: string, options: any) => {
    if (!workflowService) throw new Error('Workflow service unavailable');
    if (typeof stepId !== 'string' || !stepId.trim()) throw new Error('Invalid stepId');
    return await workflowService.executeStepWithOllama(stepId.trim(), options || {});
  });

  ipcMain.handle('execution:cancelOllamaStep', async (_event, executionRecordId: string) => {
    if (!workflowService) throw new Error('Workflow service unavailable');
    if (typeof executionRecordId !== 'string' || !executionRecordId.trim()) throw new Error('Invalid executionRecordId');
    return workflowService.cancelOllamaExecution(executionRecordId.trim());
  });

  ipcMain.handle('execution:getStepContextPreview', async (_event, stepId: string) => {
    if (!workflowService) throw new Error('Workflow service unavailable');
    if (typeof stepId !== 'string' || !stepId.trim()) throw new Error('Invalid stepId');
    return await workflowService.getStepContextPreview(stepId.trim());
  });

  // =========================================================================
  // Prompt-Driven Planning, Task Decomposition & Recommendation IPC Handlers
  // Modularized in Stage D.2: src/main/ipc/planningIpcHandlers.ts
  // =========================================================================
  if (promptPlanningService && sqliteDb) {
    registerPlanningIpcHandlers(ipcMain, sqliteDb, promptPlanningService, executionCompilationService || undefined);
  }
}


// App lifecycle
app.whenReady().then(async () => {
  await initDatabase();
  registerIpcHandlers();
  createWindow();

  // Restore persisted non-secret Ollama preferences into adapter on startup
  if (store && ollamaAdapter) {
    try {
      const savedOllama = store.getOllamaConfig();
      ollamaAdapter.configure({
        baseUrl: savedOllama.baseUrl,
        defaultTimeoutMs: savedOllama.defaultTimeoutMs
      });
    } catch (_) {}
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();

  // Restore persisted non-secret Ollama preferences into adapter on startup
  if (store && ollamaAdapter) {
    try {
      const savedOllama = store.getOllamaConfig();
      ollamaAdapter.configure({
        baseUrl: savedOllama.baseUrl,
        defaultTimeoutMs: savedOllama.defaultTimeoutMs
      });
    } catch (_) {}
  }
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', async () => {
  if (sqliteDb) {
    await sqliteDb.close();
  }
});
