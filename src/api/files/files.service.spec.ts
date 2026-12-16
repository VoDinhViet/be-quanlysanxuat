import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { ConfigService } from '@nestjs/config';
import { StorageDisk, type StoredUpload } from '@nestjs/storage';
import { Test } from '@nestjs/testing';
import { createHash } from 'crypto';
import postgres from 'postgres';
import { Readable } from 'stream';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { FileKind, UploadType } from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { PermissionsService } from '../auth/permissions.service.js';
import { FileResDto } from './dto/file.res.dto.js';
import { FilesService } from './files.service.js';
import { uploadPolicies } from './upload-policy.js';

const uploaderId = 'uploader-user-id';
const uploaderCredentialId = 'uploader-credential-id';
const fileId = '3f2b8c1e-5a47-4d0e-9b1c-6a7d2f4e8c10';
const otherFileId = '9a1d4c2b-7e35-4f6a-8d09-1b2c3d4e5f60';

const MAX_IMAGE_SIZE = 1000;
const MAX_DOCUMENT_SIZE = 5000;
const DRAFT_TTL_SECONDS = 600;

const storedFile = {
  id: fileId,
  storageKey: '2026/11/30/stored.png',
  originalName: 'anh.png',
  mimetype: 'image/png',
  size: 10,
  checksum: 'sha',
  type: UploadType.SUPPLY_IMAGE,
  kind: FileKind.IMAGE,
  storageDriver: 'local',
  uploadedBy: uploaderId,
  linkedAt: null,
  draftExpiresAt: null,
  createdAt: new Date('2026-11-30T00:00:00Z'),
};

const PNG = 'image/png';
const PDF = 'application/pdf';

const expectAppException = async (
  action: Promise<unknown>,
  errorCode: ErrorCode,
  status: HttpStatus,
) => {
  const error = await action.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(AppException);
  const exception = error as AppException;
  expect(exception.getStatus()).toBe(status);
  expect(exception.getResponse()).toMatchObject({ errorCode });
};

// Thứ `uploadToDisk` trả về sau khi đã ghi byte: `contentType` là loại nhận diện từ nội dung.
const storedUpload = (overrides: Partial<StoredUpload> = {}): StoredUpload =>
  ({
    fieldname: 'file',
    originalname: 'anh.png',
    encoding: '7bit',
    mimetype: 'image/png',
    size: 10,
    key: '2026/11/30/11111111-1111-4111-8111-111111111111.png',
    contentType: PNG,
    ...overrides,
  }) as StoredUpload;

describe('FilesService', () => {
  let service: FilesService;
  let disk: { get: Mock; delete: Mock };
  let permissionsService: { getPermissionCodes: Mock };
  let insertValues: Mock;
  let insertedFile: Record<string, unknown>;
  let updateSet: Mock;
  let updateWhere: Mock;
  let deleteWhere: Mock;
  let selectWhere: Mock;
  let mockDb: {
    insert: Mock;
    update: Mock;
    delete: Mock;
    select: Mock;
    query: {
      files: { findFirst: Mock; findMany: Mock };
      qualityInspectionEvidences: { findFirst: Mock };
    };
  };

  beforeEach(async () => {
    disk = {
      get: vi.fn(async () => ({
        body: Readable.from([Buffer.from('noi dung')]),
      })),
      delete: vi.fn().mockResolvedValue(undefined),
    };
    permissionsService = {
      getPermissionCodes: vi.fn().mockResolvedValue([]),
    };

    // Giá trị `returning` lấy lại từ chính `values` để bản ghi trả về phản ánh đúng thứ đã ghi.
    insertValues = vi.fn((values: Record<string, unknown>) => {
      insertedFile = { ...storedFile, ...values, id: fileId };
      return { returning: vi.fn().mockResolvedValue([insertedFile]) };
    });
    updateWhere = vi.fn().mockResolvedValue(undefined);
    updateSet = vi.fn(() => ({ where: updateWhere }));
    deleteWhere = vi.fn().mockResolvedValue(undefined);
    selectWhere = vi.fn().mockResolvedValue([]);

    mockDb = {
      insert: vi.fn(() => ({ values: insertValues })),
      update: vi.fn(() => ({ set: updateSet })),
      delete: vi.fn(() => ({ where: deleteWhere })),
      select: vi.fn(() => ({
        from: vi.fn(() => ({ where: selectWhere })),
      })),
      query: {
        files: { findFirst: vi.fn(), findMany: vi.fn() },
        qualityInspectionEvidences: { findFirst: vi.fn() },
      },
    };

    const configValues: Record<string, unknown> = {
      'upload.maxImageSize': MAX_IMAGE_SIZE,
      'upload.maxDocumentSize': MAX_DOCUMENT_SIZE,
      'upload.driver': 'local',
      'upload.draftTtl': DRAFT_TTL_SECONDS,
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        FilesService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: StorageDisk, useValue: disk },
        { provide: PermissionsService, useValue: permissionsService },
        { provide: CACHE_MANAGER, useValue: { set: vi.fn() } },
        {
          provide: ConfigService,
          useValue: { getOrThrow: vi.fn((key: string) => configValues[key]) },
        },
      ],
    }).compile();
    service = moduleRef.get(FilesService);
  });

  describe('upload', () => {
    const upload = (
      file: StoredUpload | undefined,
      type: UploadType = UploadType.SUPPLY_IMAGE,
    ) => service.upload(file, { type, uploadedBy: uploaderId });

    // Engine đã ghi file xuống đĩa trước khi service chạy, nên mọi nhánh lỗi phải xoá lại byte đó.
    const expectNothingKept = (key = storedUpload().key) => {
      expect(mockDb.insert).not.toHaveBeenCalled();
      expect(disk.delete).toHaveBeenCalledWith(key);
    };

    it('rejects a request without a file with E016', async () => {
      await expectAppException(
        upload(undefined),
        ErrorCode.E016,
        HttpStatus.BAD_REQUEST,
      );

      expect(mockDb.insert).not.toHaveBeenCalled();
      expect(disk.delete).not.toHaveBeenCalled();
    });

    it('rejects an oversized image with E017 and removes the stored bytes', async () => {
      await expectAppException(
        upload(
          storedUpload({ size: MAX_IMAGE_SIZE + 1 }),
          UploadType.USER_AVATAR,
        ),
        ErrorCode.E017,
        HttpStatus.PAYLOAD_TOO_LARGE,
      );

      expectNothingKept();
    });

    it('accepts an image of exactly the image cap', async () => {
      await upload(
        storedUpload({ size: MAX_IMAGE_SIZE }),
        UploadType.USER_AVATAR,
      );

      expect(mockDb.insert).toHaveBeenCalledTimes(1);
      expect(disk.delete).not.toHaveBeenCalled();
    });

    it('caps a DOCUMENT upload by the document size, not the image size', async () => {
      await upload(
        storedUpload({ size: MAX_IMAGE_SIZE + 1, contentType: PDF }),
        UploadType.ITEM_DOCUMENT,
      );
      await expectAppException(
        upload(
          storedUpload({ size: MAX_DOCUMENT_SIZE + 1, contentType: PDF }),
          UploadType.ITEM_DOCUMENT,
        ),
        ErrorCode.E017,
        HttpStatus.PAYLOAD_TOO_LARGE,
      );

      expect(mockDb.insert).toHaveBeenCalledTimes(1);
    });

    it('caps an EVIDENCE document by the document size and an image by the image size', async () => {
      await upload(
        storedUpload({ size: MAX_IMAGE_SIZE + 1, contentType: PDF }),
        UploadType.IQC_EVIDENCE,
      );
      expect(mockDb.insert).toHaveBeenCalledTimes(1);

      await expectAppException(
        upload(
          storedUpload({ size: MAX_DOCUMENT_SIZE + 1, contentType: PDF }),
          UploadType.IQC_EVIDENCE,
        ),
        ErrorCode.E017,
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
      await expectAppException(
        upload(
          storedUpload({ size: MAX_IMAGE_SIZE + 1 }),
          UploadType.IQC_EVIDENCE,
        ),
        ErrorCode.E017,
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    });

    it('rejects an empty file with E351 and removes the stored bytes', async () => {
      await expectAppException(
        upload(storedUpload({ size: 0 })),
        ErrorCode.E351,
        HttpStatus.BAD_REQUEST,
      );

      expectNothingKept();
    });

    it('trusts the detected content type, not the client: a PDF named .png is refused for an image upload with E350', async () => {
      await expectAppException(
        upload(
          storedUpload({
            contentType: PDF,
            originalname: 'gia-mao.png',
            mimetype: 'image/png',
          }),
        ),
        ErrorCode.E350,
        HttpStatus.BAD_REQUEST,
      );

      expectNothingKept();
    });

    it('takes the kind from the upload policy: an avatar cannot carry a PDF', async () => {
      await expectAppException(
        upload(storedUpload({ contentType: PDF }), UploadType.USER_AVATAR),
        ErrorCode.E350,
        HttpStatus.BAD_REQUEST,
      );
    });

    it('refuses an image for a DOCUMENT upload', async () => {
      await expectAppException(
        upload(storedUpload(), UploadType.SUPPLIER_DOCUMENT),
        ErrorCode.E350,
        HttpStatus.BAD_REQUEST,
      );
    });

    it.each(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])(
      'accepts %s for an image upload',
      async (contentType) => {
        await upload(storedUpload({ contentType }), UploadType.PRODUCT_IMAGE);

        expect(mockDb.insert).toHaveBeenCalledTimes(1);
      },
    );

    it.each(['image/svg+xml', 'image/bmp', 'image/tiff'])(
      'refuses %s for an image upload',
      async (contentType) => {
        await expectAppException(
          upload(storedUpload({ contentType }), UploadType.PRODUCT_IMAGE),
          ErrorCode.E350,
          HttpStatus.BAD_REQUEST,
        );
      },
    );

    it.each([
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/zip',
      'video/mp4',
      'image/vnd.dwg',
    ])('accepts %s for a document upload', async (contentType) => {
      await upload(storedUpload({ contentType }), UploadType.ITEM_DOCUMENT);

      expect(mockDb.insert).toHaveBeenCalledTimes(1);
    });

    it.each([
      'application/msword',
      'application/x-cfb',
      'application/vnd.ms-excel.sheet.macroEnabled.12',
      'application/x-msdownload',
      'application/x-sh',
      'text/html',
    ])(
      'refuses %s for a document upload (legacy Office, macro or executable)',
      async (contentType) => {
        await expectAppException(
          upload(storedUpload({ contentType }), UploadType.ITEM_DOCUMENT),
          ErrorCode.E350,
          HttpStatus.BAD_REQUEST,
        );

        expectNothingKept();
      },
    );

    it.each([PNG, PDF])(
      'accepts %s for an EVIDENCE upload (image and document)',
      async (contentType) => {
        await upload(storedUpload({ contentType }), UploadType.OQC_EVIDENCE);

        expect(mockDb.insert).toHaveBeenCalledTimes(1);
      },
    );

    it('refuses an executable for an EVIDENCE upload', async () => {
      await expectAppException(
        upload(
          storedUpload({ contentType: 'application/x-msdownload' }),
          UploadType.IQC_EVIDENCE,
        ),
        ErrorCode.E350,
        HttpStatus.BAD_REQUEST,
      );
    });

    it('enforces the kind of every upload type through its policy', async () => {
      for (const [type, policy] of Object.entries(uploadPolicies)) {
        mockDb.insert.mockClear();
        disk.delete.mockClear();
        const attempt = upload(
          storedUpload({ contentType: PDF }),
          type as UploadType,
        );

        if (policy.kind === FileKind.IMAGE) {
          await expectAppException(
            attempt,
            ErrorCode.E350,
            HttpStatus.BAD_REQUEST,
          );
          expectNothingKept();
        } else {
          await attempt;
          expect(mockDb.insert).toHaveBeenCalledTimes(1);
        }
      }
    });

    it('registers the key the engine stored, the detected type and the client file name', async () => {
      await upload(
        storedUpload({
          key: '2026/11/30/aaaa.pdf',
          contentType: PDF,
          originalname: 'doi-ten.png',
        }),
        UploadType.ITEM_DOCUMENT,
      );

      expect(insertValues).toHaveBeenCalledWith(
        expect.objectContaining({
          storageKey: '2026/11/30/aaaa.pdf',
          originalName: 'doi-ten.png',
          mimetype: PDF,
        }),
      );
    });

    it('keeps the client file name out of the url (path traversal)', async () => {
      const traversalName = '../../../etc/passwd\u0000.png';

      const created = await upload(
        storedUpload({ originalname: traversalName }),
      );

      expect(created.url).toBe(`/${storedUpload().key}`);
      expect(created.url).not.toContain('..');
      expect(created.url).not.toContain('passwd');
    });

    it('records the sha256 of the stored bytes, the policy kind and the uploader', async () => {
      const bytes = Buffer.from('tai lieu pdf');
      disk.get.mockResolvedValue({ body: Readable.from([bytes]) });

      await upload(
        storedUpload({ contentType: PDF, size: bytes.length }),
        UploadType.ITEM_DOCUMENT,
      );

      expect(disk.get).toHaveBeenCalledWith(storedUpload().key);
      expect(insertValues).toHaveBeenCalledWith({
        storageKey: storedUpload().key,
        thumbnailStorageKey: null,
        originalName: 'anh.png',
        mimetype: PDF,
        size: bytes.length,
        checksum: createHash('sha256').update(bytes).digest('hex'),
        type: UploadType.ITEM_DOCUMENT,
        kind: FileKind.DOCUMENT,
        storageDriver: 'local',
        uploadedBy: uploaderId,
      });
    });

    it('does not link the new file: linkedAt stays unset', async () => {
      await upload(storedUpload());

      const [values] = insertValues.mock.calls[0] as [Record<string, unknown>];
      expect(values).not.toHaveProperty('linkedAt');
    });

    it('removes the stored bytes when the registry insert fails', async () => {
      insertValues.mockImplementation(() => {
        throw new Error('db down');
      });

      await expect(upload(storedUpload())).rejects.toThrow('db down');

      expect(disk.delete).toHaveBeenCalledWith(storedUpload().key);
    });

    it('removes the stored bytes when reading them back for the checksum fails', async () => {
      disk.get.mockRejectedValue(new Error('disk error'));

      await expect(upload(storedUpload())).rejects.toThrow('disk error');

      expectNothingKept();
    });

    it('returns only the public fields of the file', async () => {
      const created = await upload(storedUpload());

      expect(created).toBeInstanceOf(FileResDto);
      expect(Object.keys(created).sort()).toEqual(
        [
          'createdAt',
          'id',
          'kind',
          'mimetype',
          'originalName',
          'size',
          'thumbnailUrl',
          'type',
          'url',
        ].sort(),
      );
    });
  });

  describe('getFileById', () => {
    it('rejects an unknown file with E042', async () => {
      mockDb.query.files.findFirst.mockResolvedValue(undefined);

      await expectAppException(
        service.getFileById(fileId),
        ErrorCode.E042,
        HttpStatus.NOT_FOUND,
      );
    });

    it('returns the metadata with a url built from the storage key and no internal fields', async () => {
      mockDb.query.files.findFirst.mockResolvedValue(storedFile);

      const found = await service.getFileById(fileId);

      expect(found.url).toBe('/2026/11/30/stored.png');
      expect(found).not.toHaveProperty('storageKey');
      expect(found).not.toHaveProperty('checksum');
      expect(found).not.toHaveProperty('uploadedBy');
    });
  });

  describe('deleteFile', () => {
    const deleteAs = (actorUserId = uploaderId) =>
      service.deleteFile(fileId, actorUserId, uploaderCredentialId);

    beforeEach(() => {
      mockDb.query.files.findFirst.mockResolvedValue(storedFile);
      mockDb.query.qualityInspectionEvidences.findFirst.mockResolvedValue(
        undefined,
      );
    });

    it('rejects an unknown file with E042 before checking permission or evidence', async () => {
      mockDb.query.files.findFirst.mockResolvedValue(undefined);

      await expectAppException(
        deleteAs(),
        ErrorCode.E042,
        HttpStatus.NOT_FOUND,
      );

      expect(permissionsService.getPermissionCodes).not.toHaveBeenCalled();
      expect(
        mockDb.query.qualityInspectionEvidences.findFirst,
      ).not.toHaveBeenCalled();
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it('lets the uploader delete without a permission lookup', async () => {
      await deleteAs();

      expect(permissionsService.getPermissionCodes).not.toHaveBeenCalled();
      expect(mockDb.delete).toHaveBeenCalledTimes(1);
      expect(disk.delete).toHaveBeenCalledWith(storedFile.storageKey);
    });

    it('rejects another user without system:manage with E033 and deletes nothing', async () => {
      permissionsService.getPermissionCodes.mockResolvedValue(['items:read']);

      await expectAppException(
        deleteAs('someone-else'),
        ErrorCode.E033,
        HttpStatus.FORBIDDEN,
      );

      expect(permissionsService.getPermissionCodes).toHaveBeenCalledWith(
        uploaderCredentialId,
      );
      expect(mockDb.delete).not.toHaveBeenCalled();
      expect(disk.delete).not.toHaveBeenCalled();
    });

    it('rejects a file with no recorded uploader for an ordinary user', async () => {
      mockDb.query.files.findFirst.mockResolvedValue({
        ...storedFile,
        uploadedBy: null,
      });

      await expectAppException(
        deleteAs(),
        ErrorCode.E033,
        HttpStatus.FORBIDDEN,
      );
    });

    it('lets a system:manage holder delete a file of someone else', async () => {
      permissionsService.getPermissionCodes.mockResolvedValue([
        'system:manage',
      ]);

      await deleteAs('someone-else');

      expect(mockDb.delete).toHaveBeenCalledTimes(1);
      expect(disk.delete).toHaveBeenCalledWith(storedFile.storageKey);
    });

    it('checks the permission before the QC evidence link', async () => {
      permissionsService.getPermissionCodes.mockResolvedValue([]);
      mockDb.query.qualityInspectionEvidences.findFirst.mockResolvedValue({
        id: 'evidence-id',
      });

      await expectAppException(
        deleteAs('someone-else'),
        ErrorCode.E033,
        HttpStatus.FORBIDDEN,
      );

      expect(
        mockDb.query.qualityInspectionEvidences.findFirst,
      ).not.toHaveBeenCalled();
    });

    it('rejects a file attached to QC evidence with E220 and keeps row and bytes', async () => {
      mockDb.query.qualityInspectionEvidences.findFirst.mockResolvedValue({
        id: 'evidence-id',
      });

      await expectAppException(deleteAs(), ErrorCode.E220, HttpStatus.CONFLICT);

      expect(mockDb.delete).not.toHaveBeenCalled();
      expect(disk.delete).not.toHaveBeenCalled();
    });

    it('deletes the row first and the bytes second', async () => {
      await deleteAs();

      expect(deleteWhere.mock.invocationCallOrder[0]).toBeLessThan(
        disk.delete.mock.invocationCallOrder[0],
      );
    });

    it.each(['23001', '23503'])(
      'maps the foreign key violation %s to E326 and keeps the bytes',
      async (code) => {
        deleteWhere.mockRejectedValue(
          new Error('delete failed', {
            cause: Object.assign(
              Object.create(postgres.PostgresError.prototype) as object,
              { code },
            ),
          }),
        );

        await expectAppException(
          deleteAs(),
          ErrorCode.E326,
          HttpStatus.CONFLICT,
        );

        expect(disk.delete).not.toHaveBeenCalled();
      },
    );

    it('rethrows any other database error and keeps the bytes', async () => {
      const failure = new Error('connection lost');
      deleteWhere.mockRejectedValue(failure);

      await expect(deleteAs()).rejects.toBe(failure);

      expect(disk.delete).not.toHaveBeenCalled();
    });
  });

  describe('linkFiles', () => {
    it('does nothing for an empty list', async () => {
      await service.linkFiles([]);

      expect(mockDb.query.files.findMany).not.toHaveBeenCalled();
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('rejects when any id is unknown with E042 and marks nothing', async () => {
      mockDb.query.files.findMany.mockResolvedValue([{ id: fileId }]);

      await expectAppException(
        service.linkFiles([fileId, otherFileId]),
        ErrorCode.E042,
        HttpStatus.NOT_FOUND,
      );

      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('counts a duplicated id once, so a repeated id is not reported as missing', async () => {
      mockDb.query.files.findMany.mockResolvedValue([{ id: fileId }]);

      await service.linkFiles([fileId, fileId, fileId]);

      expect(mockDb.update).toHaveBeenCalledTimes(1);
    });

    it('sets linkedAt to now on the files', async () => {
      mockDb.query.files.findMany.mockResolvedValue([
        { id: fileId },
        { id: otherFileId },
      ]);
      const before = Date.now();

      await service.linkFiles([fileId, otherFileId]);

      const [values] = updateSet.mock.calls[0] as [{ linkedAt: Date }];
      expect(values.linkedAt).toBeInstanceOf(Date);
      expect(values.linkedAt.getTime()).toBeGreaterThanOrEqual(before);
      expect(Object.keys(values)).toEqual(['linkedAt']);
    });
  });

  describe('holdDraftFiles', () => {
    beforeEach(() => {
      vi.useFakeTimers().setSystemTime(new Date('2026-11-30T00:00:00Z'));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('returns the expiry and touches no table for an empty list', async () => {
      const held = await service.holdDraftFiles([], uploaderId);

      expect(held.expiresAt).toEqual(
        new Date(Date.now() + DRAFT_TTL_SECONDS * 1000),
      );
      expect(held.missingFileIds).toEqual([]);
      expect(mockDb.update).not.toHaveBeenCalled();
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('sets draftExpiresAt to now plus the draft ttl', async () => {
      selectWhere.mockResolvedValue([{ id: fileId }]);

      const held = await service.holdDraftFiles([fileId], uploaderId);

      const expectedExpiry = new Date('2026-11-30T00:10:00Z');
      expect(updateSet).toHaveBeenCalledWith({
        draftExpiresAt: expectedExpiry,
      });
      expect(held.expiresAt).toEqual(expectedExpiry);
    });

    it('reports the ids no longer in the registry instead of throwing E042', async () => {
      selectWhere.mockResolvedValue([{ id: fileId }]);

      const held = await service.holdDraftFiles(
        [fileId, otherFileId],
        uploaderId,
      );

      expect(held.missingFileIds).toEqual([otherFileId]);
    });

    it('does not report an existing file of someone else as missing', async () => {
      selectWhere.mockResolvedValue([{ id: fileId }, { id: otherFileId }]);

      const held = await service.holdDraftFiles(
        [fileId, otherFileId],
        uploaderId,
      );

      expect(held.missingFileIds).toEqual([]);
    });

    it('reads the registry after the update, so a file swept in between counts as missing', async () => {
      selectWhere.mockResolvedValue([]);

      const held = await service.holdDraftFiles([fileId], uploaderId);

      expect(updateWhere.mock.invocationCallOrder[0]).toBeLessThan(
        selectWhere.mock.invocationCallOrder[0],
      );
      expect(held.missingFileIds).toEqual([fileId]);
    });

    it('reports a duplicated missing id once', async () => {
      selectWhere.mockResolvedValue([]);

      const held = await service.holdDraftFiles(
        [fileId, fileId, fileId],
        uploaderId,
      );

      expect(held.missingFileIds).toEqual([fileId]);
    });

    it('returns a response dto with the expiry and the missing ids only', async () => {
      selectWhere.mockResolvedValue([]);

      const held = await service.holdDraftFiles([fileId], uploaderId);

      expect(Object.keys(held).sort()).toEqual(['expiresAt', 'missingFileIds']);
    });
  });

  describe('releaseDraftFiles', () => {
    beforeEach(() => {
      vi.useFakeTimers().setSystemTime(new Date('2026-11-30T00:00:00Z'));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('does nothing for an empty list', async () => {
      await service.releaseDraftFiles([], uploaderId);

      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('sets draftExpiresAt to now so the next sweep deletes the file', async () => {
      await service.releaseDraftFiles([fileId, fileId], uploaderId);

      expect(mockDb.update).toHaveBeenCalledTimes(1);
      expect(updateSet).toHaveBeenCalledWith({
        draftExpiresAt: new Date('2026-11-30T00:00:00Z'),
      });
      expect(updateWhere).toHaveBeenCalledTimes(1);
    });

    it('never reads the registry or deletes bytes itself', async () => {
      await service.releaseDraftFiles([fileId], uploaderId);

      expect(mockDb.select).not.toHaveBeenCalled();
      expect(mockDb.delete).not.toHaveBeenCalled();
      expect(disk.delete).not.toHaveBeenCalled();
    });
  });
});
