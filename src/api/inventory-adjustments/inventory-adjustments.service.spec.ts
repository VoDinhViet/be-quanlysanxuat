import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { generateDocumentCode } from '../../common/utils/document-sequence.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  InventoryAdjustmentReason,
  InventoryAdjustmentType,
  InventoryDocumentStatus,
  ItemType,
  inventoryAdjustmentItems,
  inventoryAdjustments,
  StockQualityStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import { InventoryAdjustmentsService } from './inventory-adjustments.service.js';
import { OrderBy } from '../../constants/app.constant.js';

vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));

const adjustmentId = 'adjustment-id';
const userId = 'user-id';
const steelId = 'item-steel';
const boltId = 'item-bolt';
const steelUnitId = 'unit-kg';
const boltUnitId = 'unit-piece';
const otherUnitId = 'unit-ton';

const baseUnits = [
  { id: steelId, unitId: steelUnitId, type: ItemType.FG },
  { id: boltId, unitId: boltUnitId, type: ItemType.SUPPLY },
];

const createReq = (overrides: Record<string, unknown> = {}) =>
  ({
    adjustmentType: InventoryAdjustmentType.INCREASE,
    reason: InventoryAdjustmentReason.STOCKTAKE,
    adjustmentDate: new Date('2026-11-20T00:00:00Z'),
    note: 'Kiểm kê cuối tháng',
    items: [
      { itemId: steelId, quantity: 5 },
      { itemId: boltId, unitId: otherUnitId, quantity: 7, note: 'lẻ' },
    ],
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

describe('InventoryAdjustmentsService CRUD', () => {
  let service: InventoryAdjustmentsService;
  let findAdjustment: Mock;
  let findAdjustments: Mock;
  let findItems: Mock;
  let selectTotal: Mock;
  let deleteFromDb: Mock;
  let mockDb: {
    query: Record<string, Record<string, Mock>>;
    select: Mock;
    delete: Mock;
    transaction: Mock;
  };
  let insertAdjustmentValues: Mock;
  let insertItemValues: Mock;
  let setValues: Mock;
  let tx: {
    select: Mock;
    insert: Mock;
    update: Mock;
    delete: Mock;
  };

  beforeEach(async () => {
    findAdjustment = vi.fn();
    findAdjustments = vi.fn().mockResolvedValue([]);
    findItems = vi.fn().mockResolvedValue(baseUnits);
    selectTotal = chainableMock([{ total: 0 }]);
    deleteFromDb = chainableMock([{ id: adjustmentId }]);
    insertAdjustmentValues = chainableMock([
      { id: adjustmentId, code: 'PDC-2026-0001' },
    ]);
    insertItemValues = chainableMock(undefined);
    setValues = chainableMock(undefined);
    tx = {
      select: chainableMock([
        { id: adjustmentId, status: InventoryDocumentStatus.DRAFT },
      ]),
      insert: vi.fn((table: unknown) => ({
        values:
          table === inventoryAdjustments
            ? insertAdjustmentValues
            : insertItemValues,
      })),
      update: vi.fn(() => ({ set: setValues })),
      delete: chainableMock(undefined),
    };
    mockDb = {
      query: {
        inventoryAdjustments: {
          findFirst: findAdjustment,
          findMany: findAdjustments,
        },
        items: { findMany: findItems },
      },
      select: selectTotal,
      delete: deleteFromDb,
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    (generateDocumentCode as Mock).mockReset();
    (generateDocumentCode as Mock).mockResolvedValue('PDC-2026-0001');

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryAdjustmentsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: InventoryPostingService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(InventoryAdjustmentsService);
  });

  describe('getInventoryAdjustments', () => {
    it('passes the page window to the query and reports the counted total', async () => {
      selectTotal.mockReturnValue(chainable([{ total: 23 }]));
      findAdjustments.mockResolvedValue([
        {
          id: adjustmentId,
          code: 'PDC-2026-0001',
          adjustmentType: InventoryAdjustmentType.INCREASE,
          reason: InventoryAdjustmentReason.STOCKTAKE,
          status: InventoryDocumentStatus.DRAFT,
          adjustmentDate: new Date('2026-11-30'),
          note: null,
          items: [],
          creatorBy: null,
          createdAt: new Date('2026-11-30'),
        },
      ]);

      const page = await service.getInventoryAdjustments({
        limit: 10,
        page: 2,
        order: OrderBy.ASC,
      });

      const [options] = findAdjustments.mock.calls[0] as [
        { limit: number; offset: number },
      ];
      expect(options).toMatchObject({ limit: 10, offset: 10 });
      expect(page.data).toHaveLength(1);
      expect(page.data[0]).toMatchObject({ code: 'PDC-2026-0001' });
      expect(page.pagination).toMatchObject({
        totalRecords: 23,
        totalPages: 3,
        currentPage: 2,
        previousPage: 1,
        nextPage: 3,
      });
    });
  });

  describe('getInventoryAdjustment', () => {
    it('rejects an unknown adjustment with 404 E096', async () => {
      findAdjustment.mockResolvedValue(undefined);

      expect(await errorOf(service.getInventoryAdjustment('x'))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E096,
      });
    });

    it('returns the adjustment with its lines', async () => {
      findAdjustment.mockResolvedValue({
        id: adjustmentId,
        code: 'PDC-2026-0001',
        adjustmentType: InventoryAdjustmentType.INCREASE,
        reason: InventoryAdjustmentReason.STOCKTAKE,
        status: InventoryDocumentStatus.DRAFT,
        adjustmentDate: new Date('2026-11-30'),
        note: null,
        items: [],
        posterBy: null,
        postedAt: null,
        creatorBy: null,
        createdAt: new Date('2026-11-30'),
        updatedAt: new Date('2026-11-30'),
      });

      expect(await service.getInventoryAdjustment(adjustmentId)).toMatchObject({
        id: adjustmentId,
        code: 'PDC-2026-0001',
      });
    });
  });

  describe('createInventoryAdjustment', () => {
    it('rejects the same item twice with 409 E261 before touching the database', async () => {
      const req = createReq({
        items: [
          { itemId: steelId, quantity: 1 },
          { itemId: steelId, quantity: 2 },
        ],
      });

      expect(
        await errorOf(service.createInventoryAdjustment(req, userId)),
      ).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E261,
      });
      expect(findItems).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a missing or deleted item with 404 E100 and writes nothing', async () => {
      findItems.mockResolvedValue([{ id: steelId, unitId: steelUnitId }]);

      expect(
        await errorOf(service.createInventoryAdjustment(createReq(), userId)),
      ).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E100,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('saves a DRAFT header with a generated code and the creator, without posting stock', async () => {
      await service.createInventoryAdjustment(createReq(), userId);

      expect(insertAdjustmentValues).toHaveBeenCalledTimes(1);
      const [header] = insertAdjustmentValues.mock.calls[0] as [
        Record<string, unknown>,
      ];
      expect(header).toMatchObject({
        adjustmentType: InventoryAdjustmentType.INCREASE,
        reason: InventoryAdjustmentReason.STOCKTAKE,
        note: 'Kiểm kê cuối tháng',
        code: 'PDC-2026-0001',
        createdBy: userId,
      });
      expect(header).not.toHaveProperty('items');
      expect(header).not.toHaveProperty('status');
    });

    it('defaults a line without unitId to the item base unit and keeps a given unitId', async () => {
      await service.createInventoryAdjustment(createReq(), userId);

      expect(tx.insert).toHaveBeenCalledWith(inventoryAdjustmentItems);
      expect(insertItemValues.mock.calls[0]).toEqual([
        [
          {
            itemId: steelId,
            quantity: 5,
            adjustmentId,
            unitId: steelUnitId,
          },
          {
            itemId: boltId,
            unitId: otherUnitId,
            quantity: 7,
            note: 'lẻ',
            adjustmentId,
          },
        ],
      ]);
    });

    it('numbers the document by the year of the document date in Vietnam time', async () => {
      // 20:00 UTC ngày 31/12 đã là 01/01 năm sau theo giờ Việt Nam.
      await service.createInventoryAdjustment(
        createReq({ adjustmentDate: new Date('2026-12-31T20:00:00Z') }),
        userId,
      );

      expect((generateDocumentCode as Mock).mock.calls[0]).toEqual([
        tx,
        'INVENTORY_ADJUSTMENT',
        2027,
      ]);
    });
  });

  describe('updateInventoryAdjustment', () => {
    const draft = { id: adjustmentId, status: InventoryDocumentStatus.DRAFT };
    const updateReq = {
      note: 'Sửa ghi chú',
      items: [
        { itemId: steelId, quantity: 9, qualityStatus: StockQualityStatus.OK },
      ],
    } as never;

    it('rejects an unknown adjustment with 404 E096 before validating items', async () => {
      findAdjustment.mockResolvedValue(undefined);

      expect(
        await errorOf(
          service.updateInventoryAdjustment(adjustmentId, updateReq),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E096 });
      expect(findItems).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it.each([
      InventoryDocumentStatus.POSTED,
      InventoryDocumentStatus.CANCELLED,
    ])('rejects editing a %s adjustment with 409 E098', async (status) => {
      findAdjustment.mockResolvedValue({ ...draft, status });

      expect(
        await errorOf(
          service.updateInventoryAdjustment(adjustmentId, updateReq),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E098 });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('accepts the same item once per quality status', async () => {
      findAdjustment.mockResolvedValue(draft);
      findItems.mockResolvedValue([baseUnits[0]]);

      await service.updateInventoryAdjustment(adjustmentId, {
        items: [
          {
            itemId: steelId,
            quantity: 1,
            qualityStatus: StockQualityStatus.OK,
          },
          {
            itemId: steelId,
            quantity: 1,
            qualityStatus: StockQualityStatus.NG,
          },
        ],
      });

      expect(mockDb.transaction).toHaveBeenCalled();
    });

    it('rejects the NG compartment of a supply with 400 E383', async () => {
      findAdjustment.mockResolvedValue(draft);
      findItems.mockResolvedValue([baseUnits[1]]);

      expect(
        await errorOf(
          service.updateInventoryAdjustment(adjustmentId, {
            items: [
              {
                itemId: boltId,
                quantity: 1,
                qualityStatus: StockQualityStatus.NG,
              },
            ],
          }),
        ),
      ).toEqual({ status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E383 });
    });

    it('rejects a duplicated item with 409 E261 and a missing item with 404 E100', async () => {
      findAdjustment.mockResolvedValue(draft);

      expect(
        await errorOf(
          service.updateInventoryAdjustment(adjustmentId, {
            items: [
              {
                itemId: steelId,
                quantity: 1,
                qualityStatus: StockQualityStatus.OK,
              },
              {
                itemId: steelId,
                quantity: 1,
                qualityStatus: StockQualityStatus.OK,
              },
            ],
          }),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E261 });

      findItems.mockResolvedValue([]);
      expect(
        await errorOf(
          service.updateInventoryAdjustment(adjustmentId, updateReq),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E100 });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('updates the header without the lines, then replaces all lines in one transaction', async () => {
      findAdjustment.mockResolvedValue(draft);
      findItems.mockResolvedValue([baseUnits[0]]);

      await service.updateInventoryAdjustment(adjustmentId, updateReq);

      expect(tx.update).toHaveBeenCalledWith(inventoryAdjustments);
      expect(setValues.mock.calls[0]).toEqual([{ note: 'Sửa ghi chú' }]);
      expect(tx.delete).toHaveBeenCalledWith(inventoryAdjustmentItems);
      expect(insertItemValues.mock.calls[0]).toEqual([
        [
          {
            itemId: steelId,
            quantity: 9,
            qualityStatus: StockQualityStatus.OK,
            adjustmentId,
            unitId: steelUnitId,
          },
        ],
      ]);
      // Xoá dòng cũ phải chạy trước khi chèn dòng mới.
      expect(tx.delete.mock.invocationCallOrder[0]).toBeLessThan(
        tx.insert.mock.invocationCallOrder[0],
      );
    });

    it('rejects with 409 E098 and writes nothing when the adjustment was posted after the check', async () => {
      findAdjustment.mockResolvedValue(draft);
      findItems.mockResolvedValue([baseUnits[0]]);
      tx.select.mockReturnValue(
        chainable([
          { id: adjustmentId, status: InventoryDocumentStatus.POSTED },
        ]),
      );

      expect(
        await errorOf(
          service.updateInventoryAdjustment(adjustmentId, updateReq),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E098 });
      expect(tx.update).not.toHaveBeenCalled();
      expect(tx.delete).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('replaces the lines without touching the header when the body only has items', async () => {
      findAdjustment.mockResolvedValue(draft);
      findItems.mockResolvedValue([baseUnits[0]]);

      await service.updateInventoryAdjustment(adjustmentId, {
        items: [
          {
            itemId: steelId,
            quantity: 9,
            qualityStatus: StockQualityStatus.OK,
          },
        ],
      });

      expect(tx.update).not.toHaveBeenCalled();
      expect(tx.delete).toHaveBeenCalledWith(inventoryAdjustmentItems);
      expect(insertItemValues.mock.calls[0]).toEqual([
        [
          {
            itemId: steelId,
            quantity: 9,
            qualityStatus: StockQualityStatus.OK,
            adjustmentId,
            unitId: steelUnitId,
          },
        ],
      ]);
    });
  });

  describe('deleteInventoryAdjustment', () => {
    it('rejects an unknown adjustment with 404 E096 and deletes nothing', async () => {
      findAdjustment.mockResolvedValue(undefined);

      expect(
        await errorOf(service.deleteInventoryAdjustment(adjustmentId)),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E096 });
      expect(deleteFromDb).not.toHaveBeenCalled();
    });

    it.each([
      InventoryDocumentStatus.POSTED,
      InventoryDocumentStatus.CANCELLED,
    ])('rejects deleting a %s adjustment with 409 E098', async (status) => {
      findAdjustment.mockResolvedValue({ id: adjustmentId, status });

      expect(
        await errorOf(service.deleteInventoryAdjustment(adjustmentId)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E098 });
      expect(deleteFromDb).not.toHaveBeenCalled();
    });

    it('rejects with 409 E098 when the adjustment was posted before the delete ran', async () => {
      findAdjustment.mockResolvedValue({
        id: adjustmentId,
        status: InventoryDocumentStatus.DRAFT,
      });
      deleteFromDb.mockReturnValue(chainable([]));

      expect(
        await errorOf(service.deleteInventoryAdjustment(adjustmentId)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E098 });
    });

    it('deletes a DRAFT adjustment from the adjustments table only', async () => {
      findAdjustment.mockResolvedValue({
        id: adjustmentId,
        status: InventoryDocumentStatus.DRAFT,
      });

      await service.deleteInventoryAdjustment(adjustmentId);

      expect(deleteFromDb).toHaveBeenCalledWith(inventoryAdjustments);
    });
  });
});
