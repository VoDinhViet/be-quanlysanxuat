---
paths:
  - "src/api/**"
  - "src/decorators/**"
  - "src/common/**"
---

# API conventions

## Authorization

- Permission codes are `resource:action` strings in `src/constants/permission.constant.ts`; a route declares its need with `@Permissions(...)`, and `system:manage` passes every check.
- A caller that reaches a service from outside a controller (a job, an AI tool, another module) checks permissions itself through `PermissionsService.getPermissionCodes(credentialId)`.
- The JWT `sub` is a **credential id** (table `credentials`), not a `users.id`. `@CurrentUser()` returns the `JwtPayloadType`.
- Vocabulary: a **block** groups **resources**; a resource has **actions**; a code is `resource:action`.

## Controllers

- `@ApiAuth({ type, summary, ... })` and `@ApiPublic(...)` (`src/decorators/http.decorators.ts`) set the default 200 status and the Swagger and error responses.
- Throw `AppException` with an `ErrorCode` from `src/constants/error-code.constant.ts`. Validation errors are 422.
- Create and update return nothing (204); the client refetches, so the handler does not re-read the row.
- Read routes (list, detail, options) use `@ApiAuth` without `@Permissions`, so any signed-in user reads reference data. `@ApiPublic` is for a route that must work before login, with the reason stated in the controller.

## DTOs

- Request validation is migrating from class-validator DTOs to zod. A migrated domain keeps request schemas in `schemas/<name>.req.schema.ts` (export `<name>ReqSchema` and `type <Name>Req = z.infer<...>`) and binds them with `@Body({ schema })`, `@Query({ schema })` or `@Param('id', { schema })`; the global `StandardSchemaValidationPipe` answers 422. Domains not migrated yet still use the field decorators in `src/decorators/field.decorators.ts`.
- Response DTOs are `@Exclude()` classes with `@Expose()` fields, built by `plainToInstance(..., { excludeExtraneousValues: true })`. Narrow variants come from `PickType` (`BusinessPartnerRefResDto`), which is also how sensitive columns stay out of the output.
- Name a response DTO after what it holds, not the route: `DepartmentWithCountsResDto`, not `DepartmentDetailResDto`.
- Lists take `pageOptionsSchema` (`limit`, `page`, `q`, `order`; `.extend({...})` for filters, `getOffset` for the SQL offset; the class `PageOptionsDto` for domains not migrated) and return `OffsetPaginatedDto` (`data`, `pagination.totalRecords`). `limit` has no maximum, so a non-HTTP caller caps it.
