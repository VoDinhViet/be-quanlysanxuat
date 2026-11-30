# Testing

Tests are plain NestJS: no shared helper, no setup file, no custom jest config beyond `test/jest-e2e.json`.

## Layers

NestJS layout, one set per module in `src/api/<domain>/`:

- **Controller spec** `<domain>.controller.spec.ts`: `Test.createTestingModule({ controllers: [X], providers: [{ provide: XService, useValue: mock }] })`. Checks each handler passes the right arguments (caller `sub` / `userId`) to the service, and pins `@Permissions` (`PERMISSIONS_KEY`) and `@Public` (`IS_PUBLIC_KEY`) per handler so a permission change fails a test.
- **Service spec** `<domain>.service.spec.ts`: `Test.createTestingModule({ providers: [XService, { provide: DRIZZLE, useValue: mockDb }, ...mocked deps] })`. Checks business rules: every `ErrorCode` with its HTTP status, the order of checks, what is written (insert, update, soft delete) and what is not when a check fails. Use `chainableMock` from `src/test-utils/chainable-mock.ts` for `select` chains; `db.query.<table>.findFirst` is a plain `jest.fn()`.
- **E2E** `test/<domain>.e2e-spec.ts`, only for flows that need the real database (list filters and pagination, joins and counts, transactions, cross-domain effects, real login). `Test.createTestingModule({ imports: [AppModule] })` plus supertest, as in `test/auth.e2e-spec.ts`. Each file builds its own app with the same pipe and filter as `main.ts`, logs in as `admin` / `123456`, and carries the inline `jest.mock('puppeteer', ...)` (puppeteer is ESM-only).

Do not unit-test SQL by mocking it: a list query belongs in e2e.

## Database

E2E runs on the separate `qlsx_test` database (`.env.test`, Redis db 15, `uploads-test/`), never on `qlsx`.

- `pnpm test:db:prepare` rebuilds it: full copy of `qlsx` (sample data included, the old ticket e2e files need it) plus the latest migrations.
- `pnpm test:e2e` runs `NODE_ENV=test jest` on it; `npx jest` runs the module specs. Rebuild after a new migration, and when an old ticket test fails only because orders piled up (`orders-export-by-filter` lists with `limit: 50`).

## What each domain covers

- The status flow in its codemap (create, approve, complete, cancel), including the rejected transitions.
- Every `ErrorCode` the service throws: assert HTTP status and `errorCode`.
- 401 without a token, 403 without the `@Permissions` code, 422 for a bad DTO.
- List routes: filter, search, pagination, sort.
- Effects on other domains (stock after a receipt, order status after a delivery).

## Writing

- Create the data a test needs inside the file, with a `Date.now()` suffix in codes. A file never depends on another file or on test order.
- For a 403 check in e2e, create a role with only the wanted permission, create a user with it, and log in as that user, inline in the file.
- Lint applies to tests: no `any` leaking out of mocks (cast `mock.calls[n]` to `unknown[]`), and no direct reference to a controller method (use `it.each([...] as const)` with `prototype[handler]`).
- Name the test after the behaviour (`rejects a duplicate code with 409`). Arrange, act, assert.
- Variable names follow `naming.md` and comments follow `comments.md`.

## When a test finds a bug

Do not fix `src/` in a test batch. Mark the case `it.todo` or `it.skip` with one line saying expected vs actual, and list it in the batch report so the user decides.

## Not required

No coverage threshold. `ecc:tdd-guide` is still not used.
