import { app } from 'electron';
import fs from 'fs';
import path from 'path';
import { Project, ActivityEvent, ActivityEventType } from '../shared/types';
import { DEFAULT_PROJECT, DEFAULT_PROJECT_ID } from '../shared/constants';

interface StorageSchema {
  version: number;
  activeProjectId: string;
  projects: Project[];
  activities: ActivityEvent[];
  ollamaConfig?: {
    baseUrl: string;
    defaultTimeoutMs: number;
    defaultModel?: string;
  };
}

export class AppStore {
  private filePath: string;
  private data: StorageSchema;

  constructor(customPath?: string) {
    if (customPath) {
      this.filePath = customPath;
    } else {
      const userDataDir = app.getPath('userData');
      this.filePath = path.join(userDataDir, 'mindmesh_storage_v1.json');
    }

    this.data = this.loadData();
  }

  private loadData(): StorageSchema {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw) as StorageSchema;

        // Basic schema validation
        if (Array.isArray(parsed.projects) && parsed.projects.length > 0) {
          return {
            version: parsed.version || 1,
            activeProjectId: parsed.activeProjectId || parsed.projects[0].id,
            projects: parsed.projects,
            activities: Array.isArray(parsed.activities) ? parsed.activities.slice(0, 100) : [],
            ollamaConfig: parsed.ollamaConfig
          };
        }
      }
    } catch (err) {
      console.error('[Store] Failed to parse existing data file. Creating backup.', err);
      try {
        const backupPath = `${this.filePath}.backup-${Date.now()}`;
        if (fs.existsSync(this.filePath)) {
          fs.renameSync(this.filePath, backupPath);
        }
      } catch (backupErr) {
        console.error('[Store] Failed to rename corrupt data file:', backupErr);
      }
    }

    // Default initialization
    const defaultData: StorageSchema = {
      version: 1,
      activeProjectId: DEFAULT_PROJECT_ID,
      projects: [{ ...DEFAULT_PROJECT }],
      activities: [
        {
          id: `act-${Date.now()}`,
          timestamp: Date.now(),
          type: 'project_created',
          message: `Default workspace initialized with project "${DEFAULT_PROJECT.name}".`
        }
      ]
    };

    this.saveData(defaultData);
    return defaultData;
  }

  private saveData(data: StorageSchema): void {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tempPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), 'utf-8');
      fs.renameSync(tempPath, this.filePath);
    } catch (err) {
      console.error('[Store] Error persisting data to disk:', err);
    }
  }

  public getProjects(): Project[] {
    return [...this.data.projects];
  }

  public getActiveProjectId(): string {
    return this.data.activeProjectId;
  }

  public createProject(name: string): Project {
    const trimmed = (name || '').trim();
    const finalName = trimmed.length > 0 ? trimmed : 'Untitled Project';
    const now = Date.now();
    const newProject: Project = {
      id: `proj-${now}-${Math.random().toString(36).substring(2, 7)}`,
      name: finalName,
      createdAt: now,
      updatedAt: now,
      selectedProviders: [],
      paneLayout: 'single'
    };

    this.data.projects.push(newProject);
    this.data.activeProjectId = newProject.id;
    this.addActivity('project_created', `Created project "${newProject.name}"`);
    this.saveData(this.data);
    return newProject;
  }

  public renameProject(id: string, name: string): Project {
    const project = this.data.projects.find((p) => p.id === id);
    if (!project) {
      throw new Error(`Project not found with id: ${id}`);
    }

    const trimmed = (name || '').trim();
    project.name = trimmed.length > 0 ? trimmed : 'Untitled Project';
    project.updatedAt = Date.now();

    this.addActivity('project_renamed', `Renamed project to "${project.name}"`);
    this.saveData(this.data);
    return project;
  }

  public deleteProject(id: string): boolean {
    const initialLen = this.data.projects.length;
    const targetProject = this.data.projects.find((p) => p.id === id);
    if (!targetProject) return false;

    // Do not delete if only one project remains
    if (this.data.projects.length <= 1) {
      throw new Error('Cannot delete the only existing project. Please create another project first.');
    }

    this.data.projects = this.data.projects.filter((p) => p.id !== id);

    if (this.data.activeProjectId === id) {
      this.data.activeProjectId = this.data.projects[0].id;
      this.addActivity('project_selected', `Active project changed to "${this.data.projects[0].name}"`);
    }

    this.addActivity('project_deleted', `Deleted project "${targetProject.name}"`);
    this.saveData(this.data);
    return this.data.projects.length < initialLen;
  }

  public setActiveProject(id: string): boolean {
    const exists = this.data.projects.some((p) => p.id === id);
    if (!exists) return false;

    this.data.activeProjectId = id;
    const project = this.data.projects.find((p) => p.id === id);
    this.addActivity('project_selected', `Switched to project "${project?.name}"`);
    this.saveData(this.data);
    return true;
  }

  public updateProjectSettings(
    id: string,
    updates: Partial<Pick<Project, 'selectedProviders' | 'paneLayout'>>
  ): Project {
    const project = this.data.projects.find((p) => p.id === id);
    if (!project) {
      throw new Error(`Project not found with id: ${id}`);
    }

    if (updates.selectedProviders !== undefined) {
      project.selectedProviders = updates.selectedProviders;
    }
    if (updates.paneLayout !== undefined) {
      project.paneLayout = updates.paneLayout;
    }
    project.updatedAt = Date.now();

    this.saveData(this.data);
    return project;
  }

  public addActivity(type: ActivityEventType, message: string, details?: Record<string, unknown>): ActivityEvent {
    const event: ActivityEvent = {
      id: `act-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: Date.now(),
      type,
      message,
      details
    };

    this.data.activities.unshift(event);
    if (this.data.activities.length > 100) {
      this.data.activities = this.data.activities.slice(0, 100);
    }
    this.saveData(this.data);
    return event;
  }

  public getRecentActivities(): ActivityEvent[] {
    return [...this.data.activities];
  }

  public clearActivities(): void {
    this.data.activities = [];
    this.saveData(this.data);
  }

  public getOllamaConfig(): { baseUrl: string; defaultTimeoutMs: number; defaultModel?: string } {
    return {
      baseUrl: this.data.ollamaConfig?.baseUrl || 'http://localhost:11434',
      defaultTimeoutMs: this.data.ollamaConfig?.defaultTimeoutMs || 60_000,
      defaultModel: this.data.ollamaConfig?.defaultModel
    };
  }

  public setOllamaConfig(config: { baseUrl?: string; defaultTimeoutMs?: number; defaultModel?: string }): {
    baseUrl: string;
    defaultTimeoutMs: number;
    defaultModel?: string;
  } {
    const current = this.getOllamaConfig();
    const next = {
      baseUrl: config.baseUrl !== undefined ? config.baseUrl : current.baseUrl,
      defaultTimeoutMs: config.defaultTimeoutMs !== undefined ? config.defaultTimeoutMs : current.defaultTimeoutMs,
      defaultModel: config.defaultModel !== undefined ? config.defaultModel : current.defaultModel
    };
    this.data.ollamaConfig = next;
    this.saveData(this.data);
    return next;
  }
}
