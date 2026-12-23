import { LocalDisk } from '@nestjs/storage';
import postgres from 'postgres';

import {
  hasThumbnail,
  writeThumbnail,
} from '../../api/files/file-thumbnail.js';
import { loadEnvFiles } from '../../config/env-files.js';
import { envSchema } from '../../config/env.schema.js';

loadEnvFiles();

async function main(): Promise<void> {
  const { DATABASE_URL } = process.env;
  if (!DATABASE_URL) throw new Error('Thiếu DATABASE_URL');

  const sql = postgres(DATABASE_URL);
  const { UPLOAD_DIR } = envSchema
    .pick({ UPLOAD_DIR: true })
    .parse(process.env);
  const disk = new LocalDisk({ root: UPLOAD_DIR });

  try {
    const rows = await sql<
      { id: string; storageKey: string; mimetype: string }[]
    >`
      SELECT id, storage_key AS "storageKey", mimetype FROM files
      WHERE thumbnail_storage_key IS NULL
      ORDER BY created_at
    `;
    const images = rows.filter((file) => hasThumbnail(file.mimetype));
    console.log(`${images.length} ảnh chưa có ảnh thu nhỏ.`);

    if (process.argv.includes('--dry-run')) {
      for (const image of images) console.log(image.storageKey);
      return;
    }

    let failedCount = 0;
    for (const image of images) {
      try {
        const thumbnailStorageKey = await writeThumbnail(
          disk,
          image.storageKey,
        );
        const updated = await sql`
          UPDATE files SET thumbnail_storage_key = ${thumbnailStorageKey}
          WHERE id = ${image.id} AND thumbnail_storage_key IS NULL
        `;
        if (updated.count === 0) await disk.delete(thumbnailStorageKey);
      } catch (error) {
        failedCount += 1;
        console.error(`Lỗi ${image.storageKey}: ${String(error)}`);
      }
    }

    console.log(`Xong ${images.length - failedCount}, lỗi ${failedCount}.`);
    if (failedCount > 0) process.exitCode = 1;
  } finally {
    await sql.end();
  }
}

void main();
