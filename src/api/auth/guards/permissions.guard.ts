import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import { PERMISSIONS_KEY } from '../../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../../decorators/public.decorator.js';
import {
  type PermissionCode,
  SUPER_PERMISSION,
} from '../../../constants/permission.constant.js';
import { ErrorCode } from '../../../constants/error-code.constant.js';
import { AppException } from '../../../exceptions/app.exception.js';
import { PermissionsService } from '../permissions.service.js';
import type { JwtPayloadType } from '../types/jwt-payload.type.js';

/**
 * Guard phân quyền, đăng ký toàn cục ngay sau `AuthenticationGuard` của `@nestjs/authentication`.
 * Đọc metadata `@Permissions(...)` của route và đối chiếu với tập quyền hiệu lực của người dùng
 * (`PermissionsService` nạp từ DB ở mỗi request).
 *
 * Rules:
 * - Route `@Public()` được bỏ qua (cũng không qua bước xác thực).
 * - Route không khai `@Permissions(...)` chỉ cần phiên hợp lệ.
 * - Người giữ `system:manage` (Super Admin) qua mọi kiểm tra.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissionsService: PermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const required = this.reflector.getAllAndOverride<PermissionCode[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!required || required.length === 0) {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: JwtPayloadType }>();
    const user = request.user;

    if (!user?.sub) {
      throw new UnauthorizedException();
    }

    const granted = await this.permissionsService.getPermissionCodes(user.sub);

    if (granted.includes(SUPER_PERMISSION)) {
      return true;
    }

    const hasAll = required.every((permission) => granted.includes(permission));

    if (!hasAll) {
      throw new AppException(ErrorCode.E033, HttpStatus.FORBIDDEN);
    }

    return true;
  }
}
