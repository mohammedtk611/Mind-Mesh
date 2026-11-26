import { describe, it, expect } from 'vitest';
import { PROVIDERS, PROVIDER_LIST, MIN_PANES, MAX_PANES } from '../src/shared/constants';

describe('Providers Configuration & Session Isolation', () => {
  it('defines at least 10 well-known and safe LLM assistants', () => {
    expect(PROVIDER_LIST.length).toBeGreaterThanOrEqual(10);
    expect(PROVIDERS.chatgpt).toBeDefined();
    expect(PROVIDERS.claude).toBeDefined();
    expect(PROVIDERS.gemini).toBeDefined();
    expect(PROVIDERS.perplexity).toBeDefined();
    expect(PROVIDERS.grok).toBeDefined();
    expect(PROVIDERS.deepseek).toBeDefined();
    expect(PROVIDERS.copilot).toBeDefined();
    expect(PROVIDERS.mistral).toBeDefined();
    expect(PROVIDERS.meta).toBeDefined();
    expect(PROVIDERS.ollama).toBeDefined();
    expect(PROVIDERS.huggingchat).toBeDefined();
    expect(PROVIDERS.poe).toBeDefined();
  });

  it('guarantees unique and isolated persistent session partitions for all providers', () => {
    const partitions = PROVIDER_LIST.map((p) => p.partition);
    const uniquePartitions = new Set(partitions);

    expect(uniquePartitions.size).toBe(PROVIDER_LIST.length);
    for (const part of partitions) {
      expect(part.startsWith('persist:mindmesh_')).toBe(true);
    }
  });

  it('verifies official URLs match valid protocols and domains', () => {
    expect(PROVIDERS.chatgpt.url).toBe('https://chatgpt.com/');
    expect(PROVIDERS.claude.url).toBe('https://claude.ai/');
    expect(PROVIDERS.gemini.url).toBe('https://gemini.google.com/');
    expect(PROVIDERS.perplexity.url).toBe('https://www.perplexity.ai/');
    expect(PROVIDERS.grok.url).toBe('https://grok.com/');
    expect(PROVIDERS.deepseek.url).toBe('https://chat.deepseek.com/');
    expect(PROVIDERS.copilot.url).toBe('https://copilot.microsoft.com/');
    expect(PROVIDERS.mistral.url).toBe('https://chat.mistral.ai/');
    expect(PROVIDERS.meta.url).toBe('https://www.meta.ai/');
    expect(PROVIDERS.ollama.url).toBe('https://ollama.com/');
  });

  it('enforces min (0 for blank start) and max (3) pane boundaries', () => {
    expect(MIN_PANES).toBe(0);
    expect(MAX_PANES).toBe(3);
    expect(MIN_PANES).toBeLessThanOrEqual(MAX_PANES);
  });
});
