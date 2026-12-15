import { Body, Controller, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';

import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth, ApiPublic } from '../../decorators/http.decorators.js';
import { AuthService } from './auth.service.js';
import { LoginReqDto } from './dto/login.req.dto.js';
import { LoginResDto } from './dto/login.res.dto.js';
import { RefreshTokenReqDto } from './dto/refresh-token.req.dto.js';
import type { JwtPayloadType } from './types/jwt-payload.type.js';

const LOGIN_ATTEMPT_LIMIT = 10;
const LOGIN_ATTEMPT_WINDOW_MS = 5 * 60_000;

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * Giới hạn theo tài khoản đang bị thử, không theo IP: FE gọi từ server SSR nên BE thấy mọi người
   * dùng cùng một IP. `ThrottlerModule` toàn cục được đăng ký ở `McpModule`.
   * `refresh` không giới hạn vì refresh token là chuỗi ngẫu nhiên, dùng một lần, không đoán được.
   */
  @Post('login')
  @UseGuards(ThrottlerGuard)
  @Throttle({
    default: {
      limit: LOGIN_ATTEMPT_LIMIT,
      ttl: LOGIN_ATTEMPT_WINDOW_MS,
      getTracker: (req: { body?: { identifier?: unknown }; ip?: string }) => {
        const identifier = req.body?.identifier;
        const account =
          typeof identifier === 'string' ? identifier.trim().toLowerCase() : '';

        return account || (req.ip ?? 'unknown');
      },
    },
  })
  @ApiPublic({
    type: LoginResDto,
    summary: 'Đăng nhập bằng username hoặc email',
    statusCode: HttpStatus.OK,
  })
  login(@Body() reqDto: LoginReqDto): Promise<LoginResDto> {
    return this.authService.login(reqDto);
  }

  @Post('refresh')
  @ApiPublic({
    type: LoginResDto,
    summary: 'Làm mới access token bằng refresh token',
    statusCode: HttpStatus.OK,
  })
  refresh(@Body() reqDto: RefreshTokenReqDto): Promise<LoginResDto> {
    return this.authService.refresh(reqDto);
  }

  @Post('logout')
  @ApiAuth({
    summary: 'Đăng xuất (thu hồi phiên hiện tại)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  logout(@CurrentUser() payload: JwtPayloadType): Promise<void> {
    return this.authService.logout(payload);
  }
}
