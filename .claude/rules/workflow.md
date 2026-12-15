# Workflow

Conventional Commits with scope, English: `feat(scope): description (PH-xxx)`, no `Co-Authored-By` trailer. Commit and push only when the user orders it in that request.

## When a bug report arrives

A bug report is a PH row (Google Sheet "Tổng hợp") or a user message describing a wrong result. It is diagnosed and fixed with a browser reproduction in place of a spec file: no spec file is added to a fix unless the user asks.

1. Read the report: screen, steps, expected vs actual, ticket id.
2. Reproduce on the **local** stack only (Postgres 5433, BE and web dev servers) with the Playwright MCP, noting request and response. When the reporter's data is absent locally, create `DEMO-*` records.
3. Trace the root cause by reading code before editing. Separate the root cause from side findings and ask before widening scope.
4. Make the smallest fix and read the diff for side effects.
5. Run `npx tsc --noEmit`, `npx oxlint --type-aware <changed files>` and the domain specs; then repeat step 2 and confirm the symptom is gone, the error path included.
6. Log it in `../wiki-qlsx/DANH-GIA-UNG-DUNG.md` (id, reproduction, root cause, status). Tell the user which records the bug already corrupted and need re-entering; repair none silently.

## Finishing a coding unit

A feature, a fix touching code, or a PH ticket ends with an end-to-end run of the affected flow on the local stack (Playwright MCP, `DEMO-*` data, request, response, error path), reported as what passed and failed.

Before the final `tsc` and `oxlint` and before any commit, review the diff with `/mattpocock-skills:code-review`, then fix CRITICAL and HIGH findings and list the rest for the user. Add `/security-review` when the change:

- adds a route or edits `@Permissions` / `@Public`;
- touches auth, JWT or credentials;
- handles an upload or a filesystem path;
- builds raw `sql`, or a query from dynamic filter or sort input;
- is reachable from outside a controller, or calls an external API.

An ordinary Drizzle read or write inside an existing, guarded route needs neither. A migration or schema change gets a review for backward compatibility with the previous release.

Skip all of this for typo, comment, doc and `.claude/` edits.
