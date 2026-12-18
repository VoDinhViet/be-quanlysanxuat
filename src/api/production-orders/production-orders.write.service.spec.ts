import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  OrderStatus,
  productionOrderItems,
  ProductionOrderLogAction,
  productionOrderLogs,
  productionOrders,
  ProductionOrderStatus,
  PartnerStatus,
  ProductionOrderSourceType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { ProductionJobsService } from '../production-jobs/production-jobs.service.js';
import { ProductionOrdersService } from './production-orders.service.js';

// `ProductionJobsService` kéo theo `PdfRendererService` và puppeteer (chỉ có bản ESM).
vi.mock('../production-jobs/production-jobs.service.js', () => ({
  ProductionJobsService: class {},
}));

const productionOrderId = 'production-order-id';
const editorId = 'editor-user-id';

// Hai dòng PO: dòng 1 đặt 10 (tồn đủ 6), dòng 2 đặt 4.
const editableProductionOrder = (overrides: Record<string, unknown> = {}) => ({
  id: productionOrderId,
  status: ProductionOrderStatus.PENDING,
  order: { deletedAt: null, status: OrderStatus.AWAITING_PRODUCTION },
  items: [
    {
      id: 'line-1',
      orderItemId: 'order-item-1',
      orderQty: 10,
      quantity: 4,
      itemId: 'item-1',
    },
    {
      id: 'line-2',
      orderItemId: 'order-item-2',
      orderQty: 4,
      quantity: 4,
      itemId: 'item-2',
    },
  ],
  ...overrides,
});

// Dòng đơn hàng và khách đủ field: schema response bắt buộc đủ, thiếu field là lỗi 500.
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

const storedDetail = {
  id: productionOrderId,
  code: 'LSX0005',
  status: ProductionOrderStatus.PENDING,
  note: 'Ghi chú LSX',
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

describe('ProductionOrdersService edit flows', () => {
  let service: ProductionOrdersService;
  let mockDb: {
    select: Mock;
    transaction: Mock;
    query: { productionOrders: { findFirst: Mock } };
  };
  let filesService: { linkFiles: Mock };
  let writes: { kind: string; table: unknown; values: unknown }[];
  let updateFilters: unknown[];
  let tx: { select: Mock; update: Mock; insert: Mock };
  let lockedStatus: ProductionOrderStatus;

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
  const expectNothingWritten = () => {
    expect(mockDb.select).not.toHaveBeenCalled();
    expect(mockDb.transaction).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    writes = [];
    updateFilters = [];
    lockedStatus = ProductionOrderStatus.PENDING;
    tx = {
      select: vi.fn(() => chainable([{ status: lockedStatus }]) as unknown),
      update: vi.fn((table: unknown) => ({
        set: (values: unknown) => {
          writes.push({ kind: 'update', table, values });
          return {
            where: (filter: unknown) => {
              updateFilters.push(filter);
              return Promise.resolve();
            },
          };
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
      select: chainableMock([
        { id: 'item-1', name: 'Bàn' },
        { id: 'item-2', name: 'Ghế' },
      ]),
      transaction: vi.fn((callback: (tx: unknown) => Promise<unknown>) =>
        callback(tx),
      ),
      query: { productionOrders: { findFirst: vi.fn() } },
    };
    filesService = { linkFiles: vi.fn() };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductionOrdersService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: InventoryService, useValue: {} },
        { provide: ProductionJobsService, useValue: {} },
        { provide: FilesService, useValue: filesService },
      ],
    }).compile();
    service = moduleRef.get(ProductionOrdersService);
  });

  describe('updateProductionOrder', () => {
    // Lần `findFirst` đầu đọc LSX để kiểm, lần hai là chi tiết trả về.
    const stubProductionOrder = (
      productionOrder: Record<string, unknown> | undefined,
    ) => {
      mockDb.query.productionOrders.findFirst
        .mockResolvedValueOnce(productionOrder)
        .mockResolvedValueOnce(storedDetail);
    };
    const update = (
      items: { orderItemId: string; quantity: number }[],
    ): Promise<unknown> =>
      service.updateProductionOrder(productionOrderId, { items }, editorId);

    it('answers 409 E084 and writes nothing when the LSX was approved after the check', async () => {
      stubProductionOrder(editableProductionOrder());
      lockedStatus = ProductionOrderStatus.APPROVED;

      await expect(
        errorOf(update([{ orderItemId: 'order-item-1', quantity: 1 }])),
      ).resolves.toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E084,
      });
      expect(tx.update).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('rejects an unknown LSX with 404 E081', async () => {
      stubProductionOrder(undefined);

      await expect(
        errorOf(update([{ orderItemId: 'order-item-1', quantity: 1 }])),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E081,
      });
      expectNothingWritten();
    });

    it('rejects an LSX whose order was soft deleted with 404 E057', async () => {
      stubProductionOrder(
        editableProductionOrder({
          order: {
            deletedAt: new Date('2026-11-01'),
            status: OrderStatus.AWAITING_PRODUCTION,
          },
        }),
      );

      await expect(
        errorOf(update([{ orderItemId: 'order-item-1', quantity: 1 }])),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E057,
      });
      expectNothingWritten();
    });

    it('rejects an order that is no longer AWAITING_PRODUCTION with 409 E076', async () => {
      stubProductionOrder(
        editableProductionOrder({
          order: { deletedAt: null, status: OrderStatus.IN_PROGRESS },
        }),
      );

      await expect(
        errorOf(update([{ orderItemId: 'order-item-1', quantity: 1 }])),
      ).resolves.toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E076,
      });
      expectNothingWritten();
    });

    it.each([ProductionOrderStatus.APPROVED, ProductionOrderStatus.COMPLETED])(
      'rejects editing quantities of an LSX that is %s with 409 E084',
      async (status) => {
        stubProductionOrder(editableProductionOrder({ status }));

        await expect(
          errorOf(update([{ orderItemId: 'order-item-1', quantity: 1 }])),
        ).resolves.toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E084,
        });
        expectNothingWritten();
      },
    );

    it('checks the deleted order (E057) before its status (E076) before the LSX status (E084)', async () => {
      stubProductionOrder(
        editableProductionOrder({
          status: ProductionOrderStatus.APPROVED,
          order: {
            deletedAt: new Date('2026-11-01'),
            status: OrderStatus.IN_PROGRESS,
          },
        }),
      );
      await expect(
        errorOf(update([{ orderItemId: 'order-item-1', quantity: 1 }])),
      ).resolves.toMatchObject({ errorCode: ErrorCode.E057 });

      stubProductionOrder(
        editableProductionOrder({
          status: ProductionOrderStatus.APPROVED,
          order: { deletedAt: null, status: OrderStatus.IN_PROGRESS },
        }),
      );
      await expect(
        errorOf(update([{ orderItemId: 'order-item-1', quantity: 1 }])),
      ).resolves.toMatchObject({ errorCode: ErrorCode.E076 });
    });

    it('rejects an order item that is not a line of this LSX with 400 E078 and writes nothing', async () => {
      stubProductionOrder(editableProductionOrder());

      await expect(
        errorOf(
          update([
            { orderItemId: 'order-item-1', quantity: 3 },
            { orderItemId: 'order-item-of-another-lsx', quantity: 3 },
          ]),
        ),
      ).resolves.toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E078,
      });
      expectNothingWritten();
    });

    it('writes the new quantity and recomputes the stock part for each sent line only', async () => {
      stubProductionOrder(editableProductionOrder());

      await update([{ orderItemId: 'order-item-1', quantity: 7 }]);

      expect(writtenTo('update', productionOrderItems)).toEqual([
        { quantity: 7, fromStockQty: 3 },
      ]);
      expect(tx.update).toHaveBeenCalledTimes(1);
    });

    it('updates several lines in the order sent, then writes one log in the same transaction', async () => {
      stubProductionOrder(editableProductionOrder());

      await update([
        { orderItemId: 'order-item-2', quantity: 1 },
        { orderItemId: 'order-item-1', quantity: 10 },
      ]);

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      expect(writes.map((write) => write.table)).toEqual([
        productionOrderItems,
        productionOrderItems,
        productionOrderLogs,
      ]);
      expect(writtenTo('update', productionOrderItems)).toEqual([
        { quantity: 1, fromStockQty: 3 },
        { quantity: 10, fromStockQty: 0 },
      ]);
      expect(writtenTo('insert', productionOrderLogs)).toEqual([
        {
          productionOrderId,
          action: ProductionOrderLogAction.QUANTITY_UPDATED,
          content: 'Cập nhật SL sản xuất: Ghế 4 → 1; Bàn 4 → 10',
          performedBy: editorId,
        },
      ]);
    });

    it('sets the stock part to zero when the quantity exceeds the order quantity', async () => {
      stubProductionOrder(editableProductionOrder());

      await update([{ orderItemId: 'order-item-2', quantity: 9 }]);

      expect(writtenTo('update', productionOrderItems)).toEqual([
        { quantity: 9, fromStockQty: 0 },
      ]);
    });

    it('accepts a zero quantity, meaning the whole line comes from stock', async () => {
      stubProductionOrder(editableProductionOrder());

      await update([{ orderItemId: 'order-item-1', quantity: 0 }]);

      expect(writtenTo('update', productionOrderItems)).toEqual([
        { quantity: 0, fromStockQty: 10 },
      ]);
    });

    it('falls back to the item id in the log when the item name is unknown', async () => {
      stubProductionOrder(editableProductionOrder());
      mockDb.select = chainableMock([]);

      await update([{ orderItemId: 'order-item-1', quantity: 2 }]);

      expect(writtenTo('insert', productionOrderLogs)).toMatchObject([
        { content: 'Cập nhật SL sản xuất: item-1 4 → 2' },
      ]);
    });

    it('cuts the log content at 1000 characters', async () => {
      stubProductionOrder(editableProductionOrder());
      mockDb.select = chainableMock([
        { id: 'item-1', name: 'Tên rất dài '.repeat(200) },
      ]);

      await update([{ orderItemId: 'order-item-1', quantity: 2 }]);

      const [log] = writtenTo('insert', productionOrderLogs) as {
        content: string;
      }[];
      expect(log.content).toHaveLength(1000);
    });

    it('does not touch the database or write a log for an empty line list', async () => {
      stubProductionOrder(editableProductionOrder());

      const detail = await update([]);

      expectNothingWritten();
      expect(detail).toMatchObject({ id: productionOrderId });
    });

    it('returns the stored detail of the LSX after saving', async () => {
      stubProductionOrder(editableProductionOrder());

      const detail = await update([
        { orderItemId: 'order-item-1', quantity: 5 },
      ]);

      expect(detail).toMatchObject({
        id: productionOrderId,
        code: 'LSX0005',
        productionOrderNote: 'Ghi chú LSX',
      });
      expect(mockDb.query.productionOrders.findFirst).toHaveBeenCalledTimes(2);
    });
  });

  describe('updateProductionOrderNote', () => {
    it('rejects an unknown LSX with 404 E081 and writes nothing', async () => {
      mockDb.query.productionOrders.findFirst.mockResolvedValue(undefined);

      await expect(
        errorOf(
          service.updateProductionOrderNote(
            productionOrderId,
            { note: 'x' },
            editorId,
          ),
        ),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E081,
      });
      expectNothingWritten();
    });

    it.each([
      ProductionOrderStatus.PENDING,
      ProductionOrderStatus.APPROVED,
      ProductionOrderStatus.COMPLETED,
    ])('saves the note of an LSX in status %s and logs it', async (status) => {
      mockDb.query.productionOrders.findFirst.mockResolvedValue({
        id: productionOrderId,
        status,
      });

      await service.updateProductionOrderNote(
        productionOrderId,
        { note: 'Giao gấp' },
        editorId,
      );

      expect(writtenTo('update', productionOrders)).toEqual([
        { note: 'Giao gấp' },
      ]);
      expect(writtenTo('insert', productionOrderLogs)).toEqual([
        {
          productionOrderId,
          action: ProductionOrderLogAction.NOTE_UPDATED,
          content: 'Cập nhật ghi chú LSX',
          performedBy: editorId,
        },
      ]);
    });
  });

  describe('updateProductionOrderSignedFile', () => {
    beforeEach(() => {
      mockDb.query.productionOrders.findFirst.mockResolvedValue({
        ...storedDetail,
      });
    });

    it('rejects an unknown LSX with 404 E081 before linking the file', async () => {
      mockDb.query.productionOrders.findFirst.mockResolvedValue(undefined);

      await expect(
        errorOf(
          service.updateProductionOrderSignedFile(
            productionOrderId,
            { signedFileId: 'file-1' },
            editorId,
          ),
        ),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E081,
      });
      expect(filesService.linkFiles).not.toHaveBeenCalled();
      expectNothingWritten();
    });

    it('links the uploaded file, stores it on the LSX and logs the upload', async () => {
      const detail = await service.updateProductionOrderSignedFile(
        productionOrderId,
        { signedFileId: 'file-1' },
        editorId,
      );

      expect(filesService.linkFiles).toHaveBeenCalledWith(['file-1']);
      expect(writtenTo('update', productionOrders)).toEqual([
        { signedFileId: 'file-1' },
      ]);
      expect(writtenTo('insert', productionOrderLogs)).toEqual([
        {
          productionOrderId,
          action: ProductionOrderLogAction.SIGNED_FILE_UPDATED,
          content: 'Đã tải lên và lưu file LSX đã ký',
          performedBy: editorId,
        },
      ]);
      expect(detail).toMatchObject({ id: productionOrderId });
    });

    it('clears the signed file without linking anything when no file id is sent', async () => {
      await service.updateProductionOrderSignedFile(
        productionOrderId,
        {},
        editorId,
      );

      expect(filesService.linkFiles).not.toHaveBeenCalled();
      expect(writtenTo('update', productionOrders)).toEqual([
        { signedFileId: null },
      ]);
      expect(writtenTo('insert', productionOrderLogs)).toMatchObject([
        {
          action: ProductionOrderLogAction.SIGNED_FILE_UPDATED,
          content: 'Đã xóa file LSX đã ký',
        },
      ]);
    });

    it('does not write when linking the file fails', async () => {
      filesService.linkFiles.mockRejectedValue(new Error('file missing'));

      await expect(
        service.updateProductionOrderSignedFile(
          productionOrderId,
          { signedFileId: 'file-1' },
          editorId,
        ),
      ).rejects.toThrow('file missing');

      expect(mockDb.transaction).not.toHaveBeenCalled();
      expect(writes).toEqual([]);
    });
  });
});
