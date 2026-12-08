# Logistica web console

React + Vite + TypeScript. Today: sign in, and the live board (map, vehicles on the road, shift details,
accept or send back a handover). The map is Leaflet on OpenStreetMap tiles, all in `src/components/LiveMap.tsx`,
so it can be swapped for Google Maps without touching the rest.

```
npm install
cp .env.example .env     # VITE_API_URL, default http://localhost:4000
npm run dev              # http://localhost:5173 (the API allows this origin by default)
npm test                 # board state tests
npm run build
```

To see it working, start the API (`npm run dev` in `logistica-backend`), then `npm run demo` there.
It creates a demo company and drives two vehicles around Colombo. Sign in with the demo owner from
`logistica-backend/scripts/demo.ts`. Delete `logistica-backend/.data` to reset.

Sign-in is kept per browser tab (sessionStorage), because refresh tokens are single use and two tabs sharing one
would sign each other out.

## Customer tracking page

`/t/<secret>` is the page a customer opens from their tracking link. It needs no sign-in, shows the delivery's
state, the vehicle on a map while it is on its way, and lets the customer share a drop-off spot and rate the
delivery. `npm run demo` in `logistica-backend` prints two links. The server builds links from `PUBLIC_WEB_URL`.

When this app is hosted, every path must fall back to `index.html`, or opening a link directly returns a 404.

## Deliveries tab

The console has two sections, Live map and Deliveries. Deliveries lists every delivery with filters and search, shows a
detail panel (customer pin review, put on a vehicle, new link, cancel), and creates new ones. It updates live over the
same socket as the board. Creating, cancelling and reviewing a customer's pin need `deliveries.manage`; putting a delivery
on a vehicle needs `deliveries.manage` or `crew.assign`.

If port 4000 is refused on Windows (`EACCES`), it is in a reserved range (`netsh int ipv4 show excludedportrange protocol=tcp`).
Start the API with `PORT=4100` and the web app with `VITE_API_URL=http://localhost:4100`.
