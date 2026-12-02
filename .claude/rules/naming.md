# Naming

Generic variable names, `Map`/`Set` names, `id` parameters and entity layers follow the global naming rule (`~/.claude/rules/kho/naming.md`). Casing follows the NestJS/TypeScript defaults. Lint (`@typescript-eslint/naming-convention`, warn, `eslint.config.mjs`) flags the generic names in variables and parameters, destructured ones included; fix the warnings in files you touch. `*.export.ts` is exempt because `row` there is an Excel row.

- A service checks existence with `ensure<X>Exists(<x>Id)` and uniqueness with `validate<X>Uniqueness(code, ignored<X>Id?)`, built as `where: { code, id: ignored<X>Id ? { ne: ignored<X>Id } : EmptyFilter }`, so create and update share one check.
- A response DTO is named after what it holds, not after the route: a class that carries counts is `DepartmentWithCountsResDto` (list and one record), not `DepartmentDetailResDto`.
- Permission vocabulary: a **block** groups **resources**, a resource has **actions**, and a permission code is `resource:action`. Do not call a resource a "group" or "module".
