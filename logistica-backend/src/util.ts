import { z } from 'zod';

export function normalizePhone(raw: string): string | null {
  const v = raw.replace(/[\s\-().]/g, '');
  return /^\+?[0-9]{7,15}$/.test(v) ? v : null;
}

export type Identifier = { email: string } | { phone: string };

/** A sign-in name is an email address or a phone number. */
export function parseIdentifier(raw: string): Identifier | null {
  const v = raw.trim();
  if (v.includes('@')) {
    return z.string().email().safeParse(v).success ? { email: v.toLowerCase() } : null;
  }
  const phone = normalizePhone(v);
  return phone ? { phone } : null;
}

export const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'Invalid id');
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
  }, 'Not a real date');

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string) {
    super(message ?? code);
  }
}
