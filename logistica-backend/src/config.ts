import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('127.0.0.1'),
  DATABASE_URL: z.string().optional(),
  JWT_SECRET: z.string().optional(),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://localhost:8081'),
  RETURN_INVITE_CODES: bool.optional(),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  ACCESS_TOKEN_MINUTES: z.coerce.number().int().min(1).default(15),
  REFRESH_TOKEN_DAYS: z.coerce.number().int().min(1).default(30),
  INVITE_HOURS: z.coerce.number().int().min(1).default(72),
  // Where customers open their tracking link. The page is served by the web app.
  PUBLIC_WEB_URL: z.string().url().default('http://localhost:5173'),
});

export type Config = {
  env: 'development' | 'test' | 'production';
  port: number;
  host: string;
  databaseUrl: string | undefined;
  jwtSecret: string;
  corsOrigins: string[];
  returnInviteCodes: boolean;
  bcryptRounds: number;
  accessTokenMinutes: number;
  refreshTokenDays: number;
  inviteHours: number;
  publicWebUrl: string;
};

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const e = schema.parse(source);
  const production = e.NODE_ENV === 'production';
  if (production && (!e.JWT_SECRET || e.JWT_SECRET.length < 32)) {
    throw new Error('JWT_SECRET must be set to at least 32 characters in production');
  }
  if (production && !e.DATABASE_URL) {
    throw new Error('DATABASE_URL must be set in production');
  }
  return {
    env: e.NODE_ENV,
    port: e.PORT,
    host: e.HOST,
    databaseUrl: e.DATABASE_URL || undefined,
    // Outside production a missing secret is replaced by a random one, so tokens die on restart.
    jwtSecret: e.JWT_SECRET && e.JWT_SECRET.length >= 32 ? e.JWT_SECRET : randomBytes(48).toString('base64url'),
    corsOrigins: e.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    returnInviteCodes: e.RETURN_INVITE_CODES ?? !production,
    bcryptRounds: e.BCRYPT_ROUNDS,
    accessTokenMinutes: e.ACCESS_TOKEN_MINUTES,
    refreshTokenDays: e.REFRESH_TOKEN_DAYS,
    inviteHours: e.INVITE_HOURS,
    publicWebUrl: e.PUBLIC_WEB_URL.replace(/\/+$/, ''),
  };
}
