# Code comments

Applies to comments you add or touch.

- Comment a constraint the caller must uphold, a non-obvious tradeoff, why SQL instead of JS, or a decision that reversed an earlier one. State the **why**; names and signatures already carry the what.
- Write in Vietnamese. Identifiers, tables, error codes and enum values stay English in backticks (`OrdersService.recalculateTotals`, `E075`).
- One constraint: one line. Several independent constraints: a summary sentence, a blank ` *` line, `Rules:`, then one bullet per constraint.
- Cross-reference with a `See X` line. Controllers carry their docs in `@ApiAuth({ summary })`; a DTO field or a zod field with a non-obvious meaning gets a short comment or `.describe()`.
- Inline `//` explains one specific line or branch in at most 4 lines. Wrap near 100 characters; Prettier does not reflow comments.
- A comment past about 10 lines is a design note: reduce it to the rule.
- A comment that contradicts the code is a bug: fix or delete it. Keep the date and reason of a deliberate reversal.
- A cleanup pass changes comments only, and keeps the ones that explain a non-obvious business rule.
