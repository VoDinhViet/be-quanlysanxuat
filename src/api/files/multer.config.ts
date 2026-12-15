import { HttpStatus } from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { uploadToDisk } from '@nestjs/storage';
import { randomUUID } from 'crypto';
import type { Request } from 'express';
import { fileTypeFromBuffer } from 'file-type';

import uploadConfig from '../../config/upload.config.js';
import type { UploadConfig } from '../../config/upload-config.type.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { FileKind } from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { FILE_TYPES_BY_KIND, uploadPolicies } from './upload-policy.js';

/**
 * Ghi thẳng từng upload xuống disk mặc định (`StorageModule` trong `app.module.ts`) theo dòng, không
 * giữ cả file trong RAM. Loại file nhận diện từ byte thật trước khi ghi byte nào, không tin
 * `mimetype` client khai (đổi tên file là giả mạo được).
 *
 * Rules:
 * - Engine chỉ biết một allowlist chung: hợp của mọi định dạng (cap theo `EVIDENCE`). Allowlist hẹp
 *   theo `FileKind` của `?type=` và cap dung lượng theo kind kiểm tiếp trong `FilesService.upload`,
 *   vì `contentTypes` ở đây cố định cho cả route.
 * - Trần dung lượng ở đây chỉ là trần thô (Multer trả `PayloadTooLargeException`, filter map thành
 *   `ErrorCode.E017`); cap thật theo kind kiểm ở `FilesService.upload`.
 */
// `uploadConfig` is `registerAs`'s underlying factory, which runs synchronously — calling it
// directly (bypassing DI) is safe here since Multer options are built once at module-load time,
// before any request/injector context exists. Cast past `ConfigFactoryReturnValue`'s `T | Promise<T>`
// since this factory never actually returns a promise.
const { maxImageSize, maxDocumentSize } = uploadConfig() as UploadConfig;

const acceptedFileTypes = FILE_TYPES_BY_KIND[FileKind.EVIDENCE];

/** `YYYY/MM/DD/<uuid>.<ext>`: thư mục theo ngày giữ mỗi thư mục nhỏ và backup theo ngày được. */
function buildStorageKey(extension: string): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');

  return `${year}/${month}/${day}/${randomUUID()}.${extension}`;
}

export const multerOptions: MulterOptions = {
  storage: uploadToDisk({
    contentTypes: Object.keys(acceptedFileTypes),
    // `uploadToDisk` tự nhận JPEG, PNG, GIF, WebP, PDF...; mọi loại còn lại (Office, bản vẽ, file
    // nén, video) nhận bằng `file-type` trên 64 KiB đầu, đủ cho cả file Office có phần lớn đứng trước.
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
      // Interceptor multer chạy trước `ValidationPipe` của `@Query()`: `?type=` sai mà không chặn ở
      // đây thì byte đã nằm trên đĩa, không có dòng `files` nào để bộ dọn orphan xoá.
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
  // Multer giải mã tên file theo `latin1` mặc định, làm tên tiếng Việt vỡ dấu.
  defParamCharset: 'utf8',
  limits: {
    fileSize: Math.max(maxImageSize, maxDocumentSize),
    files: 1,
  },
};
