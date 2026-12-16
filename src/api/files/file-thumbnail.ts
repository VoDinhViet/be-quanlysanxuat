import type { StorageDisk } from '@nestjs/storage';
import sharp from 'sharp';

import { FileKind } from '../../database/schemas/index.js';
import { buildStorageKey } from './storage-key.js';
import { FILE_TYPES_BY_KIND } from './upload-policy.js';

const THUMBNAIL_EDGE_PX = 320;

export function hasThumbnail(mimetype: string): boolean {
  return Object.hasOwn(FILE_TYPES_BY_KIND[FileKind.IMAGE], mimetype);
}

/** Ghi bản WebP thu nhỏ của một ảnh đã lưu và trả về khoá của nó; file gốc giữ nguyên. */
export async function writeThumbnail(
  disk: StorageDisk,
  storageKey: string,
): Promise<string> {
  const thumbnail = await sharp(await disk.getBuffer(storageKey))
    // Xoay theo EXIF trước khi metadata bị bỏ.
    .rotate()
    .resize({
      width: THUMBNAIL_EDGE_PX,
      height: THUMBNAIL_EDGE_PX,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp()
    .toBuffer();

  const thumbnailStorageKey = buildStorageKey('webp');
  await disk.put(thumbnailStorageKey, thumbnail);
  return thumbnailStorageKey;
}
