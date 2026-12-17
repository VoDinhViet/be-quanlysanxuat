import type { Duration } from '@nestjs/authentication';
import { join } from 'node:path';
import { z } from 'zod';

import { Environment } from '../constants/app.constant.js';

// Dạng hạn `@nestjs/authentication` chấp nhận, ví dụ `15m`, `7d`.
const tokenLifetime = (fallback: string) =>
  z
    .string()
    .regex(/^[1-9]\d*(ms|s|m|h|d|w)$/)
    .default(fallback)
    .transform((value) => value as Duration);

const DEFAULT_MAX_UPLOAD_BYTES = 95 * 1024 * 1024;

/**
 * Mọi biến môi trường app đọc, kiểm một lần lúc khởi động qua
 * `ConfigModule.forRoot({ validationSchema })`.
 * Thiếu biến bắt buộc hay sai kiểu thì app dừng ngay; biến có `.default()` thì tuỳ chọn.
 * `ConfigService<Env, true>` trả giá trị đã ép kiểu, nên không còn `parseInt` rải rác.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(Environment).default(Environment.LOCAL),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  APP_NAME: z.string().default('app'),
  // Danh sách origin phân tách bằng dấu phẩy; bỏ trống = cho mọi origin.
  APP_CORS_ORIGIN: z
    .string()
    .optional()
    .transform((origins) => (origins ? origins.split(',') : true)),

  DATABASE_URL: z.string().min(1),
  DATABASE_MAX_CONNECTIONS: z.coerce.number().int().min(1).optional(),
  DATABASE_SSL_MODE: z
    .enum(['false', 'true', 'require', 'allow', 'prefer', 'verify-full'])
    .default('false')
    .transform((mode) =>
      mode === 'false' ? undefined : mode === 'true' ? true : mode,
    ),

  REDIS_URL: z.string().min(1),

  // Khoá ký HS256 của access token; thư viện từ chối khoá ngắn hơn 32 byte.
  AUTH_JWT_SECRET: z.string().min(32),
  AUTH_JWT_TOKEN_EXPIRES_IN: tokenLifetime('15m'),
  // Hạn tuyệt đối của một phiên đăng nhập, tính từ lúc đăng nhập.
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
  // Giây chờ trước khi dọn file upload chưa gắn vào chứng từ nào. Phải dài hơn thời gian một người
  // để dở form đã đính ảnh, kẻo xoá file mà form sắp tham chiếu.
  UPLOAD_ORPHAN_TTL: z.coerce
    .number()
    .int()
    .min(1)
    .default(24 * 60 * 60),
  // Thời gian giữ file nằm trong bản nháp form kể từ lần "Lưu nháp" cuối. Phải khớp
  // `FORM_DRAFT_TTL_DAYS` của FE.
  UPLOAD_DRAFT_TTL: z.coerce
    .number()
    .int()
    .min(1)
    .default(30 * 24 * 60 * 60),
});

export type Env = z.infer<typeof envSchema>;
