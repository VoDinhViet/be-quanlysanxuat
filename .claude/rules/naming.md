# Naming

Casing follows the NestJS/TypeScript defaults and is not restated here. Lint (`@typescript-eslint/naming-convention`, warn, `eslint.config.mjs`) flags the generic names below in variables and parameters, destructured ones included; fix the warnings in files you touch. `*.export.ts` is exempt because `row` there is an Excel row.

- Name a variable after what it holds, not after its shape. Never use generic names such as `rows`, `row`, `data`, `result`, `res`, `list`, `entries` or `items` (unless the value really is an `items` row) for query results or intermediate values. Name the thing: `lastPurchases`, `purchasedSuppliers`, `requisitions`, `receiptPurchaseSources`.
- A query result takes the plural of its entity (`requisitions`, `suppliers`); a callback parameter takes the singular (`(purchase) => ...`, `(supplier) => ...`). Do not shorten to `r`, `x` or `row`.
- A `Map` is named `<value>By<Key>` (`supplierById`, `sourcesByReceiptId`); a `Set` or id list says what the ids identify (`issueIds`, `supplierIds`).
- An `id`-shaped parameter says which entity it identifies (`receiptId`, `quotationId`), never a bare `id`, once a function handles more than one kind of entity.
- Two layers of the same entity get different names (`purchaseOrder` the table row, `paymentRequest` the other document); never reuse one name for two different documents in one scope.
- A service checks existence with `ensure<X>Exists(<x>Id)` and uniqueness with `validate<X>Uniqueness(code, ignored<X>Id?)`, built as `and(eq(table.code, code), ignored<X>Id ? ne(table.id, ignored<X>Id) : undefined)`, so create and update share one check.
- A response DTO is named after what it holds, not after the route: a class that carries counts is `DepartmentWithCountsResDto` (list and one record), not `DepartmentDetailResDto`.
- Permission vocabulary: a **block** groups **resources**, a resource has **actions**, and a permission code is `resource:action`. Do not call a resource a "group" or "module".
- Apply this to code you touch or add. Do not rename unrelated existing variables in the same change.
