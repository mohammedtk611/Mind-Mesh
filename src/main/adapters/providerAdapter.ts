import { EvidenceTier, ProviderId } from '../../shared/types';

export type ProviderAdapterErrorCode =
  | 'CONNECTION_REFUSED'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'MODEL_NOT_FOUND'
  | 'SERVER_ERROR'
  | 'INVALID_RESPONSE'
  | 'UNAVAILABLE'
  | 'CONFIGURATION_ERROR';

export class ProviderAdapterError extends Error {
  public readonly code: ProviderAdapterErrorCode;
  public readonly providerId: ProviderId;
  public readonly isOutcomeUncertain: boolean;
  public readonly statusCode?: number;

  constructor(params: {
    code: ProviderAdapterErrorCode;
    providerId: ProviderId;
    message: string;
    isOutcomeUncertain: boolean;
    statusCode?: number;
    cause?: unknown;
  }) {
    super(params.message);
    this.name = 'ProviderAdapterError';
    this.code = params.code;
    this.providerId = params.providerId;
    this.isOutcomeUncertain = params.isOutcomeUncertain;
    this.statusCode = params.statusCode;
    if (params.cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = params.cause;
    }
  }
}

export interface ProviderModelInfo {
  name: string;
  sizeBytes?: number;
  modifiedAt?: string;
  digest?: string;
  family?: string;
  parameterSize?: string;
  quantizationLevel?: string;
}

export interface ProviderAdapterHealth {
  providerId: ProviderId;
  endpoint: string;
  available: boolean;
  latencyMs?: number;
  version?: string;
  modelCount?: number;
  error?: string;
  errorCode?: ProviderAdapterErrorCode;
  checkedAt: string;
}

export interface ProviderExecutionRequest {
  prompt: string;
  modelId: string;
  systemPrompt?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  contextMetadata?: Record<string, unknown>;
}

export interface ProviderExecutionResult {
  providerId: ProviderId;
  modelId: string;
  content: string;
  durationMs: number;
  done: boolean;
  doneReason?: string;
  evidenceTier: EvidenceTier;
  rawMetadata?: Record<string, unknown>;
}

export interface ProviderAdapter {
  readonly providerId: ProviderId;
  readonly supportsModelDiscovery: boolean;
  readonly supportsDirectExecution: boolean;
  readonly supportsAutoCapture: boolean;

  checkHealth(timeoutMs?: number): Promise<ProviderAdapterHealth>;
  listModels(timeoutMs?: number): Promise<ProviderModelInfo[]>;
  execute(request: ProviderExecutionRequest): Promise<ProviderExecutionResult>;
}

/**
 * Lightweight registry for concrete provider execution adapters.
 * Cloud web providers without official API adapters intentionally remain unregistered
 * and continue using manual clipboard handoff.
 */
export class ProviderAdapterRegistry {
  private adapters = new Map<ProviderId, ProviderAdapter>();

  public register(adapter: ProviderAdapter): void {
    this.adapters.set(adapter.providerId, adapter);
  }

  public get(providerId: ProviderId): ProviderAdapter | undefined {
    return this.adapters.get(providerId);
  }

  public hasDirectExecution(providerId: ProviderId): boolean {
    const adapter = this.adapters.get(providerId);
    return Boolean(adapter?.supportsDirectExecution);
  }

  public listRegistered(): ProviderAdapter[] {
    return Array.from(this.adapters.values());
  }
}
