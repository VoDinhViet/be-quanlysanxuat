import * as dotenv from 'dotenv';
import postgres from 'postgres';

import {
  LocalMigration,
  readLocalMigrations,
  timestampOf,
} from './migration-folders.js';

const ENVIRONMENTS = ['development', 'production'] as const;

/**
 * `__drizzle_migrations.created_at` is not the wall-clock apply time — drizzle-kit copies it
 * straight from the migration's own `when` at generation time, and the migration folder name keeps
 * that moment down to the second. So the only reliable way to match a DB row to a local migration
 * is by that timestamp, not row position — history in this repo was squashed mid-sequence at least
 * once, which breaks any constant positional offset (ids don't move in lockstep before and after
 * the squash point).
 */
async function checkEnvironment(
  env: (typeof ENVIRONMENTS)[number],
  localMigrationByTimestamp: Map<string, LocalMigration>,
): Promise<boolean> {
  dotenv.config({ path: `.env.${env}`, override: true });
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    console.log(`[${env}] no DATABASE_URL in .env.${env} — skipped.`);
    return true;
  }

  const sql = postgres(databaseUrl, { max: 1 });

  try {
    const [{ exists: migrationsTableExists }] = await sql<
      { exists: string | null }[]
    >`select to_regclass('drizzle.__drizzle_migrations') as exists`;

    if (!migrationsTableExists) {
      console.log(`[${env}] no migrations applied yet.`);
      return true;
    }

    const appliedMigrations = await sql<
      { hash: string; createdAt: string }[]
    >`select hash, created_at as "createdAt" from drizzle.__drizzle_migrations order by id asc`;
    const appliedTimestamps = new Set(
      appliedMigrations.map((appliedMigration) =>
        timestampOf(appliedMigration.createdAt),
      ),
    );

    let ok = true;
    let checked = 0;
    let unmatched = 0;

    for (const appliedMigration of appliedMigrations) {
      const localMigration = localMigrationByTimestamp.get(
        timestampOf(appliedMigration.createdAt),
      );
      if (!localMigration) {
        // Migration no longer has a local folder (history squashed) — nothing to compare against.
        unmatched++;
        continue;
      }

      checked++;
      if (appliedMigration.hash !== localMigration.hash) {
        ok = false;
        console.log(`[${env}] MISMATCH ${localMigration.folderName}`);
        console.log(`  DB hash:   ${appliedMigration.hash}`);
        console.log(`  File hash: ${localMigration.hash}`);
      }
    }

    if (ok) {
      console.log(`[${env}] ${checked} migration(s) checked, all match.`);
    }
    if (unmatched > 0) {
      console.log(
        `[${env}] ${unmatched} applied migration(s) have no matching local folder (history squashed) — not checked.`,
      );
    }

    const pending = [...localMigrationByTimestamp.keys()].filter(
      (timestamp) => !appliedTimestamps.has(timestamp),
    ).length;
    if (pending > 0) {
      console.log(
        `[${env}] ${pending} local migration(s) not yet applied — normal, not drift.`,
      );
    }

    return ok;
  } finally {
    await sql.end();
  }
}

async function main() {
  const localMigrationByTimestamp = new Map(
    readLocalMigrations().map((localMigration) => [
      localMigration.timestamp,
      localMigration,
    ]),
  );
  let allOk = true;

  for (const env of ENVIRONMENTS) {
    const ok = await checkEnvironment(env, localMigrationByTimestamp);
    allOk = allOk && ok;
  }

  if (!allOk) {
    console.error(
      '\nDrift found — a migration file was edited after some environment already applied it.' +
        ' Write a NEW migration instead of editing the old one; the environment that already ran' +
        ' it needs a manual data fix (see .claude/rules/database.md).',
    );
    process.exit(1);
  }

  console.log('\nNo drift.');
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Failed to check migration drift:', error);
    process.exit(1);
  });
}
