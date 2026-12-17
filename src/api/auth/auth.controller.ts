import { Body, Controller, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';

import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth, ApiPublic } from '../../decorators/http.decorators.js';
import { AuthService } from './auth.service.js';
import { LoginResDto } from './dto/login.res.dto.js';
import { type LoginReq, loginReqSchema } from './schemas/login.req.schema.js';
import {
  type RefreshTokenReq,
  refreshTokenReqSchema,
} from './schemas/refresh-token.req.schema.js';
import type { JwtPayloadType } from './types/jwt-payload.type.js';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * Giới hạn theo tài khoản đang bị thử, không theo IP: FE gọi từ server SSR nên BE thấy mọi người
   * dùng cùng một IP. Hạn mức (số lần, cửa sổ) đặt ở `ThrottlerModule` trong `AuthModule`.
   * `refresh` không giới hạn vì refresh token là chuỗi ngẫu nhiên, dùng một lần, không đoán được.
   */
  @Post('login')
  @UseGuards(ThrottlerGuard)
  @Throttle({
    default: {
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
  login(
    @Body({ schema: loginReqSchema }) body: LoginReq,
  ): Promise<LoginResDto> {
    return this.authService.login(body);
  }

  @Post('refresh')
  @ApiPublic({
    type: LoginResDto,
    summary: 'Làm mới access token bằng refresh token',
    statusCode: HttpStatus.OK,
  })
  refresh(
    @Body({ schema: refreshTokenReqSchema }) body: RefreshTokenReq,
  ): Promise<LoginResDto> {
    return this.authService.refresh(body);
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
