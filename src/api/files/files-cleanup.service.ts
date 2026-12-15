import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { inArray } from 'drizzle-orm';

import { AllConfigType } from '../../config/config.type.js';
import { DRIZZLE } from '../../database/database.module.js';
import type { Database } from '../../database/database.type.js';
import { files } from '../../database/schemas/index.js';
import { STORAGE_PROVIDER } from '../../storage/storage.constants.js';
import type { StorageProvider } from '../../storage/storage-provider.interface.js';

/**
 * Deletes uploads that were never linked to an entity — the cost of the upload-then-link flow: a
 * user picks an image, the file lands in the registry, and then the form is abandoned.
 *
 * Rules:
 * - Sweeps purely on `linkedAt IS NULL`, never by scanning consumer tables for `*_file_id`. A
 *   reverse-lookup sweeper needs one `NOT EXISTS` per referencing table, and the day someone adds
 *   a module and forgets a clause, this job starts deleting live data — here a new module is safe
 *   by default, because linking is what marks a file, not who links it.
 * - File nằm trong bản nháp form có `draftExpiresAt`: bỏ qua `orphanTtl`, chỉ bị xoá khi hạn đó đã
 *   qua (nháp quá `upload.draftTtl` hoặc đã bị xoá), xem `FilesService.holdDraftFiles`.
 * - Requires a long-lived process: `@nestjs/schedule` timers live in memory, so under the
 *   serverless handler exported by `main.ts` this never fires and nothing reports it — an
 *   external scheduler (cron hitting a dedicated endpoint, a queue worker, etc.) is needed in
 *   that deployment; none is wired up yet.
 */
@Injectable()
export class FilesCleanupService {
  private readonly logger = new Logger(FilesCleanupService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(STORAGE_PROVIDER) private readonly storageProvider: StorageProvider,
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async sweepOrphans(): Promise<void> {
    const orphanTtl = this.configService.getOrThrow('upload.orphanTtl', {
      infer: true,
    });
    const now = new Date();
    const cutoff = new Date(now.getTime() - orphanTtl * 1000);

    const orphans = await this.db.query.files.findMany({
      columns: { id: true, storageKey: true },
      where: {
        linkedAt: { isNull: true },
        OR: [
          { draftExpiresAt: { isNull: true }, createdAt: { lt: cutoff } },
          { draftExpiresAt: { lt: now } },
        ],
      },
    });

    if (orphans.length === 0) {
      return;
    }

    // Bytes first, rows second. A row left pointing at missing bytes is recoverable — the next
    // sweep picks it up again. Bytes left with no row are unreachable: nothing records the key.
    for (const orphan of orphans) {
      await this.storageProvider.delete(orphan.storageKey);
    }

    await this.db.delete(files).where(
      inArray(
        files.id,
        orphans.map((orphan) => orphan.id),
      ),
    );

    this.logger.log(
      `Swept ${orphans.length} unlinked file(s) past their orphan TTL (${orphanTtl}s) or draft hold`,
    );
  }
}
