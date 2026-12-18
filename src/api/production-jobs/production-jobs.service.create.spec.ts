import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { vi, type Mock } from 'vitest';

import {
  ProductionJobLogAction,
  productionJobLogs,
  productionJobs,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { PurchaseRequestsService } from '../purchase-requests/purchase-requests.service.js';
import { UsersService } from '../users/users.service.js';
import { createJobSnapshot } from './production-job-snapshot.query.js';
import { ProductionJobsService } from './production-jobs.service.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));
vi.mock('../purchase-requests/purchase-requests.service.js', () => ({
  PurchaseRequestsService: class {},
}));
vi.mock('../users/users.service.js', () => ({ UsersService: class {} }));
vi.mock('../oqc/oqc.query.js', () => ({ getOqcRequestableQuantity: vi.fn() }));
vi.mock('../inventory/available-quantity.query.js', () => ({
  availableQuantityByItemSubquery: vi.fn(),
  getAvailableQuantities: vi.fn(),
}));
vi.mock('./production-job-snapshot.query.js', () => ({
  createJobSnapshot: vi.fn(),
  clearJobSnapshot: vi.fn(),
}));

const userId = 'approver-user-id';

type InsertedJob = {
  code: string;
  productionOrderId: string;
  itemId: string;
  quantity: number;
};

describe('ProductionJobsService createJobs', () => {
  let service: ProductionJobsService;
  let tx: { insert: Mock; select: Mock };
  let jobValues: Mock;
  let logValues: Mock;
  let returningJobs: Mock;

  const insertedJobs = () =>
    (jobValues.mock.calls[0] as unknown[])[0] as InsertedJob[];

  beforeEach(async () => {
    vi.clearAllMocks();
    returningJobs = vi.fn();
    jobValues = vi.fn(() => ({ returning: returningJobs }));
    logValues = vi.fn();
    tx = {
      // NG% của dòng LSX: không có dòng nào thì mọi Job về 0.
      select: vi.fn(() => chainable([]) as object),
      insert: vi.fn((table: unknown) => ({
        values: table === productionJobs ? jobValues : logValues,
      })),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductionJobsService,
        { provide: getDrizzleToken(), useValue: {} },
        { provide: PurchaseRequestsService, useValue: {} },
        { provide: UsersService, useValue: {} },
        { provide: PdfRendererService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(ProductionJobsService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const create = (
    quantityByItem: Map<string, number>,
    productionOrder = { id: 'production-order-id', code: 'LSX0011' },
    rework?: { operationIds: string[] },
  ) =>
    service.createJobs(
      tx as never,
      productionOrder,
      quantityByItem,
      userId,
      rework,
    );

  it('creates nothing for an empty plan', async () => {
    await create(new Map());

    expect(tx.insert).not.toHaveBeenCalled();
    expect(createJobSnapshot).not.toHaveBeenCalled();
  });

  it('inserts one PENDING-by-default job per finished good with its quantity', async () => {
    returningJobs.mockResolvedValue([]);

    await create(
      new Map([
        ['finished-good-1', 12],
        ['finished-good-2', 3.5],
      ]),
    );

    expect(tx.insert).toHaveBeenCalledWith(productionJobs);
    expect(insertedJobs()).toEqual([
      expect.objectContaining({
        productionOrderId: 'production-order-id',
        itemId: 'finished-good-1',
        quantity: 12,
      }),
      expect.objectContaining({
        productionOrderId: 'production-order-id',
        itemId: 'finished-good-2',
        quantity: 3.5,
      }),
    ]);
    // Trạng thái lấy từ mặc định của cột, service không tự đặt.
    expect(insertedJobs()[0]).not.toHaveProperty('status');
  });

  describe('job code', () => {
    it('numbers the jobs of one production order in order, padded to 3 digits', async () => {
      returningJobs.mockResolvedValue([]);
      vi.useFakeTimers({
        now: new Date('2026-12-05T03:00:00Z'),
        toFake: ['Date'],
      });

      await create(
        new Map([
          ['finished-good-1', 1],
          ['finished-good-2', 1],
          ['finished-good-3', 1],
        ]),
      );

      expect(insertedJobs().map((job) => job.code)).toEqual([
        '26-00011-001',
        '26-00011-002',
        '26-00011-003',
      ]);
    });

    it('pads a short production order number to 5 digits and drops the letters', async () => {
      returningJobs.mockResolvedValue([]);
      vi.useFakeTimers({
        now: new Date('2026-12-05T03:00:00Z'),
        toFake: ['Date'],
      });

      await create(new Map([['finished-good-1', 1]]), {
        id: 'production-order-id',
        code: 'LSX7',
      });

      expect(insertedJobs()[0].code).toBe('26-00007-001');
    });

    it('takes the year in Vietnam time, which is already next year at 18:00 UTC', async () => {
      returningJobs.mockResolvedValue([]);
      vi.useFakeTimers({
        now: new Date('2026-12-31T18:00:00Z'),
        toFake: ['Date'],
      });

      await create(new Map([['finished-good-1', 1]]));

      expect(insertedJobs()[0].code).toBe('27-00011-001');
    });
  });

  describe('snapshot and log', () => {
    const createdJobs = [
      { id: 'job-1', itemId: 'finished-good-1', quantity: 12 },
      { id: 'job-2', itemId: 'finished-good-2', quantity: 3 },
    ];
    const quantityByItem = new Map([
      ['finished-good-1', 12],
      ['finished-good-2', 3],
    ]);

    it('builds the snapshot of every created job inside the same transaction', async () => {
      returningJobs.mockResolvedValue(createdJobs);

      await create(quantityByItem);

      expect(createJobSnapshot).toHaveBeenCalledTimes(2);
      expect(createJobSnapshot).toHaveBeenNthCalledWith(
        1,
        tx,
        createdJobs[0],
        undefined,
      );
      expect(createJobSnapshot).toHaveBeenNthCalledWith(
        2,
        tx,
        createdJobs[1],
        undefined,
      );
    });

    it('passes the rework options on to the snapshot', async () => {
      returningJobs.mockResolvedValue([createdJobs[0]]);
      const rework = { operationIds: ['operation-1'] };

      await create(new Map([['finished-good-1', 12]]), undefined, rework);

      expect(createJobSnapshot).toHaveBeenCalledWith(
        tx,
        createdJobs[0],
        rework,
      );
    });

    it('writes one CREATED log per job after the snapshots, by the approver', async () => {
      returningJobs.mockResolvedValue(createdJobs);

      await create(quantityByItem);

      expect(tx.insert).toHaveBeenLastCalledWith(productionJobLogs);
      expect(logValues).toHaveBeenCalledWith([
        {
          productionJobId: 'job-1',
          action: ProductionJobLogAction.CREATED,
          content: 'Tạo Job từ LSX đã duyệt (SL kế hoạch 12)',
          performedBy: userId,
        },
        {
          productionJobId: 'job-2',
          action: ProductionJobLogAction.CREATED,
          content: 'Tạo Job từ LSX đã duyệt (SL kế hoạch 3)',
          performedBy: userId,
        },
      ]);
      expect(
        (createJobSnapshot as Mock).mock.invocationCallOrder[1],
      ).toBeLessThan(logValues.mock.invocationCallOrder[0]);
    });

    it('writes no log when the snapshot of a job fails', async () => {
      returningJobs.mockResolvedValue(createdJobs);
      (createJobSnapshot as Mock).mockRejectedValueOnce(
        new Error('snapshot failed'),
      );

      await expect(create(quantityByItem)).rejects.toThrow('snapshot failed');

      expect(logValues).not.toHaveBeenCalled();
    });
  });
});
