import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import { Inject, Injectable } from '@nestjs/common';

import { DRIZZLE } from '../../database/database.module.js';
import type { Database } from '../../database/database.type.js';
import { findSessionIdentity } from './session-identity.query.js';
import type { JwtPayloadType } from './types/jwt-payload.type.js';

/**
 * Xác thực `Authorization: Bearer <JWT>` rồi đối chiếu DB ở mỗi request bằng một truy vấn.
 *
 * Rules:
 * - Phiên (`sid`) không còn hiệu lực thì trả `null` (401), không chờ access token hết hạn. See
 *   `findSessionIdentity`.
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

    return findSessionIdentity(this.db, sub, sid);
  }
}
