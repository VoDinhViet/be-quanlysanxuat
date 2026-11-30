import { ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  HealthCheckError,
  HealthCheckService,
  TerminusModule,
} from '@nestjs/terminus';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { HealthController } from './health.controller';
import { DatabaseHealthIndicator } from './indicators/database.health';
import { RedisHealthIndicator } from './indicators/redis.health';

describe('HealthController', () => {
  let controller: HealthController;
  let databaseHealthIndicator: { isHealthy: jest.Mock };
  let redisHealthIndicator: { isHealthy: jest.Mock };

  beforeEach(async () => {
    databaseHealthIndicator = {
      isHealthy: jest.fn().mockResolvedValue({ database: { status: 'up' } }),
    };
    redisHealthIndicator = {
      isHealthy: jest.fn().mockResolvedValue({ redis: { status: 'up' } }),
    };
    const moduleRef = await Test.createTestingModule({
      imports: [TerminusModule.forRoot({ logger: false })],
      controllers: [HealthController],
      providers: [
        { provide: DatabaseHealthIndicator, useValue: databaseHealthIndicator },
        { provide: RedisHealthIndicator, useValue: redisHealthIndicator },
      ],
    }).compile();
    controller = moduleRef.get(HealthController);
  });

  it.each(['check'] as const)(
    '%s is public, with no permission required',
    (handler) => {
      expect(
        Reflect.getMetadata(IS_PUBLIC_KEY, HealthController.prototype[handler]),
      ).toBe(true);
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          HealthController.prototype[handler],
        ),
      ).toBeUndefined();
    },
  );

  it('checks the database under "database" and Redis under "redis"', async () => {
    await controller.check();

    expect(databaseHealthIndicator.isHealthy).toHaveBeenCalledWith('database');
    expect(redisHealthIndicator.isHealthy).toHaveBeenCalledWith('redis');
  });

  it('reports status ok with both services up', async () => {
    const report = await controller.check();

    expect(report.status).toBe('ok');
    expect(report.info).toEqual({
      database: { status: 'up' },
      redis: { status: 'up' },
    });
    expect(report.error).toEqual({});
  });

  it('answers 503 listing the service that is down, while the other stays up', async () => {
    redisHealthIndicator.isHealthy.mockRejectedValue(
      new HealthCheckError('redis down', {
        redis: { status: 'down', message: 'ECONNREFUSED' },
      }),
    );

    const error = await controller.check().then(
      () => undefined,
      (thrown: unknown) => thrown,
    );

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).getStatus()).toBe(503);
    expect((error as ServiceUnavailableException).getResponse()).toMatchObject({
      status: 'error',
      info: { database: { status: 'up' } },
      error: { redis: { status: 'down', message: 'ECONNREFUSED' } },
    });
  });

  it('still runs the Redis check when the database check fails', async () => {
    databaseHealthIndicator.isHealthy.mockRejectedValue(
      new HealthCheckError('db down', {
        database: { status: 'down', message: 'timeout' },
      }),
    );

    await expect(controller.check()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    expect(redisHealthIndicator.isHealthy).toHaveBeenCalledWith('redis');
  });

  it('registers exactly two checks with Terminus', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: HealthCheckService, useValue: { check: jest.fn() } },
        { provide: DatabaseHealthIndicator, useValue: databaseHealthIndicator },
        { provide: RedisHealthIndicator, useValue: redisHealthIndicator },
      ],
    }).compile();
    const healthCheckService = moduleRef.get<{ check: jest.Mock }>(
      HealthCheckService,
    );

    await moduleRef.get(HealthController).check();

    const [checks] = healthCheckService.check.mock.calls[0] as [unknown[]];
    expect(checks).toHaveLength(2);
  });
});
