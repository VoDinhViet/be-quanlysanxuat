import {
  AuthenticationStorage,
  type RefreshTokenRecord,
  type RefreshTokenStore,
} from '@nestjs/authentication';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';

import { DRIZZLE } from '../../database/database.module.js';
import type { Database } from '../../database/database.type.js';
import { authSessions, refreshTokens } from '../../database/schemas/index.js';

/**
 * Kho refresh token của `@nestjs/authentication` trên PostgreSQL: một "họ" token là một dòng
 * `auth_sessions`, mỗi token là một dòng `refresh_tokens`.
 *
 * Rules:
 * - Mỗi token mang claim `sid` (mã phiên do `AuthService` sinh lúc đăng nhập); dòng phiên được tạo
 *   ở token đầu tiên của họ với `id = sid`.
 * - "Dùng một lần" là một câu UPDATE có điều kiện nên đúng khi nhiều request làm mới song song.
 * - `userId` của thư viện chính là id credential (claim `sub`).
 */
@Injectable()
export class RefreshTokenRepository implements RefreshTokenStore {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ refreshTokens: this });
  }

  async getRefreshToken(id: string): Promise<RefreshTokenRecord | undefined> {
    const [storedToken] = await this.db
      .select({
        id: refreshTokens.id,
        claims: refreshTokens.claims,
        createdAt: refreshTokens.createdAt,
        expiresAt: refreshTokens.expiresAt,
        usedAt: refreshTokens.usedAt,
        familyId: authSessions.familyId,
        userId: authSessions.credentialId,
        familyExpiresAt: authSessions.expiresAt,
      })
      .from(refreshTokens)
      .innerJoin(authSessions, eq(authSessions.id, refreshTokens.sessionId))
      .where(eq(refreshTokens.id, id));

    if (!storedToken) {
      return undefined;
    }

    return { ...storedToken, usedAt: storedToken.usedAt ?? undefined };
  }

  async saveRefreshToken(record: RefreshTokenRecord): Promise<void> {
    const { claims } = record;
    const sessionId = claims?.sid;

    if (!claims || typeof sessionId !== 'string') {
      throw new Error('Refresh token claims must carry the session id (sid)');
    }

    await this.db.transaction(async (tx) => {
      await tx
        .insert(authSessions)
        .values({
          id: sessionId,
          credentialId: record.userId,
          familyId: record.familyId,
          expiresAt: record.familyExpiresAt,
        })
        .onConflictDoNothing({ target: authSessions.id });

      await tx.insert(refreshTokens).values({
        id: record.id,
        sessionId,
        claims,
        expiresAt: record.expiresAt,
        createdAt: record.createdAt,
      });
    });
  }

  async markRefreshTokenUsed(id: string, at: Date): Promise<boolean> {
    const updated = await this.db
      .update(refreshTokens)
      .set({ usedAt: at })
      .where(and(eq(refreshTokens.id, id), isNull(refreshTokens.usedAt)))
      .returning({ id: refreshTokens.id });

    return updated.length === 1;
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    await this.db
      .update(authSessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(authSessions.familyId, familyId),
          isNull(authSessions.revokedAt),
        ),
      );
  }

  async isRefreshTokenFamilyRevoked(familyId: string): Promise<boolean> {
    const [session] = await this.db
      .select({ revokedAt: authSessions.revokedAt })
      .from(authSessions)
      .where(eq(authSessions.familyId, familyId));

    return session?.revokedAt instanceof Date;
  }

  async revokeUserRefreshTokens(credentialId: string): Promise<void> {
    await this.db
      .update(authSessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(authSessions.credentialId, credentialId),
          isNull(authSessions.revokedAt),
        ),
      );
  }
}
