import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ApiClient, ApiError, type KV } from '../lib/api';
import { PingQueue, type QueuedPing, type SendResult } from '../lib/queue';
import { haversineM, insideCircle, nearestPlace, formatDistance } from '../lib/geo';

function memoryKV(): KV & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); }, remove: async (k) => { data.delete(k); } };
}
const ping = (n: number): QueuedPing => ({ lat: 6.9 + n / 1000, lng: 79.8, recordedAt: new Date(1_700_000_000_000 + n * 1000).toISOString(), accuracyM: 5 });

describe('geo', () => {
  it('measures, checks circles and finds the nearest place', () => {
    assert.ok(Math.abs(haversineM(6.9271, 79.8612, 6.9281, 79.8612) - 111.2) < 1);
    const yard = { lat: 6.9271, lng: 79.8612, radiusM: 100 };
    assert.equal(insideCircle(6.9271 + 0.0008, 79.8612, yard), true);
    assert.equal(insideCircle(6.9271 + 0.0012, 79.8612, yard), false);
    assert.equal(insideCircle(6.9271 + 0.0012, 79.8612, yard, 40), true);
    const far = { lat: 7, lng: 80, radiusM: 50 };
    assert.equal(nearestPlace(6.9272, 79.8612, [far, yard]), yard);
    assert.equal(nearestPlace(0, 0, []), null);
    assert.equal(formatDistance(340), '340 m');
    assert.equal(formatDistance(2450), '2.5 km');
  });
});

describe('PingQueue', () => {
  it('sends in batches of 100 and empties the queue', async () => {
    const sizes: number[] = [];
    const q = new PingQueue(memoryKV(), async (b) => { sizes.push(b.length); return 'ok'; });
    for (let i = 0; i < 250; i++) await q.add(ping(i));
    const r = await q.flush();
    assert.deepEqual(sizes, [100, 100, 50]);
    assert.deepEqual(r, { sent: 250, left: 0 });
  });

  it('keeps pings when the network is down and sends them later, in order', async () => {
    let result: SendResult = 'retry';
    const got: string[] = [];
    const q = new PingQueue(memoryKV(), async (b) => { if (result === 'ok') got.push(...b.map((p) => p.recordedAt)); return result; });
    for (let i = 0; i < 5; i++) await q.add(ping(i));
    assert.deepEqual(await q.flush(), { sent: 0, left: 5 });
    await q.add(ping(5));
    result = 'ok';
    assert.deepEqual(await q.flush(), { sent: 6, left: 0 });
    assert.deepEqual(got, [...got].sort());
    assert.equal(got.length, 6);
  });

  it('drops pings the server will never accept', async () => {
    const q = new PingQueue(memoryKV(), async () => 'drop');
    await q.add(ping(1));
    assert.deepEqual(await q.flush(), { sent: 0, left: 0 });
  });

  it('survives an app restart', async () => {
    const kv = memoryKV();
    const a = new PingQueue(kv, async () => 'retry');
    await a.add(ping(1)); await a.add(ping(2));
    await a.persistNow();
    const delivered: QueuedPing[] = [];
    const b = new PingQueue(kv, async (batch) => { delivered.push(...batch); return 'ok'; });
    await b.load();
    assert.equal(b.size, 2);
    await b.flush();
    assert.equal(delivered.length, 2);
    assert.equal(kv.data.has('logistica.pings'), false);
  });

  it('never grows without limit, and only one flush runs at a time', async () => {
    let calls = 0;
    const q = new PingQueue(memoryKV(), async () => { calls++; await new Promise((r) => setTimeout(r, 20)); return 'ok'; }, 'k', 10);
    for (let i = 0; i < 25; i++) await q.add(ping(i));
    assert.equal(q.size, 10);
    await Promise.all([q.flush(), q.flush(), q.flush()]);
    assert.equal(calls, 1);
  });
});

describe('ApiClient', () => {
  const jwt = (expMs: number) => `x.${Buffer.from(JSON.stringify({ exp: Math.floor(expMs / 1000) })).toString('base64url')}.y`;
  const user = { id: 'u1', orgId: 'o1', role: 'driver', name: 'Nimal', email: null, phone: '0771', permissions: [] };

  function fakeServer() {
    const calls: { path: string; auth?: string; body?: any }[] = [];
    let refreshCount = 0;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      const path = url.replace('http://api/api/v1', '');
      const headers = init.headers as Record<string, string>;
      const body = init.body ? JSON.parse(init.body as string) : undefined;
      calls.push({ path, auth: headers.authorization, body });
      const reply = (status: number, json: unknown) => new Response(status === 204 ? null : JSON.stringify(json), { status });
      if (path === '/auth/login') return reply(200, { accessToken: jwt(Date.now() + 900_000), refreshToken: 'r1', user });
      if (path === '/auth/refresh') {
        refreshCount++;
        await new Promise((r) => setTimeout(r, 10));
        return body.refreshToken === 'r1' ? reply(200, { accessToken: jwt(Date.now() + 900_000), refreshToken: 'r2', user }) : reply(401, { error: 'invalid_refresh_token', message: 'Sign in again' });
      }
      if (path === '/shifts/current') return headers.authorization ? reply(200, { ok: true }) : reply(401, { error: 'unauthorized', message: 'no' });
      return reply(404, { error: 'not_found', message: 'nope' });
    }) as typeof fetch;
    return { calls, fetchImpl, refreshes: () => refreshCount };
  }

  it('signs in, stores the tokens and signs out', async () => {
    const s = fakeServer(); const kv = memoryKV();
    const api = new ApiClient('http://api', kv, s.fetchImpl);
    await api.login('0771', 'pw');
    assert.equal(api.getState().status, 'signedIn');
    assert.equal(kv.data.get('logistica.refresh'), 'r1');
    await api.logout();
    assert.equal(api.getState().status, 'signedOut');
    assert.equal(kv.data.size, 0);
  });

  it('refreshes once even when several requests need it at the same time', async () => {
    const s = fakeServer(); const kv = memoryKV();
    kv.data.set('logistica.refresh', 'r1');
    const api = new ApiClient('http://api', kv, s.fetchImpl);
    await Promise.all([api.get('/shifts/current'), api.get('/shifts/current'), api.get('/shifts/current')]);
    assert.equal(s.refreshes(), 1);
    assert.equal(kv.data.get('logistica.refresh'), 'r2');
  });

  it('restores offline from the saved user, and a refusal signs out', async () => {
    const kv = memoryKV();
    kv.data.set('logistica.refresh', 'r1');
    kv.data.set('logistica.user', JSON.stringify(user));
    const offline = new ApiClient('http://api', kv, (async () => { throw new TypeError('fetch failed'); }) as typeof fetch);
    await offline.restore();
    assert.equal(offline.getState().status, 'signedIn');
    assert.ok(kv.data.has('logistica.refresh'));

    kv.data.set('logistica.refresh', 'stolen');
    const s = fakeServer();
    const refused = new ApiClient('http://api', kv, s.fetchImpl);
    await refused.restore();
    assert.equal(refused.getState().status, 'signedOut');
    assert.equal(kv.data.size, 0);
  });

  it('calls fetch without binding it to the client (browsers throw otherwise)', async () => {
    const original = globalThis.fetch;
    let seenThis: unknown = 'unset';
    globalThis.fetch = (async function (this: unknown) {
      seenThis = this;
      return new Response(JSON.stringify({ accessToken: jwt(Date.now() + 900_000), refreshToken: 'r1', user }), { status: 200 });
    }) as typeof fetch;
    try {
      await new ApiClient('http://api', memoryKV()).login('0771', 'pw');
    } finally {
      globalThis.fetch = original;
    }
    assert.ok(seenThis === undefined || seenThis === globalThis, 'fetch was called with the ApiClient as this');
  });

  it('reports network failure as such, never as a sign-out', async () => {
    const kv = memoryKV();
    const api = new ApiClient('http://api', kv, (async () => { throw new TypeError('fetch failed'); }) as typeof fetch);
    await assert.rejects(api.login('0771', 'pw'), (e: ApiError) => e instanceof ApiError && e.isNetwork);
  });
});
