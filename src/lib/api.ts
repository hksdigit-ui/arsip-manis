// In-memory JWT token store (never stored in localStorage/sessionStorage for XSS protection)
let accessTokenMemory: string | null = null;
let refreshTokenMemory: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setSessionTokens(access: string | null, refresh: string | null) {
  accessTokenMemory = access;
  refreshTokenMemory = refresh;
}

export function getAccessToken(): string | null {
  return accessTokenMemory;
}

export function getRefreshToken(): string | null {
  return refreshTokenMemory;
}

export function setOnUnauthorized(cb: () => void) {
  onUnauthorizedCallback = cb;
}

export const API_BASE_URL = (
  (import.meta as any).env?.VITE_API_BASE_URL || ''
).replace(/\/+$/, '');

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

let refreshingPromise: Promise<boolean> | null = null;

async function tryRefreshAccessToken(): Promise<boolean> {
  if (!refreshTokenMemory) return false;
  if (refreshingPromise) return refreshingPromise;

  refreshingPromise = (async () => {
    try {
      const res = await fetch(apiUrl('/api/auth/refresh'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: refreshTokenMemory }),
      });
      if (!res.ok) {
        setSessionTokens(null, null);
        return false;
      }
      const data = await res.json();
      setSessionTokens(data.accessToken, data.refreshToken);
      return true;
    } catch {
      return false;
    } finally {
      refreshingPromise = null;
    }
  })();

  return refreshingPromise;
}

export async function refreshAccessTokenIfNeeded(): Promise<string | null> {
  if (accessTokenMemory) return accessTokenMemory;
  const ok = await tryRefreshAccessToken();
  return ok ? accessTokenMemory : null;
}

export async function forceRefreshAccessToken(): Promise<string | null> {
  const ok = await tryRefreshAccessToken();
  return ok ? accessTokenMemory : null;
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const resolvedUrl = apiUrl(url);
  const headers = new Headers(options.headers || {});
  if (accessTokenMemory) {
    headers.set('Authorization', `Bearer ${accessTokenMemory}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res = await fetch(resolvedUrl, { ...options, headers });

  if (res.status === 401 && refreshTokenMemory && !url.includes('/api/auth/login')) {
    const refreshed = await tryRefreshAccessToken();
    if (refreshed && accessTokenMemory) {
      headers.set('Authorization', `Bearer ${accessTokenMemory}`);
      res = await fetch(resolvedUrl, { ...options, headers });
    } else if (onUnauthorizedCallback) {
      onUnauthorizedCallback();
    }
  }

  if (!res.ok) {
    let errMsg = `Permintaan gagal (${res.status})`;
    const contentType = res.headers.get('content-type') || '';
    if (res.status === 404 && !contentType.includes('application/json')) {
      errMsg =
        'Backend API (/api) tidak ditemukan (404). Aplikasi ARSIP MANIS memerlukan server Node.js & database PostgreSQL aktif (tidak dapat berjalan di static hosting seperti Netlify Drop).';
    } else {
      try {
        const errJson = await res.json();
        if (errJson?.error) errMsg = errJson.error;
      } catch {
        // ignore parse failure
      }
    }
    const err = new Error(errMsg) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  return (await res.json()) as T;
}

export async function apiDownloadBlob(url: string): Promise<Blob> {
  const resolvedUrl = apiUrl(url);
  const headers = new Headers();
  if (accessTokenMemory) {
    headers.set('Authorization', `Bearer ${accessTokenMemory}`);
  }

  let res = await fetch(resolvedUrl, { headers });
  if (res.status === 401 && refreshTokenMemory) {
    const refreshed = await tryRefreshAccessToken();
    if (refreshed && accessTokenMemory) {
      headers.set('Authorization', `Bearer ${accessTokenMemory}`);
      res = await fetch(resolvedUrl, { headers });
    }
  }

  if (!res.ok) {
    let errMsg = 'Gagal mengunduh dokumen.';
    try {
      const errJson = await res.json();
      if (errJson?.error) errMsg = errJson.error;
    } catch {
      // ignore
    }
    throw new Error(errMsg);
  }

  return await res.blob();
}

export function triggerBlobDownload(blob: Blob, fileName: string) {
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
}
