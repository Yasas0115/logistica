import { ApiError } from './api';

/** A message a driver can act on. */
export function messageOf(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.isNetwork) return 'No connection. Check your signal and try again.';
    return e.message;
  }
  return 'Something went wrong. Try again.';
}
