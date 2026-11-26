import { ProviderConfig } from './types';

/**
 * Checks if a hostname matches a pattern that may contain wildcards (e.g. *.openai.com).
 */
export function matchHostname(hostname: string, pattern: string): boolean {
  const normHost = hostname.toLowerCase();
  const normPattern = pattern.toLowerCase();

  if (normPattern.startsWith('*.')) {
    const domainSuffix = normPattern.slice(2);
    return normHost === domainSuffix || normHost.endsWith('.' + domainSuffix);
  }

  return normHost === normPattern;
}

/**
 * Checks if a given target URL is allowed for a provider according to its allowedOrigins.
 */
export function isUrlAllowedForProvider(targetUrl: string, provider: ProviderConfig): boolean {
  try {
    const parsed = new URL(targetUrl);

    // Only allow HTTP/HTTPS protocols
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }

    const host = parsed.hostname;

    return provider.allowedOrigins.some((allowedOrigin) => {
      try {
        const allowedParsed = new URL(allowedOrigin.replace('*.', 'wildcard-temp.'));
        
        // Protocol must match
        if (parsed.protocol !== allowedParsed.protocol) {
          return false;
        }

        // Check if origin contains wildcard
        if (allowedOrigin.includes('://*.')) {
          const suffix = allowedOrigin.split('://*.')[1].split('/')[0];
          return matchHostname(host, '*.' + suffix);
        }

        return host === allowedParsed.hostname;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

/**
 * Validates that an external URL is safe to open in the user's default browser.
 * Disallows arbitrary local file protocols, internal schemes, or invalid strings.
 */
export function isSafeExternalUrl(targetUrl: string): boolean {
  try {
    const parsed = new URL(targetUrl);
    // Only allow standard web protocols
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Redacts sensitive tokens, API keys, passwords, bearer tokens, and private keys
 * from logs, tool arguments, and assistant responses.
 */
export function redactSensitiveData(input: string): string {
  if (!input) return '';
  let redacted = input;

  // Mask OpenAI/Claude/Gemini/generic API keys (e.g., sk-..., AIzaSy...)
  redacted = redacted.replace(/sk-[a-zA-Z0-9_\-]{20,}/g, 'sk-***REDACTED***');
  redacted = redacted.replace(/AIzaSy[a-zA-Z0-9_\-]{30,}/g, 'AIzaSy***REDACTED***');
  
  // Mask Bearer tokens
  redacted = redacted.replace(/Bearer\s+[a-zA-Z0-9_\-\.]{20,}/gi, 'Bearer ***REDACTED***');

  // Mask Passwords in connection strings or JSON
  redacted = redacted.replace(/(password|passwd|secret|api_key|token|auth)["']?\s*[:=]\s*["']?([^\s,"'}{]+)/gi, '$1="***REDACTED***"');

  // Mask PEM private keys
  redacted = redacted.replace(/-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g, '-----BEGIN PRIVATE KEY-----***REDACTED***-----END PRIVATE KEY-----');

  return redacted;
}

/**
 * Validates whether a file path is safely contained within an authorized workspace root,
 * protecting against directory traversal, relative dot-dot attacks, and null byte injection.
 */
export function isPathSafe(relativePath: string): boolean {
  if (!relativePath || typeof relativePath !== 'string') return false;
  
  // Disallow null bytes
  if (relativePath.includes('\0')) return false;

  // Disallow Windows drive prefixes or UNC paths in relative file path
  if (/^[a-zA-Z]:/.test(relativePath) || relativePath.startsWith('\\\\')) {
    return false;
  }

  // Normalize separators
  const normalized = relativePath.replace(/\\/g, '/');

  // Disallow paths escaping backwards
  const parts = normalized.split('/');
  let depth = 0;
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      depth--;
      if (depth < 0) return false;
    } else {
      depth++;
    }
  }

  return true;
}

/**
 * Computes a unified diff representation between original and proposed content.
 */
export function computeUnifiedDiff(filename: string, original: string, proposed: string): string {
  const origLines = original.split(/\r?\n/);
  const propLines = proposed.split(/\r?\n/);

  const diffLines: string[] = [
    `--- a/${filename}`,
    `+++ b/${filename}`,
    `@@ -1,${origLines.length} +1,${propLines.length} @@`
  ];

  const maxLines = Math.max(origLines.length, propLines.length);
  for (let i = 0; i < maxLines; i++) {
    const orig = origLines[i];
    const prop = propLines[i];

    if (orig !== undefined && prop !== undefined) {
      if (orig === prop) {
        diffLines.push(` ${orig}`);
      } else {
        diffLines.push(`-${orig}`);
        diffLines.push(`+${prop}`);
      }
    } else if (orig !== undefined) {
      diffLines.push(`-${orig}`);
    } else if (prop !== undefined) {
      diffLines.push(`+${prop}`);
    }
  }

  return diffLines.join('\n');
}
