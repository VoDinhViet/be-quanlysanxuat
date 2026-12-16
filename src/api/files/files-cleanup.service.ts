import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { StorageDisk } from '@nestjs/storage';
import { and, eq, isNull, lt, or } from 'drizzle-orm';

import { AllConfigType } from '../../config/config.type.js';
import { DRIZZLE } from '../../database/database.module.js';
import type { Database } from '../../database/database.type.js';
import { files } from '../../database/schemas/index.js';

/**
 * Deletes uploads that were never linked to an entity — the cost of the upload-then-link flow: a
 * user picks an image, the file lands in the registry, and then the form is abandoned.
 *
 * Rules:
 * - Sweeps purely on `linkedAt IS NULL`, never by scanning consumer tables for `*_file_id`. A
 *   reverse-lookup sweeper needs one `NOT EXISTS` per referencing table, and the day someone adds
 *   a module and forgets a clause, this job starts deleting live data — here a new module is safe
 *   by default, because linking is what marks a file, not who links it.
 * - Xoá dòng trước, byte sau: thà sót byte mồ côi còn hơn mất ảnh. Câu `DELETE` kiểm lại điều kiện
 *   mồ côi, và khoá ngoại `restrict` từ chối file còn được trỏ tới dù chưa được `linkFiles`.
 * - File nằm trong bản nháp form có `draftExpiresAt`: bỏ qua `orphanTtl`, chỉ bị xoá khi hạn đó đã
 *   qua (nháp quá `upload.draftTtl` hoặc đã bị xoá), xem `FilesService.holdDraftFiles`.
 * - Chạy theo timer trong bộ nhớ của `@nestjs/schedule`, nên chỉ có tác dụng khi app chạy như
 *   tiến trình dài hạn (`main.ts`); mỗi instance đều chạy job này, an toàn vì chỉ xoá file mồ côi.
 */
@Injectable()
export class FilesCleanupService {
  private readonly logger = new Logger(FilesCleanupService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly disk: StorageDisk,
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async sweepOrphans(): Promise<void> {
    const orphanTtl = this.configService.getOrThrow('upload.orphanTtl', {
      infer: true,
    });
    const now = new Date();
    const cutoff = new Date(now.getTime() - orphanTtl * 1000);

    // Dùng cho cả lượt đọc lẫn câu `DELETE`, để hai nơi không thể lệch nhau.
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
        // Vừa được gắn vào phiếu hoặc giữ cho bản nháp sau lượt đọc ở trên.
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
