import { ProviderConfig, ProviderId, Project } from './types';

export const PROVIDERS: Record<ProviderId, ProviderConfig> = {
  chatgpt: {
    id: 'chatgpt',
    name: 'ChatGPT',
    url: 'https://chatgpt.com/',
    description: 'OpenAI flagship conversational assistant with Advanced Voice & Canvas',
    partition: 'persist:mindmesh_chatgpt',
    badgeColor: '#10a37f',
    defaultRole: 'General & Code Assistant',
    allowedOrigins: [
      'https://chatgpt.com',
      'https://*.chatgpt.com',
      'https://openai.com',
      'https://*.openai.com',
      'https://auth0.openai.com',
      'https://*.auth0.com',
      'https://accounts.google.com',
      'https://appleid.apple.com',
      'https://login.live.com',
      'https://challenges.cloudflare.com'
    ]
  },
  claude: {
    id: 'claude',
    name: 'Claude',
    url: 'https://claude.ai/',
    description: 'Anthropic frontier assistant known for nuanced analysis, Artifacts & coding',
    partition: 'persist:mindmesh_claude',
    badgeColor: '#d97706',
    defaultRole: 'Deep Analysis & Writing',
    allowedOrigins: [
      'https://claude.ai',
      'https://*.claude.ai',
      'https://anthropic.com',
      'https://*.anthropic.com',
      'https://accounts.google.com',
      'https://challenges.cloudflare.com'
    ]
  },
  gemini: {
    id: 'gemini',
    name: 'Gemini',
    url: 'https://gemini.google.com/',
    description: 'Google multimodal powerhouse with 2M context and live web search',
    partition: 'persist:mindmesh_gemini',
    badgeColor: '#2563eb',
    defaultRole: 'Multimodal & Research Assistant',
    allowedOrigins: [
      'https://gemini.google.com',
      'https://*.google.com',
      'https://accounts.google.com',
      'https://*.gstatic.com'
    ]
  },
  perplexity: {
    id: 'perplexity',
    name: 'Perplexity',
    url: 'https://www.perplexity.ai/',
    description: 'Conversational answer engine with cited sources and real-time research',
    partition: 'persist:mindmesh_perplexity',
    badgeColor: '#06b6d4',
    defaultRole: 'Real-time Web Search & Synthesis',
    allowedOrigins: [
      'https://www.perplexity.ai',
      'https://*.perplexity.ai',
      'https://accounts.google.com',
      'https://appleid.apple.com',
      'https://challenges.cloudflare.com'
    ]
  },
  grok: {
    id: 'grok',
    name: 'Grok',
    url: 'https://grok.com/',
    description: 'xAI frontier reasoning model with real-time X/Twitter data access',
    partition: 'persist:mindmesh_grok',
    badgeColor: '#f1f5f9',
    defaultRole: 'Truth-Seeking & Real-time Trends',
    allowedOrigins: [
      'https://grok.com',
      'https://*.grok.com',
      'https://x.ai',
      'https://*.x.ai',
      'https://twitter.com',
      'https://*.twitter.com',
      'https://x.com',
      'https://*.x.com',
      'https://accounts.google.com',
      'https://challenges.cloudflare.com'
    ]
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    url: 'https://chat.deepseek.com/',
    description: 'DeepSeek frontier open-architecture reasoning and code generation model',
    partition: 'persist:mindmesh_deepseek',
    badgeColor: '#6366f1',
    defaultRole: 'Mathematics, Logic & Code',
    allowedOrigins: [
      'https://chat.deepseek.com',
      'https://*.deepseek.com',
      'https://accounts.google.com',
      'https://challenges.cloudflare.com'
    ]
  },
  copilot: {
    id: 'copilot',
    name: 'Copilot',
    url: 'https://copilot.microsoft.com/',
    description: 'Microsoft conversational productivity assistant powered by GPT-4 and Bing',
    partition: 'persist:mindmesh_copilot',
    badgeColor: '#0284c7',
    defaultRole: 'Productivity & Microsoft 365',
    allowedOrigins: [
      'https://copilot.microsoft.com',
      'https://*.microsoft.com',
      'https://login.live.com',
      'https://login.microsoftonline.com',
      'https://*.msftauth.net',
      'https://*.bing.com'
    ]
  },
  mistral: {
    id: 'mistral',
    name: 'Mistral Le Chat',
    url: 'https://chat.mistral.ai/',
    description: 'Mistral AI European frontier model with web search, coding, and document analysis',
    partition: 'persist:mindmesh_mistral',
    badgeColor: '#f97316',
    defaultRole: 'Concise Multilingual Reasoning',
    allowedOrigins: [
      'https://chat.mistral.ai',
      'https://*.mistral.ai',
      'https://accounts.google.com',
      'https://appleid.apple.com',
      'https://challenges.cloudflare.com'
    ]
  },
  meta: {
    id: 'meta',
    name: 'Meta AI',
    url: 'https://www.meta.ai/',
    description: 'Meta flagship assistant powered by open Llama 3 with image generation',
    partition: 'persist:mindmesh_meta',
    badgeColor: '#0084ff',
    defaultRole: 'Creative Generation & Social AI',
    allowedOrigins: [
      'https://www.meta.ai',
      'https://*.meta.ai',
      'https://facebook.com',
      'https://*.facebook.com',
      'https://instagram.com',
      'https://*.instagram.com'
    ]
  },
  ollama: {
    id: 'ollama',
    name: 'Ollama',
    url: 'https://ollama.com/',
    description: 'Browse, explore and connect local open-weight AI models (Llama, Mistral, Qwen)',
    partition: 'persist:mindmesh_ollama',
    badgeColor: '#a855f7',
    defaultRole: 'Local & Privacy-First Models',
    allowedOrigins: [
      'https://ollama.com',
      'https://*.ollama.com',
      'http://localhost:11434',
      'http://127.0.0.1:11434',
      'http://localhost:8080',
      'http://127.0.0.1:8080',
      'http://localhost:3000'
    ]
  },
  huggingchat: {
    id: 'huggingchat',
    name: 'HuggingChat',
    url: 'https://huggingface.co/chat/',
    description: 'Hugging Face open-source community AI chat featuring leading open models',
    partition: 'persist:mindmesh_huggingchat',
    badgeColor: '#eab308',
    defaultRole: 'Open Science & Community Models',
    allowedOrigins: [
      'https://huggingface.co',
      'https://*.huggingface.co',
      'https://accounts.google.com',
      'https://challenges.cloudflare.com'
    ]
  },
  poe: {
    id: 'poe',
    name: 'Poe by Quora',
    url: 'https://poe.com/',
    description: 'Fast multi-bot platform letting you access diverse specialized community agents',
    partition: 'persist:mindmesh_poe',
    badgeColor: '#8b5cf6',
    defaultRole: 'Multi-Bot Exploration Hub',
    allowedOrigins: [
      'https://poe.com',
      'https://*.poe.com',
      'https://accounts.google.com',
      'https://appleid.apple.com',
      'https://challenges.cloudflare.com'
    ]
  }
};

export const PROVIDER_LIST: ProviderConfig[] = Object.values(PROVIDERS);

export const DEFAULT_PROJECT_ID = 'default-project-1';

export const DEFAULT_PROJECT: Project = {
  id: DEFAULT_PROJECT_ID,
  name: 'My First Project',
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
  selectedProviders: [], // Blank in the beginning as requested
  paneLayout: 'single'
};

export const MIN_PANES = 0; // Allows 0 active panes (blank workspace)
export const MAX_PANES = 3;
