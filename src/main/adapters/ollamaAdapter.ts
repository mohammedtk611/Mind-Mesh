import { ProviderId } from '../../shared/types';
import {
  ProviderAdapter,
  ProviderAdapterError,
  ProviderAdapterHealth,
  ProviderExecutionRequest,
  ProviderExecutionResult,
  ProviderModelInfo
} from './providerAdapter';

export const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';
export const DEFAULT_OLLAMA_TIMEOUT_MS = 60_000;

interface OllamaTagsResponse {
  models?: Array<{
    name?: string;
    model?: string;
    size?: number;
    modified_at?: string;
    digest?: string;
    details?: {
      family?: string;
      parameter_size?: string;
      quantization_level?: string;
    };
  }>;
}

interface OllamaVersionResponse {
  version?: string;
}

interface OllamaGenerateResponse {
  model?: string;
  response?: string;
  done?: boolean;
  done_reason?: string;
  total_duration?: number;
  eval_count?: number;
  prompt_eval_count?: number;
  error?: string;
}

function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = (rawUrl || DEFAULT_OLLAMA_BASE_URL).trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ProviderAdapterError({
      code: 'CONFIGURATION_ERROR',
      providerId: 'ollama',
      message: `Invalid Ollama endpoint URL: "${rawUrl}". Expected http://localhost:11434 or valid http/https URL.`,
      isOutcomeUncertain: false
    });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ProviderAdapterError({
      code: 'CONFIGURATION_ERROR',
      providerId: 'ollama',
      message: `Unsupported protocol "${parsed.protocol}" for Ollama endpoint. Use http:// or https://.`,
      isOutcomeUncertain: false
    });
  }
  return trimmed;
}

function isConnectionRefusedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const causeCode = (err as { cause?: { code?: string } })?.cause?.code || '';
  return (
    causeCode === 'ECONNREFUSED' ||
    causeCode === 'ENOTFOUND' ||
    causeCode === 'EHOSTUNREACH' ||
    msg.includes('ECONNREFUSED') ||
    msg.includes('fetch failed')
  );
}

/**
 * Real local HTTP execution adapter for Ollama (non-streaming /api/generate & /api/tags).
 * Uses Node/Electron async fetch with AbortController so main process is never blocked.
 */
export class OllamaAdapter implements ProviderAdapter {
  public readonly providerId: ProviderId = 'ollama';
  public readonly supportsModelDiscovery = true;
  public readonly supportsDirectExecution = true;
  public readonly supportsAutoCapture = true;

  private baseUrl: string;
  private defaultTimeoutMs: number;

  constructor(options?: { baseUrl?: string; defaultTimeoutMs?: number }) {
    this.baseUrl = normalizeBaseUrl(options?.baseUrl || DEFAULT_OLLAMA_BASE_URL);
    this.defaultTimeoutMs =
      options?.defaultTimeoutMs && options.defaultTimeoutMs > 0
        ? options.defaultTimeoutMs
        : DEFAULT_OLLAMA_TIMEOUT_MS;
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  public getDefaultTimeoutMs(): number {
    return this.defaultTimeoutMs;
  }

  public configure(options: { baseUrl?: string; defaultTimeoutMs?: number }): void {
    if (options.baseUrl !== undefined) {
      this.baseUrl = normalizeBaseUrl(options.baseUrl);
    }
    if (options.defaultTimeoutMs !== undefined) {
      if (!Number.isFinite(options.defaultTimeoutMs) || options.defaultTimeoutMs < 1000) {
        throw new ProviderAdapterError({
          code: 'CONFIGURATION_ERROR',
          providerId: 'ollama',
          message: 'Ollama request timeout must be at least 1000 ms.',
          isOutcomeUncertain: false
        });
      }
      this.defaultTimeoutMs = Math.round(options.defaultTimeoutMs);
    }
  }

  public async checkHealth(timeoutMs: number = 3000): Promise<ProviderAdapterHealth> {
    const start = Date.now();
    const checkedAt = new Date().toISOString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const tagsRes = await fetch(`${this.baseUrl}/api/tags`, {
        method: 'GET',
        signal: controller.signal,
        headers: { Accept: 'application/json' }
      });

      if (!tagsRes.ok) {
        return {
          providerId: 'ollama',
          endpoint: this.baseUrl,
          available: false,
          latencyMs: Date.now() - start,
          errorCode: 'SERVER_ERROR',
          error: `Ollama server at ${this.baseUrl} returned HTTP ${tagsRes.status}.`,
          checkedAt
        };
      }

      const tagsData = (await tagsRes.json()) as OllamaTagsResponse;
      if (!tagsData || !Array.isArray(tagsData.models)) {
        return {
          providerId: 'ollama',
          endpoint: this.baseUrl,
          available: false,
          latencyMs: Date.now() - start,
          errorCode: 'INVALID_RESPONSE',
          error: `Unexpected response format from ${this.baseUrl}/api/tags.`,
          checkedAt
        };
      }

      let version: string | undefined;
      try {
        const verRes = await fetch(`${this.baseUrl}/api/version`, {
          method: 'GET',
          signal: controller.signal,
          headers: { Accept: 'application/json' }
        });
        if (verRes.ok) {
          const verData = (await verRes.json()) as OllamaVersionResponse;
          version = verData.version;
        }
      } catch {
        // Version endpoint is optional for health confirmation
      }

      return {
        providerId: 'ollama',
        endpoint: this.baseUrl,
        available: true,
        latencyMs: Date.now() - start,
        version,
        modelCount: tagsData.models.length,
        checkedAt
      };
    } catch (err: unknown) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      return {
        providerId: 'ollama',
        endpoint: this.baseUrl,
        available: false,
        latencyMs: Date.now() - start,
        errorCode: isAbort ? 'TIMEOUT' : isConnectionRefusedError(err) ? 'CONNECTION_REFUSED' : 'UNAVAILABLE',
        error: isAbort
          ? `Timed out connecting to Ollama at ${this.baseUrl} after ${timeoutMs} ms.`
          : `Ollama is not reachable at ${this.baseUrl}. Ensure Ollama is installed and running.`,
        checkedAt
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public async listModels(timeoutMs: number = 5000): Promise<ProviderModelInfo[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${this.baseUrl}/api/tags`, {
        method: 'GET',
        signal: controller.signal,
        headers: { Accept: 'application/json' }
      });

      if (!res.ok) {
        throw new ProviderAdapterError({
          code: 'SERVER_ERROR',
          providerId: 'ollama',
          statusCode: res.status,
          message: `Failed to list Ollama models: HTTP ${res.status} from ${this.baseUrl}/api/tags.`,
          isOutcomeUncertain: false
        });
      }

      let payload: OllamaTagsResponse;
      try {
        payload = (await res.json()) as OllamaTagsResponse;
      } catch (parseErr) {
        throw new ProviderAdapterError({
          code: 'INVALID_RESPONSE',
          providerId: 'ollama',
          message: `Malformed JSON returned by ${this.baseUrl}/api/tags.`,
          isOutcomeUncertain: false,
          cause: parseErr
        });
      }

      if (!payload || !Array.isArray(payload.models)) {
        throw new ProviderAdapterError({
          code: 'INVALID_RESPONSE',
          providerId: 'ollama',
          message: `Expected "models" array from ${this.baseUrl}/api/tags.`,
          isOutcomeUncertain: false
        });
      }

      return payload.models
        .filter(m => typeof (m.name || m.model) === 'string' && (m.name || m.model)!.trim().length > 0)
        .map(m => ({
          name: (m.name || m.model)!.trim(),
          sizeBytes: typeof m.size === 'number' ? m.size : undefined,
          modifiedAt: m.modified_at,
          digest: m.digest,
          family: m.details?.family,
          parameterSize: m.details?.parameter_size,
          quantizationLevel: m.details?.quantization_level
        }));
    } catch (err: unknown) {
      if (err instanceof ProviderAdapterError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new ProviderAdapterError({
          code: 'TIMEOUT',
          providerId: 'ollama',
          message: `Timed out retrieving installed models from Ollama (${this.baseUrl}) after ${timeoutMs} ms.`,
          isOutcomeUncertain: false,
          cause: err
        });
      }
      throw new ProviderAdapterError({
        code: isConnectionRefusedError(err) ? 'CONNECTION_REFUSED' : 'UNAVAILABLE',
        providerId: 'ollama',
        message: `Cannot connect to Ollama at ${this.baseUrl}. Start Ollama and retry.`,
        isOutcomeUncertain: false,
        cause: err
      });
    } finally {
      clearTimeout(timer);
    }
  }

  public async execute(request: ProviderExecutionRequest): Promise<ProviderExecutionResult> {
    const modelId = (request.modelId || '').trim().normalize('NFC');
    if (!modelId) {
      throw new ProviderAdapterError({
        code: 'CONFIGURATION_ERROR',
        providerId: 'ollama',
        message: 'A valid Ollama modelId must be selected before execution.',
        isOutcomeUncertain: false
      });
    }
    if (!request.prompt || !request.prompt.trim()) {
      throw new ProviderAdapterError({
        code: 'CONFIGURATION_ERROR',
        providerId: 'ollama',
        message: 'Prompt content cannot be empty.',
        isOutcomeUncertain: false
      });
    }

    const timeoutMs =
      request.timeoutMs && request.timeoutMs >= 1000
        ? Math.round(request.timeoutMs)
        : this.defaultTimeoutMs;

    const controller = new AbortController();
    let timedOut = false;
    let cancelledExternally = false;

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const onExternalAbort = () => {
      cancelledExternally = true;
      controller.abort();
    };
    if (request.signal) {
      if (request.signal.aborted) {
        clearTimeout(timer);
        throw new ProviderAdapterError({
          code: 'CANCELLED',
          providerId: 'ollama',
          message: 'Ollama execution was cancelled before dispatch.',
          isOutcomeUncertain: false
        });
      }
      request.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    const startTime = Date.now();
    let requestSent = false;

    try {
      const bodyPayload: Record<string, unknown> = {
        model: modelId,
        prompt: request.prompt,
        stream: false
      };
      if (request.systemPrompt && request.systemPrompt.trim()) {
        bodyPayload.system = request.systemPrompt.trim();
      }

      requestSent = true;
      const res = await fetch(`${this.baseUrl}/api/generate`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify(bodyPayload)
      });

      const durationMs = Date.now() - startTime;

      if (!res.ok) {
        let errorText = '';
        try {
          const errJson = (await res.json()) as { error?: string };
          errorText = errJson.error || '';
        } catch {
          errorText = await res.text().catch(() => '');
        }

        if (res.status === 404) {
          throw new ProviderAdapterError({
            code: 'MODEL_NOT_FOUND',
            providerId: 'ollama',
            statusCode: 404,
            message: `Ollama model "${modelId}" is not installed on ${this.baseUrl}.${errorText ? ` (${errorText})` : ''} No fallback model was used.`,
            isOutcomeUncertain: false
          });
        }

        if (res.status >= 400 && res.status < 500) {
          throw new ProviderAdapterError({
            code: 'SERVER_ERROR',
            providerId: 'ollama',
            statusCode: res.status,
            message: `Ollama rejected the request (HTTP ${res.status}): ${errorText || res.statusText}`,
            isOutcomeUncertain: false
          });
        }

        // 5xx after POST was accepted: server may have partially executed
        throw new ProviderAdapterError({
          code: 'SERVER_ERROR',
          providerId: 'ollama',
          statusCode: res.status,
          message: `Ollama server error (HTTP ${res.status}): ${errorText || res.statusText}. Submission outcome may be uncertain.`,
          isOutcomeUncertain: true
        });
      }

      let data: OllamaGenerateResponse;
      try {
        data = (await res.json()) as OllamaGenerateResponse;
      } catch (parseErr) {
        throw new ProviderAdapterError({
          code: 'INVALID_RESPONSE',
          providerId: 'ollama',
          message: `Malformed JSON response received from Ollama (${this.baseUrl}/api/generate).`,
          isOutcomeUncertain: true,
          cause: parseErr
        });
      }

      if (data.error) {
        throw new ProviderAdapterError({
          code: 'SERVER_ERROR',
          providerId: 'ollama',
          message: `Ollama reported an error: ${data.error}`,
          isOutcomeUncertain: false
        });
      }

      if (data.done !== true) {
        throw new ProviderAdapterError({
          code: 'INVALID_RESPONSE',
          providerId: 'ollama',
          message: `Ollama returned an incomplete response (done=${String(data.done)}). Outcome is uncertain.`,
          isOutcomeUncertain: true
        });
      }

      if (typeof data.response !== 'string' || !data.response.trim()) {
        throw new ProviderAdapterError({
          code: 'INVALID_RESPONSE',
          providerId: 'ollama',
          message: 'Ollama returned a completed response with empty text.',
          isOutcomeUncertain: false
        });
      }

      return {
        providerId: 'ollama',
        modelId: data.model || modelId,
        content: data.response,
        durationMs,
        done: true,
        doneReason: data.done_reason,
        evidenceTier: 'application_executed',
        rawMetadata: {
          endpoint: `${this.baseUrl}/api/generate`,
          requestedModelId: modelId,
          returnedModelId: data.model || modelId,
          totalDurationNs: data.total_duration,
          evalCount: data.eval_count,
          promptEvalCount: data.prompt_eval_count,
          doneReason: data.done_reason
        }
      };
    } catch (err: unknown) {
      if (err instanceof ProviderAdapterError) throw err;

      if (timedOut) {
        throw new ProviderAdapterError({
          code: 'TIMEOUT',
          providerId: 'ollama',
          message: `Ollama request for model "${modelId}" timed out after ${timeoutMs} ms. Because the request was already sent, the outcome is marked uncertain.`,
          isOutcomeUncertain: requestSent,
          cause: err
        });
      }

      if (cancelledExternally) {
        throw new ProviderAdapterError({
          code: 'CANCELLED',
          providerId: 'ollama',
          message: requestSent
            ? `Ollama request for model "${modelId}" was cancelled after dispatch. Remote execution outcome is uncertain.`
            : `Ollama request for model "${modelId}" was cancelled before dispatch.`,
          isOutcomeUncertain: requestSent,
          cause: err
        });
      }

      if (isConnectionRefusedError(err)) {
        throw new ProviderAdapterError({
          code: 'CONNECTION_REFUSED',
          providerId: 'ollama',
          message: `Could not connect to Ollama at ${this.baseUrl}. Ensure the Ollama server is running.`,
          isOutcomeUncertain: false,
          cause: err
        });
      }

      // Unknown network error after POST was sent
      throw new ProviderAdapterError({
        code: 'UNAVAILABLE',
        providerId: 'ollama',
        message: `Unexpected error during Ollama execution: ${err instanceof Error ? err.message : String(err)}`,
        isOutcomeUncertain: requestSent,
        cause: err
      });
    } finally {
      clearTimeout(timer);
      if (request.signal) {
        request.signal.removeEventListener('abort', onExternalAbort);
      }
    }
  }
}
