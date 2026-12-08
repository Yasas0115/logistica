import { API_URL } from '../session.js';
import type { Tracking } from './model.js';

/** The link is unknown, replaced, or older than a week after the delivery ended. */
export class LinkEnded extends Error {}
/** The server could not be reached. The page keeps what it has and tries again. */
export class Offline extends Error {}

async function call(token: string, path: string, init?: RequestInit): Promise<Tracking> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/v1/public/track/${encodeURIComponent(token)}${path}`, {
      ...init,
      headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}) },
      cache: 'no-store',
    });
  } catch {
    throw new Offline();
  }
  if (res.status === 404) throw new LinkEnded();
  const json = (await res.json().catch(() => ({}))) as Tracking & { message?: string };
  if (!res.ok) {
    if (res.status === 429) throw new Error('Too many tries. Wait a minute and try again.');
    throw new Error(json.message ?? 'Something went wrong. Please try again.');
  }
  return json;
}

export const fetchTracking = (token: string) => call(token, '');

export const shareLocation = (token: string, body: { lat: number; lng: number; accuracyM?: number; address?: string; note?: string }) =>
  call(token, '/location', { method: 'POST', body: JSON.stringify(body) });

export const sendFeedback = (token: string, body: { rating: number; comment?: string }) =>
  call(token, '/feedback', { method: 'POST', body: JSON.stringify(body) });
