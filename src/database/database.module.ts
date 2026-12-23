import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle } from 'drizzle-orm/postgres-js';
import type { Env } from '../config/env.schema.js';
import { relations } from './relations/index.js';

@Module({
  imports: [
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<Env, true>) => ({
        drizzle,
        connection: {
          url: configService.getOrThrow('DATABASE_URL', { infer: true }),
          ssl: configService.get('DATABASE_SSL_MODE', { infer: true }),
          max: configService.get('DATABASE_MAX_CONNECTIONS', { infer: true }),
          connection: { TimeZone: 'UTC' },
        },
        relations,
      }),
    }),
  ],
})
export class DatabaseModule {}
