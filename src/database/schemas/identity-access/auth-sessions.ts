import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { credentials } from './credentials.js';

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
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_auth_sessions_credential_id').on(table.credentialId),
    index('idx_auth_sessions_expires_at').on(table.expiresAt),
  ],
);
