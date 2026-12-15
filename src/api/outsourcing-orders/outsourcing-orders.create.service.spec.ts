import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import {
  OperationStatus,
  OutsourcingOrderOrigin,
  outsourcingOrderItems,
  outsourcingOrders,
  OperationType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { OutsourcingOrdersService } from './outsourcing-orders.service.js';

vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));

const supplierId = 'supplier-id';
const userId = 'user-id';
const orderId = 'outsourcing-order-id';
const operationId = 'operation-id';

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
    expectedReturnDate: new Date('2026-12-10T00:00:00Z'),
    note: 'Gấp',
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

describe('OutsourcingOrdersService create', () => {
  let service: OutsourcingOrdersService;
  let mockDb: {
    query: { suppliers: { findFirst: Mock } };
    select: Mock;
    transaction: Mock;
  };
  let tx: { select: Mock; insert: Mock };
  let insertValues: Mock;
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
  const insertedInto = (table: unknown) =>
    (tx.insert.mock.calls as unknown[][]).flatMap((call, position) =>
      call[0] === table
        ? [(insertValues.mock.calls[position] as unknown[])[0]]
        : [],
    );

  beforeEach(async () => {
    vi.clearAllMocks();
    writeOrder = [];
    insertValues = vi.fn((): unknown => {
      writeOrder.push('insert');
      return chainable([{ id: orderId }]);
    });
    tx = {
      select: vi.fn(),
      insert: vi.fn(() => ({ values: insertValues })),
    };
    mockDb = {
      query: { suppliers: { findFirst: vi.fn().mockResolvedValue({}) } },
      select: vi.fn(),
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    vi.mocked(generateDocumentCode).mockResolvedValue('OS-OUT-0001');

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutsourcingOrdersService,
        { provide: DRIZZLE, useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(OutsourcingOrdersService);
  });

  describe('createOutsourcingOrder', () => {
    const create = (body: unknown) =>
      service.createOutsourcingOrder(body as never, userId);
    // Chỉ tiêu BOM của công đoạn và SL đã gửi ở các phiếu khác, theo thứ tự service đọc.
    const queueQuota = (plannedQuantity: number, sentQuantity?: number) =>
      queueTxSelects(
        [
          {
            productionJobOperationId: 'job-operation-1',
            operationType: OperationType.OUTSOURCE,
            plannedQuantity,
          },
        ],
        sentQuantity === undefined
          ? []
          : [
              {
                productionJobOperationId: 'job-operation-1',
                sentQuantity,
              },
            ],
      );

    it('rejects an unknown supplier with 404 E019 before anything else', async () => {
      mockDb.query.suppliers.findFirst.mockResolvedValue(undefined);

      expect(await errorOf(create(jobBody([])))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E019,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a return date before the send date with 422 E339 and writes nothing', async () => {
      const body = jobBody([jobLine()], {
        expectedReturnDate: new Date('2026-11-30T00:00:00Z'),
      });

      expect(await errorOf(create(body))).toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.E339,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a body without lines with 400 E182', async () => {
      expect(await errorOf(create(jobBody([])))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E182,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects two lines of the same job operation with 400 E183', async () => {
      const body = jobBody([jobLine(), jobLine({ itemCode: 'CT-2' })]);

      expect(await errorOf(create(body))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E183,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects lines of two different operations with 400 E280', async () => {
      const body = jobBody([
        jobLine(),
        jobLine({
          productionJobOperationId: 'job-operation-2',
          operationId: 'other-operation-id',
        }),
      ]);

      expect(await errorOf(create(body))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E280,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('falls back to the operation code when the catalog link is lost', async () => {
      const mixedCodes = jobBody([
        jobLine({ operationId: null, operationCode: 'SON' }),
        jobLine({
          productionJobOperationId: 'job-operation-2',
          operationId: null,
          operationCode: 'MA',
        }),
      ]);

      expect(await errorOf(create(mixedCodes))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E280,
      });

      const sameCode = jobBody([
        jobLine({ operationId: null }),
        jobLine({
          productionJobOperationId: 'job-operation-2',
          operationId: null,
        }),
      ]);
      queueTxSelects(
        [
          {
            productionJobOperationId: 'job-operation-1',
            operationType: OperationType.OUTSOURCE,
            plannedQuantity: 99,
          },
          {
            productionJobOperationId: 'job-operation-2',
            operationType: OperationType.OUTSOURCE,
            plannedQuantity: 99,
          },
        ],
        [],
      );
      await create(sameCode);
      expect(insertedInto(outsourcingOrders)).toHaveLength(1);
    });

    it('rejects a line whose operation is not an outsourced one with 400 E344 and writes nothing', async () => {
      queueTxSelects([
        {
          productionJobOperationId: 'job-operation-1',
          operationType: OperationType.INHOUSE,
          plannedQuantity: 99,
        },
      ]);

      expect(await errorOf(create(jobBody([jobLine()])))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E344,
      });
      expect(insertedInto(outsourcingOrders)).toHaveLength(0);
    });

    describe('planned quantity', () => {
      it('rejects a quantity that goes over the BOM quantity with 409 E184 and writes nothing', async () => {
        queueQuota(10, 5);

        expect(
          await errorOf(create(jobBody([jobLine({ quantity: 6 })]))),
        ).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E184,
        });
        expect(tx.insert).not.toHaveBeenCalled();
        expect(generateDocumentCode).not.toHaveBeenCalled();
      });

      it('accepts a quantity that exactly fills the BOM quantity', async () => {
        queueQuota(10, 5);

        await create(jobBody([jobLine({ quantity: 5 })]));

        expect(insertedInto(outsourcingOrders)).toHaveLength(1);
      });

      it('counts nothing as sent when no other order took the operation', async () => {
        queueQuota(10);

        await create(jobBody([jobLine({ quantity: 10 })]));

        expect(insertedInto(outsourcingOrders)).toHaveLength(1);
      });

      it('treats an operation that is not in the BOM as having no quota', async () => {
        queueTxSelects([], []);

        expect(await errorOf(create(jobBody()))).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E184,
        });
        expect(tx.insert).not.toHaveBeenCalled();
      });

      it('checks every line and fails when only one of them is over', async () => {
        queueTxSelects(
          [
            {
              productionJobOperationId: 'job-operation-1',
              operationType: OperationType.OUTSOURCE,
              plannedQuantity: 10,
            },
            {
              productionJobOperationId: 'job-operation-2',
              operationType: OperationType.OUTSOURCE,
              plannedQuantity: 3,
            },
          ],
          [],
        );
        const body = jobBody([
          jobLine({ quantity: 10 }),
          jobLine({
            productionJobOperationId: 'job-operation-2',
            quantity: 4,
          }),
        ]);

        expect(await errorOf(create(body))).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E184,
        });
      });

      it('skips the quota queries for a line with no job operation', async () => {
        await create(jobBody([jobLine({ productionJobOperationId: null })]));

        expect(tx.select).not.toHaveBeenCalled();
        expect(insertedInto(outsourcingOrders)).toHaveLength(1);
      });
    });

    describe('what is written', () => {
      it('inserts a header with the generated code and the caller as creator, and no status', async () => {
        queueQuota(100);

        await create(jobBody());

        expect(generateDocumentCode).toHaveBeenCalledWith(
          tx,
          DocumentType.OUTSOURCING_ORDER,
        );
        expect(insertedInto(outsourcingOrders)).toEqual([
          {
            supplierId,
            sendDate: new Date('2026-12-01T00:00:00Z'),
            expectedReturnDate: new Date('2026-12-10T00:00:00Z'),
            note: 'Gấp',
            code: 'OS-OUT-0001',
            createdBy: userId,
          },
        ]);
      });

      it('inserts the lines under the new order in the order sent, keeping the snapshot columns', async () => {
        queueTxSelects(
          [
            {
              productionJobOperationId: 'job-operation-1',
              operationType: OperationType.OUTSOURCE,
              plannedQuantity: 10,
            },
            {
              productionJobOperationId: 'job-operation-2',
              operationType: OperationType.OUTSOURCE,
              plannedQuantity: 10,
            },
          ],
          [],
        );
        const second = jobLine({
          productionJobOperationId: 'job-operation-2',
          itemCode: 'CT-2',
        });

        await create(jobBody([jobLine(), second]));

        const [insertedLines] = insertedInto(outsourcingOrderItems) as {
          sortOrder: number;
          itemCode: string;
          outsourcingOrderId: string;
        }[][];
        expect(insertedLines).toMatchObject([
          { itemCode: 'CT-1', sortOrder: 0, outsourcingOrderId: orderId },
          { itemCode: 'CT-2', sortOrder: 1, outsourcingOrderId: orderId },
        ]);
      });

      it('checks the quota before it takes a code and inserts the header before the lines', async () => {
        queueQuota(100);

        await create(jobBody());

        expect(
          vi.mocked(generateDocumentCode).mock.invocationCallOrder[0],
        ).toBeGreaterThan(tx.select.mock.invocationCallOrder[1]);
        expect(
          (tx.insert.mock.calls as unknown[][]).map((call) => call[0]),
        ).toEqual([outsourcingOrders, outsourcingOrderItems]);
      });
    });
  });

  describe('createStandaloneOutsourcingOrder', () => {
    const create = (body: unknown) =>
      service.createStandaloneOutsourcingOrder(body as never, userId);
    const queueCatalog = (
      activeUnits: unknown[] = [{ id: 'unit-1' }],
      operations: unknown[] = [catalogOperation()],
    ) => queueDbSelects(activeUnits, operations);

    it('rejects an unknown supplier with 404 E019', async () => {
      mockDb.query.suppliers.findFirst.mockResolvedValue(undefined);

      expect(await errorOf(create(standaloneBody()))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E019,
      });
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('rejects a return date before the send date with 422 E339 before reading units', async () => {
      const body = standaloneBody([standaloneLine()], {
        expectedReturnDate: new Date('2026-11-30T00:00:00Z'),
      });

      expect(await errorOf(create(body))).toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.E339,
      });
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('rejects a body without lines with 400 E182 before reading units', async () => {
      expect(await errorOf(create(standaloneBody([])))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E182,
      });
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('rejects a repeated item code with 400 E183', async () => {
      const body = standaloneBody([standaloneLine(), standaloneLine()]);

      expect(await errorOf(create(body))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E183,
      });
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('rejects an inactive or missing unit with 404 E011 before reading the operation', async () => {
      queueDbSelects([]);

      expect(await errorOf(create(standaloneBody()))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E011,
      });
      expect(mockDb.select).toHaveBeenCalledTimes(1);
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('counts a unit shared by two lines once', async () => {
      queueCatalog();
      const body = standaloneBody([
        standaloneLine(),
        standaloneLine({ itemCode: 'TD-2' }),
      ]);

      await create(body);

      expect(insertedInto(outsourcingOrders)).toHaveLength(1);
    });

    it('rejects an unknown operation with 404 E046', async () => {
      queueCatalog([{ id: 'unit-1' }], []);

      expect(await errorOf(create(standaloneBody()))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E046,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects an inactive operation with 400 E322', async () => {
      queueCatalog(
        [{ id: 'unit-1' }],
        [catalogOperation({ status: 'INACTIVE' })],
      );

      expect(await errorOf(create(standaloneBody()))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E322,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('inserts a MANUAL header and takes the operation code and name from the catalog', async () => {
      queueCatalog();
      const customerLine = standaloneLine({
        operationCode: 'GIA-MAO',
        operationName: 'Tên giả',
      });

      await create(standaloneBody([customerLine], { note: 'Mạ 2 lớp' }));

      expect(insertedInto(outsourcingOrders)).toEqual([
        {
          supplierId,
          sendDate: new Date('2026-12-01T00:00:00Z'),
          note: 'Mạ 2 lớp',
          code: 'OS-OUT-0001',
          origin: OutsourcingOrderOrigin.MANUAL,
          createdBy: userId,
        },
      ]);
      const [insertedLines] = insertedInto(
        outsourcingOrderItems,
      ) as unknown[][];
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
    });

    it('runs no quota check because the order has no job', async () => {
      queueCatalog();

      await create(standaloneBody());

      expect(tx.select).not.toHaveBeenCalled();
    });
  });
});
