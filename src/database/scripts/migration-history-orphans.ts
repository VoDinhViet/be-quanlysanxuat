import postgres from 'postgres';

import { loadEnvFiles } from '../../config/env-files.js';
import { readLocalMigrations, timestampOf } from './migration-folders.js';

interface AppliedMigration {
  id: number;
  hash: string;
  createdAt: string;
}

/**
 * Tìm dòng trong `drizzle.__drizzle_migrations` không còn migration tương ứng trong `drizzle/`.
 * `drizzle-kit migrate` bản 1.0 dừng ở lần nâng cấp bảng lịch sử đầu tiên nếu còn dòng như vậy.
 *
 * Rules:
 * - Một dòng khớp khi trùng mốc thời gian (tới giây) hoặc trùng hash với một migration trong `drizzle/`,
 *   giống cách `drizzle-kit` ghép.
 * - Mặc định chỉ đọc. `--apply` chép các dòng mồ côi sang `drizzle.__drizzle_migrations_orphans` rồi mới
 *   xoá khỏi bảng lịch sử, trong một transaction; không xoá dòng nào mà chưa sao lưu.
 * - Dòng có mốc thời gian mới hơn mọi thư mục trong `drizzle/` không bị xoá: nhiều khả năng checkout đang
 *   cũ hơn database, và xoá dòng đó khiến `migrate` chạy lại migration đã áp dụng.
 * - Migration cục bộ cũ hơn dòng mới nhất mà chưa có dòng nào trong database sẽ được in ra: bản 1.0 chạy
 *   chúng ở lần `migrate` đầu tiên, bản 0.45 thì bỏ qua.
 * - Chỉ dùng `DATABASE_URL` của môi trường hiện tại, không duyệt qua nhiều môi trường.
 */
async function main(): Promise<void> {
  loadEnvFiles();
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not set');
  }
  const shouldApply = process.argv.includes('--apply');
  const { host, pathname } = parseDatabaseUrl(databaseUrl);
  console.log(
    `Target: ${host}${pathname} (${shouldApply ? 'apply' : 'check only'})`,
  );

  const sql = postgres(databaseUrl, {
    max: 1,
    connection: { TimeZone: 'UTC' },
  });
  try {
    const [{ historyTable }] = await sql<{ historyTable: string | null }[]>`
      select to_regclass('drizzle.__drizzle_migrations') as "historyTable"`;
    if (!historyTable) {
      console.log('No migration history table: nothing to do.');
      return;
    }

    const [{ isUpgraded }] = await sql<{ isUpgraded: boolean }[]>`
      select exists (
        select 1 from information_schema.columns
        where table_schema = 'drizzle' and table_name = '__drizzle_migrations' and column_name = 'name'
      ) as "isUpgraded"`;
    if (isUpgraded) {
      const [{ unnamedCount }] = await sql<{ unnamedCount: number }[]>`
        select count(*)::int as "unnamedCount" from drizzle.__drizzle_migrations where name is null`;
      console.log('History table is already in the v3 format.');
      if (unnamedCount > 0) {
        console.log(
          `  ${unnamedCount} row(s) have no name (written by an older drizzle-kit migrate): 1.0 will run those migrations again. Fix them by hand before migrating.`,
        );
        process.exitCode = 1;
      }
      return;
    }

    const appliedMigrations = await sql<AppliedMigration[]>`
      select id, hash, created_at as "createdAt" from drizzle.__drizzle_migrations order by id`;
    const localMigrations = readLocalMigrations();
    const localTimestamps = new Set(
      localMigrations.map((localMigration) => localMigration.timestamp),
    );
    const localHashes = new Set(
      localMigrations.map((localMigration) => localMigration.hash),
    );
    const orphanedMigrations = appliedMigrations.filter(
      (appliedMigration) =>
        !localTimestamps.has(timestampOf(appliedMigration.createdAt)) &&
        !localHashes.has(appliedMigration.hash),
    );

    const newestLocalTimestamp =
      localMigrations[localMigrations.length - 1].timestamp;
    const appliedTimestamps = new Set(
      appliedMigrations.map((appliedMigration) =>
        timestampOf(appliedMigration.createdAt),
      ),
    );
    const appliedHashes = new Set(
      appliedMigrations.map((appliedMigration) => appliedMigration.hash),
    );
    const newestAppliedTimestamp = [...appliedTimestamps].sort().pop() ?? '';
    const migrationsToRunAgain = localMigrations.filter(
      (localMigration) =>
        !appliedTimestamps.has(localMigration.timestamp) &&
        !appliedHashes.has(localMigration.hash) &&
        localMigration.timestamp < newestAppliedTimestamp,
    );

    console.log(
      `${appliedMigrations.length} applied, ${localMigrations.length} local, ${orphanedMigrations.length} without a local migration.`,
    );
    if (migrationsToRunAgain.length > 0) {
      console.log(
        `Local migrations older than the newest applied one with no row in the database (1.0 runs them on the first migrate):`,
      );
      for (const localMigration of migrationsToRunAgain) {
        console.log(`  ${localMigration.folderName}`);
      }
      process.exitCode = 1;
    }
    for (const orphanedMigration of orphanedMigrations) {
      console.log(
        `  id=${orphanedMigration.id} created_at=${new Date(Number(orphanedMigration.createdAt)).toISOString()} hash=${orphanedMigration.hash.slice(0, 12)}`,
      );
    }
    if (orphanedMigrations.length === 0) {
      console.log(
        process.exitCode
          ? 'No orphan rows, but see the warning above.'
          : 'Ready for `drizzle-kit migrate`.',
      );
      return;
    }
    const newerThanCheckout = orphanedMigrations.filter(
      (orphanedMigration) =>
        timestampOf(orphanedMigration.createdAt) > newestLocalTimestamp,
    );
    if (newerThanCheckout.length > 0) {
      console.log(
        `Refusing: id ${newerThanCheckout.map((orphanedMigration) => orphanedMigration.id).join(', ')} is newer than every migration in this checkout. Update the branch and run again.`,
      );
      process.exitCode = 1;
      return;
    }
    if (!shouldApply) {
      console.log(
        'Run again with --apply (after a backup) to move them aside.',
      );
      process.exitCode = 1;
      return;
    }

    const orphanedIds = orphanedMigrations.map(
      (orphanedMigration) => orphanedMigration.id,
    );
    await sql.begin(async (transaction) => {
      await transaction`
        create table if not exists drizzle.__drizzle_migrations_orphans (
          id integer primary key,
          hash text not null,
          created_at bigint,
          removed_at timestamptz not null default now()
        )`;
      await transaction`
        insert into drizzle.__drizzle_migrations_orphans (id, hash, created_at)
        select id, hash, created_at from drizzle.__drizzle_migrations
        where id in ${transaction(orphanedIds)}
        on conflict (id) do nothing`;
      const [{ backedUpCount }] = await transaction<
        { backedUpCount: number }[]
      >`
        select count(*)::int as "backedUpCount"
        from drizzle.__drizzle_migrations_orphans backup
        join drizzle.__drizzle_migrations history on history.id = backup.id and history.hash = backup.hash
        where backup.id in ${transaction(orphanedIds)}`;
      if (backedUpCount !== orphanedIds.length) {
        throw new Error(
          `Backup table holds a different history for the same ids (${backedUpCount} of ${orphanedIds.length} match); nothing was removed`,
        );
      }
      const deletion = await transaction`
        delete from drizzle.__drizzle_migrations where id in ${transaction(orphanedIds)}`;
      if (deletion.count !== orphanedIds.length) {
        throw new Error(
          `Expected to remove ${orphanedIds.length} rows, removed ${deletion.count}`,
        );
      }
    });
    console.log(
      `Moved ${orphanedIds.length} row(s) to drizzle.__drizzle_migrations_orphans. Ready for \`drizzle-kit migrate\`.`,
    );
  } finally {
    await sql.end();
  }
}

function parseDatabaseUrl(databaseUrl: string): URL {
  try {
    return new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL is not a valid URL');
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Failed to check migration history: ${message}`);
  process.exit(1);
});
