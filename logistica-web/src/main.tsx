import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'leaflet/dist/leaflet.css';
import './styles.css';
import { App } from './App.js';
import { TrackingPage } from './track/TrackingPage.js';
import { restoreSession } from './session.js';

// /t/<secret> is the page a customer opens from their tracking link. It has no sign-in and must not touch one.
const customerLink = /^\/t\/([^/]+)\/?$/.exec(window.location.pathname);
if (!customerLink) void restoreSession();
createRoot(document.getElementById('root')!).render(
  <StrictMode>{customerLink ? <TrackingPage token={decodeURIComponent(customerLink[1]!)} /> : <App />}</StrictMode>,
);
