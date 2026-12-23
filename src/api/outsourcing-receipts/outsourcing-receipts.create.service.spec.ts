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
  OutsourcingOrderStatus,
  outsourcingOrderItems,
  outsourcingReceiptItems,
  outsourcingReceipts,
  OutsourcingReceiptStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { IqcService } from '../iqc/iqc.service.js';
import { recomputeOutsourcingOrderStatus } from '../outsourcing-orders/outsourcing-orders.query.js';
import { syncJobStatus } from '../production-jobs/production-job-status.js';
import { recomputeOutsourcedOperationProgress } from '../production-jobs/production-jobs.query.js';
import { getReceivedQuantityByOrderItemIds } from './outsourcing-receipts.query.js';
import { OutsourcingReceiptsService } from './outsourcing-receipts.service.js';

vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));
vi.mock('../iqc/iqc.service.js', () => ({ IqcService: class {} }));
vi.mock('../outsourcing-orders/outsourcing-orders.query.js', async () => ({
  ...(await vi.importActual<object>(
    '../outsourcing-orders/outsourcing-orders.query.js',
  )),
  recomputeOutsourcingOrderStatus: vi.fn(),
}));
vi.mock('../production-jobs/production-job-status.js', () => ({
  syncJobStatus: vi.fn(),
}));
vi.mock('../production-jobs/production-jobs.query.js', () => ({
  recomputeOutsourcedOperationProgress: vi.fn(),
}));
vi.mock('./outsourcing-receipts.query.js', async () => ({
  ...(await vi.importActual<object>('./outsourcing-receipts.query.js')),
  getReceivedQuantityByOrderItemIds: vi.fn(),
}));

const supplierId = 'supplier-id';
const userId = 'user-id';
const receiptId = 'outsourcing-receipt-id';
const receiptDate = new Date('2026-12-05T00:00:00Z');
const now = new Date('2026-11-30T05:00:00Z');

const orderItem = (overrides: Record<string, unknown> = {}) => ({
  id: 'order-item-1',
  outsourcingOrderId: 'order-1',
  itemCode: 'CT-1',
  itemName: 'Chi tiết 1',
  itemId: null as string | null,
  quantity: 10,
  weight: 20 as number | null,
  area: 1.5 as number | null,
  productionJobId: 'job-1' as string | null,
  productionJobOperationId: 'job-operation-1' as string | null,
  outsourcingOrder: {
    status: OutsourcingOrderStatus.SENT,
    supplierId,
    sendDate: new Date('2026-12-01T00:00:00Z'),
  },
  ...overrides,
});

const receiptLine = (overrides: Record<string, unknown> = {}) => ({
  outsourcingOrderItemId: 'order-item-1',
  quantity: 4,
  ...overrides,
});

const receiptBody = (
  lines: unknown[] = [receiptLine()],
  overrides: Record<string, unknown> = {},
) =>
  ({
    supplierId,
    receiptDate,
    items: lines,
    ...overrides,
  }) as never;

const errorOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    const exception = error as AppException;
    return {
      status: exception.getStatus(),
      errorCode: (exception.getResponse() as { errorCode?: string }).errorCode,
    };
  }
  throw new Error('expected the call to throw');
};

describe('OutsourcingReceiptsService createOutsourcingReceipt', () => {
  let service: OutsourcingReceiptsService;
  let mockDb: {
    query: { outsourcingOrderItems: { findMany: Mock } };
    transaction: Mock;
  };
  let tx: { insert: Mock; select: Mock };
  let lockedOrderItems: { id: string; quantity: number }[];
  let lockQuery: {
    from: Mock;
    where: Mock;
    orderBy: Mock;
    for: Mock;
  };
  let insertValues: Mock;
  let createInspections: Mock;
  let callOrder: string[];

  const create = (body: unknown) =>
    service.createOutsourcingReceipt(body as never, userId);
  const sourceItems = (...sourceOrderItems: ReturnType<typeof orderItem>[]) => {
    mockDb.query.outsourcingOrderItems.findMany.mockResolvedValue(
      sourceOrderItems,
    );
    lockedOrderItems = sourceOrderItems.map((sourceOrderItem) => ({
      id: sourceOrderItem.id,
      quantity: sourceOrderItem.quantity,
    }));
  };
  const insertedItems = () =>
    (insertValues.mock.calls[1] as unknown[][])[0] as Record<string, unknown>[];

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.useFakeTimers({
      now,
      toFake: ['Date'],
    });
    callOrder = [];
    const insertedReceipt = {
      id: receiptId,
      supplierId,
      requiresIqc: false,
    };
    insertValues = vi.fn();
    insertValues
      .mockImplementationOnce((): unknown => {
        callOrder.push('insert receipt');
        return chainable([insertedReceipt]);
      })
      .mockImplementationOnce((values: unknown): unknown => {
        callOrder.push('insert items');
        return chainable(
          (values as unknown[]).map((_, index) => ({
            id: `receipt-item-${index + 1}`,
            itemId: null,
            itemCode: `CT-${index + 1}`,
            itemName: `Chi tiết ${index + 1}`,
            quantity: 4,
          })),
        );
      });
    lockedOrderItems = [{ id: 'order-item-1', quantity: 10 }];
    tx = {
      insert: vi.fn(() => ({ values: insertValues })),
      select: vi.fn(() => {
        callOrder.push('lock order items');
        lockQuery = {
          from: vi.fn(() => lockQuery),
          where: vi.fn(() => lockQuery),
          orderBy: vi.fn(() => lockQuery),
          for: vi.fn(() => Promise.resolve(lockedOrderItems)),
        };
        return lockQuery;
      }),
    };
    mockDb = {
      query: {
        outsourcingOrderItems: {
          findMany: vi.fn().mockResolvedValue([orderItem()]),
        },
      },
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    createInspections = vi.fn((): Promise<void> => {
      callOrder.push('create inspections');
      return Promise.resolve();
    });
    vi.mocked(generateDocumentCode).mockResolvedValue('OS-IN-0001');
    vi.mocked(getReceivedQuantityByOrderItemIds).mockImplementation(() => {
      callOrder.push('read received quantity');
      return Promise.resolve(new Map());
    });
    vi.mocked(recomputeOutsourcingOrderStatus).mockImplementation(() => {
      callOrder.push('recompute order');
      return Promise.resolve();
    });
    vi.mocked(recomputeOutsourcedOperationProgress).mockImplementation(() => {
      callOrder.push('recompute progress');
      return Promise.resolve(undefined);
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutsourcingReceiptsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        {
          provide: IqcService,
          useValue: {
            createInspectionsFromOutsourcingReceipt: createInspections,
          },
        },
      ],
    }).compile();
    service = moduleRef.get(OutsourcingReceiptsService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('checks before the transaction', () => {
    it('rejects a body without lines with 400 E185 and reads nothing', async () => {
      expect(await errorOf(create(receiptBody([])))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E185,
      });
      expect(
        mockDb.query.outsourcingOrderItems.findMany,
      ).not.toHaveBeenCalled();
    });

    it('rejects the same source line twice with 400 E186 and reads nothing', async () => {
      expect(
        await errorOf(create(receiptBody([receiptLine(), receiptLine()]))),
      ).toEqual({ status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E186 });
      expect(
        mockDb.query.outsourcingOrderItems.findMany,
      ).not.toHaveBeenCalled();
    });

    it('rejects a source line that does not exist with 404 E165', async () => {
      sourceItems();

      expect(await errorOf(create(receiptBody()))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E165,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it.each([
      OutsourcingOrderStatus.DRAFT,
      OutsourcingOrderStatus.PENDING_APPROVAL,
      OutsourcingOrderStatus.APPROVED,
      OutsourcingOrderStatus.REJECTED,
      OutsourcingOrderStatus.CANCELLED,
    ])(
      'rejects a source order in %s with 409 E171 because the goods were never sent',
      async (status) => {
        sourceItems(orderItem({ outsourcingOrder: { status, supplierId } }));

        expect(await errorOf(create(receiptBody()))).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E171,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      },
    );

    it.each([
      OutsourcingOrderStatus.SENT,
      OutsourcingOrderStatus.PARTIAL,
      OutsourcingOrderStatus.WAITING_QC,
      OutsourcingOrderStatus.COMPLETED,
    ])('accepts a source order in %s', async (status) => {
      sourceItems(orderItem({ outsourcingOrder: { status, supplierId } }));

      await create(receiptBody());

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
    });

    it('rejects a source order of another supplier with 400 E187', async () => {
      sourceItems(
        orderItem({
          outsourcingOrder: {
            status: OutsourcingOrderStatus.SENT,
            supplierId: 'other-supplier-id',
            sendDate: new Date('2026-12-01T00:00:00Z'),
          },
        }),
      );

      expect(await errorOf(create(receiptBody()))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E187,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a receipt dated before the OS-OUT was sent with 422 E339', async () => {
      sourceItems(orderItem());

      expect(
        await errorOf(
          create(
            receiptBody([receiptLine()], {
              receiptDate: new Date('2026-11-30T00:00:00Z'),
            }),
          ),
        ),
      ).toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.E339,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('accepts a receipt dated the same day the OS-OUT was sent', async () => {
      sourceItems(orderItem());

      await create(
        receiptBody([receiptLine()], {
          receiptDate: new Date('2026-12-01T00:00:00Z'),
        }),
      );

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
    });

    it('reports the first failing line in the order sent, not a later missing line', async () => {
      sourceItems(
        orderItem({
          outsourcingOrder: {
            status: OutsourcingOrderStatus.SENT,
            supplierId: 'other-supplier-id',
          },
        }),
      );
      const body = receiptBody([
        receiptLine(),
        receiptLine({ outsourcingOrderItemId: 'missing-item' }),
      ]);

      expect(await errorOf(create(body))).toMatchObject({
        errorCode: ErrorCode.E187,
      });
    });

    it('asks for the quantity already received on exactly the requested lines', async () => {
      await create(receiptBody());

      expect(getReceivedQuantityByOrderItemIds).toHaveBeenCalledWith(tx, [
        'order-item-1',
      ]);
    });
  });

  describe('quantity against what was sent, checked inside the transaction', () => {
    it('rejects a quantity that goes over the remaining quantity with 400 E172', async () => {
      vi.mocked(getReceivedQuantityByOrderItemIds).mockResolvedValue(
        new Map([['order-item-1', 7]]),
      );

      expect(
        await errorOf(create(receiptBody([receiptLine({ quantity: 4 })]))),
      ).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E172,
      });
      expect(tx.insert).not.toHaveBeenCalled();
      expect(generateDocumentCode).not.toHaveBeenCalled();
    });

    it('accepts a quantity that exactly fills the remaining quantity', async () => {
      vi.mocked(getReceivedQuantityByOrderItemIds).mockResolvedValue(
        new Map([['order-item-1', 7]]),
      );

      await create(receiptBody([receiptLine({ quantity: 3 })]));

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
    });

    it('rejects a first receipt larger than the sent quantity', async () => {
      expect(
        await errorOf(create(receiptBody([receiptLine({ quantity: 10.5 })]))),
      ).toMatchObject({ errorCode: ErrorCode.E172 });
    });

    it('fails the whole receipt when only one of two lines is over', async () => {
      sourceItems(orderItem(), orderItem({ id: 'order-item-2', quantity: 2 }));
      const body = receiptBody([
        receiptLine(),
        receiptLine({ outsourcingOrderItemId: 'order-item-2', quantity: 3 }),
      ]);

      expect(await errorOf(create(body))).toMatchObject({
        errorCode: ErrorCode.E172,
      });
      expect(generateDocumentCode).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('locks the source lines in id order before it reads what was already received', async () => {
      sourceItems(orderItem({ id: 'order-item-2' }), orderItem());
      const body = receiptBody([
        receiptLine({ outsourcingOrderItemId: 'order-item-2' }),
        receiptLine(),
      ]);

      await create(body);

      expect(callOrder.slice(0, 3)).toEqual([
        'lock order items',
        'read received quantity',
        'insert receipt',
      ]);
      expect(tx.select).toHaveBeenCalledTimes(1);
      expect(lockQuery.from).toHaveBeenCalledWith(outsourcingOrderItems);
      expect(lockQuery.orderBy).toHaveBeenCalledTimes(1);
      expect(lockQuery.for).toHaveBeenCalledWith('update');
    });

    it('measures the quantity against the line as locked, not as read before the transaction', async () => {
      lockedOrderItems = [{ id: 'order-item-1', quantity: 3 }];

      expect(
        await errorOf(create(receiptBody([receiptLine({ quantity: 4 })]))),
      ).toMatchObject({ errorCode: ErrorCode.E172 });
    });
  });

  describe('what is written', () => {
    it('inserts an OS-IN header already POSTED with a code and the caller as creator and poster', async () => {
      await create(receiptBody([receiptLine()], { note: 'Nhận đợt 1' }));

      expect(generateDocumentCode).toHaveBeenCalledWith(
        tx,
        DocumentType.OUTSOURCING_RECEIPT,
      );
      expect(tx.insert).toHaveBeenNthCalledWith(1, outsourcingReceipts);
      expect(insertValues.mock.calls[0]).toEqual([
        {
          supplierId,
          receiptDate,
          note: 'Nhận đợt 1',
          code: 'OS-IN-0001',
          createdBy: userId,
          status: OutsourcingReceiptStatus.POSTED,
          postedBy: userId,
          postedAt: now,
        },
      ]);
    });

    it('inserts the lines under the new receipt in the order sent, copying the source line snapshot', async () => {
      await create(receiptBody([receiptLine({ note: 'Đạt' })]));

      expect(tx.insert).toHaveBeenNthCalledWith(2, outsourcingReceiptItems);
      expect(insertedItems()).toEqual([
        {
          outsourcingOrderItemId: 'order-item-1',
          outsourcingOrderId: 'order-1',
          itemCode: 'CT-1',
          itemName: 'Chi tiết 1',
          itemId: null,
          quantity: 4,
          weight: 20,
          area: 1.5,
          note: 'Đạt',
          outsourcingReceiptId: receiptId,
          sortOrder: 0,
        },
      ]);
    });

    it('does not write the job and operation of the source line onto the receipt line', async () => {
      await create(receiptBody());

      expect(insertedItems()[0]).not.toHaveProperty('productionJobId');
      expect(insertedItems()[0]).not.toHaveProperty('productionJobOperationId');
    });

    it('takes weight and area from the source line unless the partner sends them', async () => {
      sourceItems(
        orderItem(),
        orderItem({ id: 'order-item-2', weight: 5, area: null }),
      );
      await create(
        receiptBody([
          receiptLine({ weight: 8, area: 0.5 }),
          receiptLine({ outsourcingOrderItemId: 'order-item-2' }),
        ]),
      );

      expect(insertedItems()).toMatchObject([
        { weight: 8, area: 0.5, sortOrder: 0 },
        { weight: 5, area: null, note: null, sortOrder: 1 },
      ]);
    });

    it('keeps a zero weight the partner sent instead of falling back to the source line', async () => {
      await create(receiptBody([receiptLine({ weight: 0 })]));

      expect(insertedItems()[0]).toMatchObject({ weight: 0 });
    });
  });

  describe('IQC', () => {
    it('creates no IQC when the receipt does not ask for QC', async () => {
      await create(receiptBody());

      expect(createInspections).not.toHaveBeenCalled();
    });

    it('creates one IQC line per receipt line, anchored to the job operation of its source line', async () => {
      sourceItems(
        orderItem(),
        orderItem({
          id: 'order-item-2',
          productionJobId: null,
          productionJobOperationId: null,
        }),
      );
      insertValues.mockReset();
      insertValues
        .mockImplementationOnce((): unknown =>
          chainable([{ id: receiptId, supplierId, requiresIqc: true }]),
        )
        .mockImplementationOnce((): unknown =>
          chainable([
            {
              id: 'receipt-item-1',
              itemId: null,
              itemCode: 'CT-1',
              itemName: 'Chi tiết 1',
              quantity: 4,
            },
            {
              id: 'receipt-item-2',
              itemId: 'item-9',
              itemCode: 'CT-2',
              itemName: 'Chi tiết 2',
              quantity: 2,
            },
          ]),
        );

      await create(
        receiptBody(
          [
            receiptLine(),
            receiptLine({
              outsourcingOrderItemId: 'order-item-2',
              quantity: 2,
            }),
          ],
          { requiresIqc: true },
        ),
      );

      expect(createInspections).toHaveBeenCalledWith(tx, {
        outsourcingReceiptId: receiptId,
        supplierId,
        inspectionDate: now,
        userId,
        lines: [
          {
            outsourcingReceiptItemId: 'receipt-item-1',
            itemId: null,
            itemCode: 'CT-1',
            itemName: 'Chi tiết 1',
            quantity: 4,
            productionJobId: 'job-1',
            productionJobOperationId: 'job-operation-1',
          },
          {
            outsourcingReceiptItemId: 'receipt-item-2',
            itemId: 'item-9',
            itemCode: 'CT-2',
            itemName: 'Chi tiết 2',
            quantity: 2,
            productionJobId: null,
            productionJobOperationId: null,
          },
        ],
      });
    });
  });

  describe('effects on the OS-OUT and on the job operation', () => {
    it('recomputes each source order once, even when several lines come from it', async () => {
      sourceItems(
        orderItem(),
        orderItem({ id: 'order-item-2', productionJobOperationId: null }),
        orderItem({
          id: 'order-item-3',
          outsourcingOrderId: 'order-2',
          productionJobOperationId: 'job-operation-3',
        }),
      );

      await create(
        receiptBody([
          receiptLine(),
          receiptLine({ outsourcingOrderItemId: 'order-item-2' }),
          receiptLine({ outsourcingOrderItemId: 'order-item-3' }),
        ]),
      );

      expect(
        vi
          .mocked(recomputeOutsourcingOrderStatus)
          .mock.calls.map((call) => call[1]),
      ).toEqual(['order-1', 'order-2']);
      expect(recomputeOutsourcingOrderStatus).toHaveBeenCalledWith(
        tx,
        'order-1',
      );
    });

    it('recomputes the progress of each distinct job operation and skips lines with none', async () => {
      sourceItems(
        orderItem(),
        orderItem({ id: 'order-item-2', productionJobOperationId: null }),
        orderItem({ id: 'order-item-3' }),
      );

      await create(
        receiptBody([
          receiptLine(),
          receiptLine({ outsourcingOrderItemId: 'order-item-2' }),
          receiptLine({ outsourcingOrderItemId: 'order-item-3' }),
        ]),
      );

      expect(
        vi
          .mocked(recomputeOutsourcedOperationProgress)
          .mock.calls.map((call) => call[1]),
      ).toEqual(['job-operation-1']);
      expect(recomputeOutsourcedOperationProgress).toHaveBeenCalledWith(
        tx,
        'job-operation-1',
        expect.any(String),
      );
    });

    it('syncs the job status with the caller after recomputing the progress', async () => {
      vi.mocked(recomputeOutsourcedOperationProgress).mockResolvedValue(
        'job-1',
      );
      sourceItems(orderItem());

      await create(receiptBody([receiptLine()]));

      expect(syncJobStatus).toHaveBeenCalledTimes(1);
      expect(syncJobStatus).toHaveBeenCalledWith(
        tx,
        'job-1',
        expect.any(String),
      );
    });

    it('writes the lines first, then the IQC, then the order status, then the operation progress', async () => {
      insertValues.mockReset();
      insertValues
        .mockImplementationOnce((): unknown => {
          callOrder.push('insert receipt');
          return chainable([{ id: receiptId, supplierId, requiresIqc: true }]);
        })
        .mockImplementationOnce((): unknown => {
          callOrder.push('insert items');
          return chainable([
            {
              id: 'receipt-item-1',
              itemId: null,
              itemCode: 'CT-1',
              itemName: 'Chi tiết 1',
              quantity: 4,
            },
          ]);
        });

      await create(receiptBody([receiptLine()], { requiresIqc: true }));

      expect(callOrder).toEqual([
        'lock order items',
        'read received quantity',
        'insert receipt',
        'insert items',
        'create inspections',
        'recompute order',
        'recompute progress',
      ]);
    });

    it('touches no order status and no progress when a check fails', async () => {
      sourceItems(
        orderItem({
          outsourcingOrder: {
            status: OutsourcingOrderStatus.DRAFT,
            supplierId,
          },
        }),
      );

      await errorOf(create(receiptBody()));

      expect(recomputeOutsourcingOrderStatus).not.toHaveBeenCalled();
      expect(recomputeOutsourcedOperationProgress).not.toHaveBeenCalled();
      expect(createInspections).not.toHaveBeenCalled();
    });
  });
});
