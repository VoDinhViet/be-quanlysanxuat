---
paths:
  - "src/database/**"
  - "drizzle/**"
  - "src/api/**/*.service.ts"
  - "src/api/**/*.query.ts"
---

# Database (Drizzle + postgres.js)

## Access

- `DatabaseModule` registers `DrizzleModule.forRootAsync` from `@nestjs/drizzle` (global, closes the connection on shutdown); inject it with `@InjectDrizzle() private readonly db: Database`. Schemas are grouped per domain in `src/database/schemas/` (one `index.ts` each, re-exported by `schemas/index.ts`); every column is declared inline, including `id`, `createdAt`, `updatedAt` (with `.$onUpdate(() => new Date())`) and `deletedAt`: copy them from an existing table of the same kind (logs and file attachments only have `createdAt`). Relations (RQB v2) are in `src/database/relations/`.
- `db.query.*` takes the v2 object syntax: `where: { id, deletedAt: { isNull: true } }`, `orderBy: { createdAt: 'desc' }`. A value that may be `undefined` becomes `EmptyFilter` (from `drizzle-orm/relations`), which `undefined` would crash. Filters needing `unaccentILike` or a subquery go in `where: { RAW: (table) => ... }`, using the callback's `table` (RQB aliases the imported one) and returning `EmptyFilter` for "no filter".
- A new table's primary key is `uuid('id').default(sql`uuidv7()`).primaryKey()`; `.defaultRandom()` makes a v4 id and is not used.
- Existence checks are `ensure<X>Exists(<x>Id)` and uniqueness checks are `validate<X>Uniqueness(code, ignored<X>Id?)`, both through `db.query.*.findFirst({ columns: { id: true }, where })`. Uniqueness builds `where: { code, id: ignored<X>Id ? { ne: ignored<X>Id } : EmptyFilter }` so create and update share it.
- Soft delete is `deletedAt`; every query that must not see deleted rows filters on it.
- Write a request DTO straight through (`.values(dto)`, `.set(dto)`): Drizzle skips `undefined` keys, so a partial PATCH needs no merge, and `updatedAt` comes from `$onUpdate`. A column's schema default is not repeated in application code. A `null` reaching a NOT NULL column returns 400 through the global filter (PG `23502`).

## Enums

Domain enums (`OrderStatus`, `ProductionJobStatus`, ...) are TypeScript enums exported from the schema files and mirrored as `pgEnum`. Changing a value needs a migration, and partial indexes that mention the old value need rewriting.

## Numbers

- `numeric` columns are declared inline, `mode: 'number'`: quantities 18,4; sales order money 18,4 (VND rounded to 2 in code); always-VND money 18,2; percentages 7,4; BOM norms, unit factors and exchange rates 18,6.

## Time

- `timestamp` columns store UTC; the app connection sets `TimeZone=UTC` (`database.module.ts`). A script or migration that opens its own connection does the same, or writes `now() at time zone 'UTC'`.
- `date` columns compare as UTC midnight. Business "today" is Vietnam time (`Asia/Ho_Chi_Minh`): `vnToday()` in `src/common/utils/time.ts`, and `VN_TODAY` in `reports.service.ts`.
- Group, truncate or compare a `timestamp` by Vietnam day with `vnTimestamp(column)` (and `VN_NOW` for now) from `src/common/utils/time.ts`. Comparing against `now() ± interval` needs no wrapper.
- A date-range filter on a `timestamp` uses `startOfVnDay(startDate)` and `exclusiveEndOfDay(endDate)` with `lt`; a `date` column compares the parsed value directly.

## Migrations

Migrations are folders `drizzle/<timestamp>_<name>/migration.sql`. `db:check-drift` matches each database's applied migrations to the folders by timestamp (the squashed history breaks positional matching).
