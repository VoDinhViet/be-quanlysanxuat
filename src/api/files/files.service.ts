import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { ConfigService } from '@nestjs/config';
import type { Cache } from 'cache-manager';
import { createHash, randomBytes } from 'crypto';
import { StorageDisk, type StoredUpload } from '@nestjs/storage';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';

import { extractPostgresError } from '../../common/utils/postgres-error.js';
import type { Env } from '../../config/env.schema.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { SUPER_PERMISSION } from '../../constants/permission.constant.js';
import type { Database } from '../../database/database.type.js';
import { files, FileSelect, UploadType } from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { PermissionsService } from '../auth/permissions.service.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { hasThumbnail, writeThumbnail } from './file-thumbnail.js';
import { FILE_TYPES_BY_KIND, uploadPolicies } from './upload-policy.js';
import {
  UPLOAD_TICKET_TTL_MS,
  uploadTicketCacheKey,
  type UploadTicket,
} from './upload-ticket.guard.js';
import { fileResSchema, type FileRes } from './schemas/file.res.schema.js';
import {
  holdDraftFilesResSchema,
  type HoldDraftFilesRes,
} from './schemas/hold-draft-files.res.schema.js';
import {
  type UploadTicketRes,
  uploadTicketResSchema,
} from './schemas/upload-ticket.res.schema.js';

type UploadOptions = {
  type: UploadType;
  uploadedBy?: string;
};

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly disk: StorageDisk,
    private readonly configService: ConfigService<Env, true>,
    private readonly permissionsService: PermissionsService,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
  ) {}

  async createUploadTicket(
    type: UploadType,
    { sub, sessionId }: JwtPayloadType,
  ): Promise<UploadTicketRes> {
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

    return uploadTicketResSchema.parse({
      ticket,
      expiresAt: new Date(Date.now() + UPLOAD_TICKET_TTL_MS),
    });
  }

  async upload(
    file: StoredUpload | undefined,
    options: UploadOptions,
  ): Promise<FileRes> {
    if (!file) {
      throw new AppException(ErrorCode.E016, HttpStatus.BAD_REQUEST);
    }

    let thumbnailStorageKey: string | null = null;
    try {
      const { kind } = uploadPolicies[options.type];
      const maxSize = this.configService.getOrThrow(
        hasThumbnail(file.contentType)
          ? 'UPLOAD_MAX_IMAGE_SIZE'
          : 'UPLOAD_MAX_DOCUMENT_SIZE',
        { infer: true },
      );

      if (file.size === 0) {
        throw new AppException(ErrorCode.E351, HttpStatus.BAD_REQUEST);
      }
      if (file.size > maxSize) {
        throw new AppException(ErrorCode.E017, HttpStatus.PAYLOAD_TOO_LARGE);
      }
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
          storageDriver: this.configService.getOrThrow('UPLOAD_DRIVER', {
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

  async getFileById(fileId: string): Promise<FileRes> {
    const file = await this.ensureFileExists(fileId);
    return this.toResDto(file);
  }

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

  private async deleteRowThenBytes(file: FileSelect): Promise<void> {
    try {
      await this.db.delete(files).where(eq(files.id, file.id));
    } catch (error) {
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

    await this.db
      .update(files)
      .set({ linkedAt: new Date() })
      .where(and(inArray(files.id, uniqueIds), isNull(files.linkedAt)));
  }

  async holdDraftFiles(
    fileIds: string[],
    actorUserId: string,
  ): Promise<HoldDraftFilesRes> {
    const draftTtl = this.configService.getOrThrow('UPLOAD_DRAFT_TTL', {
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
  ): HoldDraftFilesRes {
    return holdDraftFilesResSchema.parse({ expiresAt, missingFileIds });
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

  private async ensureFileNotLinkedToQcEvidence(fileId: string): Promise<void> {
    const linked = await this.db.query.qualityInspectionEvidences.findFirst({
      columns: { id: true },
      where: { fileId },
    });

    if (linked) {
      throw new AppException(ErrorCode.E220, HttpStatus.CONFLICT);
    }
  }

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

  private toResDto(file: FileSelect): FileRes {
    return fileResSchema.parse(file);
  }
}
