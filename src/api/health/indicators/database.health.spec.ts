import { Test } from '@nestjs/testing';
import { HealthIndicatorService } from '@nestjs/terminus';
import { vi, type Mock } from 'vitest';

import { DRIZZLE } from '../../../database/database.module.js';
import { DatabaseHealthIndicator } from './database.health.js';

describe('DatabaseHealthIndicator', () => {
  let indicator: DatabaseHealthIndicator;
  let mockDb: { execute: Mock };

  beforeEach(async () => {
    mockDb = { execute: vi.fn().mockResolvedValue([{ '?column?': 1 }]) };
    const moduleRef = await Test.createTestingModule({
      providers: [
        DatabaseHealthIndicator,
        HealthIndicatorService,
        { provide: DRIZZLE, useValue: mockDb },
      ],
    }).compile();
    indicator = moduleRef.get(DatabaseHealthIndicator);
  });

  it('is up under the given key when SELECT 1 answers', async () => {
    await expect(indicator.isHealthy('database')).resolves.toEqual({
      database: { status: 'up' },
    });
    expect(mockDb.execute).toHaveBeenCalledTimes(1);
  });

  it('uses the key it is given', async () => {
    await expect(indicator.isHealthy('primary-db')).resolves.toEqual({
      'primary-db': { status: 'up' },
    });
  });

  it('is down with the error message when the query throws, instead of rejecting', async () => {
    mockDb.execute.mockRejectedValue(new Error('connection refused'));

    await expect(indicator.isHealthy('database')).resolves.toEqual({
      database: { status: 'down', message: 'connection refused' },
    });
  });
});
