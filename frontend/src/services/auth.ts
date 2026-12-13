/**
 * Local analyst identity for the API-key layer.
 *
 * The key and display name live in localStorage only. Requests to the local
 * STARFORGE API get X-API-Key / X-Analyst headers. Nothing is sent to
 * third-party hosts. When the backend runs with STARFORGE_AUTH_REQUIRED=false
 * (the default) the name is still recorded in the review audit trail.
 */

const KEY_STORAGE = 'starforge.apiKey';
const NAME_STORAGE = 'starforge.analystName';

export interface AnalystIdentity {
  name: string;
  apiKey: string;
}

function safeRead(storageKey: string): string {
  try {
    return window.localStorage.getItem(storageKey) ?? '';
  } catch {
    return '';
  }
}

function safeWrite(storageKey: string, value: string): void {
  try {
    if (value) window.localStorage.setItem(storageKey, value);
    else window.localStorage.removeItem(storageKey);
  } catch {
    /* storage may be disabled; identity simply will not persist */
  }
}

export function loadIdentity(): AnalystIdentity {
  return { name: safeRead(NAME_STORAGE), apiKey: safeRead(KEY_STORAGE) };
}

export function saveIdentity(identity: AnalystIdentity): void {
  safeWrite(NAME_STORAGE, identity.name.trim());
  safeWrite(KEY_STORAGE, identity.apiKey.trim());
}

export function identityHeaders(): Record<string, string> {
  const { name, apiKey } = loadIdentity();
  const headers: Record<string, string> = {};
  if (name) headers['X-Analyst'] = name;
  if (apiKey) headers['X-API-Key'] = apiKey;
  return headers;
}

function isStarforgeApi(url: URL): boolean {
  if (!url.pathname.startsWith('/api/')) return false;
  if (url.origin === window.location.origin) return true;
  return url.hostname === 'localhost' || url.hostname === '127.0.0.1';
}

let installed = false;

/** Add identity headers to every same-origin or local STARFORGE API request. */
export function installIdentityFetch(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const originalFetch = window.fetch.bind(window);

  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let url: URL;
    try {
      url =
        input instanceof Request
          ? new URL(input.url)
          : new URL(typeof input === 'string' ? input : input.toString(), window.location.href);
    } catch {
      return originalFetch(input, init);
    }
    if (!isStarforgeApi(url)) return originalFetch(input, init);

    const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
    for (const [name, value] of Object.entries(identityHeaders())) {
      if (!headers.has(name)) headers.set(name, value);
    }
    if (input instanceof Request) {
      return originalFetch(new Request(input, { headers }));
    }
    return originalFetch(input, { ...init, headers });
  };
}
