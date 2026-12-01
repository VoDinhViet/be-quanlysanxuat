---
paths:
  - "src/database/**"
  - "drizzle/**"
  - "src/api/**/*.service.ts"
  - "src/api/**/*.query.ts"
---

# Database (Drizzle + postgres.js)

- The database is injected through the `DRIZZLE` token (global `DatabaseModule`). Schemas are grouped by domain under `src/database/schemas/` (one `index.ts` per domain, re-exported by `schemas/index.ts`); id and timestamp columns come from `schemas/_shared/columns.ts`. Relations (RQB v2) are in `src/database/relations/`.
- Existence and uniqueness checks use `db.query.*.findFirst({ columns: { id: true }, where })` (see `naming.md` for the `ensure<X>Exists` / `validate<X>Uniqueness` shape), not a `select().from().limit(1)` chain.
- `db.query.*` uses the v2 object syntax: `where: { id, deletedAt: { isNull: true } }`, `orderBy: { createdAt: 'desc' }`. A value that may be `undefined` must be `EmptyFilter` (from `drizzle-orm/relations`), never `undefined` (it throws). Filters that need `unaccentILike` or a subquery go in `where: { RAW: (table) => ... }` and use the callback `table`, not the imported table (RQB aliases it); return `EmptyFilter` for "no filter".
- Soft delete is `deletedAt`; filter on it in every query that should not see deleted rows.
- Enums such as `OrderStatus` or `ProductionJobStatus` are TypeScript enums exported from the schema files and mirrored as `pgEnum`. Changing an enum value also needs a migration, and partial indexes that mention the old value must be rewritten.
- Columns of type `date` are compared as UTC midnight. "Today" for business rules is Vietnam time (`Asia/Ho_Chi_Minh`): see `vnToday()` in `src/common/utils/time.ts` and the `VN_TODAY` constant in `reports.service.ts`.
- Columns of type `timestamp` store UTC. The app connection sets `TimeZone=UTC` (`database.module.ts`), so `DEFAULT now()` writes UTC; a script or migration that opens its own connection must do the same, or write `now() at time zone 'UTC'`.
- Group, truncate or compare a `timestamp` column by Vietnam day through `vnTimestamp(column)` (and `VN_NOW` for "now") from `src/common/utils/time.ts`. Comparing a `timestamp` with `now() ± interval` needs no wrapper.
- A date-range filter on a `timestamp` column uses `startOfVnDay(startDate)` and `exclusiveEndOfDay(endDate)` (`lt`), never the raw parsed date; a `date` column compares the parsed value directly.
- Migrations live in `drizzle/<timestamp>_<name>/migration.sql`; `pnpm db:check-drift` compares the folder timestamps and file hashes with each database's applied migrations. Upgrade procedure for the history table: `docs/CODEMAPS/data.md`.
- The Drizzle agent skill is in `.claude/skills/drizzle/` and the `drizzle` MCP server in `.mcp.json` (`push` is denied in `.claude/settings.json`).
- Do not repeat in application code a default the column already has in its schema (`isActive: reqDto.isActive ?? true` when the column defaults to `true`).
- Write a request DTO straight through: `.values(reqDto)` and `.set(reqDto)`. Drizzle skips `undefined` keys, so a partial PATCH needs no hand-merge of old values, and `updatedAt` is not set by hand (`$onUpdate`). A `null` that reaches a NOT NULL column returns 400 from the global filter (PG `23502`).
