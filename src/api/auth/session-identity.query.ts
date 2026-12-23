import { and, eq, gt, isNull, ne } from 'drizzle-orm';

import type { Database } from '../../database/database.type.js';
import {
  authSessions,
  credentials,
  UserStatus,
  users,
} from '../../database/schemas/index.js';
import type { JwtPayloadType } from './types/jwt-payload.type.js';

export async function findSessionIdentity(
  db: Database,
  credentialId: string,
  sessionId: string,
): Promise<JwtPayloadType | null> {
  const [identity] = await db
    .select({
      sub: credentials.id,
      userId: credentials.userId,
      username: credentials.username,
      email: credentials.email,
    })
    .from(authSessions)
    .innerJoin(credentials, eq(credentials.id, authSessions.credentialId))
    .innerJoin(users, eq(users.id, credentials.userId))
    .where(
      and(
        eq(authSessions.id, sessionId),
        eq(authSessions.credentialId, credentialId),
        isNull(authSessions.revokedAt),
        gt(authSessions.expiresAt, new Date()),
        eq(credentials.credentialEnabled, true),
        isNull(users.deletedAt),
        ne(users.status, UserStatus.RESIGNED),
      ),
    )
    .limit(1);

  return identity ? { ...identity, sessionId } : null;
}
