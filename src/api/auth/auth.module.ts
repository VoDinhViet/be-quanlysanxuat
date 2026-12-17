import { AuthenticationModule } from '@nestjs/authentication';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';

import type { Env } from '../../config/env.schema.js';
import { AuthSessionsCleanupService } from './auth-sessions-cleanup.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthProvider } from './jwt-auth.provider.js';
import { PermissionsService } from './permissions.service.js';
import { RefreshTokenRepository } from './refresh-token.repository.js';

@Module({
  imports: [
    // Chỉ `AuthController.login` dùng: 10 lần thử mỗi 5 phút cho mỗi tài khoản.
    ThrottlerModule.forRoot([{ limit: 10, ttl: 5 * 60_000 }]),
    AuthenticationModule.forRootAsync({
      // `AuthenticationGuard` được đăng ký thủ công ở `AppModule`, xem comment ở đó.
      globalGuard: false,
      inject: [ConfigService],
      useFactory: (configService: ConfigService<Env, true>) => {
        const sessionTtl = configService.getOrThrow(
          'AUTH_REFRESH_TOKEN_EXPIRES_IN',
          { infer: true },
        );

        return {
          accessToken: {
            key: configService.getOrThrow('AUTH_JWT_SECRET', { infer: true }),
            ttl: configService.getOrThrow('AUTH_JWT_TOKEN_EXPIRES_IN', {
              infer: true,
            }),
          },
          refreshToken: { ttl: sessionTtl, absoluteTtl: sessionTtl },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    PermissionsService,
    JwtAuthProvider,
    RefreshTokenRepository,
    AuthSessionsCleanupService,
  ],
  exports: [AuthService, PermissionsService],
})
export class AuthModule {}
