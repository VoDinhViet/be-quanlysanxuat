import { ConfigService } from '@nestjs/config';
import { CronExpression } from '@nestjs/schedule';
import { StorageDisk } from '@nestjs/storage';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { DRIZZLE } from '../../database/database.module.js';
import { FilesCleanupService } from './files-cleanup.service.js';

const ORPHAN_TTL_SECONDS = 3600;
const SCHEDULE_CRON_OPTIONS = 'SCHEDULE_CRON_OPTIONS';

describe('FilesCleanupService', () => {
  let service: FilesCleanupService;
  let disk: { delete: Mock };
  let findOrphans: Mock;
  let deleteWhere: Mock;
  let mockDb: { delete: Mock; query: { files: { findMany: Mock } } };
  let getOrThrow: Mock;

  beforeEach(async () => {
    disk = { delete: vi.fn().mockResolvedValue(undefined) };
    findOrphans = vi.fn().mockResolvedValue([]);
    deleteWhere = vi.fn().mockResolvedValue(undefined);
    mockDb = {
      delete: vi.fn(() => ({ where: deleteWhere })),
      query: { files: { findMany: findOrphans } },
    };
    getOrThrow = vi.fn(() => ORPHAN_TTL_SECONDS);

    const moduleRef = await Test.createTestingModule({
      providers: [
        FilesCleanupService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: StorageDisk, useValue: disk },
        { provide: ConfigService, useValue: { getOrThrow } },
      ],
    }).compile();
    service = moduleRef.get(FilesCleanupService);
  });

  it.each(['sweepOrphans'] as const)('%s runs every hour', (handler) => {
    const cronOptions = Reflect.getMetadata(
      SCHEDULE_CRON_OPTIONS,
      FilesCleanupService.prototype[handler],
    ) as { cronTime: string };

    expect(cronOptions.cronTime).toBe(CronExpression.EVERY_HOUR);
  });

  it('reads the orphan ttl from the upload config', async () => {
    await service.sweepOrphans();

    expect(getOrThrow).toHaveBeenCalledWith('upload.orphanTtl', {
      infer: true,
    });
  });

  it('deletes nothing when no file is orphaned', async () => {
    await service.sweepOrphans();

    expect(disk.delete).not.toHaveBeenCalled();
    expect(mockDb.delete).not.toHaveBeenCalled();
  });

  it('deletes the bytes of every orphan, then all rows in one statement', async () => {
    findOrphans.mockResolvedValue([
      { id: 'file-1', storageKey: '2026/11/29/a.png' },
      { id: 'file-2', storageKey: '2026/11/29/b.pdf' },
    ]);

    await service.sweepOrphans();

    expect(disk.delete.mock.calls).toEqual([
      ['2026/11/29/a.png'],
      ['2026/11/29/b.pdf'],
    ]);
    expect(mockDb.delete).toHaveBeenCalledTimes(1);
    expect(deleteWhere).toHaveBeenCalledTimes(1);
    expect(Math.max(...disk.delete.mock.invocationCallOrder)).toBeLessThan(
      deleteWhere.mock.invocationCallOrder[0],
    );
  });

  it('keeps the rows when removing bytes fails, so the next sweep retries', async () => {
    findOrphans.mockResolvedValue([
      { id: 'file-1', storageKey: '2026/11/29/a.png' },
      { id: 'file-2', storageKey: '2026/11/29/b.pdf' },
    ]);
    disk.delete
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('disk error'));

    await expect(service.sweepOrphans()).rejects.toThrow('disk error');

    expect(mockDb.delete).not.toHaveBeenCalled();
  });

  it('reports a failed orphan lookup without deleting anything', async () => {
    findOrphans.mockRejectedValue(new Error('db down'));

    await expect(service.sweepOrphans()).rejects.toThrow('db down');

    expect(disk.delete).not.toHaveBeenCalled();
    expect(mockDb.delete).not.toHaveBeenCalled();
  });
});
