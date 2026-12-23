---
paths:
  - 'src/api/**'
  - 'src/decorators/**'
  - 'src/common/**'
---

# API conventions

## Authorization

- Permission codes are `resource:action` strings in `src/constants/permission.constant.ts`; a route declares its need with `@Permissions(...)`, and `system:manage` passes every check.
- A caller that reaches a service from outside a controller (a job, an AI tool, another module) checks permissions itself through `PermissionsService.getPermissionCodes(credentialId)`.
- The JWT `sub` is a **credential id** (table `credentials`), not a `users.id`. `@CurrentUser()` returns the `JwtPayloadType`.
- Vocabulary: a **block** groups **resources**; a resource has **actions**; a code is `resource:action`.

## Controllers

- `@ApiAuth({ summary, statusCode })` and `@ApiPublic(...)` (`src/decorators/http.decorators.ts`) set the success status (default 200); `@ApiPublic` also marks the route `@Public()`. There is no Swagger: `summary` is documentation for the reader of the code.
- Throw `AppException` with an `ErrorCode` from `src/constants/error-code.constant.ts`. Validation errors are 422.
- Create and update return nothing (204); the client refetches, so the handler does not re-read the row.
- A read route of business data declares `@Permissions('<resource>:read')` like any other. Only reference data that many screens need (countries, units, departments, positions, item categories, partner and supplier groups, user options) and the caller's own data (`users/me`) use `@ApiAuth` alone, so any signed-in user reads them.
- `@ApiPublic` and `@Public()` are for a route that must work without a login (health, file content).

## DTOs

- Request validation uses zod. Each domain keeps request schemas in `schemas/<name>.req.schema.ts` (export `<name>ReqSchema` and `type <Name>Req = z.infer<...>`) and binds them with `@Body({ schema })`, `@Query({ schema })` or `@Param('id', { schema })`; the global `StandardSchemaValidationPipe` answers 422. A request is never validated with a class or a decorator.
- Responses are zod schemas too: `schemas/<name>.res.schema.ts` exports `<name>ResSchema` and `type <Name>Res = z.infer<...>`, and the service returns `schema.parse(row)` or `z.array(schema).parse(rows)`. `z.object` drops every key it does not declare, which is how sensitive columns stay out of the output; a required field the query did not select makes `parse` throw and the route answers 500, so fix the query or mark the field `.nullish()` when the route legitimately omits it.
- Coerce what the driver hands back as text: `z.coerce.number()` for a `numeric` column or an aggregate (`.nullable()` outside, never inside, or `null` becomes 0), `z.coerce.date()` for a `date` column. A nested object is another schema, a narrow variant is `parentSchema.pick({...})`, an extension is `.extend({...})`, an enum is `z.enum(Enum)`.
- A relation to `files` is declared `optionalFileResSchema` under its relation name (`imageFile`) and the schema ends with `.transform(renameFileRelation('image'))`; `fileResSchema` turns `storageKey` into `url` and `thumbnailUrl`. A schema with such a field exports a `...BaseResSchema` for `.pick`/`.extend` and the transformed one for the service.
- Name a response schema after what it holds, not the route: `departmentWithCountsResSchema`, not `departmentDetailResSchema`.
- Lists take `pageOptionsSchema` (`limit`, `page`, `q`, `order`; `.extend({...})` for filters, `getOffset` for the SQL offset) and return `OffsetPaginatedDto` (`data`, `pagination.totalRecords`). `limit` has no maximum, so a non-HTTP caller caps it.
