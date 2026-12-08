import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/open.js';
import { migrate } from '../src/db/migrate.js';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db/types.js';

let app: FastifyInstance;
let db: Db;

before(async () => {
  const config = loadConfig({ NODE_ENV: 'test', BCRYPT_ROUNDS: '4' } as NodeJS.ProcessEnv);
  db = await openDb(config);
  await migrate(db);
  app = await buildApp(config, db);
});
after(async () => {
  await app.close();
  await db.close();
});

type Json = Record<string, any>;
async function call(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, opts: { token?: string; body?: unknown } = {}) {
  const res = await app.inject({
    method,
    url: `/api/v1${url}`,
    headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {},
    ...(opts.body !== undefined ? { payload: opts.body as object } : {}),
  });
  const json: Json = res.body ? JSON.parse(res.body) : {};
  return { status: res.statusCode, json };
}

async function newOrg(tag: string) {
  const r = await call('POST', '/auth/register-owner', {
    body: { orgName: `${tag} Logistics`, name: `${tag} Owner`, identifier: `${tag}@example.com`, password: 'correct-horse-1' },
  });
  assert.equal(r.status, 201);
  return { token: r.json.accessToken as string, refresh: r.json.refreshToken as string, ownerId: r.json.user.id as string };
}

async function invite(token: string, body: Json) {
  const r = await call('POST', '/team/invites', { token, body });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json;
}

async function accept(identifier: string, code: string, password = 'driver-pass-1') {
  const r = await call('POST', '/auth/accept-invite', { body: { identifier, code, password } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.accessToken as string;
}

const vehicle = (plate: string, extra: Json = {}) => ({
  plate, makeModel: 'Isuzu NPR', type: 'truck', fuelType: 'diesel', odometerKm: 1200, ...extra,
});

describe('health', () => {
  it('reports ok', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(JSON.parse(res.body), { status: 'ok' });
  });
});

describe('auth', () => {
  it('registers an owner and signs in with email or phone', async () => {
    const a = await call('POST', '/auth/register-owner', {
      body: { orgName: 'Acme', name: 'Ann', identifier: 'ann@example.com', password: 'a-long-password' },
    });
    assert.equal(a.status, 201);
    assert.equal(a.json.user.role, 'owner');
    assert.ok(!('password_hash' in a.json.user));

    const login = await call('POST', '/auth/login', { body: { identifier: 'ANN@example.com', password: 'a-long-password' } });
    assert.equal(login.status, 200);

    const phone = await call('POST', '/auth/register-owner', {
      body: { orgName: 'Phone Co', name: 'Pat', identifier: '+94 77 123 4567', password: 'a-long-password' },
    });
    assert.equal(phone.status, 201);
    const login2 = await call('POST', '/auth/login', { body: { identifier: '+94771234567', password: 'a-long-password' } });
    assert.equal(login2.status, 200);
  });

  it('rejects a wrong password and an unknown user the same way', async () => {
    await newOrg('wrongpw');
    const wrong = await call('POST', '/auth/login', { body: { identifier: 'wrongpw@example.com', password: 'nope-nope-nope' } });
    const unknown = await call('POST', '/auth/login', { body: { identifier: 'ghost@example.com', password: 'nope-nope-nope' } });
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.deepEqual(wrong.json, unknown.json);
  });

  it('refuses a duplicate sign-in name and weak input', async () => {
    await newOrg('dup');
    const dup = await call('POST', '/auth/register-owner', {
      body: { orgName: 'Other', name: 'Dup Two', identifier: 'dup@example.com', password: 'another-pass-1' },
    });
    assert.equal(dup.status, 409);
    const weak = await call('POST', '/auth/register-owner', {
      body: { orgName: 'Other', name: 'Weak', identifier: 'weak@example.com', password: 'short' },
    });
    assert.equal(weak.status, 400);
    assert.equal(weak.json.error, 'validation_error');
  });

  it('requires a token for /me and returns the profile', async () => {
    const none = await call('GET', '/me');
    assert.equal(none.status, 401);
    const bad = await call('GET', '/me', { token: 'not-a-token' });
    assert.equal(bad.status, 401);
    const { token } = await newOrg('me');
    const me = await call('GET', '/me', { token });
    assert.equal(me.status, 200);
    assert.equal(me.json.organization.name, 'me Logistics');
  });

  it('rotates refresh tokens and signs everyone out when one is reused', async () => {
    const { refresh } = await newOrg('rotate');
    const first = await call('POST', '/auth/refresh', { body: { refreshToken: refresh } });
    assert.equal(first.status, 200);
    assert.notEqual(first.json.refreshToken, refresh);

    const replay = await call('POST', '/auth/refresh', { body: { refreshToken: refresh } });
    assert.equal(replay.status, 401);

    // The replay revoked the whole family, including the token from the first refresh.
    const afterReplay = await call('POST', '/auth/refresh', { body: { refreshToken: first.json.refreshToken } });
    assert.equal(afterReplay.status, 401);
  });

  it('logout revokes the refresh token', async () => {
    const { refresh } = await newOrg('logout');
    const out = await call('POST', '/auth/logout', { body: { refreshToken: refresh } });
    assert.equal(out.status, 204);
    const again = await call('POST', '/auth/refresh', { body: { refreshToken: refresh } });
    assert.equal(again.status, 401);
  });
});

describe('team and invites', () => {
  it('lets a driver join with an invite code, once', async () => {
    const { token } = await newOrg('inv1');
    const inv = await invite(token, { role: 'driver', name: 'Nimal Perera', identifier: '0771112222' });
    assert.ok(inv.code);
    assert.equal(inv.permissions.length, 0);

    const wrong = await call('POST', '/auth/accept-invite', {
      body: { identifier: '0771112222', code: 'WRONGCODE', password: 'driver-pass-1' },
    });
    assert.equal(wrong.status, 400);

    const driverToken = await accept('0771112222', inv.code);
    const me = await call('GET', '/me', { token: driverToken });
    assert.equal(me.json.user.role, 'driver');

    const reuse = await call('POST', '/auth/accept-invite', {
      body: { identifier: '0771112222', code: inv.code, password: 'driver-pass-1' },
    });
    assert.equal(reuse.status, 400);
  });

  it('locks an invite after too many wrong codes', async () => {
    const { token } = await newOrg('inv2');
    const inv = await invite(token, { role: 'driver', name: 'Kamal Silva', identifier: 'kamal@example.com' });
    for (let i = 0; i < 5; i++) {
      const r = await call('POST', '/auth/accept-invite', {
        body: { identifier: 'kamal@example.com', code: 'ZZZZZZZZ', password: 'driver-pass-1' },
      });
      assert.equal(r.status, 400);
    }
    const right = await call('POST', '/auth/accept-invite', {
      body: { identifier: 'kamal@example.com', code: inv.code, password: 'driver-pass-1' },
    });
    assert.equal(right.status, 400);
  });

  it('does not return the code when RETURN_INVITE_CODES is off', async () => {
    const config = loadConfig({ NODE_ENV: 'test', BCRYPT_ROUNDS: '4', RETURN_INVITE_CODES: 'false' } as NodeJS.ProcessEnv);
    const quietDb = await openDb(config);
    await migrate(quietDb);
    const quiet = await buildApp(config, quietDb);
    try {
      const reg = await quiet.inject({
        method: 'POST', url: '/api/v1/auth/register-owner',
        payload: { orgName: 'Quiet', name: 'Quinn', identifier: 'quinn@example.com', password: 'a-long-password' },
      });
      const token = JSON.parse(reg.body).accessToken;
      const r = await quiet.inject({
        method: 'POST', url: '/api/v1/team/invites', headers: { authorization: `Bearer ${token}` },
        payload: { role: 'driver', name: 'Dee Driver', identifier: 'dee@example.com' },
      });
      assert.equal(r.statusCode, 201);
      assert.ok(!('code' in JSON.parse(r.body)));
    } finally {
      await quiet.close();
      await quietDb.close();
    }
  });

  it('only the owner invites managers, and a manager needs permissions', async () => {
    const { token } = await newOrg('inv3');
    const none = await call('POST', '/team/invites', {
      token, body: { role: 'manager', name: 'Mala Mgr', identifier: 'mala@example.com' },
    });
    assert.equal(none.status, 400);

    const inv = await invite(token, { role: 'manager', name: 'Mala Mgr', identifier: 'mala@example.com', preset: 'dispatcher' });
    const managerToken = await accept('mala@example.com', inv.code);

    const byManager = await call('POST', '/team/invites', {
      token: managerToken, body: { role: 'manager', name: 'Third Mgr', identifier: 'third@example.com', preset: 'full' },
    });
    assert.equal(byManager.status, 403);
    // A dispatcher can invite drivers.
    const driver = await call('POST', '/team/invites', {
      token: managerToken, body: { role: 'driver', name: 'Dan Driver', identifier: '0779990000' },
    });
    assert.equal(driver.status, 201);
  });

  it('drivers cannot see the team', async () => {
    const { token } = await newOrg('inv4');
    const inv = await invite(token, { role: 'driver', name: 'Ravi Driver', identifier: '0775550000' });
    const driverToken = await accept('0775550000', inv.code);
    const r = await call('GET', '/team', { token: driverToken });
    assert.equal(r.status, 403);
  });

  it('disabling a person signs them out at once', async () => {
    const { token } = await newOrg('dis');
    const inv = await invite(token, { role: 'driver', name: 'Sunil Driver', identifier: '0774440000' });
    const driverToken = await accept('0774440000', inv.code);
    assert.equal((await call('GET', '/me', { token: driverToken })).status, 200);

    const team = await call('GET', '/team', { token });
    const member = team.json.members.find((m: Json) => m.role === 'driver');
    const patch = await call('PATCH', `/team/${member.id}`, { token, body: { status: 'disabled' } });
    assert.equal(patch.status, 200);

    assert.equal((await call('GET', '/me', { token: driverToken })).status, 401);
    const login = await call('POST', '/auth/login', { body: { identifier: '0774440000', password: 'driver-pass-1' } });
    assert.equal(login.status, 403);
  });

  it('changing a manager preset takes effect without signing in again', async () => {
    const { token } = await newOrg('perm');
    const inv = await invite(token, { role: 'manager', name: 'Fay Fleet', identifier: 'fay@example.com', preset: 'fleet' });
    const fayToken = await accept('fay@example.com', inv.code);
    assert.equal((await call('POST', '/vehicles', { token: fayToken, body: vehicle('FF-0001') })).status, 201);
    assert.equal((await call('GET', '/team', { token: fayToken })).status, 403);

    const team = await call('GET', '/team', { token });
    const fay = team.json.members.find((m: Json) => m.name === 'Fay Fleet');
    await call('PATCH', `/team/${fay.id}`, { token, body: { preset: 'dispatcher' } });
    assert.equal((await call('POST', '/vehicles', { token: fayToken, body: vehicle('FF-0002') })).status, 403);
    assert.equal((await call('GET', '/team', { token: fayToken })).status, 200);
  });

  it('protects the owner account and yourself', async () => {
    const { token, ownerId } = await newOrg('own');
    assert.equal((await call('PATCH', `/team/${ownerId}`, { token, body: { status: 'disabled' } })).status, 400);
  });
});

describe('vehicles', () => {
  it('creates, lists, updates and retires a vehicle', async () => {
    const { token } = await newOrg('veh1');
    const created = await call('POST', '/vehicles', {
      token, body: vehicle('cab-1234', { loadKg: 3500, insuranceEnds: '2027-03-31' }),
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.vehicle.plate, 'CAB-1234');
    assert.equal(created.json.vehicle.insuranceEnds, '2027-03-31');

    const dup = await call('POST', '/vehicles', { token, body: vehicle('CAB-1234') });
    assert.equal(dup.status, 409);

    const upd = await call('PATCH', `/vehicles/${created.json.vehicle.id}`, { token, body: { odometerKm: 1500, nextServiceDate: '2027-01-15' } });
    assert.equal(upd.status, 200);
    assert.equal(upd.json.vehicle.odometerKm, 1500);
    assert.equal(upd.json.vehicle.nextServiceDate, '2027-01-15');

    await call('PATCH', `/vehicles/${created.json.vehicle.id}`, { token, body: { active: false } });
    assert.equal((await call('GET', '/vehicles', { token })).json.vehicles.length, 0);
    assert.equal((await call('GET', '/vehicles?all=true', { token })).json.vehicles.length, 1);
  });

  it('validates input', async () => {
    const { token } = await newOrg('veh2');
    const bad = await call('POST', '/vehicles', { token, body: vehicle('X1', { type: 'spaceship' }) });
    assert.equal(bad.status, 400);
    const badDate = await call('POST', '/vehicles', { token, body: vehicle('DATE-1', { insuranceEnds: '2027-02-31' }) });
    assert.equal(badDate.status, 400);
    const unknown = await call('POST', '/vehicles', { token, body: vehicle('UNK-1', { homePlaceId: '11111111-1111-4111-8111-111111111111' }) });
    assert.equal(unknown.status, 400);
  });

  it('a driver cannot list or create vehicles', async () => {
    const { token } = await newOrg('veh3');
    const inv = await invite(token, { role: 'driver', name: 'Driver Dave', identifier: '0773330000' });
    const driverToken = await accept('0773330000', inv.code);
    assert.equal((await call('GET', '/vehicles', { token: driverToken })).status, 403);
    assert.equal((await call('POST', '/vehicles', { token: driverToken, body: vehicle('DD-1') })).status, 403);
  });

  it('keeps organisations apart', async () => {
    const a = await newOrg('isoa');
    const b = await newOrg('isob');
    const created = await call('POST', '/vehicles', { token: a.token, body: vehicle('ISO-1') });
    const id = created.json.vehicle.id;
    assert.equal((await call('GET', `/vehicles/${id}`, { token: b.token })).status, 404);
    assert.equal((await call('PATCH', `/vehicles/${id}`, { token: b.token, body: { odometerKm: 9 } })).status, 404);
    assert.equal((await call('GET', '/vehicles', { token: b.token })).json.vehicles.length, 0);
    // The same plate is fine in another organisation.
    assert.equal((await call('POST', '/vehicles', { token: b.token, body: vehicle('ISO-1') })).status, 201);
  });
});

describe('places', () => {
  const yard = { name: 'Main Yard', kind: 'yard', lat: 6.9271, lng: 79.8612, radiusM: 150, canStartShift: true, canEndShift: true };

  it('owner manages places, a driver can read them but not change them', async () => {
    const { token } = await newOrg('pl1');
    const created = await call('POST', '/places', { token, body: yard });
    assert.equal(created.status, 201);
    assert.equal(created.json.place.radiusM, 150);

    const inv = await invite(token, { role: 'driver', name: 'Place Driver', identifier: '0772220000' });
    const driverToken = await accept('0772220000', inv.code);
    const list = await call('GET', '/places', { token: driverToken });
    assert.equal(list.status, 200);
    assert.equal(list.json.places.length, 1);
    assert.equal((await call('POST', '/places', { token: driverToken, body: yard })).status, 403);
    assert.equal((await call('DELETE', `/places/${created.json.place.id}`, { token: driverToken })).status, 403);
  });

  it('validates coordinates and updates fields', async () => {
    const { token } = await newOrg('pl2');
    assert.equal((await call('POST', '/places', { token, body: { ...yard, lat: 123 } })).status, 400);
    assert.equal((await call('POST', '/places', { token, body: { ...yard, radiusM: 5 } })).status, 400);
    const created = await call('POST', '/places', { token, body: yard });
    const upd = await call('PATCH', `/places/${created.json.place.id}`, { token, body: { radiusM: 200, notes: 'Gate B' } });
    assert.equal(upd.status, 200);
    assert.equal(upd.json.place.radiusM, 200);
    assert.equal(upd.json.place.notes, 'Gate B');
    assert.equal(upd.json.place.name, 'Main Yard');
  });

  it('a vehicle home place must belong to the same organisation, and deleting the place clears it', async () => {
    const a = await newOrg('pl3a');
    const b = await newOrg('pl3b');
    const place = await call('POST', '/places', { token: a.token, body: yard });
    const placeId = place.json.place.id;
    assert.equal((await call('POST', '/vehicles', { token: b.token, body: vehicle('HOME-B', { homePlaceId: placeId }) })).status, 400);
    const v = await call('POST', '/vehicles', { token: a.token, body: vehicle('HOME-A', { homePlaceId: placeId }) });
    assert.equal(v.status, 201);
    assert.equal((await call('DELETE', `/places/${placeId}`, { token: a.token })).status, 204);
    const after = await call('GET', `/vehicles/${v.json.vehicle.id}`, { token: a.token });
    assert.equal(after.json.vehicle.homePlaceId, null);
    assert.equal((await call('GET', `/places/${placeId}`, { token: b.token })).status, 404);
  });
});
