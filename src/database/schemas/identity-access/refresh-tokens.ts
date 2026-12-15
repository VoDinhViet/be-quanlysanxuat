import {
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { authSessions } from './auth-sessions.js';
import { createdAtColumn } from '../_shared/columns.js';

/**
 * Refresh token của `@nestjs/authentication`, dùng một lần: mỗi lần làm mới đánh dấu `usedAt` rồi
 * cấp token kế tiếp trong cùng phiên.
 *
 * Rules:
 * - `id` là SHA-256 của token; token thô không bao giờ được lưu.
 * - `claims` là claims của access token cấp kèm token này (thư viện cho đổi theo từng token).
 */
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: text('id').primaryKey(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => authSessions.id, { onDelete: 'cascade' }),
    claims: jsonb('claims').$type<Record<string, unknown>>().notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    usedAt: timestamp('used_at'),
    ...createdAtColumn,
  },
  (table) => [index('idx_refresh_tokens_session_id').on(table.sessionId)],
);
