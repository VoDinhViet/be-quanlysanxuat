import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  OrderStatus,
  orders,
  ProductionOrderLogAction,
  productionOrderLogs,
  productionOrderItems,
  productionOrders,
  ProductionOrderStatus,
  PartnerStatus,
  ProductionOrderSourceType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import {
  balanceByItemSubquery,
  openOrderDemandByItemSubquery,
} from '../inventory/inventory.query.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { ProductionJobsService } from '../production-jobs/production-jobs.service.js';
import { ProductionOrdersService } from './production-orders.service.js';

vi.mock('../production-jobs/production-jobs.service.js', () => ({
  ProductionJobsService: class {},
}));
vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));

vi.mock('../inventory/inventory.query.js', async () => ({
  ...(await vi.importActual<object>('../inventory/inventory.query.js')),
  balanceByItemSubquery: vi.fn(() => ({})),
  openOrderDemandByItemSubquery: vi.fn(() => ({})),
}));

const productionOrderId = 'production-order-id';
const orderId = 'order-id';
const approverId = 'approver-user-id';

const headerOf = (overrides: Record<string, unknown> = {}) => ({
  id: productionOrderId,
  code: 'LSX0005',
  orderId,
  status: ProductionOrderStatus.PENDING,
  orderStatus: OrderStatus.AWAITING_PRODUCTION,
  orderDeletedAt: null,
  ...overrides,
});

const storedPartner = {
  id: 'partner-id',
  code: 'KH01',
  name: 'Khách A',
  taxCode: null,
  phoneNumber: null,
  email: null,
  address: null,
  note: null,
  status: PartnerStatus.ACTIVE,
  createdAt: new Date('2026-11-01'),
  updatedAt: new Date('2026-11-01'),
};

const storedOrder = {
  id: orderId,
  code: 'SO-1',
  partner: storedPartner,
  orderDate: new Date('2026-11-30'),
  dueDate: null,
  buyerPoNo: null,
  note: null,
};

const storedDetail = {
  id: productionOrderId,
  code: 'LSX0005',
  status: ProductionOrderStatus.APPROVED,
  note: null,
  ncr: null,
  order: storedOrder,
  sourceType: ProductionOrderSourceType.ORDER,
  ncrId: null,
  approvedAt: null,
  signedFile: null,
  allowedNgPercent: null,
  jobs: [],
  allowedNgQuantity: null,
  items: [],
};

describe('ProductionOrdersService approveProductionOrder', () => {
  let service: ProductionOrdersService;
  let mockDb: {
    select: Mock;
    transaction: Mock;
    query: { productionOrders: { findFirst: Mock } };
  };
  let productionJobsService: { createJobs: Mock };
  let writes: { kind: string; table: unknown; values: unknown }[];
  let tx: { select: Mock; update: Mock; insert: Mock };
  let txSelects: unknown[][];
  let updatedRows: { id: string }[];

  const queueSelects = (
    header: Record<string, unknown> | undefined,
    planLines: { itemId: string; quantity: number }[] = [],
    lockedStatus = ProductionOrderStatus.PENDING,
  ) => {
    mockDb.select.mockImplementationOnce(chainableMock(header ? [header] : []));
    txSelects = [[{ status: lockedStatus }], planLines];
  };
  const errorOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      const exception = error as AppException;
      return {
        status: exception.getStatus(),
        errorCode: (exception.getResponse() as { errorCode?: string })
          .errorCode,
      };
    }
    throw new Error('expected the call to throw');
  };
  const writtenTo = (kind: string, table: unknown) =>
    writes
      .filter((write) => write.kind === kind && write.table === table)
      .map((write) => write.values);

  beforeEach(async () => {
    vi.clearAllMocks();
    (generateDocumentCode as Mock).mockResolvedValue('LSX0099');
    writes = [];
    txSelects = [];
    updatedRows = [{ id: 'updated-id' }];
    tx = {
      select: vi.fn(() => chainable(txSelects.shift() ?? []) as unknown),
      update: vi.fn((table: unknown) => ({
        set: (values: unknown) => {
          writes.push({ kind: 'update', table, values });
          return chainable(updatedRows) as unknown;
        },
      })),
      insert: vi.fn((table: unknown) => ({
        values: (values: unknown) => {
          writes.push({ kind: 'insert', table, values });
          return Promise.resolve();
        },
      })),
    };
    mockDb = {
      select: vi.fn(),
      transaction: vi.fn((callback: (tx: unknown) => Promise<unknown>) =>
        callback(tx),
      ),
      query: {
        productionOrders: {
          findFirst: vi.fn().mockResolvedValue(storedDetail),
        },
      },
    };
    productionJobsService = { createJobs: vi.fn() };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductionOrdersService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: InventoryService, useValue: {} },
        { provide: ProductionJobsService, useValue: productionJobsService },
        { provide: FilesService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(ProductionOrdersService);
  });

  describe('changed between the check and the transaction', () => {
    it('answers 409 E083 and creates no job when another approval already took the LSX', async () => {
      queueSelects(
        headerOf(),
        [{ itemId: 'item-a', quantity: 5 }],
        ProductionOrderStatus.APPROVED,
      );

      expect(
        await errorOf(
          service.approveProductionOrder(productionOrderId, approverId),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E083 });
      expect(productionJobsService.createJobs).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('locks the LSX before it reads the plan lines', async () => {
      queueSelects(headerOf(), [{ itemId: 'item-a', quantity: 5 }]);

      await service.approveProductionOrder(productionOrderId, approverId);

      expect(tx.select).toHaveBeenCalledTimes(2);
    });

    it('answers 409 E076 and creates no job when the order is no longer awaiting production', async () => {
      queueSelects(headerOf(), [{ itemId: 'item-a', quantity: 5 }]);
      updatedRows = [];

      expect(
        await errorOf(
          service.approveProductionOrder(productionOrderId, approverId),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E076 });
      expect(productionJobsService.createJobs).not.toHaveBeenCalled();
    });
  });

  describe('stock stored at approval', () => {
    it('stores the stock of the plan once, before the status changes', async () => {
      queueSelects(headerOf(), [
        { itemId: 'item-1', quantity: 5 },
        { itemId: 'item-2', quantity: 0 },
      ]);

      await service.approveProductionOrder(productionOrderId, approverId);

      const [stockValues, ...otherValues] = writtenTo(
        'update',
        productionOrderItems,
      );
      expect(Object.keys(stockValues as object)).toEqual([
        'onHandQty',
        'availableQty',
      ]);
      expect(otherValues).toEqual([]);
      expect(writes[0].table).toBe(productionOrderItems);
    });

    it('does not count the demand of the order being approved', async () => {
      queueSelects(headerOf(), []);

      await service.approveProductionOrder(productionOrderId, approverId);

      expect(openOrderDemandByItemSubquery).toHaveBeenCalledWith(tx, orderId);
      expect(balanceByItemSubquery).toHaveBeenCalledWith(tx);
    });
  });

  describe('rejected approvals', () => {
    const expectNothingWritten = () => {
      expect(mockDb.transaction).not.toHaveBeenCalled();
      expect(productionJobsService.createJobs).not.toHaveBeenCalled();
      expect(writes).toEqual([]);
    };

    it('rejects an unknown LSX with 404 E081', async () => {
      queueSelects(undefined);

      await expect(
        errorOf(service.approveProductionOrder(productionOrderId, approverId)),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E081,
      });
      expectNothingWritten();
    });

    it('rejects an LSX whose order was soft deleted with 404 E057', async () => {
      queueSelects(headerOf({ orderDeletedAt: new Date('2026-11-01') }));

      await expect(
        errorOf(service.approveProductionOrder(productionOrderId, approverId)),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E057,
      });
      expectNothingWritten();
    });

    it.each([ProductionOrderStatus.APPROVED, ProductionOrderStatus.COMPLETED])(
      'rejects an LSX already %s with 409 E083',
      async (status) => {
        queueSelects(headerOf({ status }));

        await expect(
          errorOf(
            service.approveProductionOrder(productionOrderId, approverId),
          ),
        ).resolves.toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E083,
        });
        expectNothingWritten();
      },
    );

    it.each([
      OrderStatus.IN_PROGRESS,
      OrderStatus.CANCELLED,
      OrderStatus.COMPLETED,
    ])(
      'rejects a PENDING LSX whose order is %s with 409 E076',
      async (orderStatus) => {
        queueSelects(headerOf({ orderStatus }));

        await expect(
          errorOf(
            service.approveProductionOrder(productionOrderId, approverId),
          ),
        ).resolves.toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E076,
        });
        expectNothingWritten();
      },
    );

    it('checks the LSX status (E083) before the order status (E076)', async () => {
      queueSelects(
        headerOf({
          status: ProductionOrderStatus.APPROVED,
          orderStatus: OrderStatus.IN_PROGRESS,
        }),
      );

      await expect(
        errorOf(service.approveProductionOrder(productionOrderId, approverId)),
      ).resolves.toMatchObject({ errorCode: ErrorCode.E083 });
    });

    it('does not read the plan lines when a check fails', async () => {
      queueSelects(headerOf({ status: ProductionOrderStatus.APPROVED }));

      await errorOf(
        service.approveProductionOrder(productionOrderId, approverId),
      );

      expect(mockDb.select).toHaveBeenCalledTimes(1);
    });
  });

  describe('approval with production lines', () => {
    it('approves the LSX, moves the order to IN_PROGRESS and creates one job per item', async () => {
      queueSelects(headerOf(), [
        { itemId: 'item-1', quantity: 5 },
        { itemId: 'item-2', quantity: 2.5 },
      ]);

      const detail = await service.approveProductionOrder(
        productionOrderId,
        approverId,
      );

      expect(writtenTo('update', productionOrders)).toEqual([
        {
          status: ProductionOrderStatus.APPROVED,
          code: 'LSX0005',
          approvedBy: approverId,
          approvedAt: expect.any(Date) as Date,
        },
      ]);
      expect(writtenTo('update', orders)).toEqual([
        { status: OrderStatus.IN_PROGRESS },
      ]);
      expect(productionJobsService.createJobs).toHaveBeenCalledTimes(1);
      expect(productionJobsService.createJobs).toHaveBeenCalledWith(
        tx,
        { id: productionOrderId, code: 'LSX0005' },
        new Map([
          ['item-1', 5],
          ['item-2', 2.5],
        ]),
        approverId,
      );
      expect(writtenTo('insert', productionOrderLogs)).toEqual([
        {
          productionOrderId,
          action: ProductionOrderLogAction.APPROVED,
          content: 'Duyệt LSX LSX0005, sinh 2 Job',
          performedBy: approverId,
        },
      ]);
      expect(detail.id).toBe(productionOrderId);
    });

    it('merges quantities of the same item into one job and skips zero lines', async () => {
      queueSelects(headerOf(), [
        { itemId: 'item-1', quantity: 3 },
        { itemId: 'item-2', quantity: 0 },
        { itemId: 'item-1', quantity: 4 },
      ]);

      await service.approveProductionOrder(productionOrderId, approverId);

      const jobQuantities = (
        productionJobsService.createJobs.mock.calls[0] as unknown[]
      )[2];
      expect(jobQuantities).toEqual(new Map([['item-1', 7]]));
      expect(writtenTo('update', productionOrders)).toMatchObject([
        { status: ProductionOrderStatus.APPROVED },
      ]);
      expect(writtenTo('insert', productionOrderLogs)).toMatchObject([
        { content: 'Duyệt LSX LSX0005, sinh 1 Job' },
      ]);
    });

    it('issues a code inside the transaction for an old PENDING LSX without one', async () => {
      queueSelects(headerOf({ code: null }), [
        { itemId: 'item-1', quantity: 1 },
      ]);

      await service.approveProductionOrder(productionOrderId, approverId);

      expect(generateDocumentCode).toHaveBeenCalledWith(
        tx,
        DocumentType.PRODUCTION_ORDER,
      );
      expect(writtenTo('update', productionOrders)).toMatchObject([
        { code: 'LSX0099' },
      ]);
      expect(productionJobsService.createJobs).toHaveBeenCalledWith(
        tx,
        { id: productionOrderId, code: 'LSX0099' },
        expect.any(Map),
        approverId,
      );
    });

    it('keeps the stored code and does not issue a new one', async () => {
      queueSelects(headerOf(), [{ itemId: 'item-1', quantity: 1 }]);

      await service.approveProductionOrder(productionOrderId, approverId);

      expect(generateDocumentCode).not.toHaveBeenCalled();
    });

    it('does not post any inventory movement while approving', async () => {
      queueSelects(headerOf(), [{ itemId: 'item-1', quantity: 1 }]);

      await service.approveProductionOrder(productionOrderId, approverId);

      expect(tx.insert).toHaveBeenCalledTimes(1);
      expect(tx.insert).toHaveBeenCalledWith(productionOrderLogs);
    });

    it('does not create jobs when the transaction fails', async () => {
      queueSelects(headerOf(), [{ itemId: 'item-1', quantity: 1 }]);
      tx.update.mockImplementationOnce(() => {
        throw new Error('db down');
      });

      await expect(
        service.approveProductionOrder(productionOrderId, approverId),
      ).rejects.toThrow('db down');

      expect(productionJobsService.createJobs).not.toHaveBeenCalled();
      expect(writtenTo('insert', productionOrderLogs)).toEqual([]);
    });
  });

  describe('approval when everything is served from stock', () => {
    it.each([
      ['no plan line', []],
      ['only zero lines', [{ itemId: 'item-1', quantity: 0 }]],
    ])('completes the LSX at once with %s', async (_label, planLines) => {
      queueSelects(headerOf(), planLines);

      await service.approveProductionOrder(productionOrderId, approverId);

      expect(writtenTo('update', productionOrders)).toMatchObject([
        { status: ProductionOrderStatus.COMPLETED, approvedBy: approverId },
      ]);
      expect(writtenTo('update', orders)).toEqual([
        { status: OrderStatus.IN_PROGRESS },
      ]);
      expect(productionJobsService.createJobs).not.toHaveBeenCalled();
      expect(writtenTo('insert', productionOrderLogs)).toEqual([
        {
          productionOrderId,
          action: ProductionOrderLogAction.COMPLETED,
          content:
            'Duyệt LSX LSX0005 (100% xuất từ kho, tự động hoàn thành LSX)',
          performedBy: approverId,
        },
      ]);
    });
  });
});
