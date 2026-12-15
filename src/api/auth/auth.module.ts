import { AuthenticationModule } from '@nestjs/authentication';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AllConfigType } from '../../config/config.type.js';
import { AuthSessionsCleanupService } from './auth-sessions-cleanup.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { PermissionsGuard } from './guards/permissions.guard.js';
import { JwtAuthProvider } from './jwt-auth.provider.js';
import { PermissionsService } from './permissions.service.js';
import { RefreshTokenRepository } from './refresh-token.repository.js';

@Module({
  imports: [
    AuthenticationModule.forRootAsync({
      // `AuthenticationGuard` được đăng ký thủ công ở `AppModule`, xem comment ở đó.
      globalGuard: false,
      inject: [ConfigService],
      useFactory: (configService: ConfigService<AllConfigType>) => {
        const sessionTtl = configService.getOrThrow(
          'auth.refreshTokenExpiresIn',
          { infer: true },
        );

        return {
          accessToken: {
            key: configService.getOrThrow('auth.jwtSecret', { infer: true }),
            ttl: configService.getOrThrow('auth.jwtTokenExpiresIn', {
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
    PermissionsGuard,
    JwtAuthProvider,
    RefreshTokenRepository,
    AuthSessionsCleanupService,
  ],
  exports: [AuthService, PermissionsService, PermissionsGuard],
})
export class AuthModule {}
