# CLAUDE.md

NestJS 12 modular monolith: Drizzle + Postgres, Redis, BullMQ. pnpm, Node >= 24. Reply in Vietnamese; code and commits in English. Workspace-wide rules (commits, remote DBs, tests) are in `../CLAUDE.md`; conventions for this repo load from `.claude/rules/`.

## Commands that differ from the obvious

- Verify with `npx tsc --noEmit`, `npx oxlint --type-aware <changed files>` and `npx prettier --check <changed files>`. `pnpm lint:fix` and `pnpm format` rewrite many files, so run neither.
- The project is ESM (`"type": "module"`): relative imports end in `.js`, there is no `__dirname` (use `import.meta.dirname`), and tests run on Vitest (`pnpm test src/api/<domain>`).
- `pnpm db:generate` is safe. `pnpm db:migrate` and `pnpm db:check-drift` connect to whatever `.env.<NODE_ENV>` points at (`check-drift` reaches every remote environment), so each needs the user's approval before it touches a remote database.
- `pnpm start:dev` serves the API at `:$PORT/api` and Swagger at `/api-docs` (non-production only).

## Architecture

- One folder per domain in `src/api/<domain>/` (`*.module.ts`, `*.controller.ts`, `*.service.ts`, `dto/`, plus `*.query.ts`, `*.export.ts`, `*.spec.ts`), registered in `app.module.ts`. Cross-cutting code lives in `src/{common,decorators,constants,filters,exceptions,database,redis,storage}`.
- Global pipeline (`main.ts`): prefix `api` (except `/` and `/health`), URI versioning, `ValidationPipe` (whitelist; errors become 422), `GlobalExceptionFilter`, `ClassSerializerInterceptor`, then `AuthenticationGuard` (`@nestjs/authentication`) followed by `PermissionsGuard`. Every route needs a JWT unless it is `@Public()`.
- `src/api/mcp` serves a read-only MCP server at `/api/mcp` (header `Api-Key`). Each new `GET` route needs a tool in `src/api/mcp/catalog/*.catalog.ts` or an entry in `excluded-routes.ts`; startup logs `mcp_route_not_covered` for the misses.
- Env files load as `.env.${NODE_ENV}`, `.env.local`, `.env` (first wins). The default `.env` points at the local Docker Postgres (`localhost:5433`) and Redis (`6380`); `.env.development` and `.env.production` point at shared remote databases.
- A fresh database cannot be built with `db:migrate`: the migration history was squashed and `0010` onward assumes an existing schema, so restore a dump first. Migrations run before the new app version starts, so each stays backward compatible with the previous release.

## Standing conventions

- Only controllers check permissions (`@Permissions`); services do not. Queries are parameterized (Drizzle, or a `sql` template with bound values). A required secret that is missing stops the app at boot.
- Apply immutability to plain data; leave Drizzle query builders and Nest providers as they are.
- Use string literal unions, except the domain enums that mirror a `pgEnum`.

## Compact instructions

Keep through a compaction: the files being edited and their task; the last `tsc` and `oxlint` result; open questions for the user; the prohibitions in `../CLAUDE.md` (no commit or push unprompted, no remote-DB commands, no unrequested spec files).
