import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import http from 'http';
import { AddressInfo } from 'net';
import { SqliteDatabase } from '../src/main/db/sqliteConnection';
import { SqliteMigrator } from '../src/main/db/sqliteMigrator';
import { OllamaAdapter } from '../src/main/adapters/ollamaAdapter';
import { ProviderAdapterError, ProviderAdapterRegistry } from '../src/main/adapters/providerAdapter';
import { PROVIDER_CAPABILITIES, ProviderInteractionService } from '../src/main/services/providerInteractionService';
import { EventService } from '../src/main/services/eventService';
import { ProjectService } from '../src/main/services/projectService';
import { FactService } from '../src/main/services/factService';
import { ContextService } from '../src/main/services/contextService';
import { RetrievalService } from '../src/main/services/retrievalService';
import { ExecutionDispatchService } from '../src/main/services/executionDispatchService';
import { WorkflowService } from '../src/main/services/workflowService';

/**
 * Controlled local loopback HTTP test server implementing Ollama's documented REST API
 * (/api/tags, /api/version, /api/generate) over real sockets.
 * NOTE: This verifies HTTP protocol, timeout, error, lifecycle, and persistence behavior
 * without claiming live verification against an installed external Ollama daemon.
 */
async function startTestOllamaServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk.toString('utf8');
    });
    req.on('end', () => handler(req, res, body));
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => server.close(err => (err ? reject(err) : resolve())))
  };
}

describe('Prompt 2 — Ollama Adapter, Provider Capabilities & Lifecycle Integration', () => {
  let db: SqliteDatabase;
  let eventService: EventService;
  let projectService: ProjectService;
  let factService: FactService;
  let contextService: ContextService;
  let retrievalService: RetrievalService;
  let dispatchService: ExecutionDispatchService;
  let providerService: ProviderInteractionService;

  beforeEach(async () => {
    await SqliteDatabase.resetInstance();
    db = SqliteDatabase.getInstance(':memory:');
    await db.initialize();
    const migrator = new SqliteMigrator(db);
    await migrator.migrateUp();

    eventService = new EventService(db);
    projectService = new ProjectService(db, eventService);
    factService = new FactService(db, eventService);
    contextService = new ContextService(db, eventService);
    retrievalService = new RetrievalService(db);
    dispatchService = new ExecutionDispatchService(db);
    providerService = new ProviderInteractionService(db, eventService);
  });

  afterEach(async () => {
    await SqliteDatabase.resetInstance();
  });

  it('reports truthful PROVIDER_CAPABILITIES (only Ollama supports direct local HTTP & model discovery)', () => {
    const ollama = PROVIDER_CAPABILITIES.find(c => c.providerId === 'ollama')!;
    expect(ollama.canAutoSubmit).toBe(true);
    expect(ollama.canAutoCapture).toBe(true);
    expect(ollama.canDiscoverModels).toBe(true);

    for (const cap of PROVIDER_CAPABILITIES.filter(c => c.providerId !== 'ollama')) {
      expect(cap.canAutoSubmit).toBe(false);
      expect(cap.canAutoCapture).toBe(false);
      expect(cap.canDiscoverModels).toBe(false);
    }
  });

  it('reports truthful health error when Ollama server is unreachable', async () => {
    const server = await startTestOllamaServer((_req, res) => res.end());
    const deadUrl = server.url;
    await server.close(); // Guarantee port is closed and unreachable

    const adapter = new OllamaAdapter({ baseUrl: deadUrl });
    const health = await adapter.checkHealth(1500);
    expect(health.available).toBe(false);
    expect(health.error).toMatch(/not reachable|Timed out/i);
  });

  it('discovers installed models and executes full workflow step with application_executed provenance', async () => {
    let capturedBody: any = null;
    const server = await startTestOllamaServer((req, res, body) => {
      if (req.url === '/api/tags') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          models: [
            { name: 'llama3.2:latest', size: 2048, details: { family: 'llama', parameter_size: '3B' } },
            { name: 'qwen2.5-coder:7b', size: 4096, details: { family: 'qwen2', parameter_size: '7B' } }
          ]
        }));
        return;
      }
      if (req.url === '/api/version') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ version: '0.6.2' }));
        return;
      }
      if (req.url === '/api/generate' && req.method === 'POST') {
        capturedBody = JSON.parse(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          model: capturedBody.model,
          response: '## Summary\nLocal Ollama analysis complete.\n\n## Proposed Result\nUse SQLite WAL mode for local reliability.',
          done: true,
          done_reason: 'stop',
          total_duration: 120000000,
          eval_count: 24
        }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const adapter = new OllamaAdapter({ baseUrl: server.url });
      const health = await adapter.checkHealth();
      expect(health.available).toBe(true);
      expect(health.version).toBe('0.6.2');
      expect(health.modelCount).toBe(2);

      const models = await adapter.listModels();
      expect(models.map(m => m.name)).toEqual(['llama3.2:latest', 'qwen2.5-coder:7b']);

      const registry = new ProviderAdapterRegistry();
      registry.register(adapter);
      const workflowService = new WorkflowService(
        db,
        eventService,
        undefined,
        retrievalService,
        contextService,
        dispatchService,
        providerService,
        registry
      );

      const project = await projectService.createProject({
        id: 'proj-ollama-e2e',
        name: 'Local Ollama Project',
        goal: 'Execute real local workflow step',
        selectedProviders: ['ollama']
      });
      await factService.createFact({
        projectId: project.id,
        factType: 'constraint',
        content: 'Keep all inference local with zero cloud calls.',
        sourceType: 'user'
      });

      const run = await workflowService.createWorkflowRun({
        projectId: project.id,
        templateType: 'single_assistant',
        name: 'Ollama Run',
        assistantAssignments: { Executor: 'ollama' }
      });
      await workflowService.startWorkflowRun(run.id);
      const details = await workflowService.getWorkflowRunDetails(run.id);
      const step = details!.steps[0];

      // Context preview exposes approved constraints with strict project isolation
      const preview = await workflowService.getStepContextPreview(step.id);
      expect(preview.projectId).toBe(project.id);
      expect(preview.includedItems.some(i => i.snippet.includes('zero cloud calls'))).toBe(true);

      // Execute step through local HTTP adapter
      const result = await workflowService.executeStepWithOllama(step.id, {
        modelId: 'qwen2.5-coder:7b',
        operator: 'local_desktop_user'
      });

      expect(capturedBody.model).toBe('qwen2.5-coder:7b');
      expect(capturedBody.stream).toBe(false);
      expect(capturedBody.prompt).toContain('zero cloud calls');
      expect(result.response.captureMethod).toBe('automated_api');
      expect(result.response.provider).toBe('ollama');
      expect(result.evidenceRecord.evidenceTier).toBe('application_executed');
      expect(result.evidenceRecord.validationPassed).toBe(true);
      expect(result.executionRecord.executionState).toBe('completed');
      expect(result.step.status).toBe('completed');
      expect(result.run.status).toBe('completed');
    } finally {
      await server.close();
    }
  });

  it('handles HTTP 404 model missing as definite failure with no silent fallback', async () => {
    const server = await startTestOllamaServer((req, res) => {
      if (req.url === '/api/generate') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: "model 'missing:latest' not found" }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const adapter = new OllamaAdapter({ baseUrl: server.url });
      let caught: unknown;
      try {
        await adapter.execute({ modelId: 'missing:latest', prompt: 'Hello' });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ProviderAdapterError);
      const pErr = caught as ProviderAdapterError;
      expect(pErr.code).toBe('MODEL_NOT_FOUND');
      expect(pErr.isOutcomeUncertain).toBe(false);
    } finally {
      await server.close();
    }
  });

  it('marks post-dispatch timeout as uncertain and blocks unauthorized retry', async () => {
    const server = await startTestOllamaServer((req, res) => {
      if (req.url === '/api/generate') {
        // Intentionally hang past timeout without closing
        setTimeout(() => {
          if (!res.writableEnded) res.end();
        }, 5000);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const adapter = new OllamaAdapter({ baseUrl: server.url, defaultTimeoutMs: 1000 });
      const registry = new ProviderAdapterRegistry();
      registry.register(adapter);
      const workflowService = new WorkflowService(
        db,
        eventService,
        undefined,
        retrievalService,
        contextService,
        dispatchService,
        providerService,
        registry
      );

      const project = await projectService.createProject({
        id: 'proj-ollama-timeout',
        name: 'Timeout Safety Project',
        goal: 'Verify timeout uncertainty gating'
      });
      const run = await workflowService.createWorkflowRun({
        projectId: project.id,
        templateType: 'single_assistant',
        assistantAssignments: { Executor: 'ollama' }
      });
      await workflowService.startWorkflowRun(run.id);
      const step = (await workflowService.getWorkflowRunDetails(run.id))!.steps[0];

      await expect(
        workflowService.executeStepWithOllama(step.id, { modelId: 'llama3.2:latest', timeoutMs: 1000 })
      ).rejects.toThrow(/timed out|uncertain/i);

      const recs = await dispatchService.getExecutionRecordsForStep(run.id, step.id);
      expect(recs.length).toBe(1);
      expect(recs[0].isOutcomeUncertain).toBe(true);
      expect(recs[0].executionState).toBe('failed');

      // Unauthorized retry MUST be blocked!
      await expect(workflowService.retryStep(step.id)).rejects.toThrow(/UNCERTAIN_RETRY_BLOCKED/);
    } finally {
      await server.close();
    }
  });

  it('prevents duplicate concurrent execution clicks and refuses non-ollama step mismatch', async () => {
    const server = await startTestOllamaServer((req, res) => {
      if (req.url === '/api/generate') {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ model: 'llama3:8b', response: 'Done', done: true }));
        }, 250);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const adapter = new OllamaAdapter({ baseUrl: server.url });
      const registry = new ProviderAdapterRegistry();
      registry.register(adapter);
      const workflowService = new WorkflowService(
        db,
        eventService,
        undefined,
        retrievalService,
        contextService,
        dispatchService,
        providerService,
        registry
      );

      const project = await projectService.createProject({
        id: 'proj-ollama-dup',
        name: 'Dup Guard Project',
        goal: 'Prevent duplicate local dispatch'
      });

      // Cloud step mismatch rejected
      const cloudRun = await workflowService.createWorkflowRun({
        projectId: project.id,
        templateType: 'single_assistant',
        assistantAssignments: { Executor: 'chatgpt' }
      });
      await workflowService.startWorkflowRun(cloudRun.id);
      const cloudStep = (await workflowService.getWorkflowRunDetails(cloudRun.id))!.steps[0];
      await expect(
        workflowService.executeStepWithOllama(cloudStep.id, { modelId: 'llama3:8b' })
      ).rejects.toThrow(/not "ollama"/);

      // Duplicate concurrent Ollama execution blocked
      const ollamaRun = await workflowService.createWorkflowRun({
        projectId: project.id,
        templateType: 'single_assistant',
        assistantAssignments: { Executor: 'ollama' }
      });
      await workflowService.startWorkflowRun(ollamaRun.id);
      const ollamaStep = (await workflowService.getWorkflowRunDetails(ollamaRun.id))!.steps[0];

      const p1 = workflowService.executeStepWithOllama(ollamaStep.id, { modelId: 'llama3:8b' });
      const p2 = workflowService.executeStepWithOllama(ollamaStep.id, { modelId: 'llama3:8b' });

      await expect(p2).rejects.toThrow(/DUPLICATE_EXECUTION_BLOCKED/);
      const res1 = await p1;
      expect(res1.step.status).toBe('completed');

      const recs = await dispatchService.getExecutionRecordsForStep(ollamaRun.id, ollamaStep.id);
      expect(recs.length).toBe(1);
    } finally {
      await server.close();
    }
  });
});
