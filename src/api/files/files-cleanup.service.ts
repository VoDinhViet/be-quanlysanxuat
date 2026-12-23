import { Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { StorageDisk } from '@nestjs/storage';
import { and, eq, isNull, lt, or } from 'drizzle-orm';

import type { Env } from '../../config/env.schema.js';
import type { Database } from '../../database/database.type.js';
import { files } from '../../database/schemas/index.js';

@Injectable()
export class FilesCleanupService {
  private readonly logger = new Logger(FilesCleanupService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly disk: StorageDisk,
    private readonly configService: ConfigService<Env, true>,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async sweepOrphans(): Promise<void> {
    const orphanTtl = this.configService.getOrThrow('UPLOAD_ORPHAN_TTL', {
      infer: true,
    });
    const now = new Date();
    const cutoff = new Date(now.getTime() - orphanTtl * 1000);

    const isOrphan = and(
      isNull(files.linkedAt),
      or(
        and(isNull(files.draftExpiresAt), lt(files.createdAt, cutoff)),
        lt(files.draftExpiresAt, now),
      ),
    );
    const candidates = await this.db
      .select({ id: files.id })
      .from(files)
      .where(isOrphan);

    let sweptCount = 0;
    for (const candidate of candidates) {
      try {
        const [orphan] = await this.db
          .delete(files)
          .where(and(eq(files.id, candidate.id), isOrphan))
          .returning({
            storageKey: files.storageKey,
            thumbnailStorageKey: files.thumbnailStorageKey,
          });
        if (!orphan) {
          continue;
        }

        sweptCount += 1;
        await this.disk.delete(orphan.storageKey);
        if (orphan.thumbnailStorageKey) {
          await this.disk.delete(orphan.thumbnailStorageKey);
        }
      } catch (error) {
        this.logger.error(
          `Cannot sweep file ${candidate.id}`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }

    if (sweptCount > 0) {
      this.logger.log(
        `Swept ${sweptCount} unlinked file(s) past their orphan TTL (${orphanTtl}s) or draft hold`,
      );
    }
  }
}
