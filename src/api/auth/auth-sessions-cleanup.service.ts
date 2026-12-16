import { Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { Cron, CronExpression } from '@nestjs/schedule';
import { lte } from 'drizzle-orm';

import type { Database } from '../../database/database.type.js';
import { authSessions } from '../../database/schemas/index.js';

@Injectable()
export class AuthSessionsCleanupService {
  private readonly logger = new Logger(AuthSessionsCleanupService.name);

  constructor(@InjectDrizzle() private readonly db: Database) {}

  // Refresh token của phiên bị xoá đi theo qua `cascade`.
  @Cron(CronExpression.EVERY_DAY_AT_3AM, { timeZone: 'Asia/Ho_Chi_Minh' })
  async deleteExpiredSessions(): Promise<void> {
    const deleted = await this.db
      .delete(authSessions)
      .where(lte(authSessions.expiresAt, new Date()))
      .returning({ id: authSessions.id });

    if (deleted.length > 0) {
      this.logger.log(`auth_sessions_deleted count=${deleted.length}`);
    }
  }
}
