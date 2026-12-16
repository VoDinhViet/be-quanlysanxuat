import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Cache } from 'cache-manager';
import { plainToInstance } from 'class-transformer';
import { createHash, randomBytes } from 'crypto';
import { StorageDisk, type StoredUpload } from '@nestjs/storage';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';

import { extractPostgresError } from '../../common/utils/postgres-error.js';
import { AllConfigType } from '../../config/config.type.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { SUPER_PERMISSION } from '../../constants/permission.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import type { Database } from '../../database/database.type.js';
import { files, FileSelect, UploadType } from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { PermissionsService } from '../auth/permissions.service.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { FileResDto } from './dto/file.res.dto.js';
import { HoldDraftFilesResDto } from './dto/hold-draft-files.res.dto.js';
import { UploadTicketResDto } from './dto/upload-ticket.res.dto.js';
import { hasThumbnail, writeThumbnail } from './file-thumbnail.js';
import { FILE_TYPES_BY_KIND, uploadPolicies } from './upload-policy.js';
import {
  UPLOAD_TICKET_TTL_MS,
  uploadTicketCacheKey,
  type UploadTicket,
} from './upload-ticket.guard.js';

type UploadOptions = {
  type: UploadType;
  uploadedBy?: string;
};

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly disk: StorageDisk,
    private readonly configService: ConfigService<AllConfigType>,
    private readonly permissionsService: PermissionsService,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
  ) {}

  async createUploadTicket(
    type: UploadType,
    { sub, sessionId }: JwtPayloadType,
  ): Promise<UploadTicketResDto> {
    const ticket = randomBytes(32).toString('base64url');
    const uploadTicket: UploadTicket = {
      credentialId: sub,
      sessionId,
      type,
    };
    await this.cacheManager.set(
      uploadTicketCacheKey(ticket),
      uploadTicket,
      UPLOAD_TICKET_TTL_MS,
    );

    return plainToInstance(
      UploadTicketResDto,
      { ticket, expiresAt: new Date(Date.now() + UPLOAD_TICKET_TTL_MS) },
      { excludeExtraneousValues: true },
    );
  }

  /** `type` (`UploadOptions`) đến từ query param của controller, không phải multipart field — vì
   * guard chạy trước `FileInterceptor` parse body, dọn đường cho check quyền theo từng loại sau
   * này mà FE không phải đổi gì.
   *
   * Rules:
   * - `file` đã nằm trên đĩa khi hàm này chạy (`uploadToDisk` ghi trực tiếp, xem `multer.config.ts`),
   *   nên mọi lỗi sau đó phải xoá byte vừa ghi, nếu không thành file mồ côi không dòng `files` nào trỏ tới.
   * - Engine chỉ kiểm hợp của mọi định dạng (cap theo `EVIDENCE`); allowlist theo `kind` kiểm ở đây. */
  async upload(
    file: StoredUpload | undefined,
    options: UploadOptions,
  ): Promise<FileResDto> {
    if (!file) {
      throw new AppException(ErrorCode.E016, HttpStatus.BAD_REQUEST);
    }

    let thumbnailStorageKey: string | null = null;
    try {
      // `kind` đến từ policy, không bao giờ từ client — nếu không, caller có thể xin USER_AVATAR
      // nhưng khai DOCUMENT để lách allowlist ảnh bằng một PDF.
      const { kind } = uploadPolicies[options.type];
      // Ảnh cap theo `maxImageSize` kể cả khi là bằng chứng, file còn lại theo `maxDocumentSize`.
      const maxSize = this.configService.getOrThrow(
        hasThumbnail(file.contentType)
          ? 'upload.maxImageSize'
          : 'upload.maxDocumentSize',
        { infer: true },
      );

      if (file.size === 0) {
        throw new AppException(ErrorCode.E351, HttpStatus.BAD_REQUEST);
      }
      if (file.size > maxSize) {
        throw new AppException(ErrorCode.E017, HttpStatus.PAYLOAD_TOO_LARGE);
      }
      // `contentType` là loại nhận diện từ byte thật, không phải `mimetype` client khai.
      if (!Object.hasOwn(FILE_TYPES_BY_KIND[kind], file.contentType)) {
        throw new AppException(ErrorCode.E350, HttpStatus.BAD_REQUEST);
      }

      const checksum = await this.computeChecksum(file.key);
      thumbnailStorageKey = await this.createThumbnail(
        file.key,
        file.contentType,
      );
      const [row] = await this.db
        .insert(files)
        .values({
          storageKey: file.key,
          thumbnailStorageKey,
          originalName: file.originalname,
          mimetype: file.contentType,
          size: file.size,
          checksum,
          type: options.type,
          kind,
          storageDriver: this.configService.getOrThrow('upload.driver', {
            infer: true,
          }),
          uploadedBy: options.uploadedBy,
        })
        .returning();

      return this.toResDto(row);
    } catch (error) {
      await this.deleteStoredBytes(file.key);
      if (thumbnailStorageKey) {
        await this.deleteStoredBytes(thumbnailStorageKey);
      }
      throw error;
    }
  }

  async getFileById(fileId: string): Promise<FileResDto> {
    const file = await this.ensureFileExists(fileId);
    return this.toResDto(file);
  }

  /** Chỉ người tải lên hoặc người có `system:manage` được xoá — nếu không, bất kỳ user đăng nhập
   * nào cũng xoá được mọi file trong registry, không có đường lùi. `uploadedBy` so `users.id`
   * (`actorUserId`); quyền `system:manage` vẫn kiểm qua `credentials.roleId` nên cần thêm
   * `actorCredentialId` — hai id khác vai trò, không gộp được. */
  async deleteFile(
    fileId: string,
    actorUserId: string,
    actorCredentialId: string,
  ): Promise<void> {
    const file = await this.ensureFileExists(fileId);

    if (file.uploadedBy !== actorUserId) {
      const granted =
        await this.permissionsService.getPermissionCodes(actorCredentialId);

      if (!granted.includes(SUPER_PERMISSION)) {
        throw new AppException(ErrorCode.E033, HttpStatus.FORBIDDEN);
      }
    }

    await this.ensureFileNotLinkedToQcEvidence(fileId);

    await this.deleteRowThenBytes(file);
  }

  /** Xoá dòng `files` trước: các bảng đính kèm trỏ tới bằng `restrict`, nên file còn gắn phiếu thì
   * dừng ở đây và byte vẫn nguyên. Đảo thứ tự sẽ mất byte mà dòng và liên kết vẫn còn (file vỡ). */
  private async deleteRowThenBytes(file: FileSelect): Promise<void> {
    try {
      await this.db.delete(files).where(eq(files.id, file.id));
    } catch (error) {
      // Postgres 18 báo FK `restrict` bằng `23001`, bản cũ hơn bằng `23503`.
      const postgresCode = extractPostgresError(error)?.code;
      if (postgresCode === '23001' || postgresCode === '23503') {
        throw new AppException(ErrorCode.E326, HttpStatus.CONFLICT);
      }
      throw error;
    }

    await this.disk.delete(file.storageKey);
    if (file.thumbnailStorageKey) {
      await this.disk.delete(file.thumbnailStorageKey);
    }
  }

  /** Gọi bởi service tiêu thụ (users/items...) trước khi ghi một `*FileId` — kiểm tồn
   * tại (`E042`) và đánh dấu `linkedAt` để `FilesCleanupService` bỏ qua. Bắt buộc gọi trước write,
   * kể cả trước khi mở transaction — đảo thứ tự có thể để lại row sống trỏ file chưa link, bị
   * sweeper xoá sau (ảnh vỡ trên dữ liệu thật). */
  async linkFiles(fileIds: string[]): Promise<void> {
    const uniqueIds = [...new Set(fileIds)];
    if (uniqueIds.length === 0) {
      return;
    }

    const found = await this.db.query.files.findMany({
      columns: { id: true },
      where: { id: { in: uniqueIds } },
    });

    if (found.length !== uniqueIds.length) {
      throw new AppException(ErrorCode.E042, HttpStatus.NOT_FOUND);
    }

    // `isNull` giữ đúng nghĩa `linkedAt` = "lần đầu được dùng" — link lại không được dịch nó.
    await this.db
      .update(files)
      .set({ linkedAt: new Date() })
      .where(and(inArray(files.id, uniqueIds), isNull(files.linkedAt)));
  }

  /** Giữ các file của một bản nháp form thêm `upload.draftTtl` kể từ lúc gọi, để bộ dọn không xoá
   * chúng trước khi nháp được dùng.
   *
   * Rules:
   * - Chỉ file do chính người gọi tải lên và chưa gắn phiếu; file của người khác hay đã gắn bị bỏ
   *   qua, không báo lỗi, để nháp lẫn file đã dùng vẫn lưu được.
   * - `missingFileIds` là id không còn trong registry (đã bị dọn): form gỡ chúng khỏi nháp.
   * - Gọi lại mỗi lần "Lưu nháp" để tính lại hạn từ đầu. */
  async holdDraftFiles(
    fileIds: string[],
    actorUserId: string,
  ): Promise<HoldDraftFilesResDto> {
    const draftTtl = this.configService.getOrThrow('upload.draftTtl', {
      infer: true,
    });
    const expiresAt = new Date(Date.now() + draftTtl * 1000);
    const uniqueFileIds = [...new Set(fileIds)];

    if (uniqueFileIds.length === 0) {
      return this.toHoldResDto(expiresAt, []);
    }

    await this.db
      .update(files)
      .set({ draftExpiresAt: expiresAt })
      .where(
        and(
          inArray(files.id, uniqueFileIds),
          eq(files.uploadedBy, actorUserId),
          isNull(files.linkedAt),
        ),
      );

    // Đọc sau khi ghi: file bị dọn xen giữa vẫn được tính là thiếu.
    const existingFiles = await this.db
      .select({ id: files.id })
      .from(files)
      .where(inArray(files.id, uniqueFileIds));
    const existingFileIds = new Set(
      existingFiles.map((existingFile) => existingFile.id),
    );

    return this.toHoldResDto(
      expiresAt,
      uniqueFileIds.filter((fileId) => !existingFileIds.has(fileId)),
    );
  }

  /** Nháp bị xoá hoặc file bị gỡ khỏi nháp: cho hạn giữ về hiện tại để lượt dọn kế tiếp xoá file.
   * Chỉ đụng file đã được giữ (`draftExpiresAt` có giá trị), chưa gắn phiếu và do chính người gọi
   * tải lên; file vừa tải lên ở form khác chưa lưu nháp vẫn theo `orphanTtl`. */
  async releaseDraftFiles(
    fileIds: string[],
    actorUserId: string,
  ): Promise<void> {
    const uniqueFileIds = [...new Set(fileIds)];
    if (uniqueFileIds.length === 0) {
      return;
    }

    await this.db
      .update(files)
      .set({ draftExpiresAt: new Date() })
      .where(
        and(
          inArray(files.id, uniqueFileIds),
          eq(files.uploadedBy, actorUserId),
          isNull(files.linkedAt),
          isNotNull(files.draftExpiresAt),
        ),
      );
  }

  private toHoldResDto(
    expiresAt: Date,
    missingFileIds: string[],
  ): HoldDraftFilesResDto {
    return plainToInstance(
      HoldDraftFilesResDto,
      { expiresAt, missingFileIds },
      { excludeExtraneousValues: true },
    );
  }

  private async ensureFileExists(fileId: string) {
    const file = await this.db.query.files.findFirst({
      where: { id: fileId },
    });

    if (!file) {
      throw new AppException(ErrorCode.E042, HttpStatus.NOT_FOUND);
    }

    return file;
  }

  /** `quality_inspection_evidences.fileId` là `restrict`, không `cascade` — xoá file đã gắn bằng
   * chứng QC sẽ vỡ FK thô (23503) nếu không chặn sớm ở đây. */
  private async ensureFileNotLinkedToQcEvidence(fileId: string): Promise<void> {
    const linked = await this.db.query.qualityInspectionEvidences.findFirst({
      columns: { id: true },
      where: { fileId },
    });

    if (linked) {
      throw new AppException(ErrorCode.E220, HttpStatus.CONFLICT);
    }
  }

  /** Dọn byte của upload bị từ chối. Lỗi dọn chỉ được log: nếu ném ra, nó che mất lỗi gốc (400 hay
   * 413 thành 500) và để file mồ côi cũng không ai biết. */
  private async deleteStoredBytes(key: string): Promise<void> {
    try {
      await this.disk.delete(key);
    } catch (cleanupError) {
      this.logger.error(
        `Cannot remove rejected upload ${key}`,
        cleanupError instanceof Error ? cleanupError.stack : undefined,
      );
    }
  }

  /** Ảnh thu nhỏ chỉ để xem nhanh: tạo lỗi (ảnh hỏng, hết chỗ) thì vẫn nhận ảnh gốc. */
  private async createThumbnail(
    key: string,
    mimetype: string,
  ): Promise<string | null> {
    if (!hasThumbnail(mimetype)) {
      return null;
    }

    try {
      return await writeThumbnail(this.disk, key);
    } catch (error) {
      this.logger.warn(
        `Cannot create the thumbnail of ${key}: ${String(error)}`,
      );
      return null;
    }
  }

  private async computeChecksum(key: string): Promise<string> {
    const hash = createHash('sha256');
    const { body } = await this.disk.get(key);
    for await (const chunk of body) {
      hash.update(chunk as Buffer);
    }
    return hash.digest('hex');
  }

  private toResDto(file: FileSelect): FileResDto {
    return plainToInstance(FileResDto, file, { excludeExtraneousValues: true });
  }
}
