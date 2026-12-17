import type { StoredUpload } from '@nestjs/storage';
import { GUARDS_METADATA } from '@nestjs/common/constants.js';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { UploadType } from '../../database/schemas/index.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { draftFilesReqSchema } from './schemas/draft-files.req.schema.js';
import { uploadFileReqSchema } from './schemas/upload-file.req.schema.js';
import { FilesController } from './files.controller.js';
import { FilesService } from './files.service.js';
import { UploadTicketGuard } from './upload-ticket.guard.js';

const fileId = '3f2b8c1e-5a47-4d0e-9b1c-6a7d2f4e8c10';

describe('FilesController', () => {
  let controller: FilesController;
  let filesService: Record<string, Mock>;
  const caller = {
    sub: 'caller-credential-id',
    userId: 'caller-user-id',
  } as never;

  beforeEach(async () => {
    filesService = {
      createUploadTicket: vi.fn(),
      upload: vi.fn(),
      holdDraftFiles: vi.fn(),
      releaseDraftFiles: vi.fn(),
      getFileById: vi.fn(),
      deleteFile: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [FilesController],
      providers: [{ provide: FilesService, useValue: filesService }],
    })
      .overrideGuard(UploadTicketGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = moduleRef.get(FilesController);
  });

  it('uploads with the type from the query and the user id of the caller', async () => {
    const file = { originalname: 'anh.png' } as StoredUpload;

    await controller.uploadFile(file, { type: UploadType.USER_AVATAR }, caller);

    expect(filesService.upload).toHaveBeenCalledWith(file, {
      type: UploadType.USER_AVATAR,
      uploadedBy: 'caller-user-id',
    });
  });

  it('passes a missing file through so the service can reject it with E016', async () => {
    await controller.uploadFile(
      undefined,
      { type: UploadType.SUPPLY_IMAGE },
      caller,
    );

    expect(filesService.upload).toHaveBeenCalledWith(undefined, {
      type: UploadType.SUPPLY_IMAGE,
      uploadedBy: 'caller-user-id',
    });
  });

  it('holds and releases drafts for the user id of the caller, not the credential id', async () => {
    const body = { fileIds: [fileId] };

    await controller.holdDraftFiles(body, caller);
    await controller.releaseDraftFiles(body, caller);

    expect(filesService.holdDraftFiles).toHaveBeenCalledWith(
      [fileId],
      'caller-user-id',
    );
    expect(filesService.releaseDraftFiles).toHaveBeenCalledWith(
      [fileId],
      'caller-user-id',
    );
  });

  it('reads the metadata by file id', async () => {
    await controller.getFile(fileId);

    expect(filesService.getFileById).toHaveBeenCalledWith(fileId);
  });

  it('deletes with the user id (uploader check) and the credential id (permission check)', async () => {
    await controller.deleteFile(fileId, caller);

    expect(filesService.deleteFile).toHaveBeenCalledWith(
      fileId,
      'caller-user-id',
      'caller-credential-id',
    );
  });

  it('authenticates the upload by its ticket instead of a JWT', () => {
    const handler: keyof FilesController = 'uploadFile';

    expect(
      Reflect.getMetadata(IS_PUBLIC_KEY, FilesController.prototype[handler]),
    ).toBe(true);
    expect(
      Reflect.getMetadata(GUARDS_METADATA, FilesController.prototype[handler]),
    ).toEqual([UploadTicketGuard]);
  });

  describe.each([
    'createUploadTicket',
    'holdDraftFiles',
    'releaseDraftFiles',
    'getFile',
    'deleteFile',
  ] as const)('%s', (handler) => {
    it('has no @Permissions: any signed-in user may call it', () => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          FilesController.prototype[handler],
        ),
      ).toBeUndefined();
    });

    it('is not @Public: a JWT is required', () => {
      expect(
        Reflect.getMetadata(IS_PUBLIC_KEY, FilesController.prototype[handler]),
      ).toBeUndefined();
    });
  });

  describe('request validation', () => {
    const validateDraftFiles = (body: unknown) =>
      draftFilesReqSchema.safeParse(body).success;

    const uuidAt = (index: number) =>
      `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;

    it('accepts a list of file uuids', () => {
      expect(validateDraftFiles({ fileIds: [fileId] })).toBe(true);
    });

    it('accepts an empty list', () => {
      expect(validateDraftFiles({ fileIds: [] })).toBe(true);
    });

    it('accepts exactly 500 ids and rejects 501', () => {
      const ids = (count: number) =>
        Array.from({ length: count }, (_, index) => uuidAt(index));

      expect(validateDraftFiles({ fileIds: ids(500) })).toBe(true);
      expect(validateDraftFiles({ fileIds: ids(501) })).toBe(false);
    });

    it('rejects a single uuid string instead of an array', () => {
      expect(validateDraftFiles({ fileIds: fileId })).toBe(false);
    });

    it('rejects an id that is not a uuid, such as a path', () => {
      expect(validateDraftFiles({ fileIds: ['../../etc/passwd'] })).toBe(false);
    });

    it('rejects a missing fileIds field', () => {
      expect(validateDraftFiles({})).toBe(false);
    });

    it('accepts a known upload type and rejects an unknown or missing one', () => {
      const validateUploadType = (body: unknown) =>
        uploadFileReqSchema.safeParse(body).success;

      expect(validateUploadType({ type: UploadType.ITEM_DOCUMENT })).toBe(true);
      expect(validateUploadType({ type: 'EXE' })).toBe(false);
      expect(validateUploadType({})).toBe(false);
    });
  });
});
