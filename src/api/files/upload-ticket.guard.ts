import { CACHE_MANAGER } from '@nestjs/cache-manager';
import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { Cache } from 'cache-manager';
import type { Request } from 'express';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import type { Database } from '../../database/database.type.js';
import type { UploadType } from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { findSessionIdentity } from '../auth/session-identity.query.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';

export const UPLOAD_TICKET_HEADER = 'X-Upload-Ticket';
export const UPLOAD_TICKET_TTL_MS = 10 * 60 * 1000;

/** Nội dung một phiếu tải file lưu trong Redis. */
export type UploadTicket = {
  credentialId: string;
  sessionId: string;
  type: UploadType;
};

export const uploadTicketCacheKey = (ticket: string): string =>
  `upload-ticket:${ticket}`;

/**
 * Xác thực `POST /files` bằng phiếu tải file thay cho JWT: trình duyệt gửi file thẳng tới API mà
 * không cầm access token (token nằm trong cookie httpOnly của server web).
 *
 * Rules:
 * - Phải là guard: chạy trước interceptor Multer nên phiếu sai thì chưa byte nào được ghi.
 * - Phiếu chỉ dùng cho đúng `?type=` đã xin, dùng lại được tới khi hết hạn.
 * - Phiên đã đăng xuất hay tài khoản bị khoá thì phiếu mất hiệu lực ngay.
 */
@Injectable()
export class UploadTicketGuard implements CanActivate {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: JwtPayloadType }>();

    const ticket = request.header(UPLOAD_TICKET_HEADER);
    const uploadTicket = ticket
      ? await this.cacheManager.get<UploadTicket>(uploadTicketCacheKey(ticket))
      : undefined;
    if (!uploadTicket) {
      throw new AppException(ErrorCode.E356, HttpStatus.UNAUTHORIZED);
    }
    if (request.query.type !== uploadTicket.type) {
      throw new AppException(ErrorCode.E356, HttpStatus.FORBIDDEN);
    }

    const identity = await findSessionIdentity(
      this.db,
      uploadTicket.credentialId,
      uploadTicket.sessionId,
    );
    if (!identity) {
      throw new AppException(ErrorCode.E356, HttpStatus.UNAUTHORIZED);
    }

    request.user = identity;
    return true;
  }
}
