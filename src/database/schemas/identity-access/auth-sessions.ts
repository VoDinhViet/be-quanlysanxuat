import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { credentials } from './credentials.js';
import { createdAtColumn } from '../_shared/columns.js';

/**
 * Một lần đăng nhập (một thiết bị). Access token mang `id` này trong claim `sid`, nên đăng xuất
 * hoặc tắt tài khoản chỉ cần đặt `revokedAt` là mọi access token của phiên mất hiệu lực ngay.
 *
 * Rules:
 * - `id` do ứng dụng sinh lúc đăng nhập (không có default), không phải do DB.
 * - `familyId` là mã "họ" refresh token của `@nestjs/authentication`; thu hồi một họ là thu hồi
 *   đúng một phiên.
 * - `expiresAt` là hạn tuyệt đối tính từ lúc đăng nhập, làm mới token không kéo dài nó.
 * - Xoá credential thì phiên và refresh token của nó đi theo (`cascade`).
 */
export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid('id').primaryKey(),
    credentialId: uuid('credential_id')
      .notNull()
      .references(() => credentials.id, { onDelete: 'cascade' }),
    familyId: text('family_id').notNull().unique(),
    expiresAt: timestamp('expires_at').notNull(),
    revokedAt: timestamp('revoked_at'),
    ...createdAtColumn,
  },
  (table) => [
    index('idx_auth_sessions_credential_id').on(table.credentialId),
    index('idx_auth_sessions_expires_at').on(table.expiresAt),
  ],
);
