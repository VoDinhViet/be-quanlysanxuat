import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { DRIZZLE } from '../../database/database.module.js';
import {
  productionOrderItems,
  ProductionOrderLogAction,
  productionOrderLogs,
  productionOrders,
} from '../../database/schemas/index.js';
import { chainableMock } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { ProductionJobsService } from '../production-jobs/production-jobs.service.js';
import { ProductionOrdersService } from './production-orders.service.js';

// `ProductionJobsService` kéo theo `PdfRendererService` và puppeteer (chỉ có bản ESM).
vi.mock('../production-jobs/production-jobs.service.js', () => ({
  ProductionJobsService: class {},
}));
vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));

const orderId = 'order-id';
const userId = 'creator-user-id';
const productionOrderId = 'new-production-order-id';

const orderLine = (id: string, itemId: string, quantity: number) => ({
  id,
  itemId,
  quantity,
});

const planItem = (overrides: Record<string, unknown> = {}) => ({
  orderItemId: 'order-item-1',
  itemId: 'item-1',
  quantity: 4,
  orderQty: 10,
  onHandQty: 6,
  availableQty: 6,
  fromStockQty: 6,
  ...overrides,
});

describe('ProductionOrdersService initial plan and seeding', () => {
  let service: ProductionOrdersService;
  let mockDb: { select: Mock };
  let inventoryService: { getStockLevels: Mock };

  beforeEach(async () => {
    vi.clearAllMocks();
    mockDb = { select: chainableMock([]) };
    inventoryService = {
      getStockLevels: vi.fn().mockResolvedValue(new Map()),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductionOrdersService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: InventoryService, useValue: inventoryService },
        { provide: ProductionJobsService, useValue: {} },
        { provide: FilesService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(ProductionOrdersService);
  });

  describe('getInitialPlanItems', () => {
    const stockOf = (onHand: number, reserved: number) => ({
      onHand,
      reserved,
    });

    it('returns an empty plan without reading stock when the order has no NORMAL line', async () => {
      mockDb.select = chainableMock([]);

      const plan = await service.getInitialPlanItems(orderId);

      expect(plan).toEqual([]);
      expect(inventoryService.getStockLevels).not.toHaveBeenCalled();
    });

    it('reads stock once for the distinct items and excludes the order itself', async () => {
      mockDb.select = chainableMock([
        orderLine('line-1', 'item-1', 5),
        orderLine('line-2', 'item-2', 5),
        orderLine('line-3', 'item-1', 5),
      ]);

      await service.getInitialPlanItems(orderId);

      expect(inventoryService.getStockLevels).toHaveBeenCalledTimes(1);
      expect(inventoryService.getStockLevels).toHaveBeenCalledWith(
        ['item-1', 'item-2'],
        orderId,
      );
    });

    it('proposes nothing to produce when available stock covers the order quantity', async () => {
      mockDb.select = chainableMock([orderLine('line-1', 'item-1', 10)]);
      inventoryService.getStockLevels.mockResolvedValue(
        new Map([['item-1', stockOf(30, 5)]]),
      );

      const plan = await service.getInitialPlanItems(orderId);

      expect(plan).toEqual([
        {
          orderItemId: 'line-1',
          itemId: 'item-1',
          quantity: 0,
          orderQty: 10,
          onHandQty: 30,
          availableQty: 25,
          fromStockQty: 10,
        },
      ]);
    });

    it('proposes only the shortfall when available stock is partial', async () => {
      mockDb.select = chainableMock([orderLine('line-1', 'item-1', 10)]);
      inventoryService.getStockLevels.mockResolvedValue(
        new Map([['item-1', stockOf(6, 1)]]),
      );

      const [planLine] = await service.getInitialPlanItems(orderId);

      expect(planLine).toMatchObject({
        quantity: 5,
        availableQty: 5,
        fromStockQty: 5,
      });
    });

    it('proposes the whole order quantity when nothing is available', async () => {
      mockDb.select = chainableMock([orderLine('line-1', 'item-1', 10)]);
      inventoryService.getStockLevels.mockResolvedValue(
        new Map([['item-1', stockOf(4, 4)]]),
      );

      const [planLine] = await service.getInitialPlanItems(orderId);

      expect(planLine).toMatchObject({
        quantity: 10,
        availableQty: 0,
        fromStockQty: 0,
      });
    });

    it('proposes the whole order quantity when stock is already oversold', async () => {
      mockDb.select = chainableMock([orderLine('line-1', 'item-1', 10)]);
      inventoryService.getStockLevels.mockResolvedValue(
        new Map([['item-1', stockOf(2, 7)]]),
      );

      const [planLine] = await service.getInitialPlanItems(orderId);

      expect(planLine).toMatchObject({
        quantity: 10,
        onHandQty: 2,
        availableQty: -5,
        fromStockQty: 0,
      });
    });

    it('treats an item without any stock document as zero stock', async () => {
      mockDb.select = chainableMock([orderLine('line-1', 'item-9', 7)]);

      const [planLine] = await service.getInitialPlanItems(orderId);

      expect(planLine).toEqual({
        orderItemId: 'line-1',
        itemId: 'item-9',
        quantity: 7,
        orderQty: 7,
        onHandQty: 0,
        availableQty: 0,
        fromStockQty: 0,
      });
    });

    it('keeps one plan line per order line in the original order', async () => {
      mockDb.select = chainableMock([
        orderLine('line-1', 'item-1', 3),
        orderLine('line-2', 'item-2', 8),
      ]);
      inventoryService.getStockLevels.mockResolvedValue(
        new Map([
          ['item-1', stockOf(10, 0)],
          ['item-2', stockOf(0, 0)],
        ]),
      );

      const plan = await service.getInitialPlanItems(orderId);

      expect(plan.map((planLine) => planLine.orderItemId)).toEqual([
        'line-1',
        'line-2',
      ]);
      expect(plan.map((planLine) => planLine.quantity)).toEqual([0, 8]);
    });
  });

  describe('seedPlan', () => {
    let calls: string[];
    let insertedValues: { table: unknown; values: unknown }[];
    let tx: {
      select: Mock;
      delete: Mock;
      insert: Mock;
    };

    beforeEach(() => {
      calls = [];
      insertedValues = [];
      (generateDocumentCode as Mock).mockResolvedValue('LSX0007');
      tx = {
        select: chainableMock([]),
        delete: vi.fn((table: unknown) => ({
          where: () => {
            calls.push(table === productionOrders ? 'delete lsx' : 'delete ?');
            return Promise.resolve();
          },
        })),
        insert: vi.fn((table: unknown) => ({
          values: (values: unknown) => {
            insertedValues.push({ table, values });
            calls.push(
              `insert ${table === productionOrders ? 'lsx' : table === productionOrderItems ? 'lines' : 'log'}`,
            );
            return Object.assign(Promise.resolve(), {
              returning: () => Promise.resolve([{ id: productionOrderId }]),
            });
          },
        })),
      };
    });

    const valuesInsertedInto = (table: unknown) =>
      insertedValues.find((inserted) => inserted.table === table)?.values;

    it('creates a PENDING header with a fresh code, then lines, then the CREATED log', async () => {
      const lines = [
        planItem(),
        planItem({ orderItemId: 'order-item-2', itemId: 'item-2' }),
      ];

      await service.seedPlan(tx as never, orderId, lines, userId);

      expect(generateDocumentCode).toHaveBeenCalledWith(
        tx,
        DocumentType.PRODUCTION_ORDER,
      );
      expect(valuesInsertedInto(productionOrders)).toEqual({
        orderId,
        code: 'LSX0007',
        createdBy: userId,
      });
      expect(valuesInsertedInto(productionOrderItems)).toEqual([
        {
          productionOrderId,
          orderItemId: 'order-item-1',
          itemId: 'item-1',
          quantity: 4,
          orderQty: 10,
          onHandQty: 6,
          availableQty: 6,
          fromStockQty: 6,
        },
        {
          productionOrderId,
          orderItemId: 'order-item-2',
          itemId: 'item-2',
          quantity: 4,
          orderQty: 10,
          onHandQty: 6,
          availableQty: 6,
          fromStockQty: 6,
        },
      ]);
      expect(valuesInsertedInto(productionOrderLogs)).toEqual({
        productionOrderId,
        action: ProductionOrderLogAction.CREATED,
        content: 'Tạo LSX (2 dòng quyết định sản xuất)',
        performedBy: userId,
      });
      expect(calls).toEqual([
        'delete lsx',
        'insert lsx',
        'insert lines',
        'insert log',
      ]);
    });

    it('replaces the old plan of the order before inserting the new one', async () => {
      await service.seedPlan(
        tx as never,
        orderId,
        [planItem()] as never,
        userId,
      );

      expect(tx.delete).toHaveBeenCalledWith(productionOrders);
      expect(calls.indexOf('delete lsx')).toBeLessThan(
        calls.indexOf('insert lsx'),
      );
    });

    it('keeps the code of the previous LSX when the order is approved again', async () => {
      tx.select.mockImplementationOnce(chainableMock([{ code: 'LSX0003' }]));

      await service.seedPlan(
        tx as never,
        orderId,
        [planItem()] as never,
        userId,
      );

      expect(generateDocumentCode).not.toHaveBeenCalled();
      expect(valuesInsertedInto(productionOrders)).toMatchObject({
        code: 'LSX0003',
      });
    });

    it('issues a new code when the previous LSX had none', async () => {
      tx.select.mockImplementationOnce(chainableMock([{ code: null }]));

      await service.seedPlan(
        tx as never,
        orderId,
        [planItem()] as never,
        userId,
      );

      expect(generateDocumentCode).toHaveBeenCalledTimes(1);
      expect(valuesInsertedInto(productionOrders)).toMatchObject({
        code: 'LSX0007',
      });
    });

    it('writes the header and the log but no lines when the plan is empty', async () => {
      await service.seedPlan(tx as never, orderId, [], userId);

      expect(valuesInsertedInto(productionOrderItems)).toBeUndefined();
      expect(valuesInsertedInto(productionOrderLogs)).toMatchObject({
        content: 'Tạo LSX (0 dòng quyết định sản xuất)',
      });
    });
  });
});
