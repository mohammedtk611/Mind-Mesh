import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { AppStore } from '../src/main/store';

describe('AppStore - Project & Activity Persistence', () => {
  let tempDir: string;
  let testFilePath: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mindmesh-test-'));
    testFilePath = path.join(tempDir, 'test_storage.json');
  });

  afterEach(() => {
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // ignore cleanup errors
    }
  });

  it('initializes with default project "My First Project"', () => {
    const store = new AppStore(testFilePath);
    const projects = store.getProjects();

    expect(projects).toHaveLength(1);
    expect(projects[0].name).toBe('My First Project');
    expect(projects[0].selectedProviders).toEqual([]);
    expect(store.getActiveProjectId()).toBe(projects[0].id);
  });

  it('creates and persists a new project', () => {
    const store = new AppStore(testFilePath);
    const newProj = store.createProject('Quantum Research');

    expect(newProj.name).toBe('Quantum Research');
    expect(store.getActiveProjectId()).toBe(newProj.id);

    // Verify persisted on disk
    const store2 = new AppStore(testFilePath);
    const projects = store2.getProjects();
    expect(projects.map((p) => p.name)).toContain('Quantum Research');
  });

  it('renames an existing project', () => {
    const store = new AppStore(testFilePath);
    const defaultProj = store.getProjects()[0];

    const renamed = store.renameProject(defaultProj.id, 'Renamed Master Project');
    expect(renamed.name).toBe('Renamed Master Project');

    const storeReloaded = new AppStore(testFilePath);
    expect(storeReloaded.getProjects()[0].name).toBe('Renamed Master Project');
  });

  it('deletes a project when more than one exists', () => {
    const store = new AppStore(testFilePath);
    const p2 = store.createProject('Project to Delete');

    expect(store.getProjects()).toHaveLength(2);
    const deleted = store.deleteProject(p2.id);

    expect(deleted).toBe(true);
    expect(store.getProjects()).toHaveLength(1);
    expect(store.getProjects()[0].name).toBe('My First Project');
  });

  it('prevents deleting the only remaining project', () => {
    const store = new AppStore(testFilePath);
    const onlyProj = store.getProjects()[0];

    expect(() => store.deleteProject(onlyProj.id)).toThrowError(
      /Cannot delete the only existing project/
    );
  });

  it('switches active project and logs activity', () => {
    const store = new AppStore(testFilePath);
    const initialId = store.getActiveProjectId();
    const p2 = store.createProject('Secondary Workspace');

    store.setActiveProject(initialId);
    expect(store.getActiveProjectId()).toBe(initialId);

    const activities = store.getRecentActivities();
    expect(activities.some((a) => a.type === 'project_selected')).toBe(true);
  });

  it('updates project settings for providers and layout', () => {
    const store = new AppStore(testFilePath);
    const defaultProj = store.getProjects()[0];

    const updated = store.updateProjectSettings(defaultProj.id, {
      selectedProviders: ['chatgpt', 'claude', 'gemini'],
      paneLayout: 'split-3'
    });

    expect(updated.selectedProviders).toEqual(['chatgpt', 'claude', 'gemini']);
    expect(updated.paneLayout).toBe('split-3');
  });

  it('recovers gracefully from corrupted storage file', () => {
    fs.writeFileSync(testFilePath, '{ invalid json corrupted content }', 'utf-8');

    const store = new AppStore(testFilePath);
    const projects = store.getProjects();

    expect(projects).toHaveLength(1);
    expect(projects[0].name).toBe('My First Project');
  });
});
