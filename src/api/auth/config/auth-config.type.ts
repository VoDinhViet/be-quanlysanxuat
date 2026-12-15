import type { Duration } from '@nestjs/authentication';

export type AuthConfig = {
  jwtSecret: string;
  jwtTokenExpiresIn: Duration;
  // Hạn tuyệt đối của một phiên đăng nhập, tính từ lúc đăng nhập.
  refreshTokenExpiresIn: Duration;
};
