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
  inventoryRequisitionItems,
  inventoryRequisitions,
  InventoryRequisitionType,
  ProductionJobStatus,
} from '../../database/schemas/index.js';
import { chainableMock } from '../../test-utils/chainable-mock.js';
import { InventoryRequisitionLinesService } from './inventory-requisition-lines.service.js';
import { InventoryRequisitionsService } from './inventory-requisitions.service.js';
import {
  getAwaitingIssueQuantities,
  getIssuedQuantities,
  getReservedQuantities,
} from './inventory-requisitions.query.js';

// Số mã phiếu lấy từ bảng đếm trong DB nên thay bằng mã cố định.
vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));
// Hai hàm này là SQL tổng hợp (đã giữ, đã lãnh) nên ở đây chỉ cấp số liệu đầu vào.
vi.mock('./inventory-requisitions.query.js', async () => ({
  ...(await vi.importActual<object>('./inventory-requisitions.query.js')),
  getReservedQuantities: vi.fn(),
  getIssuedQuantities: vi.fn(),
  getAwaitingIssueQuantities: vi.fn(),
}));

const jobId = 'job-id';
const userId = 'creator-user-id';
const steelId = 'item-steel';
const boltId = 'item-bolt';
const steelUnitId = 'unit-kg';
const boltUnitId = 'unit-piece';
const boxUnitId = 'unit-box';

type Store = {
  query: Record<string, Record<string, Mock>>;
  select: Mock;
  insert: Mock;
  update: Mock;
  delete: Mock;
  setValues: Mock;
  insertValues: Mock;
};

const makeStore = (): Store => {
  const setValues = chainableMock(undefined);
  const insertValues = chainableMock([{ id: 'inserted-id' }]);
  return {
    query: {
      items: { findMany: vi.fn() },
      productionJobs: { findFirst: vi.fn() },
      productionJobIssues: { findMany: vi.fn() },
      inventoryBalances: { findMany: vi.fn() },
      inventoryRequisitions: { findFirst: vi.fn() },
    },
    select: vi.fn(),
    insert: vi.fn(() => ({ values: insertValues })),
    update: vi.fn(() => ({ set: setValues })),
    delete: chainableMock(undefined),
    setValues,
    insertValues,
  };
};

const supplyItems = [
  { id: steelId, type: 'SUPPLY', unitId: steelUnitId },
  { id: boltId, type: 'SUPPLY', unitId: boltUnitId },
];

const createBody = (overrides: Record<string, unknown> = {}) => ({
  requisitionDate: new Date('2026-12-05T03:00:00Z'),
  type: InventoryRequisitionType.OTHER,
  reason: 'Sửa máy',
  items: [{ itemId: steelId, quantity: 5 }],
  ...overrides,
});

describe('InventoryRequisitionsService create', () => {
  let service: InventoryRequisitionsService;
  let mockDb: Store & { transaction: Mock };
  let tx: Store;
  const generateCode = vi.mocked(generateDocumentCode);
  const reservedQuantities = vi.mocked(getReservedQuantities);
  const issuedQuantities = vi.mocked(getIssuedQuantities);

  const errorOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      const exception = error as {
        getStatus: () => number;
        getResponse: () => { errorCode?: string };
      };
      return {
        status: exception.getStatus(),
        errorCode: exception.getResponse().errorCode,
      };
    }
    throw new Error('expected the call to throw');
  };
  const insertsOf = (store: Store, table: unknown) =>
    (store.insert.mock.calls as unknown[][]).flatMap((call, position) =>
      call[0] === table
        ? [(store.insertValues.mock.calls[position] as unknown[])[0]]
        : [],
    );
  const expectNothingWritten = (store: Store) => {
    expect(store.insert).not.toHaveBeenCalled();
    expect(store.update).not.toHaveBeenCalled();
    expect(store.delete).not.toHaveBeenCalled();
  };

  // Tồn của các vật tư trong `supplyItems`, đủ lớn để các ca không liên quan khỏi chạm E231.
  const stockOnHand = (...balances: { itemId: string; quantity: number }[]) =>
    mockDb.query.inventoryBalances.findMany.mockResolvedValue(balances);

  beforeEach(async () => {
    mockDb = {
      ...makeStore(),
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    tx = makeStore();
    generateCode.mockReset().mockResolvedValue('MR-2026-0001');
    reservedQuantities.mockReset().mockResolvedValue(new Map());
    issuedQuantities.mockReset().mockResolvedValue(new Map());
    vi.mocked(getAwaitingIssueQuantities)
      .mockReset()
      .mockResolvedValue(new Map());
    for (const store of [mockDb, tx]) {
      store.query.items.findMany.mockResolvedValue([supplyItems[0]]);
      store.query.inventoryBalances.findMany.mockResolvedValue([
        { itemId: steelId, quantity: 100 },
        { itemId: boltId, quantity: 100 },
      ]);
      store.query.productionJobs.findFirst.mockResolvedValue({
        status: ProductionJobStatus.IN_PROGRESS,
      });
      store.query.productionJobIssues.findMany.mockResolvedValue([
        { itemId: steelId, requiredQty: 50 },
        { itemId: boltId, requiredQty: 50 },
      ]);
    }

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryRequisitionsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: InventoryRequisitionLinesService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(InventoryRequisitionsService);
  });

  describe('createInventoryRequisition', () => {
    it('stores the requisition with the generated code and the creator, then its lines in order', async () => {
      mockDb.query.items.findMany.mockResolvedValue(supplyItems);
      await service.createInventoryRequisition(
        createBody({
          items: [
            { itemId: steelId, quantity: 5, note: 'Cắt ngắn' },
            { itemId: boltId, unitId: boxUnitId, quantity: 2 },
          ],
        }),
        userId,
      );

      expect(generateCode).toHaveBeenCalledWith(
        tx,
        DocumentType.INVENTORY_REQUISITION,
        2026,
      );
      expect(insertsOf(tx, inventoryRequisitions)).toEqual([
        {
          requisitionDate: new Date('2026-12-05T03:00:00Z'),
          type: InventoryRequisitionType.OTHER,
          reason: 'Sửa máy',
          productionJobId: null,
          productionJobOperationId: null,
          code: 'MR-2026-0001',
          createdBy: userId,
        },
      ]);
      expect(insertsOf(tx, inventoryRequisitionItems)).toEqual([
        [
          {
            itemId: steelId,
            quantity: 5,
            note: 'Cắt ngắn',
            requisitionId: 'inserted-id',
            sortOrder: 0,
            unitId: steelUnitId,
          },
          {
            itemId: boltId,
            unitId: boxUnitId,
            quantity: 2,
            requisitionId: 'inserted-id',
            sortOrder: 1,
          },
        ],
      ]);
    });

    it('writes the requisition and its lines inside a transaction, never on the plain connection', async () => {
      await service.createInventoryRequisition(createBody(), userId);

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      expectNothingWritten(mockDb);
    });

    it('numbers the code by the Vietnam year of the requisition date', async () => {
      await service.createInventoryRequisition(
        createBody({
          requisitionDate: new Date('2026-12-31T20:00:00Z'),
        }),
        userId,
      );

      expect(generateCode).toHaveBeenCalledWith(
        tx,
        DocumentType.INVENTORY_REQUISITION,
        2027,
      );
    });

    it('keeps the job of a PRODUCTION requisition', async () => {
      await service.createInventoryRequisition(
        createBody({
          type: InventoryRequisitionType.PRODUCTION,
          productionJobId: jobId,
        }),
        userId,
      );

      expect(insertsOf(tx, inventoryRequisitions)[0]).toMatchObject({
        type: InventoryRequisitionType.PRODUCTION,
        productionJobId: jobId,
      });
    });

    it('drops the job of an OTHER requisition and skips the BOM checks', async () => {
      await service.createInventoryRequisition(
        createBody({ productionJobId: jobId }),
        userId,
      );

      expect(insertsOf(tx, inventoryRequisitions)[0]).toMatchObject({
        productionJobId: null,
      });
      expect(mockDb.query.productionJobs.findFirst).not.toHaveBeenCalled();
      expect(mockDb.query.productionJobIssues.findMany).not.toHaveBeenCalled();
      expect(issuedQuantities).not.toHaveBeenCalled();
    });

    it('rejects a PRODUCTION requisition without a job with 400 E233 before reading anything', async () => {
      expect(
        await errorOf(
          service.createInventoryRequisition(
            createBody({ type: InventoryRequisitionType.PRODUCTION }) as never,
            userId,
          ),
        ),
      ).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E233,
      });
      expect(mockDb.query.items.findMany).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    describe('line validation', () => {
      const failsWith = async (
        body: Record<string, unknown>,
        expected: { status: number; errorCode: string },
      ) => {
        expect(
          await errorOf(
            service.createInventoryRequisition(body as never, userId),
          ),
        ).toEqual(expected);
        expect(mockDb.transaction).not.toHaveBeenCalled();
        expectNothingWritten(tx);
        expectNothingWritten(mockDb);
      };

      it('rejects the same item twice with 409 E228 before querying items', async () => {
        await failsWith(
          createBody({
            items: [
              { itemId: steelId, quantity: 1 },
              { itemId: steelId, quantity: 2 },
            ],
          }),
          { status: HttpStatus.CONFLICT, errorCode: ErrorCode.E228 },
        );
        expect(mockDb.query.items.findMany).not.toHaveBeenCalled();
      });

      it('rejects an unknown or deleted item with 404 E007', async () => {
        mockDb.query.items.findMany.mockResolvedValue([supplyItems[0]]);

        await failsWith(
          createBody({
            items: [
              { itemId: steelId, quantity: 1 },
              { itemId: boltId, quantity: 1 },
            ],
          }),
          { status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E007 },
        );
      });

      it.each(['INDIRECT', 'FINISHED_GOOD', 'SEMI_FINISHED'])(
        'rejects an item of type %s with 400 E229',
        async (itemType) => {
          mockDb.query.items.findMany.mockResolvedValue([
            { id: steelId, type: itemType, unitId: steelUnitId },
          ]);

          await failsWith(createBody(), {
            status: HttpStatus.BAD_REQUEST,
            errorCode: ErrorCode.E229,
          });
        },
      );

      it('rejects a job still PENDING with 409 E087 before reading its BOM', async () => {
        mockDb.query.productionJobs.findFirst.mockResolvedValue({
          status: ProductionJobStatus.PENDING,
        });

        await failsWith(
          createBody({
            type: InventoryRequisitionType.PRODUCTION,
            productionJobId: jobId,
          }),
          { status: HttpStatus.CONFLICT, errorCode: ErrorCode.E087 },
        );
        expect(
          mockDb.query.productionJobIssues.findMany,
        ).not.toHaveBeenCalled();
      });

      it('rejects an item outside the job BOM with 400 E230', async () => {
        mockDb.query.productionJobIssues.findMany.mockResolvedValue([
          { itemId: boltId, requiredQty: 50 },
        ]);

        await failsWith(
          createBody({
            type: InventoryRequisitionType.PRODUCTION,
            productionJobId: jobId,
          }),
          { status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E230 },
        );
      });

      it('ignores BOM lines without an item and treats a missing job as having no BOM', async () => {
        mockDb.query.productionJobs.findFirst.mockResolvedValue(undefined);
        mockDb.query.productionJobIssues.findMany.mockResolvedValue([
          { itemId: null, requiredQty: 50 },
        ]);

        await failsWith(
          createBody({
            type: InventoryRequisitionType.PRODUCTION,
            productionJobId: jobId,
          }),
          { status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E230 },
        );
      });

      it('rejects a quantity above on-hand minus held with 409 E231', async () => {
        stockOnHand({ itemId: steelId, quantity: 10 });
        reservedQuantities.mockResolvedValue(new Map([[steelId, 6]]));

        await failsWith(
          createBody({ items: [{ itemId: steelId, quantity: 5 }] }),
          {
            status: HttpStatus.CONFLICT,
            errorCode: ErrorCode.E231,
          },
        );
      });

      it('accepts a quantity equal to on-hand minus held', async () => {
        stockOnHand({ itemId: steelId, quantity: 10 });
        reservedQuantities.mockResolvedValue(new Map([[steelId, 6]]));

        await service.createInventoryRequisition(
          createBody({ items: [{ itemId: steelId, quantity: 4 }] }),
          userId,
        );

        expect(insertsOf(tx, inventoryRequisitions)).toHaveLength(1);
      });

      it('treats an item without a balance row as zero on hand', async () => {
        stockOnHand();

        await failsWith(createBody(), {
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E231,
        });
      });

      it('rejects one failing line among valid ones', async () => {
        mockDb.query.items.findMany.mockResolvedValue(supplyItems);
        stockOnHand(
          { itemId: steelId, quantity: 100 },
          { itemId: boltId, quantity: 1 },
        );

        await failsWith(
          createBody({
            items: [
              { itemId: steelId, quantity: 5 },
              { itemId: boltId, quantity: 2 },
            ],
          }),
          { status: HttpStatus.CONFLICT, errorCode: ErrorCode.E231 },
        );
      });

      it('rejects a quantity above the remaining BOM with 409 E232', async () => {
        mockDb.query.productionJobIssues.findMany.mockResolvedValue([
          { itemId: steelId, requiredQty: 10 },
        ]);
        issuedQuantities.mockResolvedValue(new Map([[steelId, 7]]));

        await failsWith(
          createBody({
            type: InventoryRequisitionType.PRODUCTION,
            productionJobId: jobId,
            items: [{ itemId: steelId, quantity: 4 }],
          }),
          { status: HttpStatus.CONFLICT, errorCode: ErrorCode.E232 },
        );
      });

      it('accepts a quantity equal to the remaining BOM', async () => {
        mockDb.query.productionJobIssues.findMany.mockResolvedValue([
          { itemId: steelId, requiredQty: 10 },
        ]);
        issuedQuantities.mockResolvedValue(new Map([[steelId, 7]]));

        await service.createInventoryRequisition(
          createBody({
            type: InventoryRequisitionType.PRODUCTION,
            productionJobId: jobId,
            items: [{ itemId: steelId, quantity: 3 }],
          }),
          userId,
        );

        expect(insertsOf(tx, inventoryRequisitions)).toHaveLength(1);
      });

      it('reports E231 before E232 when the quantity breaks both limits', async () => {
        stockOnHand({ itemId: steelId, quantity: 2 });
        mockDb.query.productionJobIssues.findMany.mockResolvedValue([
          { itemId: steelId, requiredQty: 3 },
        ]);

        await failsWith(
          createBody({
            type: InventoryRequisitionType.PRODUCTION,
            productionJobId: jobId,
            items: [{ itemId: steelId, quantity: 5 }],
          }),
          { status: HttpStatus.CONFLICT, errorCode: ErrorCode.E231 },
        );
      });

      it('reads held and issued quantities for exactly the requested items and job', async () => {
        mockDb.query.items.findMany.mockResolvedValue(supplyItems);
        await service.createInventoryRequisition(
          createBody({
            type: InventoryRequisitionType.PRODUCTION,
            productionJobId: jobId,
            items: [
              { itemId: steelId, quantity: 1 },
              { itemId: boltId, quantity: 1 },
            ],
          }),
          userId,
        );

        expect(reservedQuantities).toHaveBeenCalledWith(mockDb, {
          itemIds: [steelId, boltId],
        });
        expect(issuedQuantities).toHaveBeenCalledWith(mockDb, {
          productionJobId: jobId,
          itemIds: [steelId, boltId],
        });
      });

      it('does not read issued quantities for a requisition without a job', async () => {
        await service.createInventoryRequisition(createBody(), userId);

        expect(reservedQuantities).toHaveBeenCalled();
        expect(issuedQuantities).not.toHaveBeenCalled();
      });
    });
  });
});
