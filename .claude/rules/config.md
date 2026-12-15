---
paths:
  - "src/config/**"
  - "src/**/config/**"
  - "src/redis/**"
  - "src/storage/**"
---

# Config, Redis and uploads

- A config is a `registerAs` factory, an env validator class and a `*-config.type.ts`, validated by `src/utils/validate-config.ts` and collected in `AllConfigType`. Read values with `configService.getOrThrow('section.key', { infer: true })`.
- A missing required variable stops the app at boot, so adding one is a deployment change: update `.env.example` in the same change.
- `src/config/env-files.ts` is the single place that picks env files. `ConfigModule` calls `getEnvFilePaths()`; scripts outside Nest (drizzle config, reset, seed) call `loadEnvFiles()`. `check-migration-drift.ts` loads each `.env.<env>` with `override` on purpose.
- The listen port is `app.port` (from `PORT`, read once in `app.config.ts`).
- `RedisModule` provides a global Keyv-backed cache and the BullMQ queues from the single `REDIS_URL`.
- Uploads go to local disk (`UPLOAD_DRIVER=local`, `uploads/`) and `ServeStaticModule` serves them at the domain root; the storage key is the public path.
