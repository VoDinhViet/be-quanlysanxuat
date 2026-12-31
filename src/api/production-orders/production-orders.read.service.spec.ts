import { HttpStatus, StreamableFile } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { OrderBy } from '../../constants/app.constant.js';
import { EXPORT_ROW_LIMIT, XLSX_MIME } from '../../common/utils/excel.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  ProductionOrderLogAction,
  ProductionOrderSourceType,
  ProductionOrderStatus,
  PartnerStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import {
  chainableMock,
  QueryMockArgs,
} from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { ProductionJobsService } from '../production-jobs/production-jobs.service.js';
import { ProductionOrdersService } from './production-orders.service.js';

vi.mock('../production-jobs/production-jobs.service.js', () => ({
  ProductionJobsService: class {},
}));

const productionOrderId = 'production-order-id';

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
  id: 'order-id',
  code: 'SO-1',
  partner: storedPartner,
  orderDate: new Date('2026-11-30'),
  dueDate: null,
  buyerPoNo: null,
  note: null,
};

const detailDefaults = {
  ncrId: null,
  approvedAt: null,
  signedFile: null,
  allowedNgPercent: null,
  jobs: [],
  allowedNgQuantity: null,
};

describe('ProductionOrdersService read flows', () => {
  let service: ProductionOrdersService;
  let inventoryService: { getStockLevels: Mock };
  let mockDb: {
    select: Mock;
    query: {
      productionOrders: { findFirst: Mock };
      productionOrderLogs: { findMany: Mock };
    };
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    mockDb = {
      select: chainableMock([]),
      query: {
        productionOrders: { findFirst: vi.fn() },
        productionOrderLogs: { findMany: vi.fn() },
      },
    };

    inventoryService = {
      getStockLevels: vi.fn().mockResolvedValue(new Map()),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductionOrdersService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: InventoryService, useValue: inventoryService },
        { provide: ProductionJobsService, useValue: {} },
        { provide: FilesService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(ProductionOrdersService);
  });

  describe('getProductionOrders', () => {
    it('merges the order and its partner into one response row and reports the page', async () => {
      mockDb.select
        .mockImplementationOnce(
          chainableMock([
            {
              id: productionOrderId,
              code: 'LSX0005',
              productionOrderNote: 'Gấp',
              status: ProductionOrderStatus.APPROVED,
              sourceType: ProductionOrderSourceType.NCR,
              ncrCode: 'NCR-1',
              order: {
                id: 'order-id',
                code: 'SO-1',
                orderDate: new Date('2026-11-30'),
                dueDate: null,
                buyerPoNo: null,
                note: null,
              },
              partner: storedPartner,
            },
          ]),
        )
        .mockImplementationOnce(chainableMock([{ total: 41 }]));

      const page = await service.getProductionOrders({
        limit: 20,
        page: 2,
        order: OrderBy.ASC,
      });

      expect(page.data).toHaveLength(1);
      expect(page.data[0]).toMatchObject({
        id: productionOrderId,
        code: 'LSX0005',
        status: ProductionOrderStatus.APPROVED,
        sourceType: ProductionOrderSourceType.NCR,
        ncrCode: 'NCR-1',
        productionOrderNote: 'Gấp',
        order: { id: 'order-id', code: 'SO-1', partner: { name: 'Khách A' } },
      });
      expect(page.pagination).toMatchObject({
        limit: 20,
        currentPage: 2,
        totalRecords: 41,
        totalPages: 3,
        nextPage: 3,
        previousPage: 1,
      });
    });

    it('returns an empty page when nothing matches', async () => {
      mockDb.select
        .mockImplementationOnce(chainableMock([]))
        .mockImplementationOnce(chainableMock([{ total: 0 }]));

      const page = await service.getProductionOrders({
        limit: 20,
        page: 1,
        order: OrderBy.ASC,
      });

      expect(page.data).toEqual([]);
      expect(page.pagination.totalRecords).toBe(0);
    });
  });

  describe('getProductionOrdersById', () => {
    it('rejects an unknown LSX with 404 E081', async () => {
      mockDb.query.productionOrders.findFirst.mockResolvedValue(undefined);

      await expect(
        errorOf(service.getProductionOrdersById(productionOrderId)),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E081,
      });
    });

    it('exposes the LSX note as productionOrderNote and the NCR code of a secondary LSX', async () => {
      mockDb.query.productionOrders.findFirst.mockResolvedValue({
        id: productionOrderId,
        code: 'LSX0005',
        status: ProductionOrderStatus.PENDING,
        sourceType: ProductionOrderSourceType.NCR,
        ...detailDefaults,
        ncrId: 'ncr-id',
        ncr: { code: 'NCR-9' },
        note: 'Ghi chú LSX',
        order: { ...storedOrder, note: 'Ghi chú đơn' },
        items: [],
      });

      const detail = await service.getProductionOrdersById(productionOrderId);

      expect(detail).toMatchObject({
        id: productionOrderId,
        ncrCode: 'NCR-9',
        ncrId: 'ncr-id',
        productionOrderNote: 'Ghi chú LSX',
        order: { note: 'Ghi chú đơn' },
        signedFile: null,
      });
    });

    it('returns a null NCR code for a normal LSX', async () => {
      mockDb.query.productionOrders.findFirst.mockResolvedValue({
        id: productionOrderId,
        code: null,
        status: ProductionOrderStatus.PENDING,
        sourceType: ProductionOrderSourceType.ORDER,
        ...detailDefaults,
        ncr: null,
        note: null,
        order: storedOrder,
        items: [],
      });

      const detail = await service.getProductionOrdersById(productionOrderId);

      expect(detail.ncrCode).toBeNull();
      expect(detail.code).toBeNull();
    });

    it('copies the live revision of each product onto its plan line', async () => {
      mockDb.query.productionOrders.findFirst.mockResolvedValue({
        id: productionOrderId,
        code: 'LSX0005',
        status: ProductionOrderStatus.APPROVED,
        sourceType: ProductionOrderSourceType.ORDER,
        ...detailDefaults,
        ncr: null,
        note: null,
        order: storedOrder,
        items: [
          {
            orderItemId: 'order-item-1',
            quantity: 4,
            orderQty: 10,
            onHandQty: 0,
            availableQty: 0,
            fromStockQty: 6,
            ngPercent: 0,
            ngQuantity: null,
            item: {
              id: 'item-1',
              code: 'TP-1',
              revision: 'B',
              name: 'Thành phẩm 1',
              unit: { id: 'unit-id', code: 'CAI', name: 'Cái' },
              imageFile: null,
            },
          },
        ],
      });

      const detail = await service.getProductionOrdersById(productionOrderId);

      expect(detail.items[0]).toMatchObject({
        quantity: 4,
        orderQty: 10,
        revision: 'B',
      });
    });
  });

  describe('stock shown on the plan of getProductionOrdersById', () => {
    const planLine = (
      itemId: string,
      overrides: Record<string, unknown> = {},
    ) => ({
      orderItemId: `line-${itemId}`,
      itemId,
      quantity: 5,
      orderQty: 5,
      onHandQty: 0,
      availableQty: 0,
      fromStockQty: 0,
      ngPercent: 0,
      ngQuantity: null,
      item: {
        id: itemId,
        code: itemId,
        revision: 'R01',
        name: itemId,
        unit: { id: 'unit-id', code: 'CAI', name: 'Cái' },
        imageFile: null,
      },
      ...overrides,
    });
    const storePlan = (
      status: ProductionOrderStatus,
      items: ReturnType<typeof planLine>[],
    ) =>
      mockDb.query.productionOrders.findFirst.mockResolvedValue({
        id: productionOrderId,
        code: 'LSX0209',
        orderId: 'order-id',
        status,
        sourceType: ProductionOrderSourceType.ORDER,
        ...detailDefaults,
        ncr: null,
        note: null,
        order: storedOrder,
        items,
      });

    it('shows stock received after the order was approved while the LSX is PENDING', async () => {
      storePlan(ProductionOrderStatus.PENDING, [planLine('item-1')]);
      inventoryService.getStockLevels.mockResolvedValue(
        new Map([['item-1', { onHand: 10, available: 10 }]]),
      );

      const detail = await service.getProductionOrdersById(productionOrderId);

      expect(detail.items[0]).toMatchObject({
        onHandQty: 10,
        availableQty: 10,
      });
    });

    it('leaves the demand of its own order out of the available stock', async () => {
      storePlan(ProductionOrderStatus.PENDING, [
        planLine('item-1'),
        planLine('item-2'),
      ]);

      await service.getProductionOrdersById(productionOrderId);

      expect(inventoryService.getStockLevels).toHaveBeenCalledTimes(1);
      expect(inventoryService.getStockLevels).toHaveBeenCalledWith(
        ['item-1', 'item-2'],
        'order-id',
      );
    });

    it('gives each line the stock of its own item, negative available included', async () => {
      storePlan(ProductionOrderStatus.PENDING, [
        planLine('item-1'),
        planLine('item-2'),
        planLine('item-1', { orderItemId: 'line-3' }),
      ]);
      inventoryService.getStockLevels.mockResolvedValue(
        new Map([
          ['item-1', { onHand: 66, available: 0 }],
          ['item-2', { onHand: 3, available: -7 }],
        ]),
      );

      const detail = await service.getProductionOrdersById(productionOrderId);

      expect(
        detail.items.map(({ onHandQty, availableQty }) => [
          onHandQty,
          availableQty,
        ]),
      ).toEqual([
        [66, 0],
        [3, -7],
        [66, 0],
      ]);
    });

    it('shows zero for stock issued since the order was approved', async () => {
      storePlan(ProductionOrderStatus.PENDING, [
        planLine('item-1', { onHandQty: 8, availableQty: 8 }),
      ]);

      const detail = await service.getProductionOrdersById(productionOrderId);

      expect(detail.items[0]).toMatchObject({ onHandQty: 0, availableQty: 0 });
    });

    it('keeps the production quantity the user decided when the stock changes', async () => {
      storePlan(ProductionOrderStatus.PENDING, [
        planLine('item-1', { quantity: 3, fromStockQty: 2 }),
      ]);
      inventoryService.getStockLevels.mockResolvedValue(
        new Map([['item-1', { onHand: 10, available: 10 }]]),
      );

      const detail = await service.getProductionOrdersById(productionOrderId);

      expect(detail.items[0]).toMatchObject({
        orderQty: 5,
        quantity: 3,
        fromStockQty: 2,
      });
    });

    it.each([ProductionOrderStatus.APPROVED, ProductionOrderStatus.COMPLETED])(
      'keeps the stock stored at approval once the LSX is %s',
      async (status) => {
        storePlan(status, [
          planLine('item-1', { onHandQty: 10, availableQty: 7 }),
        ]);
        inventoryService.getStockLevels.mockResolvedValue(
          new Map([['item-1', { onHand: 99, available: 99 }]]),
        );

        const detail = await service.getProductionOrdersById(productionOrderId);

        expect(detail.items[0]).toMatchObject({
          onHandQty: 10,
          availableQty: 7,
        });
        expect(inventoryService.getStockLevels).not.toHaveBeenCalled();
      },
    );
  });

  describe('getProductionOrderLogs', () => {
    const reqDto = { limit: 10, page: 1, offset: 0 } as never;

    it('rejects an unknown LSX with 404 E081 before reading logs', async () => {
      mockDb.query.productionOrders.findFirst.mockResolvedValue(undefined);

      await expect(
        errorOf(service.getProductionOrderLogs(productionOrderId, reqDto)),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E081,
      });
      expect(mockDb.query.productionOrderLogs.findMany).not.toHaveBeenCalled();
    });

    it('returns the logs with the performer, null when the user was deleted', async () => {
      mockDb.query.productionOrders.findFirst.mockResolvedValue({
        id: productionOrderId,
      });
      mockDb.query.productionOrderLogs.findMany.mockResolvedValue([
        {
          id: 'log-1',
          action: ProductionOrderLogAction.APPROVED,
          content: 'Duyệt LSX LSX0005, sinh 2 Job',
          performerBy: { id: 'user-1', code: 'NV01', fullName: 'Lan' },
          createdAt: new Date('2026-12-01T03:00:00Z'),
        },
        {
          id: 'log-2',
          action: ProductionOrderLogAction.CREATED,
          content: 'Tạo LSX (2 dòng quyết định sản xuất)',
          performerBy: null,
          createdAt: new Date('2026-11-30T03:00:00Z'),
        },
      ]);
      mockDb.select = chainableMock([{ total: 2 }]);

      const page = await service.getProductionOrderLogs(productionOrderId, {
        limit: 10,
        page: 1,
        order: OrderBy.ASC,
      });

      expect(page.data.map((log) => log.id)).toEqual(['log-1', 'log-2']);
      expect(page.data[0].performerBy).toMatchObject({ id: 'user-1' });
      expect(page.data[1].performerBy).toBeNull();
      expect(page.pagination.totalRecords).toBe(2);
    });

    it('passes the page window to the logs query', async () => {
      mockDb.query.productionOrders.findFirst.mockResolvedValue({
        id: productionOrderId,
      });
      mockDb.query.productionOrderLogs.findMany.mockResolvedValue([]);
      mockDb.select = chainableMock([{ total: 0 }]);

      await service.getProductionOrderLogs(productionOrderId, {
        limit: 5,
        page: 3,
        order: OrderBy.ASC,
      });

      const queryArgs = (
        mockDb.query.productionOrderLogs.findMany.mock.calls[0] as unknown[]
      )[0] as QueryMockArgs;
      expect(queryArgs.limit).toBe(5);
      expect(queryArgs.offset).toBe(10);
    });
  });

  describe('exportProductionOrders', () => {
    const exportedRow = (index: number) => ({
      code: `LSX${String(index).padStart(4, '0')}`,
      orderCode: 'SO-1',
      partnerName: 'Khách A',
      orderDate: new Date('2026-11-01T00:00:00Z'),
      dueDate: null,
      status: ProductionOrderStatus.PENDING,
      note: null,
      productionOrderNote: null,
      creatorName: 'Lan',
      createdAt: new Date('2026-11-02T03:00:00Z'),
    });

    it('returns an xlsx attachment named with a timestamp', async () => {
      mockDb.select = chainableMock([exportedRow(1)]);

      const file = await service.exportProductionOrders({});

      expect(file).toBeInstanceOf(StreamableFile);
      expect(file.getHeaders()).toMatchObject({
        type: XLSX_MIME,
        disposition: expect.stringMatching(
          /^attachment; filename="lenh-san-xuat-.+\.xlsx"$/,
        ) as string,
      });
    });

    it('exports a file with only the header when nothing matches', async () => {
      mockDb.select = chainableMock([]);

      await expect(service.exportProductionOrders({})).resolves.toBeInstanceOf(
        StreamableFile,
      );
    });

    it.skip('rejects an export above the row limit with 422 E336', async () => {
      mockDb.select = chainableMock(
        Array.from({ length: EXPORT_ROW_LIMIT + 1 }, (_, index) =>
          exportedRow(index),
        ),
      );

      await expect(
        errorOf(service.exportProductionOrders({})),
      ).resolves.toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.E336,
      });
    });
  });
});
