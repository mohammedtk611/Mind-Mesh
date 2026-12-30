import { SqliteDatabase } from '../db/sqliteConnection';
import {
  ProviderId,
  ProviderCapability,
  CaptureMethod,
  AssistantResponse,
  StructuredResponseOutput
} from '../../shared/types';
import { EventService } from './eventService';
import { DocumentationService } from './documentationService';

export const PROVIDER_CAPABILITIES: ProviderCapability[] = [
  {
    providerId: 'chatgpt',
    name: 'ChatGPT (OpenAI)',
    canOpenUrl: true,
    canAuthenticate: true,
    canPreparePrompt: true,
    canCopyPrompt: true,
    canManualImport: true,
    canAutoSubmit: false,
    canAutoCapture: false,
    canDiscoverModels: false,
    executionModeLabel: 'Manual Webview Handoff',
    externalFallback: true
  },
  {
    providerId: 'claude',
    name: 'Claude (Anthropic)',
    canOpenUrl: true,
    canAuthenticate: true,
    canPreparePrompt: true,
    canCopyPrompt: true,
    canManualImport: true,
    canAutoSubmit: false,
    canAutoCapture: false,
    canDiscoverModels: false,
    executionModeLabel: 'Manual Webview Handoff',
    externalFallback: true
  },
  {
    providerId: 'gemini',
    name: 'Gemini (Google)',
    canOpenUrl: true,
    canAuthenticate: true,
    canPreparePrompt: true,
    canCopyPrompt: true,
    canManualImport: true,
    canAutoSubmit: false,
    canAutoCapture: false,
    canDiscoverModels: false,
    executionModeLabel: 'Manual Webview Handoff',
    externalFallback: true
  },
  {
    providerId: 'perplexity',
    name: 'Perplexity AI',
    canOpenUrl: true,
    canAuthenticate: true,
    canPreparePrompt: true,
    canCopyPrompt: true,
    canManualImport: true,
    canAutoSubmit: false,
    canAutoCapture: false,
    canDiscoverModels: false,
    executionModeLabel: 'Manual Webview Handoff',
    externalFallback: true
  },
  {
    providerId: 'deepseek',
    name: 'DeepSeek',
    canOpenUrl: true,
    canAuthenticate: true,
    canPreparePrompt: true,
    canCopyPrompt: true,
    canManualImport: true,
    canAutoSubmit: false,
    canAutoCapture: false,
    canDiscoverModels: false,
    executionModeLabel: 'Manual Webview Handoff',
    externalFallback: true
  },
  {
    providerId: 'copilot',
    name: 'Microsoft Copilot',
    canOpenUrl: true,
    canAuthenticate: true,
    canPreparePrompt: true,
    canCopyPrompt: true,
    canManualImport: true,
    canAutoSubmit: false,
    canAutoCapture: false,
    canDiscoverModels: false,
    executionModeLabel: 'Manual Webview Handoff',
    externalFallback: true
  },
  {
    providerId: 'mistral',
    name: 'Mistral Le Chat',
    canOpenUrl: true,
    canAuthenticate: true,
    canPreparePrompt: true,
    canCopyPrompt: true,
    canManualImport: true,
    canAutoSubmit: false,
    canAutoCapture: false,
    canDiscoverModels: false,
    executionModeLabel: 'Manual Webview Handoff',
    externalFallback: true
  },
  {
    providerId: 'meta',
    name: 'Meta AI',
    canOpenUrl: true,
    canAuthenticate: true,
    canPreparePrompt: true,
    canCopyPrompt: true,
    canManualImport: true,
    canAutoSubmit: false,
    canAutoCapture: false,
    canDiscoverModels: false,
    executionModeLabel: 'Manual Webview Handoff',
    externalFallback: true
  },
  {
    providerId: 'huggingchat',
    name: 'HuggingChat',
    canOpenUrl: true,
    canAuthenticate: true,
    canPreparePrompt: true,
    canCopyPrompt: true,
    canManualImport: true,
    canAutoSubmit: false,
    canAutoCapture: false,
    canDiscoverModels: false,
    executionModeLabel: 'Manual Webview Handoff',
    externalFallback: true
  },
  {
    providerId: 'ollama',
    name: 'Ollama (Local)',
    canOpenUrl: true,
    canAuthenticate: false,
    canPreparePrompt: true,
    canCopyPrompt: true,
    canManualImport: true,
    canAutoSubmit: true,
    canAutoCapture: true,
    canDiscoverModels: true,
    executionModeLabel: 'Direct Local HTTP (Ollama)',
    externalFallback: true
  },
  {
    providerId: 'grok',
    name: 'Grok (xAI)',
    canOpenUrl: true,
    canAuthenticate: true,
    canPreparePrompt: true,
    canCopyPrompt: true,
    canManualImport: true,
    canAutoSubmit: false,
    canAutoCapture: false,
    canDiscoverModels: false,
    executionModeLabel: 'Manual Webview Handoff',
    externalFallback: true
  },
  {
    providerId: 'poe',
    name: 'Poe (Quora)',
    canOpenUrl: true,
    canAuthenticate: true,
    canPreparePrompt: true,
    canCopyPrompt: true,
    canManualImport: true,
    canAutoSubmit: false,
    canAutoCapture: false,
    canDiscoverModels: false,
    executionModeLabel: 'Manual Webview Handoff',
    externalFallback: true
  }
];

export class ProviderInteractionService {
  private db: SqliteDatabase;
  private eventService: EventService;
  private docService: DocumentationService | null;

  constructor(db?: SqliteDatabase, eventService?: EventService, docService?: DocumentationService) {
    this.db = db || SqliteDatabase.getInstance();
    this.eventService = eventService || new EventService(this.db);
    this.docService = docService || null;
  }

  public getCapabilities(): ProviderCapability[] {
    return PROVIDER_CAPABILITIES;
  }

  /**
   * Capture and persist an assistant response (treated as untrusted llm_claim)
   */
  public async captureResponse(data: {
    projectId: string;
    taskId?: string;
    workflowRunId?: string;
    workflowStepId?: string;
    provider: ProviderId;
    assistantId?: string;
    captureMethod: CaptureMethod;
    rawContent: string;
  }): Promise<AssistantResponse> {
    if (!data.rawContent || !data.rawContent.trim()) {
      throw new Error('Response content cannot be empty.');
    }

    const id = `resp-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const structuredOutput = this.parseStructuredOutput(data.rawContent);

    return await this.db.withTransaction(async (client) => {
      const runner = client || this.db;

      await runner.query(`
        INSERT INTO assistant_responses (
          id, project_id, task_id, workflow_run_id, workflow_step_id, provider, assistant_id,
          capture_method, raw_content, structured_output, verification_status, review_status, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'unverified', 'pending', $11);
      `, [
        id,
        data.projectId,
        data.taskId || null,
        data.workflowRunId || null,
        data.workflowStepId || null,
        data.provider,
        data.assistantId || null,
        data.captureMethod,
        data.rawContent,
        JSON.stringify(structuredOutput),
        now
      ]);

      // Record audit event with explicit 'llm_claim' classification
      await this.eventService.recordEvent({
        projectId: data.projectId,
        eventType: 'response_captured',
        actorType: 'assistant',
        actorCategory: 'llm_claim',
        assistantId: data.assistantId || data.provider,
        taskId: data.taskId,
        summary: `Captured response from ${data.provider} via ${data.captureMethod}`,
        details: {
          responseId: id,
          workflowRunId: data.workflowRunId,
          workflowStepId: data.workflowStepId,
          characterCount: data.rawContent.length,
          hasStructuredSummary: !!structuredOutput.summary
        }
      }, client);

      if (this.docService) {
        await this.docService.queueRevision(data.projectId);
      }

      const res = await runner.query('SELECT * FROM assistant_responses WHERE id = $1;', [id]);
      return this.mapRowToResponse(res.rows[0]);
    });
  }

  public async getResponses(projectId: string, taskId?: string): Promise<AssistantResponse[]> {
    let query = 'SELECT * FROM assistant_responses WHERE project_id = $1';
    const params: any[] = [projectId];
    if (taskId) {
      query += ' AND task_id = $2';
      params.push(taskId);
    }
    query += ' ORDER BY created_at DESC;';

    const res = await this.db.query(query, params);
    return res.rows.map(r => this.mapRowToResponse(r));
  }

  /**
   * Parse structured sections from freeform or formatted assistant markdown
   */
  public parseStructuredOutput(content: string): StructuredResponseOutput {
    const result: StructuredResponseOutput = {};

    // 1. Check for JSON block
    const jsonMatch = content.match(/```json\s*([\s\S]*?)\s*```/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[1]);
        if (typeof parsed === 'object' && parsed !== null) {
          return {
            summary: parsed.summary || parsed.overview,
            proposed_result: parsed.proposed_result || parsed.result || parsed.deliverable,
            assumptions: Array.isArray(parsed.assumptions) ? parsed.assumptions : [],
            evidence: Array.isArray(parsed.evidence) ? parsed.evidence : [],
            risks: Array.isArray(parsed.risks) ? parsed.risks : [],
            questions: Array.isArray(parsed.questions) ? parsed.questions : [],
            next_steps: Array.isArray(parsed.next_steps) ? parsed.next_steps : []
          };
        }
      } catch {
        // Fall back to regex section parsing
      }
    }

    // 2. Parse Markdown headers
    const summaryMatch = content.match(/#+\s*(?:1\.\s*)?Summary[:\s]*\n([\s\S]*?)(?=\n#+|$)/i);
    if (summaryMatch) result.summary = summaryMatch[1].trim();

    const resultMatch = content.match(/#+\s*(?:2\.\s*)?Proposed Result[:\s]*\n([\s\S]*?)(?=\n#+|$)/i);
    if (resultMatch) result.proposed_result = resultMatch[1].trim();

    const assumptionsMatch = content.match(/#+\s*(?:3\.\s*)?Assumptions(?:\s*&\s*Evidence)?[:\s]*\n([\s\S]*?)(?=\n#+|$)/i);
    if (assumptionsMatch) {
      result.assumptions = assumptionsMatch[1]
        .split('\n')
        .map(l => l.replace(/^[-*•\d.]+\s*/, '').trim())
        .filter(l => l.length > 0);
    }

    const risksMatch = content.match(/#+\s*(?:4\.\s*)?Risks(?:\s*&\s*Open Questions)?[:\s]*\n([\s\S]*?)(?=\n#+|$)/i);
    if (risksMatch) {
      result.risks = risksMatch[1]
        .split('\n')
        .map(l => l.replace(/^[-*•\d.]+\s*/, '').trim())
        .filter(l => l.length > 0);
    }

    const nextStepsMatch = content.match(/#+\s*(?:5\.\s*)?(?:Recommended\s*)?Next Steps[:\s]*\n([\s\S]*?)(?=\n#+|$)/i);
    if (nextStepsMatch) {
      result.next_steps = nextStepsMatch[1]
        .split('\n')
        .map(l => l.replace(/^[-*•\d.]+\s*/, '').trim())
        .filter(l => l.length > 0);
    }

    // Default summary fallback if none extracted
    if (!result.summary) {
      result.summary = content.slice(0, 200).replace(/\n/g, ' ') + (content.length > 200 ? '...' : '');
    }

    return result;
  }

  private mapRowToResponse(row: any): AssistantResponse {
    return {
      id: row.id,
      projectId: row.project_id,
      taskId: row.task_id,
      workflowRunId: row.workflow_run_id,
      workflowStepId: row.workflow_step_id,
      provider: row.provider as ProviderId,
      assistantId: row.assistant_id,
      captureMethod: row.capture_method as CaptureMethod,
      rawContent: row.raw_content,
      structuredOutput: typeof row.structured_output === 'string'
        ? JSON.parse(row.structured_output)
        : row.structured_output || {},
      verificationStatus: row.verification_status,
      reviewStatus: row.review_status,
      createdAt: row.created_at
    };
  }
}
