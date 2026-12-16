import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle } from 'drizzle-orm/postgres-js';
import { AllConfigType } from '../config/config.type.js';
import { relations } from './relations/index.js';

@Module({
  imports: [
    // Global: service lấy database bằng `@InjectDrizzle()`; kết nối được đóng khi app tắt.
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<AllConfigType>) => ({
        drizzle,
        connection: {
          url: configService.getOrThrow('database.url', { infer: true }),
          ssl: configService.get('database.ssl', { infer: true }),
          max: configService.get('database.maxConnections', { infer: true }),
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
