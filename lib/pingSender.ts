import { ApiError, type ApiClient } from './api';
import type { QueuedPing, SendResult } from './queue';

export function makePingSender(api: ApiClient) {
  return async (batch: QueuedPing[]): Promise<SendResult> => {
    try {
      await api.post('/shifts/current/pings', { pings: batch });
      return 'ok';
    } catch (e) {
      if (!(e instanceof ApiError)) return 'retry';
      // No shift any more, or the server says these pings are malformed: they will never be accepted.
      if (e.status === 404 || e.status === 400 || e.status === 403) return 'drop';
      return 'retry';
    }
  };
}
