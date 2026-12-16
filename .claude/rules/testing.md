---
paths:
  - "src/**/*.spec.ts"
  - "src/test-utils/**"
---

# Testing

Specs are plain NestJS unit tests on Vitest, next to the code: no setup file, no database, no e2e suite (end-to-end checks run in the browser). Write them only when the user asks for them in that request.

Run them with `pnpm test` (all) or `pnpm test src/api/<domain>` (one folder or file). `describe`, `it` and `expect` are globals (`globals: true`); `vi` and the mock types (`Mock`, `MockInstance`) are imported from `vitest`. Relative imports end in `.js`, as everywhere in the project.

## Layers

- **Controller spec** `<domain>.controller.spec.ts`: `Test.createTestingModule({ controllers: [X], providers: [{ provide: XService, useValue: mock }] })`. Asserts that each handler passes the right arguments (`sub` or `userId`) to the service, and pins `@Permissions` (`PERMISSIONS_KEY`) and `@Public` (`IS_PUBLIC_KEY`) per handler so a permission change fails a test.
- **Service spec** `<domain>.service.spec.ts`: providers `[XService, { provide: getDrizzleToken(), useValue: mockDb }, ...mocked deps]`. Asserts business rules: each `ErrorCode` with its HTTP status, the order of checks, what is written (insert, update, soft delete) and what stays unwritten when a check fails. `chainableMock` (`src/test-utils/chainable-mock.ts`) covers `select` chains; `db.query.<table>.findFirst` is a plain `vi.fn()`. A big service gets one spec per flow (`<domain>.<flow>.service.spec.ts`).
- **Pure functions** (`*.query.ts`, `*.export.ts`, calculations) are called directly, without a Nest module.

SQL is not unit-tested by mocking it. Filters, joins, counts and transactions are reported as "needs a database".

## Coverage per domain

- The status flow (create, approve, complete, cancel), rejected transitions included.
- Every `ErrorCode` the service throws: HTTP status and `errorCode`.
- A conditional update that matches no row writes nothing further.
- Effects on other domains (stock after a receipt, order status after a delivery): the collaborating service is called with the right arguments.

## Writing

- Each file builds its own mock data and depends on no other file or test order.
- Lint applies: no `any` leaking from mocks (cast `mock.calls[n]` to `unknown[]`), and no direct reference to a controller method (`it.each([...] as const)` with `prototype[handler]`).
- Mock a module in part with an async factory: `vi.mock('./x.js', async () => ({ ...(await vi.importActual<object>('./x.js')), fn: vi.fn() }))`. A variable used inside the factory comes from `vi.hoisted`.
- A spec importing `PdfRendererService` calls `vi.mock(...)` on it so Chromium is never launched.
- A mock used with `new` (a constructor) is `mockImplementation(function () { return value; })`; an arrow function or `mockReturnValue` throws.
- A module's own exports cannot be spied on (ESM namespaces are read-only): mock the module with `vi.mock` instead of `vi.spyOn`. `vi.spyOn` still works on object methods such as `Logger.prototype`.
- `vi.useFakeTimers({ now, toFake: ['Date'] })` freezes the clock without touching `setTimeout` and friends.
- A global guard registered as `{ provide: APP_GUARD, useExisting: X }` (see `app.module.ts`) can be overridden with `.overrideProvider(X)`; one registered with `useClass` cannot. A guard attached with `@UseGuards(X)` (the login `ThrottlerGuard`) is overridden with `.overrideGuard(X)`.
- When `Nest can't resolve dependencies` appears in a spec, add a `useValue` stub for the missing provider, or `useMocker(() => ({}))` for all of them.
- Name a test after the behaviour (`rejects a duplicate code with 409`).
- When a test finds a bug, mark the case `it.todo` or `it.skip` with one line of expected vs actual and report it; the fix is a separate decision for the user.
