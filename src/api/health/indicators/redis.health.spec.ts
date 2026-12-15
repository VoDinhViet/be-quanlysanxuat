import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Test } from '@nestjs/testing';
import { HealthIndicatorService } from '@nestjs/terminus';
import { vi, type Mock } from 'vitest';

import { RedisHealthIndicator } from './redis.health.js';

describe('RedisHealthIndicator', () => {
  let indicator: RedisHealthIndicator;
  let cacheManager: { set: Mock; get: Mock };

  beforeEach(async () => {
    cacheManager = {
      set: vi.fn().mockResolvedValue(undefined),
      get: vi.fn().mockResolvedValue('pong'),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        RedisHealthIndicator,
        HealthIndicatorService,
        { provide: CACHE_MANAGER, useValue: cacheManager },
      ],
    }).compile();
    indicator = moduleRef.get(RedisHealthIndicator);
  });

  it('is up when the ping value comes back', async () => {
    await expect(indicator.isHealthy('redis')).resolves.toEqual({
      redis: { status: 'up' },
    });
  });

  it('writes the ping key with a short ttl, then reads the same key', async () => {
    await indicator.isHealthy('redis');

    expect(cacheManager.set).toHaveBeenCalledWith('health:ping', 'pong', 5000);
    expect(cacheManager.get).toHaveBeenCalledWith('health:ping');
    expect(cacheManager.set.mock.invocationCallOrder[0]).toBeLessThan(
      cacheManager.get.mock.invocationCallOrder[0],
    );
  });

  it.each([undefined, null, 'other'])(
    'is down on a round-trip mismatch (%s)',
    async (returned) => {
      cacheManager.get.mockResolvedValue(returned);

      await expect(indicator.isHealthy('redis')).resolves.toEqual({
        redis: { status: 'down', message: 'Redis round-trip value mismatch' },
      });
    },
  );

  it('is down with the error message when the write throws, without reading', async () => {
    cacheManager.set.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(indicator.isHealthy('redis')).resolves.toEqual({
      redis: { status: 'down', message: 'ECONNREFUSED' },
    });
    expect(cacheManager.get).not.toHaveBeenCalled();
  });

  it('is down with the error message when the read throws', async () => {
    cacheManager.get.mockRejectedValue(new Error('read timeout'));

    await expect(indicator.isHealthy('redis')).resolves.toEqual({
      redis: { status: 'down', message: 'read timeout' },
    });
  });
});
