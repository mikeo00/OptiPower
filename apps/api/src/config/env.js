import dotenv from 'dotenv';
import { z } from 'zod';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
dotenv.config({ path: resolve(apiDirectory, '.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1),
  ACCESS_TOKEN_SECRET: z.string().min(32),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  MODELLED_RETENTION_DAYS: z.coerce.number().int().min(100).default(400),
  LOG_LEVEL: z.string().default('info'),
  RABBITMQ_URL: z.string().optional().default(''),
  RESEND_API_KEY: z.string().trim().optional().default(''),
  EMAIL_FROM: z.string().default('onboarding@resend.dev'),
  CONTACT_EMAIL: z.string().optional().default(''),
  SENTRY_DSN: z.string().optional().default(''),
}).refine((values) => values.NODE_ENV !== 'production' || !values.ACCESS_TOKEN_SECRET.startsWith('local-development-secret'), {
  message: 'Set your own random secret in production; the sample value is public',
  path: ['ACCESS_TOKEN_SECRET'],
});

const result = envSchema.safeParse(process.env);
if (!result.success) {
  console.error('Invalid environment configuration:', result.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = result.data;
