import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { generateDocumentCode } from '../../common/utils/document-sequence.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  inventoryRequisitionItems,
  inventoryRequisitions,
  InventoryRequisitionStatus,
  InventoryRequisitionType,
  ProductionJobStatus,
} from '../../database/schemas/index.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { InventoryRequisitionLinesService } from './inventory-requisition-lines.service.js';
import { InventoryRequisitionsService } from './inventory-requisitions.service.js';
import {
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
}));

const requisitionId = 'requisition-id';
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
  const setValues = chainableMock([{ id: 'updated-id' }]);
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
    delete: chainableMock([{ id: 'deleted-id' }]),
    setValues,
    insertValues,
  };
};

const supplyItems = [
  { id: steelId, type: 'SUPPLY', unitId: steelUnitId },
  { id: boltId, type: 'SUPPLY', unitId: boltUnitId },
];

describe('InventoryRequisitionsService update, delete, send', () => {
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
  const updatesOf = (store: Store, table: unknown) =>
    (store.update.mock.calls as unknown[][]).flatMap((call, position) =>
      call[0] === table
        ? [(store.setValues.mock.calls[position] as unknown[])[0]]
        : [],
    );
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

  describe('updateInventoryRequisition', () => {
    const existing = (overrides: Record<string, unknown> = {}) => ({
      status: InventoryRequisitionStatus.DRAFT,
      type: InventoryRequisitionType.OTHER,
      productionJobId: null,
      ...overrides,
    });
    const updateBody = (overrides: Record<string, unknown> = {}) => ({
      items: [{ itemId: steelId, quantity: 5 }],
      ...overrides,
    });
    const givenExisting = (overrides: Record<string, unknown> = {}) =>
      (tx.select = chainableMock([existing(overrides)]));
    const updateFails = async (
      body: Record<string, unknown>,
      expected: { status: number; errorCode: string },
    ) => {
      expect(
        await errorOf(
          service.updateInventoryRequisition(requisitionId, body as never),
        ),
      ).toEqual(expected);
    };

    it('rejects an unknown requisition with 404 E223 and writes nothing', async () => {
      tx.select = chainableMock([]);

      await updateFails(updateBody(), {
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E223,
      });
      expectNothingWritten(tx);
    });

    it.each([
      InventoryRequisitionStatus.PENDING_APPROVAL,
      InventoryRequisitionStatus.APPROVED,
      InventoryRequisitionStatus.ISSUED,
      InventoryRequisitionStatus.CANCELLED,
    ])('rejects editing a %s requisition with 409 E224', async (status) => {
      givenExisting({ status });

      await updateFails(updateBody(), {
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E224,
      });
      expectNothingWritten(tx);
      expect(tx.query.items.findMany).not.toHaveBeenCalled();
    });

    it('reads the requisition through the locking select before it writes anything', async () => {
      givenExisting({ status: InventoryRequisitionStatus.REJECTED });

      await service.updateInventoryRequisition(requisitionId, updateBody());

      expect(tx.query.inventoryRequisitions.findFirst).not.toHaveBeenCalled();
      expect(tx.select.mock.invocationCallOrder[0]).toBeLessThan(
        tx.update.mock.invocationCallOrder[0],
      );
    });

    it('replaces the header fields and all lines of a DRAFT requisition', async () => {
      tx.query.items.findMany.mockResolvedValue(supplyItems);
      givenExisting();

      await service.updateInventoryRequisition(
        requisitionId,
        updateBody({
          reason: 'Thay trục',
          note: null,
          items: [
            { itemId: boltId, quantity: 3 },
            { itemId: steelId, quantity: 1, unitId: boxUnitId },
          ],
        }),
      );

      expect(updatesOf(tx, inventoryRequisitions)).toEqual([
        {
          reason: 'Thay trục',
          note: null,
          productionJobId: null,
          productionJobOperationId: null,
        },
      ]);
      expect(tx.delete).toHaveBeenCalledTimes(1);
      expect(tx.delete).toHaveBeenCalledWith(inventoryRequisitionItems);
      expect(insertsOf(tx, inventoryRequisitionItems)).toEqual([
        [
          {
            itemId: boltId,
            quantity: 3,
            requisitionId,
            sortOrder: 0,
            unitId: boltUnitId,
          },
          {
            itemId: steelId,
            quantity: 1,
            unitId: boxUnitId,
            requisitionId,
            sortOrder: 1,
          },
        ],
      ]);
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('deletes the old lines before inserting the new ones', async () => {
      givenExisting();

      await service.updateInventoryRequisition(requisitionId, updateBody());

      expect(tx.delete.mock.invocationCallOrder[0]).toBeLessThan(
        tx.insert.mock.invocationCallOrder[0],
      );
    });

    it('reopens a REJECTED requisition to DRAFT before applying the edit, in the same transaction', async () => {
      givenExisting({ status: InventoryRequisitionStatus.REJECTED });

      await service.updateInventoryRequisition(
        requisitionId,
        updateBody({ reason: 'Sửa lại' }),
      );

      expect(updatesOf(tx, inventoryRequisitions)).toEqual([
        { status: InventoryRequisitionStatus.DRAFT },
        {
          reason: 'Sửa lại',
          productionJobId: null,
          productionJobOperationId: null,
        },
      ]);
      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('does not touch the status of a DRAFT requisition', async () => {
      givenExisting();

      await service.updateInventoryRequisition(requisitionId, updateBody());

      expect(updatesOf(tx, inventoryRequisitions)).toEqual([
        { productionJobId: null, productionJobOperationId: null },
      ]);
    });

    it('lets a failed line check bubble up and leaves the lines alone', async () => {
      givenExisting({ status: InventoryRequisitionStatus.REJECTED });
      tx.query.inventoryBalances.findMany.mockResolvedValue([]);

      await updateFails(updateBody(), {
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E231,
      });

      expect(tx.delete).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
      expect(updatesOf(tx, inventoryRequisitions)).toEqual([
        { status: InventoryRequisitionStatus.DRAFT },
      ]);
    });

    it('validates the new lines with the checks of create', async () => {
      givenExisting();
      tx.query.items.findMany.mockResolvedValue([
        { id: steelId, type: 'INDIRECT', unitId: steelUnitId },
      ]);

      await updateFails(updateBody(), {
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E229,
      });
      expect(tx.delete).not.toHaveBeenCalled();
    });

    it('rejects duplicate items with 409 E228', async () => {
      givenExisting();

      await updateFails(
        updateBody({
          items: [
            { itemId: steelId, quantity: 1 },
            { itemId: steelId, quantity: 1 },
          ],
        }),
        { status: HttpStatus.CONFLICT, errorCode: ErrorCode.E228 },
      );
    });

    it('keeps the stored job when the body sends neither type nor job', async () => {
      givenExisting({
        type: InventoryRequisitionType.PRODUCTION,
        productionJobId: jobId,
      });

      await service.updateInventoryRequisition(requisitionId, updateBody());

      expect(updatesOf(tx, inventoryRequisitions)).toEqual([
        { productionJobId: jobId },
      ]);
      expect(issuedQuantities).toHaveBeenCalledWith(tx, {
        productionJobId: jobId,
        itemIds: [steelId],
      });
    });

    it('takes the job from the body over the stored one', async () => {
      givenExisting({
        type: InventoryRequisitionType.PRODUCTION,
        productionJobId: jobId,
      });

      await service.updateInventoryRequisition(
        requisitionId,
        updateBody({ productionJobId: 'other-job-id' }),
      );

      expect(updatesOf(tx, inventoryRequisitions)).toEqual([
        { productionJobId: 'other-job-id' },
      ]);
    });

    it('clears the job when the type changes to OTHER and skips the BOM checks', async () => {
      givenExisting({
        type: InventoryRequisitionType.PRODUCTION,
        productionJobId: jobId,
      });

      await service.updateInventoryRequisition(
        requisitionId,
        updateBody({ type: InventoryRequisitionType.OTHER }),
      );

      expect(updatesOf(tx, inventoryRequisitions)).toEqual([
        {
          type: InventoryRequisitionType.OTHER,
          productionJobId: null,
          productionJobOperationId: null,
        },
      ]);
      expect(tx.query.productionJobIssues.findMany).not.toHaveBeenCalled();
      expect(issuedQuantities).not.toHaveBeenCalled();
    });

    it('rejects switching to PRODUCTION without any job with 400 E233 and writes no line', async () => {
      givenExisting();

      await updateFails(
        updateBody({ type: InventoryRequisitionType.PRODUCTION }),
        { status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E233 },
      );
      expect(tx.delete).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('checks the quantity against the remaining BOM of the job', async () => {
      givenExisting({
        type: InventoryRequisitionType.PRODUCTION,
        productionJobId: jobId,
      });
      tx.query.productionJobIssues.findMany.mockResolvedValue([
        { itemId: steelId, requiredQty: 5 },
      ]);
      issuedQuantities.mockResolvedValue(new Map([[steelId, 3]]));

      await updateFails(
        updateBody({ items: [{ itemId: steelId, quantity: 3 }] }),
        {
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E232,
        },
      );
    });
  });

  describe('deleteInventoryRequisition', () => {
    const givenStatus = (status: InventoryRequisitionStatus | undefined) =>
      (mockDb.select = chainableMock(status ? [{ status }] : []));

    it('rejects an unknown requisition with 404 E223', async () => {
      givenStatus(undefined);

      expect(
        await errorOf(service.deleteInventoryRequisition(requisitionId)),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E223 });
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it.each([
      InventoryRequisitionStatus.PENDING_APPROVAL,
      InventoryRequisitionStatus.APPROVED,
      InventoryRequisitionStatus.REJECTED,
      InventoryRequisitionStatus.ISSUED,
      InventoryRequisitionStatus.CANCELLED,
    ])('rejects deleting a %s requisition with 409 E224', async (status) => {
      givenStatus(status);

      expect(
        await errorOf(service.deleteInventoryRequisition(requisitionId)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E224 });
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it('rejects with 409 E224 when the requisition was sent for approval before the delete ran', async () => {
      givenStatus(InventoryRequisitionStatus.DRAFT);
      mockDb.delete = chainableMock([]);

      expect(
        await errorOf(service.deleteInventoryRequisition(requisitionId)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E224 });
    });

    it('deletes a DRAFT requisition', async () => {
      givenStatus(InventoryRequisitionStatus.DRAFT);

      await service.deleteInventoryRequisition(requisitionId);

      expect(mockDb.delete).toHaveBeenCalledTimes(1);
      expect(mockDb.delete).toHaveBeenCalledWith(inventoryRequisitions);
    });
  });

  describe('sendInventoryRequisition', () => {
    const givenStatus = (status: InventoryRequisitionStatus | undefined) =>
      mockDb.query.inventoryRequisitions.findFirst.mockResolvedValue(
        status ? { status } : undefined,
      );

    it('rejects an unknown requisition with 404 E223', async () => {
      givenStatus(undefined);

      expect(
        await errorOf(service.sendInventoryRequisition(requisitionId, userId)),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E223 });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it.each([
      InventoryRequisitionStatus.PENDING_APPROVAL,
      InventoryRequisitionStatus.APPROVED,
      InventoryRequisitionStatus.ISSUED,
      InventoryRequisitionStatus.CANCELLED,
    ])('rejects sending a %s requisition with 409 E224', async (status) => {
      givenStatus(status);

      expect(
        await errorOf(service.sendInventoryRequisition(requisitionId, userId)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E224 });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it.each([
      InventoryRequisitionStatus.DRAFT,
      InventoryRequisitionStatus.REJECTED,
    ])(
      'moves a %s requisition to PENDING_APPROVAL with the sender',
      async (status) => {
        givenStatus(status);

        await service.sendInventoryRequisition(requisitionId, userId);

        expect(updatesOf(mockDb, inventoryRequisitions)).toEqual([
          {
            status: InventoryRequisitionStatus.PENDING_APPROVAL,
            sentBy: userId,
            sentAt: expect.any(Date) as Date,
          },
        ]);
      },
    );

    it('rejects with 409 E224 when the requisition was cancelled before the update ran', async () => {
      givenStatus(InventoryRequisitionStatus.DRAFT);
      mockDb.update = vi.fn(() => ({
        set: vi.fn(() => chainable([]) as unknown),
      }));

      expect(
        await errorOf(service.sendInventoryRequisition(requisitionId, userId)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E224 });
    });

    it('sends without reading the lines, so a REJECTED requisition can be resent as is', async () => {
      givenStatus(InventoryRequisitionStatus.REJECTED);

      await service.sendInventoryRequisition(requisitionId, userId);

      expect(mockDb.query.items.findMany).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });
  });
});
