/**
 * Fills a development server with a demo company and drives two vehicles around Colombo,
 * so the live board has something to show. Needs the API running (npm run dev).
 *
 *   npm run demo                 drive two vehicles around
 *   npm run demo -- --setup-only create the company, drivers and vehicles only (to try the crew app)
 *
 * The accounts below are throw-away values for local development only.
 */
const API = (process.env.DEMO_API ?? 'http://localhost:4000') + '/api/v1';
const OWNER = { identifier: 'demo@logistica.test', password: 'demo-pass-1234' };
const DRIVERS = [
  { name: 'Nimal Perera', identifier: 'nimal@logistica.test', plate: 'DEMO-101' },
  { name: 'Kamal Silva', identifier: 'kamal@logistica.test', plate: 'DEMO-102' },
];
const PASSWORD = 'demo-pass-1234';

type Json = Record<string, any>;
async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(API + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json: Json = res.status === 204 ? {} : await res.json().catch(() => ({}));
  return { status: res.status, json };
}
async function ok(method: string, path: string, token?: string, body?: unknown) {
  const r = await call(method, path, token, body);
  if (r.status >= 300) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rad = (d: number) => (d * Math.PI) / 180;
const dist = (a: Pt, b: Pt) => {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
};
type Pt = { lat: number; lng: number };

const YARD: Pt = { lat: 6.9344, lng: 79.8428 };
const WAREHOUSE: Pt = { lat: 6.9497, lng: 79.8581 };
const CUSTOMER: Pt = { lat: 6.9201, lng: 79.8673 };
const PORT: Pt = { lat: 6.9408, lng: 79.8478 };

async function signIn(identifier: string, password: string) {
  return (await ok('POST', '/auth/login', undefined, { identifier, password })).accessToken as string;
}

async function ensureOwner() {
  const r = await call('POST', '/auth/register-owner', undefined, { orgName: 'Demo Logistics', name: 'Demo Owner', ...OWNER });
  if (r.status === 201) return r.json.accessToken as string;
  if (r.status === 409) return signIn(OWNER.identifier, OWNER.password);
  throw new Error(`register failed: ${r.status} ${JSON.stringify(r.json)}`);
}

async function ensurePlace(owner: string, existing: Json[], body: Json) {
  return existing.find((p) => p.name === body.name) ?? (await ok('POST', '/places', owner, body)).place;
}

async function ensureDriver(owner: string, d: (typeof DRIVERS)[number]) {
  const login = await call('POST', '/auth/login', undefined, { identifier: d.identifier, password: PASSWORD });
  if (login.status === 200) return login.json.accessToken as string;
  const inv = await ok('POST', '/team/invites', owner, { role: 'driver', name: d.name, identifier: d.identifier });
  if (!inv.code) throw new Error('The server does not return invite codes. Set RETURN_INVITE_CODES=true for the demo.');
  return (await ok('POST', '/auth/accept-invite', undefined, { identifier: d.identifier, code: inv.code, password: PASSWORD })).accessToken as string;
}

/** Drive in a straight line, one GPS ping a second, at about 40 m/s (144 km/h, fast on purpose so the demo is short). */
async function drive(token: string, from: Pt, to: Pt, speedMps = 40) {
  const total = dist(from, to);
  const steps = Math.max(1, Math.round(total / speedMps));
  for (let i = 1; i <= steps; i++) {
    const f = i / steps;
    const p = { lat: from.lat + (to.lat - from.lat) * f, lng: from.lng + (to.lng - from.lng) * f };
    await ok('POST', '/shifts/current/pings', token, {
      pings: [{ ...p, recordedAt: new Date().toISOString(), accuracyM: 6 }],
    });
    await sleep(1000);
  }
}

async function leg(token: string, from: Pt, to: { placeId: string; at: Pt }, purpose: string) {
  await ok('POST', '/shifts/current/legs', token, { toPlaceId: to.placeId, purpose });
  await drive(token, from, to.at);
  await ok('POST', '/shifts/current/legs/current/arrive', token, { ...to.at, accuracyM: 6 });
  return to.at;
}

async function main() {
  const owner = await ensureOwner();
  const places = (await ok('GET', '/places', owner)).places as Json[];
  const yard = await ensurePlace(owner, places, { name: 'Demo Yard', kind: 'yard', ...YARD, radiusM: 150, canStartShift: true, canEndShift: true });
  const warehouse = await ensurePlace(owner, places, { name: 'Pettah Warehouse', kind: 'warehouse', ...WAREHOUSE, radiusM: 100 });
  const customer = await ensurePlace(owner, places, { name: 'Dehiwala Customer', kind: 'customer', ...CUSTOMER, radiusM: 80 });
  const port = await ensurePlace(owner, places, { name: 'Harbour Gate 2', kind: 'port', ...PORT, radiusM: 120 });

  const vehicles = (await ok('GET', '/vehicles?all=true', owner)).vehicles as Json[];
  const tokens: string[] = [];
  const plateToId = new Map<string, string>();
  for (const d of DRIVERS) {
    const v = vehicles.find((x) => x.plate === d.plate)
      ?? (await ok('POST', '/vehicles', owner, { plate: d.plate, makeModel: 'Isuzu NPR', type: 'truck', fuelType: 'diesel', odometerKm: 20_000, homePlaceId: yard.id })).vehicle;
    plateToId.set(d.plate, v.id);
    tokens.push(await ensureDriver(owner, d));
  }

  if (process.argv.includes('--setup-only')) {
    console.log(`Demo company ready. Sign in on the crew app as ${DRIVERS[0]!.identifier} with the demo password, or as ${OWNER.identifier} on the web console.`);
    return;
  }

  const start = async (i: number) => {
    const token = tokens[i]!;
    const open = await call('GET', '/shifts/current', token);
    if (open.status === 200) {
      console.log(`${DRIVERS[i]!.name} already has a shift open. Delete logistica-backend/.data to reset the demo.`);
      return null;
    }
    const v = (await ok('GET', `/vehicles/${plateToId.get(DRIVERS[i]!.plate)}`, owner)).vehicle;
    const shift = (await ok('POST', '/shifts', token, { vehicleId: v.id, ...YARD, accuracyM: 6, odometerKm: v.odometerKm, fuelPct: 85 })).shift;
    return { token, odometer: v.odometerKm as number, shiftId: shift.id as string };
  };

  // A customer delivery for each driver, with a tracking link to open in a browser.
  const delivery = async (customerName: string, address: string, shiftId: string) => {
    const r = await ok('POST', '/deliveries', owner, { customerName, address, items: '12 cartons', ...CUSTOMER });
    await ok('POST', `/deliveries/${r.delivery.id}/assign`, owner, { shiftId });
    console.log(`Tracking link for ${customerName} (${r.delivery.reference}): ${r.trackingUrl}`);
    return r.delivery.id as string;
  };
  const deliveryLeg = async (token: string, from: Pt, deliveryId: string) => {
    await ok('POST', '/shifts/current/legs', token, { deliveryId });
    await drive(token, from, CUSTOMER);
    await ok('POST', '/shifts/current/legs/current/arrive', token, { ...CUSTOMER, accuracyM: 6, note: 'Left at the front desk' });
    return CUSTOMER;
  };

  console.log('Open the console and watch the board. Press Ctrl+C to stop.');

  // Nimal: a normal day that ends parked in the yard.
  const nimal = async () => {
    const s = await start(0);
    if (!s) return;
    let at = YARD;
    const order = await delivery('Greenfield Supermarket', '14 Mill Road, Dehiwala', s.shiftId);
    at = await leg(s.token, at, { placeId: warehouse.id, at: WAREHOUSE }, 'pickup');
    at = await deliveryLeg(s.token, at, order);
    at = await leg(s.token, at, { placeId: yard.id, at: YARD }, 'return');
    await ok('POST', '/shifts/current/handover', s.token, { ...YARD, accuracyM: 6, odometerKm: s.odometer + 14, fuelPct: 60, keysHandedOver: true, bay: 'A2' });
    console.log('Nimal handed over in the yard.');
  };

  // Kamal: breaks down on the way, then parks at the customer's gate and waits for a manager.
  const kamal = async () => {
    await sleep(8000);
    const s = await start(1);
    if (!s) return;
    let at = YARD;
    const order = await delivery('Harbour Pharmacy', '3 Harbour Rd, Dehiwala', s.shiftId);
    at = await leg(s.token, at, { placeId: port.id, at: PORT }, 'transfer');
    await ok('POST', '/shifts/current/legs', s.token, { deliveryId: order });
    const mid = { lat: (PORT.lat + CUSTOMER.lat) / 2, lng: (PORT.lng + CUSTOMER.lng) / 2 };
    await drive(s.token, at, mid);
    await ok('POST', '/shifts/current/events', s.token, { kind: 'breakdown', note: 'Overheating, waiting for a mechanic', ...mid });
    await sleep(25_000);
    await ok('POST', '/shifts/current/events', s.token, { kind: 'resume' });
    await drive(s.token, mid, CUSTOMER);
    await ok('POST', '/shifts/current/legs/current/arrive', s.token, { ...CUSTOMER, accuracyM: 6, note: 'Handed to the pharmacist' });
    await ok('POST', '/shifts/current/handover', s.token, {
      ...CUSTOMER, accuracyM: 6, odometerKm: s.odometer + 9, fuelPct: 30, keysHandedOver: true, bay: 'Street, outside gate', notes: 'Customer yard was full',
    });
    console.log('Kamal parked away from the yard. Accept or send back his handover in the console.');
  };

  await Promise.all([nimal(), kamal()]);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
