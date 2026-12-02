import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { createHash } from 'crypto';
import postgres from 'postgres';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import { FileKind, UploadType } from '../../database/schemas';
import { AppException } from '../../exceptions/app.exception';
import { STORAGE_PROVIDER } from '../../storage/storage.constants';
import { PermissionsService } from '../auth/permissions.service';
import { FileResDto } from './dto/file.res.dto';
import { FilesService } from './files.service';
import { uploadPolicies } from './upload-policy';
import { detectFileType } from './util/file-type';

// `file-type` là ESM thuần, Jest (CommonJS) không nạp được bản thật.
jest.mock('file-type', () => ({ fileTypeFromBuffer: jest.fn() }));
jest.mock('./util/file-type', () => ({ detectFileType: jest.fn() }));

const detectFileTypeMock = detectFileType as jest.MockedFunction<
  typeof detectFileType
>;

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

const PNG = { mime: 'image/png', ext: 'png' };
const PDF = { mime: 'application/pdf', ext: 'pdf' };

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

const buildMulterFile = (
  overrides: Partial<Express.Multer.File> = {},
): Express.Multer.File => {
  const buffer = overrides.buffer ?? Buffer.from('noi dung file');
  return {
    originalname: 'anh.png',
    size: buffer.length,
    buffer,
    ...overrides,
  } as Express.Multer.File;
};

describe('FilesService', () => {
  let service: FilesService;
  let storageProvider: { save: jest.Mock; delete: jest.Mock };
  let permissionsService: { getPermissionCodes: jest.Mock };
  let insertValues: jest.Mock;
  let insertedFile: Record<string, unknown>;
  let updateSet: jest.Mock;
  let updateWhere: jest.Mock;
  let deleteWhere: jest.Mock;
  let selectWhere: jest.Mock;
  let mockDb: {
    insert: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
    select: jest.Mock;
    query: {
      files: { findFirst: jest.Mock; findMany: jest.Mock };
      qualityInspectionEvidences: { findFirst: jest.Mock };
    };
  };

  beforeEach(async () => {
    detectFileTypeMock.mockReset();
    storageProvider = {
      save: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    permissionsService = {
      getPermissionCodes: jest.fn().mockResolvedValue([]),
    };

    // Giá trị `returning` lấy lại từ chính `values` để bản ghi trả về phản ánh đúng thứ đã ghi.
    insertValues = jest.fn((values: Record<string, unknown>) => {
      insertedFile = { ...storedFile, ...values, id: fileId };
      return { returning: jest.fn().mockResolvedValue([insertedFile]) };
    });
    updateWhere = jest.fn().mockResolvedValue(undefined);
    updateSet = jest.fn(() => ({ where: updateWhere }));
    deleteWhere = jest.fn().mockResolvedValue(undefined);
    selectWhere = jest.fn().mockResolvedValue([]);

    mockDb = {
      insert: jest.fn(() => ({ values: insertValues })),
      update: jest.fn(() => ({ set: updateSet })),
      delete: jest.fn(() => ({ where: deleteWhere })),
      select: jest.fn(() => ({
        from: jest.fn(() => ({ where: selectWhere })),
      })),
      query: {
        files: { findFirst: jest.fn(), findMany: jest.fn() },
        qualityInspectionEvidences: { findFirst: jest.fn() },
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
        { provide: DRIZZLE, useValue: mockDb },
        { provide: STORAGE_PROVIDER, useValue: storageProvider },
        { provide: PermissionsService, useValue: permissionsService },
        {
          provide: ConfigService,
          useValue: { getOrThrow: jest.fn((key: string) => configValues[key]) },
        },
      ],
    }).compile();
    service = moduleRef.get(FilesService);
  });

  describe('upload', () => {
    const upload = (
      file: Express.Multer.File | undefined,
      type: UploadType = UploadType.SUPPLY_IMAGE,
    ) => service.upload(file, { type, uploadedBy: uploaderId });

    const expectNothingStored = () => {
      expect(storageProvider.save).not.toHaveBeenCalled();
      expect(mockDb.insert).not.toHaveBeenCalled();
    };

    it('rejects a request without a file with E016 before detecting or storing', async () => {
      await expectAppException(
        upload(undefined),
        ErrorCode.E016,
        HttpStatus.BAD_REQUEST,
      );

      expect(detectFileTypeMock).not.toHaveBeenCalled();
      expectNothingStored();
    });

    it('rejects an oversized image with E017 before sniffing the bytes', async () => {
      const tooBig = buildMulterFile({ size: MAX_IMAGE_SIZE + 1 });

      await expectAppException(
        upload(tooBig, UploadType.USER_AVATAR),
        ErrorCode.E017,
        HttpStatus.PAYLOAD_TOO_LARGE,
      );

      expect(detectFileTypeMock).not.toHaveBeenCalled();
      expectNothingStored();
    });

    it('accepts an image of exactly the image cap', async () => {
      detectFileTypeMock.mockResolvedValue(PNG);

      await upload(
        buildMulterFile({ size: MAX_IMAGE_SIZE }),
        UploadType.USER_AVATAR,
      );

      expect(storageProvider.save).toHaveBeenCalledTimes(1);
    });

    it('caps a DOCUMENT upload by the document size, not the image size', async () => {
      detectFileTypeMock.mockResolvedValue(PDF);

      await upload(
        buildMulterFile({ size: MAX_IMAGE_SIZE + 1 }),
        UploadType.ITEM_DOCUMENT,
      );
      await expectAppException(
        upload(
          buildMulterFile({ size: MAX_DOCUMENT_SIZE + 1 }),
          UploadType.ITEM_DOCUMENT,
        ),
        ErrorCode.E017,
        HttpStatus.PAYLOAD_TOO_LARGE,
      );

      expect(storageProvider.save).toHaveBeenCalledTimes(1);
    });

    it('caps an EVIDENCE upload by the document size', async () => {
      detectFileTypeMock.mockResolvedValue(PNG);

      await upload(
        buildMulterFile({ size: MAX_IMAGE_SIZE + 1 }),
        UploadType.IQC_EVIDENCE,
      );
      await expectAppException(
        upload(
          buildMulterFile({ size: MAX_DOCUMENT_SIZE + 1 }),
          UploadType.IQC_EVIDENCE,
        ),
        ErrorCode.E017,
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    });

    it('rejects an empty file with E351 before detecting its type', async () => {
      await expectAppException(
        upload(buildMulterFile({ buffer: Buffer.alloc(0) })),
        ErrorCode.E351,
        HttpStatus.BAD_REQUEST,
      );

      expect(detectFileTypeMock).not.toHaveBeenCalled();
      expectNothingStored();
    });

    it('rejects content whose signature is unknown with E352', async () => {
      detectFileTypeMock.mockResolvedValue(undefined);

      await expectAppException(
        upload(buildMulterFile()),
        ErrorCode.E352,
        HttpStatus.BAD_REQUEST,
      );

      expectNothingStored();
    });

    it('trusts the detected bytes, not the extension: a PDF named .png is refused for an image upload with E350', async () => {
      detectFileTypeMock.mockResolvedValue(PDF);

      await expectAppException(
        upload(buildMulterFile({ originalname: 'gia-mao.png' })),
        ErrorCode.E350,
        HttpStatus.BAD_REQUEST,
      );

      expectNothingStored();
    });

    it('takes the kind from the upload policy: an avatar cannot carry a PDF', async () => {
      detectFileTypeMock.mockResolvedValue(PDF);

      await expectAppException(
        upload(buildMulterFile(), UploadType.USER_AVATAR),
        ErrorCode.E350,
        HttpStatus.BAD_REQUEST,
      );
    });

    it('refuses an image for a DOCUMENT upload', async () => {
      detectFileTypeMock.mockResolvedValue(PNG);

      await expectAppException(
        upload(buildMulterFile(), UploadType.SUPPLIER_DOCUMENT),
        ErrorCode.E350,
        HttpStatus.BAD_REQUEST,
      );
    });

    it.each([
      ['image/jpeg', 'jpg'],
      ['image/png', 'png'],
      ['image/webp', 'webp'],
      ['image/gif', 'gif'],
    ])('accepts %s for an image upload', async (mime, ext) => {
      detectFileTypeMock.mockResolvedValue({ mime, ext });

      await upload(buildMulterFile(), UploadType.PRODUCT_IMAGE);

      expect(storageProvider.save).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['image/svg+xml', 'svg'],
      ['image/bmp', 'bmp'],
      ['image/tiff', 'tif'],
    ])('refuses %s for an image upload', async (mime, ext) => {
      detectFileTypeMock.mockResolvedValue({ mime, ext });

      await expectAppException(
        upload(buildMulterFile(), UploadType.PRODUCT_IMAGE),
        ErrorCode.E350,
        HttpStatus.BAD_REQUEST,
      );
    });

    it.each([
      ['application/pdf', 'pdf'],
      [
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'docx',
      ],
      [
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'xlsx',
      ],
      ['application/zip', 'zip'],
      ['video/mp4', 'mp4'],
      ['image/vnd.dwg', 'dwg'],
    ])('accepts %s for a document upload', async (mime, ext) => {
      detectFileTypeMock.mockResolvedValue({ mime, ext });

      await upload(buildMulterFile(), UploadType.ITEM_DOCUMENT);

      expect(storageProvider.save).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['application/msword', 'doc'],
      ['application/x-cfb', 'xls'],
      ['application/vnd.ms-excel.sheet.macroEnabled.12', 'xlsm'],
      ['application/x-msdownload', 'exe'],
      ['application/x-sh', 'sh'],
      ['text/html', 'html'],
    ])(
      'refuses %s for a document upload (legacy Office, macro or executable)',
      async (mime, ext) => {
        detectFileTypeMock.mockResolvedValue({ mime, ext });

        await expectAppException(
          upload(buildMulterFile(), UploadType.ITEM_DOCUMENT),
          ErrorCode.E350,
          HttpStatus.BAD_REQUEST,
        );

        expectNothingStored();
      },
    );

    it.each([
      [PNG.mime, PNG.ext],
      [PDF.mime, PDF.ext],
    ])(
      'accepts %s for an EVIDENCE upload (image and document)',
      async (mime, ext) => {
        detectFileTypeMock.mockResolvedValue({ mime, ext });

        await upload(buildMulterFile(), UploadType.OQC_EVIDENCE);

        expect(storageProvider.save).toHaveBeenCalledTimes(1);
      },
    );

    it('refuses an executable for an EVIDENCE upload', async () => {
      detectFileTypeMock.mockResolvedValue({
        mime: 'application/x-msdownload',
        ext: 'exe',
      });

      await expectAppException(
        upload(buildMulterFile(), UploadType.IQC_EVIDENCE),
        ErrorCode.E350,
        HttpStatus.BAD_REQUEST,
      );
    });

    it('enforces the kind of every upload type through its policy', async () => {
      detectFileTypeMock.mockResolvedValue(PDF);

      for (const [type, policy] of Object.entries(uploadPolicies)) {
        storageProvider.save.mockClear();
        const attempt = upload(buildMulterFile(), type as UploadType);

        if (policy.kind === FileKind.IMAGE) {
          await expectAppException(
            attempt,
            ErrorCode.E350,
            HttpStatus.BAD_REQUEST,
          );
          expect(storageProvider.save).not.toHaveBeenCalled();
        } else {
          await attempt;
          expect(storageProvider.save).toHaveBeenCalledTimes(1);
        }
      }
    });

    it('stores the bytes under a key built from the date, a uuid and the detected extension', async () => {
      detectFileTypeMock.mockResolvedValue(PNG);
      const buffer = Buffer.from('noi dung');

      await upload(buildMulterFile({ buffer, originalname: 'doi-ten.pdf' }));

      const [storageKey, savedBuffer, savedMime] = storageProvider.save.mock
        .calls[0] as [string, Buffer, string];
      expect(storageKey).toMatch(
        /^\d{4}\/\d{2}\/\d{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/,
      );
      expect(savedBuffer).toBe(buffer);
      expect(savedMime).toBe('image/png');
    });

    it('never puts the customer file name into the storage key (path traversal)', async () => {
      detectFileTypeMock.mockResolvedValue(PNG);
      const traversalName = '../../../etc/passwd\u0000.png';

      const created = await upload(
        buildMulterFile({ originalname: traversalName }),
      );

      const [storageKey] = storageProvider.save.mock.calls[0] as [string];
      expect(storageKey).not.toContain('..');
      expect(storageKey).not.toContain('passwd');
      expect(storageKey.startsWith('/')).toBe(false);
      expect(storageKey.split('/')).toHaveLength(4);
      expect(created.url).toBe(`/${storageKey}`);
      expect(insertValues).toHaveBeenCalledWith(
        expect.objectContaining({ storageKey, originalName: traversalName }),
      );
    });

    it('generates a different key for every upload', async () => {
      detectFileTypeMock.mockResolvedValue(PNG);

      await upload(buildMulterFile());
      await upload(buildMulterFile());

      const firstKey = (storageProvider.save.mock.calls[0] as string[])[0];
      const secondKey = (storageProvider.save.mock.calls[1] as string[])[0];
      expect(firstKey).not.toBe(secondKey);
    });

    it('records the detected mime, the sha256 of the bytes, the policy kind and the uploader', async () => {
      detectFileTypeMock.mockResolvedValue(PDF);
      const buffer = Buffer.from('tai lieu pdf');

      await service.upload(buildMulterFile({ buffer, mimetype: 'image/png' }), {
        type: UploadType.ITEM_DOCUMENT,
        uploadedBy: uploaderId,
      });

      const [storageKey] = storageProvider.save.mock.calls[0] as [string];
      expect(mockDb.insert).toHaveBeenCalledTimes(1);
      expect(insertValues).toHaveBeenCalledWith({
        storageKey,
        originalName: 'anh.png',
        mimetype: 'application/pdf',
        size: buffer.length,
        checksum: createHash('sha256').update(buffer).digest('hex'),
        type: UploadType.ITEM_DOCUMENT,
        kind: FileKind.DOCUMENT,
        storageDriver: 'local',
        uploadedBy: uploaderId,
      });
    });

    it('does not link the new file: linkedAt stays unset', async () => {
      detectFileTypeMock.mockResolvedValue(PNG);

      await upload(buildMulterFile());

      const [values] = insertValues.mock.calls[0] as [Record<string, unknown>];
      expect(values).not.toHaveProperty('linkedAt');
    });

    it('writes the bytes before the registry row', async () => {
      detectFileTypeMock.mockResolvedValue(PNG);

      await upload(buildMulterFile());

      expect(storageProvider.save.mock.invocationCallOrder[0]).toBeLessThan(
        insertValues.mock.invocationCallOrder[0],
      );
    });

    it('does not insert a row when the storage write fails', async () => {
      detectFileTypeMock.mockResolvedValue(PNG);
      storageProvider.save.mockRejectedValue(new Error('disk full'));

      await expect(upload(buildMulterFile())).rejects.toThrow('disk full');

      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it('returns only the public fields of the file', async () => {
      detectFileTypeMock.mockResolvedValue(PNG);

      const created = await upload(buildMulterFile());

      expect(created).toBeInstanceOf(FileResDto);
      expect(Object.keys(created).sort()).toEqual(
        [
          'createdAt',
          'id',
          'kind',
          'mimetype',
          'originalName',
          'size',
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
      expect(storageProvider.delete).toHaveBeenCalledWith(
        storedFile.storageKey,
      );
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
      expect(storageProvider.delete).not.toHaveBeenCalled();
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
      expect(storageProvider.delete).toHaveBeenCalledWith(
        storedFile.storageKey,
      );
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
      expect(storageProvider.delete).not.toHaveBeenCalled();
    });

    it('deletes the row first and the bytes second', async () => {
      await deleteAs();

      expect(deleteWhere.mock.invocationCallOrder[0]).toBeLessThan(
        storageProvider.delete.mock.invocationCallOrder[0],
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

        expect(storageProvider.delete).not.toHaveBeenCalled();
      },
    );

    it('rethrows any other database error and keeps the bytes', async () => {
      const failure = new Error('connection lost');
      deleteWhere.mockRejectedValue(failure);

      await expect(deleteAs()).rejects.toBe(failure);

      expect(storageProvider.delete).not.toHaveBeenCalled();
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
      jest.useFakeTimers().setSystemTime(new Date('2026-11-30T00:00:00Z'));
    });

    afterEach(() => {
      jest.useRealTimers();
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
      jest.useFakeTimers().setSystemTime(new Date('2026-11-30T00:00:00Z'));
    });

    afterEach(() => {
      jest.useRealTimers();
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
      expect(storageProvider.delete).not.toHaveBeenCalled();
    });
  });
});
