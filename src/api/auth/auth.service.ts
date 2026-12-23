import { randomUUID } from 'crypto';

import { type TokenPair, TokenService } from '@nestjs/authentication';
import { HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { compare } from 'bcryptjs';
import { and, eq, isNull, sql } from 'drizzle-orm';

import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database } from '../../database/database.type.js';
import {
  authSessions,
  credentials,
  UserStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import type { LoginReq } from './schemas/login.req.schema.js';
import type { RefreshTokenReq } from './schemas/refresh-token.req.schema.js';
import { JwtPayloadType } from './types/jwt-payload.type.js';
import { loginResSchema, type LoginRes } from './schemas/login.res.schema.js';

const DUMMY_PASSWORD_HASH =
  '$2b$10$sDH46QgAGlQvE9T2VwQPrOJ/gE340LF9KWNITu8dW8SrKqOXkhNWm';

@Injectable()
export class AuthService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly tokenService: TokenService,
  ) {}

  async login(body: LoginReq): Promise<LoginRes> {
    const credential = await this.db.query.credentials.findFirst({
      where: {
        OR: [
          {
            RAW: (table) => eq(sql`lower(${table.username})`, body.identifier),
          },
          { email: body.identifier },
        ],
      },
    });

    const isPasswordValid = await compare(
      body.password,
      credential?.password ?? DUMMY_PASSWORD_HASH,
    );

    if (!credential || !isPasswordValid) {
      throw new AppException(ErrorCode.E004, HttpStatus.UNAUTHORIZED);
    }

    await this.ensureCredentialEnabled(credential);

    const issued = await this.tokenService.issue(credential.id, {
      claims: { ...this.identityClaims(credential), sid: randomUUID() },
    });

    return this.buildLoginResDto(credential.userId, issued);
  }

  async refresh(body: RefreshTokenReq): Promise<LoginRes> {
    let userId = '';
    const refreshed = await this.tokenService.refresh(body.refreshToken, {
      claims: async (currentClaims, credentialId) => {
        const credential = await this.db.query.credentials.findFirst({
          where: { id: credentialId },
        });

        if (!credential) {
          throw new UnauthorizedException();
        }

        await this.ensureCredentialEnabled(credential);
        userId = credential.userId;

        return { ...currentClaims, ...this.identityClaims(credential) };
      },
    });

    return this.buildLoginResDto(userId, refreshed);
  }

  async logout(payload: JwtPayloadType): Promise<void> {
    await this.db
      .update(authSessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(authSessions.id, payload.sessionId),
          isNull(authSessions.revokedAt),
        ),
      );
  }

  async revokeCredentialSessions(credentialId: string): Promise<void> {
    await this.tokenService.revokeAll(credentialId);
  }

  private async ensureCredentialEnabled(
    credential: Pick<
      typeof credentials.$inferSelect,
      'userId' | 'credentialEnabled'
    >,
  ): Promise<void> {
    if (!credential.credentialEnabled) {
      throw new AppException(ErrorCode.E018, HttpStatus.FORBIDDEN);
    }

    const user = await this.db.query.users.findFirst({
      where: { id: credential.userId },
      columns: { status: true, deletedAt: true },
    });

    if (user?.deletedAt || user?.status === UserStatus.RESIGNED) {
      throw new AppException(ErrorCode.E018, HttpStatus.FORBIDDEN);
    }
  }

  private identityClaims(
    credential: Pick<
      typeof credentials.$inferSelect,
      'userId' | 'username' | 'email'
    >,
  ) {
    return {
      userId: credential.userId,
      username: credential.username,
      email: credential.email,
    };
  }

  private buildLoginResDto(userId: string, tokens: TokenPair): LoginRes {
    return loginResSchema.parse({ ...tokens, userId, tokenType: 'Bearer' });
  }
}
