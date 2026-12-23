import { HttpStatus } from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { uploadToDisk } from '@nestjs/storage';
import type { Request } from 'express';
import { fileTypeFromBuffer } from 'file-type';

import { envSchema } from '../../config/env.schema.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { FileKind } from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { buildStorageKey } from './storage-key.js';
import { FILE_TYPES_BY_KIND, uploadPolicies } from './upload-policy.js';

const { UPLOAD_MAX_IMAGE_SIZE, UPLOAD_MAX_DOCUMENT_SIZE } = envSchema
  .pick({ UPLOAD_MAX_IMAGE_SIZE: true, UPLOAD_MAX_DOCUMENT_SIZE: true })
  .parse(process.env);

const acceptedFileTypes = FILE_TYPES_BY_KIND[FileKind.EVIDENCE];

export const multerOptions: MulterOptions = {
  storage: uploadToDisk({
    contentTypes: Object.keys(acceptedFileTypes),
    contentTypeSampleBytes: 64 * 1024,
    detectContentType: async (bytes) => {
      if (bytes.length === 0)
        throw new AppException(ErrorCode.E351, HttpStatus.BAD_REQUEST);
      const detected = await fileTypeFromBuffer(bytes);
      if (!detected) {
        throw new AppException(ErrorCode.E352, HttpStatus.BAD_REQUEST);
      }
      if (!Object.hasOwn(acceptedFileTypes, detected.mime)) {
        throw new AppException(ErrorCode.E350, HttpStatus.BAD_REQUEST);
      }
      return detected.mime;
    },
    key: (file, req: Request) => {
      if (
        typeof req.query.type !== 'string' ||
        !Object.hasOwn(uploadPolicies, req.query.type)
      ) {
        throw new AppException(ErrorCode.E016, HttpStatus.UNPROCESSABLE_ENTITY);
      }
      return buildStorageKey(
        acceptedFileTypes[file.contentType ?? ''] ?? 'bin',
      );
    },
  }),
  defParamCharset: 'utf8',
  limits: {
    fileSize: Math.max(UPLOAD_MAX_IMAGE_SIZE, UPLOAD_MAX_DOCUMENT_SIZE),
    files: 1,
  },
};
