import { apiError } from './api.ts';

// The install wizard's requests. Unlike api(), no session or approval events: these routes know neither.

async function read<T>(res: Response): Promise<T> {
  if (!res.ok) throw await apiError(res);
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

const headers = (code: string, type?: string): Record<string, string> => ({
  ...(code ? { 'x-install-code': code } : {}),
  ...(type ? { 'Content-Type': type } : {}),
});

/** `/api/install/<path>` ('' is `/api/install`) with the code in `x-install-code`. Throws ApiError. */
export async function installApi<T = unknown>(path: string, code: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api/install${path ? `/${path}` : ''}`, {
    method,
    headers: headers(code, body === undefined ? undefined : 'application/json'),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return read<T>(res);
}

/** Uploads one CSV under its export name (replacing an earlier upload). */
export async function uploadCsv(name: string, file: File, code: string): Promise<void> {
  const res = await fetch(`/api/install/files/${encodeURIComponent(name)}`, {
    method: 'PUT',
    headers: headers(code, 'text/csv'),
    body: file,
  });
  return read<void>(res);
}
