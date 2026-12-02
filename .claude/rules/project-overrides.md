# Project overrides

## Not done in this project

- Tests follow `testing.md` (unit specs next to the code, no e2e, no TDD, no coverage gate). Do not add spec files to a fix or feature unless the user asks in that request; the test batches are their own work.
- After finishing each PH ticket, run an end-to-end check of the whole affected flow on the local stack (Playwright MCP, `DEMO-*` data, request, response and error path), and report what passed and failed.
- Never commit or push unless the user orders it in that request.
- Commit format is Conventional Commits with scope, in English: `feat(scope): description (PH-xxx)`. No `Co-Authored-By` trailer (the global `attribution.commit` is empty).

## Model routing

Start with the cheapest model that can do the job; move up a tier only when the lower tier fails for a clear reasoning reason. The session model is `opusplan` (set in `~/.claude/settings.json`): Opus in plan mode, Sonnet while executing.

- Plan mode is for multi-module features, schema or module-boundary design and ambiguous requirements. Small single-file changes are done directly.
- Read `docs/CODEMAPS/INDEX.md` and the domain's codemap first. Launch an `Explore` agent only when the codemap does not answer the question; one agent for a single-domain task.
- `Explore` and `Plan` inherit the main model, so pass `model` on every Agent call. Run independent subagents in parallel, each with a brief that already holds the paths and context it needs.
- Do not set `CLAUDE_CODE_SUBAGENT_MODEL` or `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`: they would override the tiers below.

| Tier | Use for |
|---|---|
| `haiku` | `Explore`, finding or reading code, running commands and summarizing output, mechanical edits |
| `sonnet` | Implementation, bug fixes, refactors, routine review (`pr-review-toolkit:*`, `refactoring-specialist`) |
| `opus` | `Plan` and `comprehensive-review:architect-review` for multi-module work, root-cause debugging across files, `comprehensive-review:security-auditor` when auth, permissions or a risky migration is involved, a `general-purpose` database review for migrations |

## When a bug report arrives

A bug report is a PH row (Google Sheet "Tổng hợp") or a user message describing a wrong result. Follow these steps in order. No spec file is added to a bug fix unless the user asks, so the "failing test" step is replaced by reproducing in the browser.

1. Read the report: screen, steps, expected vs actual result, ticket ID.
2. Reproduce on the **local** stack only (Postgres 5433, BE + web dev servers) with the Playwright MCP, and note the request and response. If the reporter's data is not in the local DB, create `DEMO-*` records; never touch a remote DB.
3. Trace the root cause by reading code before editing (`Explore` on haiku; `opus` when it spans several files). Separate the root cause from side findings and ask before widening the scope.
4. Make the smallest fix and read the diff for side effects, with no test step.
5. Verify with `npx tsc --noEmit`, `npx eslint <changed files>` and the domain specs, then repeat step 2 and confirm the symptom is gone, including the error path.
6. Log it in `../wiki-qlsx/DANH-GIA-UNG-DUNG.md` (ID, reproduction, root cause, status), update `docs/CODEMAPS/` if a DTO, route or status changed, and run the reviewers in the next section. Data already corrupted by the bug is not repaired silently: tell the user which records need re-entering.

## After implementing code

When a coding unit is finished (a feature, a fix touching code, a PH ticket), run these without waiting to be asked, before the final `tsc` and `eslint` and before any commit:

1. In parallel, on the diff: `pr-review-toolkit:code-simplifier` and `pr-review-toolkit:code-reviewer`. Add `pr-review-toolkit:silent-failure-hunter` when the change touches a `catch` or a fallback, `pr-review-toolkit:type-design-analyzer` when it adds or reshapes a type or DTO, and `pr-review-toolkit:comment-analyzer` when it cleans comments.
2. `comprehensive-review:security-auditor` only when the change adds a route or edits `@Permissions` / `@Public`, touches auth, JWT or credentials, handles an upload or a filesystem path, builds raw `sql` or a query from dynamic filter or sort input, is reachable from outside a controller, or calls an external API or uses cryptography. An ordinary Drizzle read or write inside an existing, guarded route is not a trigger on its own.
3. Database review (a `general-purpose` agent on `opus`, briefed on Drizzle and migrations) only for a migration or schema change.

Before a refactor of a whole feature, run `refactoring-specialist` (assessment only: tell it not to edit) and, when the feature crosses module boundaries, `comprehensive-review:architect-review` on its folders, settle the names and API contracts with the user, then refactor one feature at a time, BE before FE.

The agents come from public sources and none is written in this project: `pr-review-toolkit` and `comprehensive-review` are enabled in the workspace root `.claude/settings.json`; `refactoring-specialist` and `code-reviewer` are copied unmodified from VoltAgent/awesome-claude-code-subagents into the workspace root `.claude/agents/`. They do not know this project's rules: every brief must name `naming.md`, `comments.md`, `api-conventions.md` and the "no thin wrappers, no needless split" rule. `refactoring-specialist` and `code-reviewer` carry Write/Edit tools, so state "read-only" in the brief.

How to run them:

- Give each agent a brief with the changed paths, the ticket and the rules in this folder.
- Reviewers are read-only. Fix CRITICAL and HIGH findings, then re-run `tsc` and `eslint`; list MEDIUM and LOW in the reply and let the user decide.
- Do not apply a simplifier's rewrite blindly: keep behaviour, keep the naming rules, and drop suggestions that add abstraction.
- Tell the simplifier and reviewers to check the comments you added or touched against `comments.md`.
- When a change adds or edits a route, a status transition, a table or a cross-domain call, update the matching file in `docs/CODEMAPS/` by hand and refresh its `Generated:` header.
- A new `GET` route needs a matching tool in `src/api/mcp/catalog/*.catalog.ts` (or a reasoned exclusion in `excluded-routes.ts`); the startup log line `mcp_route_not_covered` lists the misses. See `docs/CODEMAPS/mcp.md`.
- Skip all of this for typo or comment-only edits, doc changes, sheet updates, and pure `.claude/` config edits.
- This never grants permission to commit or push.

## Hard rules

- **Verify with** `npx tsc --noEmit` and `npx eslint <changed files>`; `pnpm lint` runs `--fix` on the whole repo and `pnpm format` rewrites every file, so use neither. Run the specs of the domain you touched (`pnpm test src/api/<domain> --forceExit`).
- **Never run destructive scripts, `pnpm db:migrate` or `pnpm db:check-drift`** against the remote dev/prod databases without approval (`db:check-drift` connects to every configured environment). For drizzle-kit commands follow the `drizzle` skill (`--output json` is non-interactive).

## Conventions that differ from generic TypeScript advice

- Security: only controllers check permissions, with `@Permissions`; services do not. Queries are parameterized (Drizzle, or a `sql` template with bound values). CSRF and rate limiting do not apply: this is a stateless JWT API with no cookies, and rate limiting is a deployment decision. A required secret that is missing stops the app at boot (see `config.md`).
- Immutability applies to plain data only; do not rewrite Drizzle query builders or Nest providers to fit it.
- Prefer string literal unions over `enum`, except the domain enums mirrored as `pgEnum` (see `database.md`).
- Log with the Nest `Logger`, never `console.log` in `src/`.
- Hooks: the Prettier-on-edit hook and the `drizzle` MCP deny list are configured in the workspace root `.claude/settings.json`.
