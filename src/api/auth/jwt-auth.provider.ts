import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, ne } from 'drizzle-orm';

import { DRIZZLE } from '../../database/database.module.js';
import type { Database } from '../../database/database.type.js';
import {
  authSessions,
  credentials,
  UserStatus,
  users,
} from '../../database/schemas/index.js';
import type { JwtPayloadType } from './types/jwt-payload.type.js';

/**
 * Xác thực `Authorization: Bearer <JWT>` rồi đối chiếu DB ở mỗi request bằng một truy vấn.
 *
 * Rules:
 * - Phiên (`sid`) đã thu hồi hoặc quá hạn, tài khoản bị tắt hay nhân sự nghỉ việc thì trả `null`
 *   (401): đăng xuất và khoá tài khoản có hiệu lực ngay, không chờ access token hết hạn.
 * - Chữ ký, `exp`, issuer và audience do thư viện kiểm trước khi gọi `validate`.
 */
@Injectable()
export class JwtAuthProvider extends JwtBearerProvider<JwtPayloadType> {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    registry: AuthenticationRegistry,
  ) {
    super({ realm: 'qlsx' });
    registry.registerProvider(this);
  }

  protected async validate({
    sub,
    sid,
  }: JwtClaims): Promise<JwtPayloadType | null> {
    if (typeof sub !== 'string' || typeof sid !== 'string') {
      return null;
    }

    const [identity] = await this.db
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
          eq(authSessions.id, sid),
          eq(authSessions.credentialId, sub),
          isNull(authSessions.revokedAt),
          gt(authSessions.expiresAt, new Date()),
          eq(credentials.credentialEnabled, true),
          isNull(users.deletedAt),
          ne(users.status, UserStatus.RESIGNED),
        ),
      )
      .limit(1);

    return identity ? { ...identity, sessionId: sid } : null;
  }
}
