declare global {
  interface Window {
    __INGRESS_PATH__?: string;
  }
}

export function getApiBase(): string {
  const ingress = (window.__INGRESS_PATH__ ?? '').replace(/\/+$/, '');
  return ingress ? `${ingress}/api` : './api';
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${getApiBase()}${cleanPath}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    ...(init?.headers as Record<string, string> | undefined),
  };

  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof data === 'object' && data && 'error' in data
        ? typeof (data as { error: unknown }).error === 'string'
          ? (data as { error: string }).error
          : JSON.stringify((data as { error: unknown }).error)
        : `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return data as T;
}
