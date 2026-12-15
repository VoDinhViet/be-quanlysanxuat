import { Public as AuthenticationPublic } from '@nestjs/authentication';
import { applyDecorators, SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Đánh dấu route công khai, không cần đăng nhập.
 *
 * Rules:
 * - Gắn cả metadata của thư viện (`AuthenticationGuard` bỏ qua route) lẫn `IS_PUBLIC_KEY`
 *   (`PermissionsGuard` và các spec ghim quyền đọc khoá này).
 *
 * @example
 * ```ts
 * @Public()
 * @Get('health')
 * getHealth() {
 *   return { status: 'ok' };
 * }
 * ```
 */
export const Public = () =>
  applyDecorators(SetMetadata(IS_PUBLIC_KEY, true), AuthenticationPublic());
