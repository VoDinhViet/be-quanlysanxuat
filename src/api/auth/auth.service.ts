import { randomUUID } from 'crypto';

import { type TokenPair, TokenService } from '@nestjs/authentication';
import {
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { compare } from 'bcryptjs';
import { plainToInstance } from 'class-transformer';
import { and, eq, isNull, sql } from 'drizzle-orm';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import type { Database } from '../../database/database.type.js';
import {
  authSessions,
  credentials,
  UserStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { LoginReqDto } from './dto/login.req.dto.js';
import { LoginResDto } from './dto/login.res.dto.js';
import { RefreshTokenReqDto } from './dto/refresh-token.req.dto.js';
import { JwtPayloadType } from './types/jwt-payload.type.js';

// Hash bcrypt cost 10 (như mọi credential hiện có) của một mật khẩu bỏ đi, để so sánh khi không có
// tài khoản: thời gian phản hồi của username không tồn tại và của sai mật khẩu phải như nhau.
const DUMMY_PASSWORD_HASH =
  '$2b$10$sDH46QgAGlQvE9T2VwQPrOJ/gE340LF9KWNITu8dW8SrKqOXkhNWm';

@Injectable()
export class AuthService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly tokenService: TokenService,
  ) {}

  async login(reqDto: LoginReqDto): Promise<LoginResDto> {
    const credential = await this.db.query.credentials.findFirst({
      where: {
        OR: [
          {
            RAW: (table) =>
              eq(sql`lower(${table.username})`, reqDto.identifier),
          },
          { email: reqDto.identifier },
        ],
      },
    });

    const isPasswordValid = await compare(
      reqDto.password,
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

  /**
   * Refresh token dùng một lần; dùng lại token đã dùng thu hồi cả phiên (thư viện ném
   * `RefreshTokenError`, interceptor của thư viện trả 401). Claims nạp lại từ DB mỗi lần làm mới
   * và việc tắt tài khoản bị chặn ở đây trước khi token cũ bị đánh dấu đã dùng.
   */
  async refresh(reqDto: RefreshTokenReqDto): Promise<LoginResDto> {
    // Thư viện chỉ trả token; `userId` lấy từ credential đã nạp trong mapper bên dưới.
    let userId = '';
    const refreshed = await this.tokenService.refresh(reqDto.refreshToken, {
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

  /**
   * Vô hiệu hóa ngay mọi phiên của một tài khoản vừa bị tắt đăng nhập hoặc nghỉ việc: access token
   * mang `sid` của phiên đã thu hồi nên bị từ chối ở request kế tiếp.
   */
  async revokeCredentialSessions(credentialId: string): Promise<void> {
    await this.tokenService.revokeAll(credentialId);
  }

  /** Từ chối đăng nhập và làm mới token bằng E018 khi tài khoản bị tắt, nhân sự nghỉ việc hoặc đã xoá. */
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

  private buildLoginResDto(userId: string, tokens: TokenPair): LoginResDto {
    return plainToInstance(
      LoginResDto,
      { ...tokens, userId, tokenType: 'Bearer' },
      { excludeExtraneousValues: true },
    );
  }
}
