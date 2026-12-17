import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle } from 'drizzle-orm/postgres-js';
import type { Env } from '../config/env.schema.js';
import { relations } from './relations/index.js';

@Module({
  imports: [
    // Global: service lấy database bằng `@InjectDrizzle()`; kết nối được đóng khi app tắt.
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<Env, true>) => ({
        drizzle,
        connection: {
          url: configService.getOrThrow('DATABASE_URL', { infer: true }),
          ssl: configService.get('DATABASE_SSL_MODE', { infer: true }),
          max: configService.get('DATABASE_MAX_CONNECTIONS', { infer: true }),
          // Phiên UTC để `DEFAULT now()` ghi UTC dù máy chủ Postgres đặt múi giờ nào; đặt ở kết
          // nối của app vì refresh staging tạo lại database nên `ALTER DATABASE ... SET timezone` mất.
          connection: { TimeZone: 'UTC' },
        },
        relations,
      }),
    }),
  ],
})
export class DatabaseModule {}
