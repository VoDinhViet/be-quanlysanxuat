---
paths:
  - "src/config/**"
  - "src/**/config/**"
  - "src/redis/**"
  - "src/storage/**"
---

# Config, Redis and uploads

- Every env variable is declared once in `src/config/env.schema.ts` (zod: type, coercion, default). `ConfigModule.forRoot({ validationSchema })` validates at boot and lists every bad variable; read values flat with `configService.getOrThrow('UPLOAD_DIR', { infer: true })` on `ConfigService<Env, true>`. There is no `registerAs`; code that runs before the injector (`multer.config.ts`, scripts) parses the needed keys with `envSchema.pick({...}).parse(process.env)`.
- A missing required variable stops the app at boot, so adding one is a deployment change: update `.env.example` in the same change.
- `src/config/env-files.ts` is the single place that picks env files. `ConfigModule` calls `getEnvFilePaths()`; scripts outside Nest (drizzle config, reset, seed) call `loadEnvFiles()`. `check-migration-drift.ts` loads each `.env.<env>` with `override` on purpose.
- The listen port is `PORT`, read once in `main.ts`.
- `RedisModule` provides a global Keyv-backed cache and the BullMQ queues from the single `REDIS_URL`.
- Uploads go to local disk (`UPLOAD_DRIVER=local`, `uploads/`) through `StorageModule` of `@nestjs/storage`. `FileContentController` serves them publicly at the domain root; the storage key `yyyy/mm/dd/<uuid>.<ext>` is the public path.
