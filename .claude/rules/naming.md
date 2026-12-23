# Naming

Casing follows the NestJS/TypeScript defaults. No linter rule checks names since the move to oxlint, so avoid generic names such as `data`, `result`, `row`, `res` in variables and parameters (destructured ones included) and fix them in files you touch. `*.export.ts` is exempt because `row` there is an Excel row.

- Name a collection in the plural, a callback parameter in the singular, a map `<value>By<Key>`, and an id parameter after its entity (`orderId`).
- No `Row` / `rows` suffix in variables, classes or types: name them after the business thing they hold (`structureItems`, `materialNeeds`, `jobItem`).
- Limit `? :`. When it picks between statements or awaits, or spans lines, use `if` with an early return.
- Existence and uniqueness checks follow `ensure<X>Exists` / `validate<X>Uniqueness` (see `database.md`).
- Response DTOs are named after their content (see `api-conventions.md`).
- Permission vocabulary is block, resource, action (see `api-conventions.md`); a resource is never called a "group" or "module".
