import { z } from 'zod';

import { FileKind, UploadType } from '../../../database/schemas/index.js';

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

export const optionalFileResSchema = z.preprocess(
  (relation) => ((relation as { id?: unknown } | null)?.id ? relation : null),
  fileResSchema.nullable(),
);

export function renameFileRelation<K extends string>(name: K) {
  return <T extends Record<`${K}File`, unknown>>(row: T) => {
    const { [`${name}File`]: file, ...rest } = row as Record<string, unknown>;
    return { ...rest, [name]: file } as Omit<T, `${K}File`> &
      Record<K, T[`${K}File`]>;
  };
}
