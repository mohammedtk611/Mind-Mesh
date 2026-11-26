import { describe, it, expect } from 'vitest';
import { isUrlAllowedForProvider, isSafeExternalUrl, matchHostname } from '../src/shared/security';
import { PROVIDERS } from '../src/shared/constants';

describe('Security & Navigation Verification', () => {
  it('correctly matches wildcard hostnames', () => {
    expect(matchHostname('auth0.openai.com', '*.openai.com')).toBe(true);
    expect(matchHostname('chatgpt.com', 'chatgpt.com')).toBe(true);
    expect(matchHostname('malicious-openai.com', '*.openai.com')).toBe(false);
    expect(matchHostname('accounts.google.com', '*.google.com')).toBe(true);
  });

  it('allows valid ChatGPT navigation and auth domains', () => {
    const chatgpt = PROVIDERS.chatgpt;
    expect(isUrlAllowedForProvider('https://chatgpt.com/', chatgpt)).toBe(true);
    expect(isUrlAllowedForProvider('https://chatgpt.com/g/g-abc-chat', chatgpt)).toBe(true);
    expect(isUrlAllowedForProvider('https://auth0.openai.com/u/login', chatgpt)).toBe(true);
    expect(isUrlAllowedForProvider('https://accounts.google.com/o/oauth2/auth', chatgpt)).toBe(true);
    expect(isUrlAllowedForProvider('https://challenges.cloudflare.com/turnstile/v0/api.js', chatgpt)).toBe(true);
  });

  it('blocks disallowed domains for ChatGPT', () => {
    const chatgpt = PROVIDERS.chatgpt;
    expect(isUrlAllowedForProvider('https://evil-phishing.com/login', chatgpt)).toBe(false);
    expect(isUrlAllowedForProvider('https://claude.ai/', chatgpt)).toBe(false);
    expect(isUrlAllowedForProvider('javascript:alert(1)', chatgpt)).toBe(false);
    expect(isUrlAllowedForProvider('file:///C:/Windows/System32', chatgpt)).toBe(false);
  });

  it('allows valid Claude navigation and auth domains', () => {
    const claude = PROVIDERS.claude;
    expect(isUrlAllowedForProvider('https://claude.ai/', claude)).toBe(true);
    expect(isUrlAllowedForProvider('https://claude.ai/chats', claude)).toBe(true);
    expect(isUrlAllowedForProvider('https://accounts.google.com/o/oauth2/v2/auth', claude)).toBe(true);
  });

  it('blocks disallowed domains for Claude', () => {
    const claude = PROVIDERS.claude;
    expect(isUrlAllowedForProvider('https://chatgpt.com/', claude)).toBe(false);
    expect(isUrlAllowedForProvider('https://unknown-host.net', claude)).toBe(false);
  });

  it('allows valid Gemini navigation and auth domains', () => {
    const gemini = PROVIDERS.gemini;
    expect(isUrlAllowedForProvider('https://gemini.google.com/', gemini)).toBe(true);
    expect(isUrlAllowedForProvider('https://gemini.google.com/app', gemini)).toBe(true);
    expect(isUrlAllowedForProvider('https://accounts.google.com/ServiceLogin', gemini)).toBe(true);
  });

  it('blocks disallowed domains for Gemini', () => {
    const gemini = PROVIDERS.gemini;
    expect(isUrlAllowedForProvider('https://chatgpt.com/', gemini)).toBe(false);
    expect(isUrlAllowedForProvider('https://external-site.com', gemini)).toBe(false);
  });

  it('allows valid Perplexity navigation and auth domains', () => {
    const perplexity = PROVIDERS.perplexity;
    expect(isUrlAllowedForProvider('https://www.perplexity.ai/', perplexity)).toBe(true);
    expect(isUrlAllowedForProvider('https://www.perplexity.ai/search', perplexity)).toBe(true);
    expect(isUrlAllowedForProvider('https://accounts.google.com/o/oauth2', perplexity)).toBe(true);
    expect(isUrlAllowedForProvider('https://random-site.org', perplexity)).toBe(false);
  });

  it('allows valid Grok navigation and auth domains', () => {
    const grok = PROVIDERS.grok;
    expect(isUrlAllowedForProvider('https://grok.com/', grok)).toBe(true);
    expect(isUrlAllowedForProvider('https://x.ai/prompt', grok)).toBe(true);
    expect(isUrlAllowedForProvider('https://x.com/login', grok)).toBe(true);
    expect(isUrlAllowedForProvider('https://other-domain.com', grok)).toBe(false);
  });

  it('allows valid DeepSeek navigation and auth domains', () => {
    const deepseek = PROVIDERS.deepseek;
    expect(isUrlAllowedForProvider('https://chat.deepseek.com/', deepseek)).toBe(true);
    expect(isUrlAllowedForProvider('https://chat.deepseek.com/chat/123', deepseek)).toBe(true);
    expect(isUrlAllowedForProvider('https://phishing.com', deepseek)).toBe(false);
  });

  it('allows valid Ollama navigation including localhost endpoints', () => {
    const ollama = PROVIDERS.ollama;
    expect(isUrlAllowedForProvider('https://ollama.com/', ollama)).toBe(true);
    expect(isUrlAllowedForProvider('https://ollama.com/library', ollama)).toBe(true);
    expect(isUrlAllowedForProvider('http://localhost:11434', ollama)).toBe(true);
    expect(isUrlAllowedForProvider('http://127.0.0.1:11434', ollama)).toBe(true);
    expect(isUrlAllowedForProvider('https://unknown-web.com', ollama)).toBe(false);
  });

  it('validates safe external URLs', () => {
    expect(isSafeExternalUrl('https://openai.com')).toBe(true);
    expect(isSafeExternalUrl('https://anthropic.com')).toBe(true);
    expect(isSafeExternalUrl('http://localhost:3000')).toBe(true);
    expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false);
    expect(isSafeExternalUrl('javascript:evil()')).toBe(false);
    expect(isSafeExternalUrl('data:text/html,test')).toBe(false);
  });
});
