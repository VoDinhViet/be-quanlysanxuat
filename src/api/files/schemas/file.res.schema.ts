import { z } from 'zod';

import { FileKind, UploadType } from '../../../database/schemas/index.js';

/**
 * File trả về cho client: `url` và `thumbnailUrl` suy ra từ khoá lưu, còn `storageKey`,
 * `checksum`, `uploadedBy` không bao giờ ra ngoài. Đầu vào phải là bản ghi thô (có `storageKey`),
 * parse lần hai trên kết quả đã build sẽ lỗi.
 */
export const fileResSchema = z
  .object({
    id: z.string(),
    storageKey: z.string(),
    thumbnailStorageKey: z.string().nullish(),
    originalName: z.string(),
    mimetype: z.string(),
    size: z.coerce.number(),
    type: z.enum(UploadType),
    kind: z.enum(FileKind),
    createdAt: z.coerce.date(),
  })
  .transform(({ storageKey, thumbnailStorageKey, ...file }) => ({
    ...file,
    url: `/${storageKey}`,
    thumbnailUrl: thumbnailStorageKey ? `/${thumbnailStorageKey}` : null,
  }));

export type FileRes = z.infer<typeof fileResSchema>;

/**
 * Quan hệ file lấy bằng `.select()` + `leftJoin` trả object toàn NULL khi không có file (khác
 * relational query), nên coi thiếu `id` là không có file.
 */
export const optionalFileResSchema = z.preprocess(
  (relation) => ((relation as { id?: unknown } | null)?.id ? relation : null),
  fileResSchema.nullable(),
);

/**
 * Đổi quan hệ `<name>File` của bản ghi thành property `<name>`: `row.imageFile` ra `image`.
 * Dùng làm `.transform(renameFileRelation('image'))` sau object khai `imageFile`.
 */
export function renameFileRelation<K extends string>(name: K) {
  return <T extends Record<`${K}File`, unknown>>(row: T) => {
    const { [`${name}File`]: file, ...rest } = row as Record<string, unknown>;
    return { ...rest, [name]: file } as Omit<T, `${K}File`> &
      Record<K, T[`${K}File`]>;
  };
}
