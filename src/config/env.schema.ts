import type { Duration } from '@nestjs/authentication';
import { join } from 'node:path';
import { z } from 'zod';

import { Environment } from '../constants/app.constant.js';

const tokenLifetime = (fallback: string) =>
  z
    .string()
    .regex(/^[1-9]\d*(ms|s|m|h|d|w)$/)
    .default(fallback)
    .transform((value) => value as Duration);

const DEFAULT_MAX_UPLOAD_BYTES = 95 * 1024 * 1024;

export const envSchema = z.object({
  NODE_ENV: z.enum(Environment).default(Environment.LOCAL),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  APP_NAME: z.string().default('app'),
  APP_CORS_ORIGIN: z
    .string()
    .optional()
    .transform((origins) => (origins ? origins.split(',') : true)),

  DATABASE_URL: z.string().min(1),
  DATABASE_MAX_CONNECTIONS: z.coerce.number().int().min(1).default(10),
  DATABASE_SSL_MODE: z
    .enum(['false', 'true', 'require', 'allow', 'prefer', 'verify-full'])
    .default('false')
    .transform((mode) =>
      mode === 'false' ? undefined : mode === 'true' ? true : mode,
    ),

  REDIS_URL: z.string().min(1),

  AUTH_JWT_SECRET: z.string().min(32),
  AUTH_JWT_TOKEN_EXPIRES_IN: tokenLifetime('15m'),
  AUTH_REFRESH_TOKEN_EXPIRES_IN: tokenLifetime('7d'),

  UPLOAD_DRIVER: z.enum(['local']).default('local'),
  UPLOAD_DIR: z.string().default(join(process.cwd(), 'uploads')),
  UPLOAD_MAX_IMAGE_SIZE: z.coerce
    .number()
    .int()
    .min(1)
    .default(DEFAULT_MAX_UPLOAD_BYTES),
  UPLOAD_MAX_DOCUMENT_SIZE: z.coerce
    .number()
    .int()
    .min(1)
    .default(DEFAULT_MAX_UPLOAD_BYTES),
  UPLOAD_ORPHAN_TTL: z.coerce
    .number()
    .int()
    .min(1)
    .default(24 * 60 * 60),
  UPLOAD_DRAFT_TTL: z.coerce
    .number()
    .int()
    .min(1)
    .default(30 * 24 * 60 * 60),
});

export type Env = z.infer<typeof envSchema>;
