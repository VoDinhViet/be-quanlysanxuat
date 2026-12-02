import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import {
  OperationStatus,
  OutsourcingOrderOrigin,
  outsourcingOrderItems,
  OutsourcingOrderStatus,
  outsourcingOrders,
  OperationType,
} from '../../database/schemas';
import { AppException } from '../../exceptions/app.exception';
import { chainable } from '../../test-utils/chainable-mock';
import { OutsourcingOrdersService } from './outsourcing-orders.service';

const supplierId = 'supplier-id';
const orderId = 'outsourcing-order-id';
const operationId = 'operation-id';

const storedOrder = (overrides: Record<string, unknown> = {}) => ({
  id: orderId,
  status: OutsourcingOrderStatus.DRAFT,
  origin: OutsourcingOrderOrigin.FROM_JOB,
  ...overrides,
});

const jobLine = (overrides: Record<string, unknown> = {}) => ({
  productionJobOperationId: 'job-operation-1',
  productionJobId: 'job-1',
  productionJobBomItemId: 'bom-item-1',
  itemCode: 'CT-1',
  itemName: 'Chi tiết 1',
  operationId,
  operationCode: 'SON',
  operationName: 'Sơn',
  quantity: 10,
  ...overrides,
});

const jobBody = (
  lines: unknown[] = [jobLine()],
  overrides: Record<string, unknown> = {},
) =>
  ({
    supplierId,
    sendDate: new Date('2026-12-01T00:00:00Z'),
    items: lines,
    ...overrides,
  }) as never;

const standaloneLine = (overrides: Record<string, unknown> = {}) => ({
  itemCode: 'TD-1',
  itemName: 'Tấm đệm',
  unitId: 'unit-1',
  quantity: 4,
  ...overrides,
});

const standaloneBody = (
  lines: unknown[] = [standaloneLine()],
  overrides: Record<string, unknown> = {},
) =>
  ({
    supplierId,
    operationId,
    sendDate: new Date('2026-12-01T00:00:00Z'),
    items: lines,
    ...overrides,
  }) as never;

const catalogOperation = (overrides: Record<string, unknown> = {}) => ({
  id: operationId,
  code: 'MA',
  name: 'Mạ kẽm',
  status: OperationStatus.ACTIVE,
  ...overrides,
});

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

const EDITABLE = [
  OutsourcingOrderStatus.DRAFT,
  OutsourcingOrderStatus.REJECTED,
] as const;
const LOCKED = [
  OutsourcingOrderStatus.PENDING_APPROVAL,
  OutsourcingOrderStatus.APPROVED,
  OutsourcingOrderStatus.SENT,
  OutsourcingOrderStatus.PARTIAL,
  OutsourcingOrderStatus.WAITING_QC,
  OutsourcingOrderStatus.COMPLETED,
  OutsourcingOrderStatus.CANCELLED,
] as const;

describe('OutsourcingOrdersService update', () => {
  let service: OutsourcingOrdersService;
  let mockDb: {
    query: { suppliers: { findFirst: jest.Mock } };
    select: jest.Mock;
    transaction: jest.Mock;
  };
  let tx: {
    select: jest.Mock;
    insert: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
  };
  let insertValues: jest.Mock;
  let setValues: jest.Mock;
  let writeOrder: string[];

  const queueTxSelects = (...selectResults: unknown[]) => {
    for (const selectResult of selectResults) {
      tx.select.mockReturnValueOnce(chainable(selectResult));
    }
  };
  const queueDbSelects = (...selectResults: unknown[]) => {
    for (const selectResult of selectResults) {
      mockDb.select.mockReturnValueOnce(chainable(selectResult));
    }
  };
  const written = () => (setValues.mock.calls[0] as unknown[])[0];

  beforeEach(async () => {
    jest.clearAllMocks();
    writeOrder = [];
    insertValues = jest.fn((): unknown => {
      writeOrder.push('insert');
      return chainable(undefined);
    });
    setValues = jest.fn((): unknown => {
      writeOrder.push('update');
      return chainable(undefined);
    });
    tx = {
      select: jest.fn(),
      insert: jest.fn(() => ({ values: insertValues })),
      update: jest.fn(() => ({ set: setValues })),
      delete: jest.fn((): unknown => {
        writeOrder.push('delete');
        return chainable(undefined);
      }),
    };
    mockDb = {
      query: { suppliers: { findFirst: jest.fn().mockResolvedValue({}) } },
      select: jest.fn(),
      transaction: jest.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutsourcingOrdersService,
        { provide: DRIZZLE, useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(OutsourcingOrdersService);
  });

  describe('updateOutsourcingOrder', () => {
    const update = (body: unknown) =>
      service.updateOutsourcingOrder(orderId, body as never);
    const queueQuota = (plannedQuantity: number, sentQuantity = 0) =>
      queueTxSelects(
        [
          {
            productionJobOperationId: 'job-operation-1',
            operationType: OperationType.OUTSOURCE,
            plannedQuantity,
          },
        ],
        [{ productionJobOperationId: 'job-operation-1', sentQuantity }],
      );

    it('rejects an unknown supplier with 404 E019 before opening a transaction', async () => {
      mockDb.query.suppliers.findFirst.mockResolvedValue(undefined);

      expect(await errorOf(update(jobBody()))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E019,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it.each([
      ['no lines', [], ErrorCode.E182],
      ['a repeated job operation', [jobLine(), jobLine()], ErrorCode.E183],
      [
        'two operations',
        [
          jobLine(),
          jobLine({
            productionJobOperationId: 'job-operation-2',
            operationId: 'other-operation-id',
          }),
        ],
        ErrorCode.E280,
      ],
    ] as const)(
      'rejects %s with 400 before opening a transaction',
      async (_label, lines, errorCode) => {
        expect(await errorOf(update(jobBody([...lines])))).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      },
    );

    it('rejects an unknown order with 404 E165 and writes nothing', async () => {
      queueTxSelects([]);

      expect(await errorOf(update(jobBody()))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E165,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it.each(LOCKED)(
      'rejects an order in %s with 409 E098 and writes nothing',
      async (status) => {
        queueTxSelects([storedOrder({ status })]);

        expect(await errorOf(update(jobBody()))).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E098,
        });
        expect(tx.update).not.toHaveBeenCalled();
        expect(tx.delete).not.toHaveBeenCalled();
        expect(tx.insert).not.toHaveBeenCalled();
      },
    );

    it('rejects a MANUAL order with 409 E318 so it goes through the standalone route', async () => {
      queueTxSelects([storedOrder({ origin: OutsourcingOrderOrigin.MANUAL })]);

      expect(await errorOf(update(jobBody()))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E318,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('checks the status before the origin', async () => {
      queueTxSelects([
        storedOrder({
          status: OutsourcingOrderStatus.SENT,
          origin: OutsourcingOrderOrigin.MANUAL,
        }),
      ]);

      expect(await errorOf(update(jobBody()))).toMatchObject({
        errorCode: ErrorCode.E098,
      });
    });

    it('rejects a quantity over the BOM quantity with 409 E184 and keeps the old lines', async () => {
      queueTxSelects([storedOrder()]);
      queueQuota(10, 5);

      expect(
        await errorOf(update(jobBody([jobLine({ quantity: 6 })]))),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E184 });
      expect(tx.update).not.toHaveBeenCalled();
      expect(tx.delete).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it.each(EDITABLE)(
      'replaces the header and the lines of an order in %s, in that order',
      async (status) => {
        queueTxSelects([storedOrder({ status })]);
        queueQuota(10);

        await update(jobBody());

        expect(writeOrder).toEqual(['update', 'delete', 'insert']);
        expect(tx.update).toHaveBeenCalledWith(outsourcingOrders);
        expect(tx.delete).toHaveBeenCalledWith(outsourcingOrderItems);
        expect(tx.insert).toHaveBeenCalledWith(outsourcingOrderItems);
        const [insertedLines] = insertValues.mock.calls[0] as unknown[][];
        expect(insertedLines).toMatchObject([
          { itemCode: 'CT-1', outsourcingOrderId: orderId, sortOrder: 0 },
        ]);
      },
    );

    it('clears an omitted return date and note but keeps status and rejection reason untouched', async () => {
      queueTxSelects([
        storedOrder({ status: OutsourcingOrderStatus.REJECTED }),
      ]);
      queueQuota(10);

      await update(jobBody());

      expect(written()).toEqual({
        supplierId,
        sendDate: new Date('2026-12-01T00:00:00Z'),
        expectedReturnDate: null,
        note: null,
      });
    });
  });

  describe('updateStandaloneOutsourcingOrder', () => {
    const update = (body: unknown) =>
      service.updateStandaloneOutsourcingOrder(orderId, body as never);
    const manualOrder = (overrides: Record<string, unknown> = {}) =>
      storedOrder({ origin: OutsourcingOrderOrigin.MANUAL, ...overrides });

    it('rejects an unknown supplier with 404 E019', async () => {
      mockDb.query.suppliers.findFirst.mockResolvedValue(undefined);

      expect(await errorOf(update(standaloneBody()))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E019,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it.each([
      ['no lines', [], ErrorCode.E182],
      [
        'a repeated item code',
        [standaloneLine(), standaloneLine()],
        ErrorCode.E183,
      ],
    ] as const)(
      'rejects %s with 400 before reading the catalog',
      async (_label, lines, errorCode) => {
        expect(await errorOf(update(standaloneBody([...lines])))).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode,
        });
        expect(mockDb.select).not.toHaveBeenCalled();
      },
    );

    it('rejects a missing unit with 404 E011', async () => {
      queueDbSelects([]);

      expect(await errorOf(update(standaloneBody()))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E011,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects an unknown operation with 404 E046', async () => {
      queueDbSelects([{ id: 'unit-1' }], []);

      expect(await errorOf(update(standaloneBody()))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E046,
      });
    });

    it('rejects an inactive operation with 400 E322', async () => {
      queueDbSelects(
        [{ id: 'unit-1' }],
        [catalogOperation({ status: 'INACTIVE' })],
      );

      expect(await errorOf(update(standaloneBody()))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E322,
      });
    });

    describe('with the catalog valid', () => {
      beforeEach(() =>
        queueDbSelects([{ id: 'unit-1' }], [catalogOperation()]),
      );

      it('rejects an unknown order with 404 E165', async () => {
        queueTxSelects([]);

        expect(await errorOf(update(standaloneBody()))).toEqual({
          status: HttpStatus.NOT_FOUND,
          errorCode: ErrorCode.E165,
        });
        expect(tx.update).not.toHaveBeenCalled();
      });

      it.each(LOCKED)(
        'rejects an order in %s with 409 E098 and writes nothing',
        async (status) => {
          queueTxSelects([manualOrder({ status })]);

          expect(await errorOf(update(standaloneBody()))).toEqual({
            status: HttpStatus.CONFLICT,
            errorCode: ErrorCode.E098,
          });
          expect(tx.update).not.toHaveBeenCalled();
          expect(tx.delete).not.toHaveBeenCalled();
        },
      );

      it('rejects a FROM_JOB order with 409 E318', async () => {
        queueTxSelects([storedOrder()]);

        expect(await errorOf(update(standaloneBody()))).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E318,
        });
        expect(tx.update).not.toHaveBeenCalled();
      });

      it.each(EDITABLE)(
        'replaces the header and the lines of an order in %s and takes the operation from the catalog',
        async (status) => {
          queueTxSelects([manualOrder({ status })]);

          await update(standaloneBody());

          expect(writeOrder).toEqual(['update', 'delete', 'insert']);
          expect(written()).toEqual({
            supplierId,
            sendDate: new Date('2026-12-01T00:00:00Z'),
            expectedReturnDate: null,
            note: null,
          });
          const [insertedLines] = insertValues.mock.calls[0] as unknown[][];
          expect(insertedLines).toEqual([
            {
              itemCode: 'TD-1',
              itemName: 'Tấm đệm',
              unitId: 'unit-1',
              quantity: 4,
              operationId,
              operationCode: 'MA',
              operationName: 'Mạ kẽm',
              outsourcingOrderId: orderId,
              sortOrder: 0,
            },
          ]);
        },
      );

      it('runs no quota check', async () => {
        queueTxSelects([manualOrder()]);

        await update(standaloneBody());

        expect(tx.select).toHaveBeenCalledTimes(1);
      });
    });
  });
});
