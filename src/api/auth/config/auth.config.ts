import type { Duration } from '@nestjs/authentication';
import { registerAs } from '@nestjs/config';
import { IsOptional, IsString, Matches, MinLength } from 'class-validator';

import validateConfig from '../../../utils/validate-config.js';
import { AuthConfig } from './auth-config.type.js';

// Dạng hạn `@nestjs/authentication` chấp nhận, ví dụ `15m`, `7d`.
const DURATION_PATTERN = /^[1-9]\d*(ms|s|m|h|d|w)$/;

class EnvironmentVariablesValidator {
  // Khoá ký HS256 của access token; thư viện từ chối khoá ngắn hơn 32 byte.
  @IsString()
  @MinLength(32)
  AUTH_JWT_SECRET!: string;

  @IsString()
  @IsOptional()
  @Matches(DURATION_PATTERN)
  AUTH_JWT_TOKEN_EXPIRES_IN?: string;

  @IsString()
  @IsOptional()
  @Matches(DURATION_PATTERN)
  AUTH_REFRESH_TOKEN_EXPIRES_IN?: string;
}

export default registerAs<AuthConfig>('auth', () => {
  validateConfig(process.env, EnvironmentVariablesValidator);

  return {
    jwtSecret: process.env.AUTH_JWT_SECRET!,
    jwtTokenExpiresIn: (process.env.AUTH_JWT_TOKEN_EXPIRES_IN ||
      '15m') as Duration,
    refreshTokenExpiresIn: (process.env.AUTH_REFRESH_TOKEN_EXPIRES_IN ||
      '7d') as Duration,
  };
});
