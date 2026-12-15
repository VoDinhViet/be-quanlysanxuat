import { AuthenticationModule } from '@nestjs/authentication';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AllConfigType } from '../../config/config.type';
import { AuthSessionsCleanupService } from './auth-sessions-cleanup.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PermissionsGuard } from './guards/permissions.guard';
import { JwtAuthProvider } from './jwt-auth.provider';
import { PermissionsService } from './permissions.service';
import { RefreshTokenRepository } from './refresh-token.repository';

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
