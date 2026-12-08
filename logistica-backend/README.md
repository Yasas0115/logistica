# Logistica backend

Fastify + TypeScript API. Phase 1: sign-in, team and invites, vehicles, places. Phase 2: shifts, legs, GPS distance, handover, road events.

```
npm install
npm run dev        # http://localhost:4000, embedded Postgres in .data/pg when DATABASE_URL is empty
npm test           # API tests on an in-memory database
npm run typecheck
npm run build && npm start
```

Copy `.env.example` to `.env` to change settings. In production `DATABASE_URL` and a 32+ character `JWT_SECRET` are required.
Routes live under `/api/v1`, plus `GET /health`. Invite codes are only returned in the API response outside production until SMS/email delivery exists.

## Shifts (phase 2)

Driver: `POST /shifts` (start at a start place), `GET /shifts/current`, `POST /shifts/current/legs`,
`POST /shifts/current/legs/current/arrive|cancel`, `POST /shifts/current/pings` (batches of up to 100),
`POST /shifts/current/events` (fuel, breakdown, garage, delay, rest, resume), `POST /shifts/current/handover`.

Managers: `GET /shifts`, `GET /shifts/:id`, `GET /shifts/:id/track`, `POST /shifts/:id/handover/accept|reject`,
`GET /reports/daily-distance?from=&to=`.

Distance rules live in `src/tracking/distance.ts`: fixes worse than 50 m, parked jitter and GPS jumps are not counted.
Handover inside a yard (a place with "can end shift") closes the shift; anywhere else it waits for a manager.

## Live board (Socket.IO)

Connect to the same host with `io(url, { auth: { token: accessToken } })`. The server only pushes; drivers keep
sending pings and actions over HTTP. Managers with `crew.assign`, `deliveries.manage` or `reports.view` get:
`board:snapshot` (open shifts, on connect), `shift:started`, `shift:updated`, `shift:position`, `leg:updated`,
`vehicle:event`. Drivers get `handover:accepted` and `handover:rejected`.

The socket closes when the access token expires, when the person is disabled, or when their permissions change.
Refresh the token and reconnect. Running more than one server needs the Socket.IO Redis adapter (not added yet).
