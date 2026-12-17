import { ConfigService } from '@nestjs/config';
import { getDrizzleToken } from '@nestjs/drizzle';
import { CronExpression } from '@nestjs/schedule';
import { StorageDisk } from '@nestjs/storage';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { FilesCleanupService } from './files-cleanup.service.js';

const ORPHAN_TTL_SECONDS = 3600;
const SCHEDULE_CRON_OPTIONS = 'SCHEDULE_CRON_OPTIONS';

describe('FilesCleanupService', () => {
  let service: FilesCleanupService;
  let disk: { delete: Mock };
  let findOrphans: Mock;
  let returning: Mock;
  let mockDb: { delete: Mock; select: Mock };
  let getOrThrow: Mock;

  beforeEach(async () => {
    disk = { delete: vi.fn().mockResolvedValue(undefined) };
    findOrphans = vi.fn().mockResolvedValue([]);
    returning = vi.fn().mockResolvedValue([]);
    mockDb = {
      delete: vi.fn(() => ({ where: vi.fn(() => ({ returning })) })),
      select: vi.fn(() => ({ from: vi.fn(() => ({ where: findOrphans })) })),
    };
    getOrThrow = vi.fn(() => ORPHAN_TTL_SECONDS);

    const moduleRef = await Test.createTestingModule({
      providers: [
        FilesCleanupService,
        { provide: getDrizzleToken(), useValue: mockDb },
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

    expect(getOrThrow).toHaveBeenCalledWith('UPLOAD_ORPHAN_TTL', {
      infer: true,
    });
  });

  it('deletes nothing when no file is orphaned', async () => {
    await service.sweepOrphans();

    expect(disk.delete).not.toHaveBeenCalled();
    expect(mockDb.delete).not.toHaveBeenCalled();
  });

  it('deletes each row before its bytes, thumbnail included', async () => {
    findOrphans.mockResolvedValue([{ id: 'file-1' }, { id: 'file-2' }]);
    returning
      .mockResolvedValueOnce([
        {
          storageKey: '2026/11/29/a.png',
          thumbnailStorageKey: '2026/11/29/a.webp',
        },
      ])
      .mockResolvedValueOnce([
        { storageKey: '2026/11/29/b.pdf', thumbnailStorageKey: null },
      ]);

    await service.sweepOrphans();

    expect(disk.delete.mock.calls).toEqual([
      ['2026/11/29/a.png'],
      ['2026/11/29/a.webp'],
      ['2026/11/29/b.pdf'],
    ]);
    expect(returning.mock.invocationCallOrder[0]).toBeLessThan(
      disk.delete.mock.invocationCallOrder[0],
    );
  });

  it('keeps the bytes of a file linked after the lookup', async () => {
    findOrphans.mockResolvedValue([{ id: 'file-1' }]);
    returning.mockResolvedValueOnce([]);

    await service.sweepOrphans();

    expect(disk.delete).not.toHaveBeenCalled();
  });

  it('keeps the bytes of a file the database refuses to delete and goes on', async () => {
    findOrphans.mockResolvedValue([{ id: 'file-1' }, { id: 'file-2' }]);
    returning
      .mockRejectedValueOnce(new Error('violates foreign key constraint'))
      .mockResolvedValueOnce([
        { storageKey: '2026/11/29/b.pdf', thumbnailStorageKey: null },
      ]);

    await service.sweepOrphans();

    expect(disk.delete.mock.calls).toEqual([['2026/11/29/b.pdf']]);
  });

  it('reports a failed orphan lookup without deleting anything', async () => {
    findOrphans.mockRejectedValue(new Error('db down'));

    await expect(service.sweepOrphans()).rejects.toThrow('db down');

    expect(disk.delete).not.toHaveBeenCalled();
    expect(mockDb.delete).not.toHaveBeenCalled();
  });
});
