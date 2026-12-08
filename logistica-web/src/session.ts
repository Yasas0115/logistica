import { useSyncExternalStore } from 'react';

export const API_URL: string = import.meta.env.VITE_API_URL ?? 'http://localhost:4000';

export interface User {
  id: string; orgId: string; role: 'owner' | 'manager' | 'driver' | 'helper';
  name: string; email: string | null; phone: string | null; permissions: string[];
}
export type SessionState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'signedIn'; user: User; orgName: string };

// The refresh token lives in sessionStorage, so every browser tab has its own session.
// Refresh tokens are single use: two tabs sharing one would sign each other out.
const REFRESH_KEY = 'logistica.refresh';
let accessToken: string | null = null;
let state: SessionState = { status: 'loading' };
const listeners = new Set<() => void>();

function set(next: SessionState) {
  state = next;
  listeners.forEach((l) => l());
}

export const useSession = () =>
  useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => state);

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

async function raw(path: string, init: RequestInit = {}, token?: string | null) {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('content-type', 'application/json');
  if (token) headers.set('authorization', `Bearer ${token}`);
  const res = await fetch(`${API_URL}/api/v1${path}`, { ...init, headers });
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    // Validation errors carry the reasons, such as "Not a valid phone number". Show them.
    const why = Array.isArray(body?.issues) ? body.issues.map((i: { message?: string }) => i.message).filter(Boolean).join(', ') : '';
    const message = body?.message ?? `Request failed (${res.status})`;
    throw new ApiError(res.status, body?.error ?? 'error', why ? `${message}: ${why}` : message);
  }
  return body;
}

interface Tokens { accessToken: string; refreshToken: string; user: User }

function adopt(t: Tokens, orgName?: string) {
  accessToken = t.accessToken;
  sessionStorage.setItem(REFRESH_KEY, t.refreshToken);
  set({ status: 'signedIn', user: t.user, orgName: orgName ?? (state.status === 'signedIn' ? state.orgName : '') });
}

function clear() {
  accessToken = null;
  sessionStorage.removeItem(REFRESH_KEY);
  set({ status: 'signedOut' });
}

let refreshing: Promise<void> | null = null;

/** One refresh at a time: a second concurrent call would reuse the token and sign everyone out. */
export function refreshSession(): Promise<void> {
  refreshing ??= (async () => {
    const refreshToken = sessionStorage.getItem(REFRESH_KEY);
    if (!refreshToken) { clear(); throw new ApiError(401, 'unauthorized', 'Signed out'); }
    try {
      adopt(await raw('/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken }) }));
    } catch (e) {
      if (e instanceof ApiError && e.status < 500) clear();
      throw e;
    }
  })().finally(() => { refreshing = null; });
  return refreshing;
}

function expiresAt(token: string): number {
  try {
    const payload = JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')));
    return payload.exp * 1000;
  } catch {
    return 0;
  }
}

/** A token with at least 30 seconds left, refreshing first if needed. */
export async function freshAccessToken(): Promise<string> {
  if (!accessToken || expiresAt(accessToken) - Date.now() < 30_000) await refreshSession();
  return accessToken!;
}

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  try {
    return await raw(path, init, await freshAccessToken());
  } catch (e) {
    if (e instanceof ApiError && e.status === 401 && state.status === 'signedIn') {
      await refreshSession();
      return raw(path, init, accessToken);
    }
    throw e;
  }
}

async function loadOrg(): Promise<string> {
  const me = await raw('/me', {}, accessToken);
  return me.organization.name;
}

export async function login(identifier: string, password: string) {
  const t: Tokens = await raw('/auth/login', { method: 'POST', body: JSON.stringify({ identifier, password }) });
  accessToken = t.accessToken;
  adopt(t, await loadOrg());
}

export async function logout() {
  const refreshToken = sessionStorage.getItem(REFRESH_KEY);
  if (refreshToken) await raw('/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken }) }).catch(() => undefined);
  clear();
}

/** Called once at start: pick up a session left in this tab. */
export async function restoreSession() {
  if (!sessionStorage.getItem(REFRESH_KEY)) return clear();
  try {
    await refreshSession();
    if (state.status === 'signedIn') set({ ...state, orgName: await loadOrg() });
  } catch {
    if (state.status === 'loading') clear();
  }
}

export const VIEWER_PERMISSIONS = ['crew.assign', 'deliveries.manage', 'reports.view'];
export const canWatchBoard = (u: User) => VIEWER_PERMISSIONS.some((p) => u.permissions.includes(p));
