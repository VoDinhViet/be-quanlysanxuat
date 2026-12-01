# Testing

Tests are plain NestJS unit specs: no shared helper, no setup file, no database. There is no e2e suite (`test/` only holds `jest-e2e.json`); the e2e files were removed on 2026-11-30.

## Layers

NestJS layout, one set per module in `src/api/<domain>/`, next to the code:

- **Controller spec** `<domain>.controller.spec.ts`: `Test.createTestingModule({ controllers: [X], providers: [{ provide: XService, useValue: mock }] })`. Checks each handler passes the right arguments (caller `sub` / `userId`) to the service, and pins `@Permissions` (`PERMISSIONS_KEY`) and `@Public` (`IS_PUBLIC_KEY`) per handler so a permission change fails a test.
- **Service spec** `<domain>.service.spec.ts`: `Test.createTestingModule({ providers: [XService, { provide: DRIZZLE, useValue: mockDb }, ...mocked deps] })`. Checks business rules: every `ErrorCode` with its HTTP status, the order of checks, what is written (insert, update, soft delete) and what is not when a check fails. Use `chainableMock` from `src/test-utils/chainable-mock.ts` for `select` chains; `db.query.<table>.findFirst` is a plain `jest.fn()`. A big service is split into one spec per flow (`<domain>.<flow>.service.spec.ts`).
- **Pure functions** (`*.query.ts`, `*.export.ts`, calculations): call them directly, no Nest module.

Do not unit-test SQL by mocking it. Filters, joins, counts and transactions that live in the query are not covered; note them as "needs a database" in the batch report instead of faking them.

## Run

`pnpm test src/api/<domain> --forceExit` for a domain, `pnpm test --forceExit` for everything. No database or Redis is needed. Always go through `pnpm test`: the Nest 12 packages are ESM-only and the script adds `--experimental-vm-modules`, so a bare `npx jest` fails to load them.

## What each domain covers

- The status flow in its codemap (create, approve, complete, cancel), including the rejected transitions.
- Every `ErrorCode` the service throws: assert HTTP status and `errorCode`.
- Check order, and what is not written when a check fails; a conditional update that matches no row must not write on.
- Every handler's `@Permissions` / `@Public` in the controller spec.
- Effects on other domains (stock after a receipt, order status after a delivery): assert the collaborating service is called with the right arguments.

## Writing

- Build the mock data a test needs inside the file. A file never depends on another file or on test order.
- Lint applies to tests: no `any` leaking out of mocks (cast `mock.calls[n]` to `unknown[]`), no direct reference to a controller method (use `it.each([...] as const)` with `prototype[handler]`), and `jest.requireActual<object>(...)` when a module is mocked only in part.
- A spec that imports `PdfRendererService` must `jest.mock(...)` it (puppeteer is ESM-only).
- Name the test after the behaviour (`rejects a duplicate code with 409`). Arrange, act, assert.
- Variable names follow `naming.md` and comments follow `comments.md`.

## When a test finds a bug

Do not fix `src/` in a test batch. Mark the case `it.todo` or `it.skip` with one line saying expected vs actual, and list it in the batch report so the user decides.

## Not required

No coverage threshold. `ecc:tdd-guide` is still not used.
