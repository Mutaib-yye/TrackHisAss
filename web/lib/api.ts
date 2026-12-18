"use client";
// Browser-side calls go to this app's own /api/upt proxy; the API key is added on the server.
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/upt/${path.replace(/^\//, "")}`, {
    ...init,
    headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers || {}) },
    cache: "no-store",
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok && !(res.status === 400 && body?.results)) throw new ApiError(res.status, body?.error?.code || "error", body?.error?.message || `Request failed (${res.status})`);
  return body as T;
}
