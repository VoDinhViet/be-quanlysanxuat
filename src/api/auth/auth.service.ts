import { randomUUID } from 'crypto';

import { CACHE_MANAGER } from '@nestjs/cache-manager';
import {
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { compare } from 'bcryptjs';
import type { Cache } from 'cache-manager';
import { plainToInstance } from 'class-transformer';
import { eq, sql } from 'drizzle-orm';
import ms from 'ms';

import { AllConfigType } from '../../config/config.type';
import { CacheKey } from '../../constants/cache.constant';
import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import type { Database } from '../../database/database.type';
import { credentials, UserStatus } from '../../database/schemas';
import { AppException } from '../../exceptions/app.exception';
import { createCacheKey } from '../../utils/cache';
import { LoginReqDto } from './dto/login.req.dto';
import { LoginResDto } from './dto/login.res.dto';
import { RefreshTokenReqDto } from './dto/refresh-token.req.dto';
import { JwtPayloadType } from './types/jwt-payload.type';
import { RefreshTokenPayloadType } from './types/refresh-token-payload.type';

type StoredSession = {
  credentialId: string;
  hash: string;
  // Phiên tạo trước khi có mốc này không có `expiresAt`.
  expiresAt?: number;
};

@Injectable()
export class AuthService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<AllConfigType>,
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

    if (!credential) {
      throw new AppException(ErrorCode.E004, HttpStatus.UNAUTHORIZED);
    }

    const isPasswordValid = await compare(reqDto.password, credential.password);

    if (!isPasswordValid) {
      throw new AppException(ErrorCode.E004, HttpStatus.UNAUTHORIZED);
    }

    await this.ensureCredentialEnabled(credential);

    return this.issueSessionTokens(credential, randomUUID());
  }

  async refresh(reqDto: RefreshTokenReqDto): Promise<LoginResDto> {
    const refreshSecret = this.configService.getOrThrow('auth.refreshSecret', {
      infer: true,
    });

    let refreshPayload: RefreshTokenPayloadType;

    try {
      refreshPayload = await this.jwtService.verifyAsync(reqDto.refreshToken, {
        secret: refreshSecret,
      });
    } catch {
      throw new UnauthorizedException();
    }

    const storedSession = await this.cacheManager.get<StoredSession>(
      createCacheKey(CacheKey.SESSION_HASH, refreshPayload.sessionId),
    );

    if (!storedSession || storedSession.hash !== refreshPayload.hash) {
      throw new UnauthorizedException();
    }

    const credential = await this.db.query.credentials.findFirst({
      where: { id: storedSession.credentialId },
    });

    if (!credential) {
      throw new UnauthorizedException();
    }

    await this.ensureCredentialEnabled(credential);

    return this.issueSessionTokens(
      credential,
      refreshPayload.sessionId,
      storedSession.expiresAt,
    );
  }

  async logout(payload: JwtPayloadType): Promise<void> {
    const jwtTokenExpiresIn = this.configService.getOrThrow(
      'auth.jwtTokenExpiresIn',
      {
        infer: true,
      },
    );
    const expiresInMs = ms(jwtTokenExpiresIn);

    await Promise.all([
      this.cacheManager.set(
        createCacheKey(CacheKey.SESSION_BLACKLIST, payload.sessionId),
        true,
        expiresInMs,
      ),
      this.cacheManager.del(
        createCacheKey(CacheKey.SESSION_HASH, payload.sessionId),
      ),
    ]);
  }

  /**
   * Vô hiệu hóa ngay mọi access token đã phát cho một tài khoản vừa bị tắt đăng nhập.
   *
   * Rules:
   * - Chỉ lưu mốc thời gian; `verifyAccessToken` loại token có `iat` trước mốc đó.
   * - Bật lại tài khoản không cần xóa khóa vì token mới có `iat` sau mốc.
   * - Khóa hết hạn cùng lúc với access token dài nhất còn sống.
   */
  async revokeCredentialSessions(credentialId: string): Promise<void> {
    const jwtTokenExpiresIn = this.configService.getOrThrow(
      'auth.jwtTokenExpiresIn',
      { infer: true },
    );

    await this.cacheManager.set(
      createCacheKey(CacheKey.CREDENTIAL_DISABLED, credentialId),
      Date.now(),
      ms(jwtTokenExpiresIn),
    );
  }

  async verifyAccessToken(token: string): Promise<JwtPayloadType> {
    let payload: JwtPayloadType;

    try {
      payload = await this.jwtService.verifyAsync(token);
    } catch {
      throw new UnauthorizedException();
    }

    const isSessionBlacklisted = await this.cacheManager.get<boolean>(
      createCacheKey(CacheKey.SESSION_BLACKLIST, payload.sessionId),
    );

    if (isSessionBlacklisted) {
      throw new UnauthorizedException();
    }

    // Tài khoản bị tắt đăng nhập: token phát trước mốc tắt mất hiệu lực ngay, không chờ hết hạn.
    const credentialDisabledAt = await this.cacheManager.get<number>(
      createCacheKey(CacheKey.CREDENTIAL_DISABLED, payload.sub),
    );

    if (credentialDisabledAt && payload.iat * 1000 < credentialDisabledAt) {
      throw new UnauthorizedException();
    }

    return payload;
  }

  /** Từ chối đăng nhập và làm mới token bằng E018 khi tài khoản bị tắt hoặc nhân sự nghỉ việc. */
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
      columns: { status: true },
    });

    if (user?.status === UserStatus.RESIGNED) {
      throw new AppException(ErrorCode.E018, HttpStatus.FORBIDDEN);
    }
  }

  private async issueSessionTokens(
    credential: Pick<
      typeof credentials.$inferSelect,
      'id' | 'userId' | 'username' | 'email'
    >,
    sessionId: string,
    sessionExpiresAt?: number,
  ): Promise<LoginResDto> {
    const refreshSecret = this.configService.getOrThrow('auth.refreshSecret', {
      infer: true,
    });
    const refreshTokenExpiresIn = this.configService.getOrThrow(
      'auth.refreshTokenExpiresIn',
      {
        infer: true,
      },
    );
    const hash = randomUUID();
    // Mốc hết hạn cố định từ lúc đăng nhập: làm mới token không kéo dài phiên. Phiên tạo trước khi
    // có mốc này (và lúc đăng nhập) tính từ bây giờ.
    const expiresAt =
      sessionExpiresAt ?? Date.now() + ms(refreshTokenExpiresIn);
    const remainingMs = expiresAt - Date.now();

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync({
        sub: credential.id,
        userId: credential.userId,
        username: credential.username,
        email: credential.email,
        sessionId,
      }),
      this.jwtService.signAsync(
        { sessionId, hash },
        { secret: refreshSecret, expiresIn: Math.floor(remainingMs / 1000) },
      ),
    ]);

    await this.cacheManager.set(
      createCacheKey(CacheKey.SESSION_HASH, sessionId),
      { credentialId: credential.id, hash, expiresAt },
      remainingMs,
    );

    return plainToInstance(
      LoginResDto,
      {
        userId: credential.userId,
        accessToken,
        refreshToken,
        tokenType: 'Bearer',
      },
      { excludeExtraneousValues: true },
    );
  }
}
