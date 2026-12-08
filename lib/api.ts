import type { Role, User } from './types';

export interface KV {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
  /** No answer from the server at all: offline, or the server is down. */
  get isNetwork() { return this.status === 0; }
}

export type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'signedIn'; user: User };

interface Tokens { accessToken: string; refreshToken: string; user: User }

const REFRESH_KEY = 'logistica.refresh';
const USER_KEY = 'logistica.user';

function tokenExpiry(token: string): number {
  try {
    const part = token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part)).exp * 1000;
  } catch {
    return 0;
  }
}

/** Talks to the API and keeps the sign-in. Plain TypeScript, so it can be tested without a phone. */
export class ApiClient {
  private state: AuthState = { status: 'loading' };
  private access: string | null = null;
  private refreshing: Promise<void> | null = null;
  private listeners = new Set<() => void>();

  constructor(private baseUrl: string, private store: KV, private fetchImpl: typeof fetch = (input, init) => fetch(input, init)) {}
  // Not `= fetch` directly: calling a browser's fetch as a method of this class throws "Illegal invocation".

  getState = () => this.state;
  subscribe = (cb: () => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  private set(s: AuthState) { this.state = s; this.listeners.forEach((l) => l()); }

  private async raw<T>(method: string, path: string, body?: unknown, token?: string | null): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/api/v1${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new ApiError(0, 'network', 'No connection to the server');
    }
    const json = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, json?.error ?? 'error', json?.message ?? `Request failed (${res.status})`);
    return json as T;
  }

  private async adopt(t: Tokens) {
    this.access = t.accessToken;
    await this.store.set(REFRESH_KEY, t.refreshToken);
    await this.store.set(USER_KEY, JSON.stringify(t.user));
    this.set({ status: 'signedIn', user: t.user });
  }

  private async clear() {
    this.access = null;
    await this.store.remove(REFRESH_KEY);
    await this.store.remove(USER_KEY);
    this.set({ status: 'signedOut' });
  }

  /** Pick up the sign-in left on this phone. Works offline: the saved user is shown straight away. */
  async restore() {
    const refresh = await this.store.get(REFRESH_KEY);
    if (!refresh) return this.set({ status: 'signedOut' });
    const cached = await this.store.get(USER_KEY);
    if (cached) this.set({ status: 'signedIn', user: JSON.parse(cached) });
    try {
      await this.refresh();
    } catch (e) {
      if (!cached && e instanceof ApiError && e.isNetwork) this.set({ status: 'signedOut' });
    }
  }

  async login(identifier: string, password: string) {
    await this.adopt(await this.raw<Tokens>('POST', '/auth/login', { identifier, password }));
  }

  async join(identifier: string, code: string, password: string) {
    await this.adopt(await this.raw<Tokens>('POST', '/auth/accept-invite', { identifier, code, password }));
  }

  async logout() {
    const refresh = await this.store.get(REFRESH_KEY);
    if (refresh) await this.raw('POST', '/auth/logout', { refreshToken: refresh }).catch(() => undefined);
    await this.clear();
  }

  /** One refresh at a time. Refresh tokens are single use, so a second call at once would sign the user out. */
  refresh(): Promise<void> {
    this.refreshing ??= (async () => {
      const refreshToken = await this.store.get(REFRESH_KEY);
      if (!refreshToken) { await this.clear(); throw new ApiError(401, 'unauthorized', 'Signed out'); }
      try {
        await this.adopt(await this.raw<Tokens>('POST', '/auth/refresh', { refreshToken }));
      } catch (e) {
        // Only a real refusal ends the sign-in. Being offline must not.
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429) await this.clear();
        throw e;
      }
    })().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  private async token(): Promise<string> {
    if (!this.access || tokenExpiry(this.access) - Date.now() < 30_000) await this.refresh();
    return this.access!;
  }

  async request<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    try {
      return await this.raw<T>(method, path, body, await this.token());
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && this.state.status === 'signedIn') {
        await this.refresh();
        return this.raw<T>(method, path, body, this.access);
      }
      throw e;
    }
  }

  get = <T = any>(path: string) => this.request<T>('GET', path);
  post = <T = any>(path: string, body: unknown = {}) => this.request<T>('POST', path, body);

  get user(): { id: string; name: string; role: Role } | null {
    return this.state.status === 'signedIn' ? this.state.user : null;
  }
}
