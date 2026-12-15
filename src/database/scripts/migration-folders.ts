import { createHash } from 'crypto';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

export interface LocalMigration {
  folderName: string;
  timestamp: string;
  hash: string;
}

const MIGRATIONS_DIR = join(import.meta.dirname, '../../../drizzle');

/** Mỗi thư mục `<yyyyMMddHHmmss>_<tên>` chứa `migration.sql`; `hash` là sha256 của file đó. */
export function readLocalMigrations(): LocalMigration[] {
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d{14}_/.test(entry.name))
    .map((entry) => ({
      folderName: entry.name,
      timestamp: entry.name.slice(0, 14),
      hash: createHash('sha256')
        .update(readFileSync(join(MIGRATIONS_DIR, entry.name, 'migration.sql')))
        .digest('hex'),
    }))
    .sort((first, second) => first.timestamp.localeCompare(second.timestamp));
}

/**
 * `created_at` trong `drizzle.__drizzle_migrations` là mốc `when` (mili giây, UTC) của migration;
 * tên thư mục giữ đúng mốc đó nhưng cắt tới giây.
 */
export function timestampOf(createdAt: string | number): string {
  return new Date(Number(createdAt))
    .toISOString()
    .replace(/\D/g, '')
    .slice(0, 14);
}
