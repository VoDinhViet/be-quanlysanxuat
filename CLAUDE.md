# CLAUDE.md

NestJS 12 modular monolith (Drizzle + Postgres, Redis, BullMQ). Package manager **pnpm**, Node >= 24. Reply to the user in Vietnamese; code and commits in English.

## Commands

```bash
pnpm start:dev          # API at http://localhost:$PORT/api, Swagger at /api-docs
pnpm build              # nest build (output in dist/src/main)
npx tsc --noEmit        # type check
npx eslint <changed files>   # not `pnpm lint`: it runs --fix on the whole repo
pnpm test path/to/file.spec.ts --forceExit   # unit specs next to the code; no DB needed
pnpm db:generate | db:migrate   # never db:check-drift: it connects to the remote DBs
```

## Architecture

One folder per domain in `src/api/<domain>/` (`*.module.ts`, `*.controller.ts`, `*.service.ts`, `dto/`). Cross-cutting code: `src/decorators`, `src/common`, `src/constants`, `src/filters`, `src/exceptions`, `src/database`, `src/redis`, `src/storage`.
Global pipeline: prefix `api`; `JwtAuthGuard` then `PermissionsGuard` (every route needs a JWT unless `@Public()`); `ValidationPipe` with `whitelist`; `GlobalExceptionFilter`; `ClassSerializerInterceptor`.

## Docs

`docs/CODEMAPS/INDEX.md` is the entry point for tracing a domain: route, controller, service, table and state flow, one file per domain group (`sales`, `purchasing`, `inventory`, `product-structure`, `production`, `quality`, `identity-access`, `integration`) plus `architecture` and `data`. Read it before opening a domain's code. A codemap is a map and the code is the source of truth: when they disagree, trust the code and fix the codemap.
For a chain that crosses UI and API (button, server function, endpoint, status), start at `../web-qlsx-start/docs/CODEMAPS/system-flow.md`.

## Cautions

- The app runs against the local Docker DB by default (`.env`, `localhost:5433`, Redis `6380`). Remote DBs are in `.env.development` / `.env.production`.
- Domain terms: SO sales order, LSX production order, JOB production job, DMH supplier purchase order, IQC/OQC incoming/outgoing quality check, NCR non-conformance report.

## Rules

`.claude/rules/` loads on its own. `project-overrides.md` holds the workflow (bug reports, review agents, model routing, hard rules); the other files cover tests, API conventions, database, config, naming and comments.

## Compact Instructions

When compacting, keep:

- the files changed or being edited, and the task they belong to;
- the last `npx tsc --noEmit` and `npx eslint` result;
- open decisions and questions waiting on the user;
- the standing prohibitions: no commit or push without an explicit order, no `pnpm db:migrate`, `pnpm db:check-drift` or destructive script against remote dev/prod databases, no spec file added to a fix unless asked, and an end-to-end check of the affected flow after each PH ticket.

Drop tool output and file dumps that are already summarized.
