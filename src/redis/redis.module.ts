import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CacheModule } from '@nestjs/cache-manager';
import { BullModule } from '@nestjs/bullmq';
import KeyvRedis from '@keyv/redis';
import type { Env } from '../config/env.schema.js';

@Global()
@Module({
  imports: [
    CacheModule.registerAsync({
      isGlobal: true,
      inject: [ConfigService],
      useFactory: (configService: ConfigService<Env, true>) => {
        const redisUrl = configService.getOrThrow('REDIS_URL', { infer: true });
        return {
          stores: [new KeyvRedis(redisUrl)],
          ttl: 60 * 60 * 24 * 7, // 1 week
          max: 100000, // Max items
        };
      },
    }),

    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<Env, true>) => {
        const redisUrl = configService.getOrThrow('REDIS_URL', { infer: true });
        return {
          connection: {
            url: redisUrl,
            maxRetriesPerRequest: null,
            enableReadyCheck: false,
          },
        };
      },
    }),
  ],
  exports: [CacheModule, BullModule],
})
export class RedisModule {}
