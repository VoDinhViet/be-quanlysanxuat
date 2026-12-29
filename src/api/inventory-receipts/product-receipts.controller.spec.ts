import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import {
  InventoryReceiptType,
  ReceiptStockKind,
} from '../../database/schemas/index.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { ProductReceiptsController } from './product-receipts.controller.js';
import { InventoryReceiptsService } from './inventory-receipts.service.js';
import { InventoryReceiptsSummaryService } from './inventory-receipts-summary.service.js';

vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

describe('ProductReceiptsController', () => {
  let controller: ProductReceiptsController;
  let receiptsService: Record<string, Mock>;
  let summaryService: { getReceiptStatusStats: Mock };
  const caller = { userId: 'caller-user-id' } as never;
  const receiptId = 'receipt-id';

  beforeEach(async () => {
    receiptsService = {
      getInventoryReceipts: vi.fn(),
      getInventoryReceipt: vi.fn(),
      getProductReceiptItems: vi.fn(),
      createInventoryReceipt: vi.fn(),
      updateInventoryReceipt: vi.fn(),
      updateInventoryReceiptFiles: vi.fn(),
      deleteInventoryReceipt: vi.fn(),
      confirmInventoryReceipt: vi.fn(),
      postInventoryReceipt: vi.fn(),
      cancelInventoryReceipt: vi.fn(),
      exportInventoryReceiptPdf: vi.fn(),
    };
    summaryService = { getReceiptStatusStats: vi.fn() };

    const moduleRef = await Test.createTestingModule({
      controllers: [ProductReceiptsController],
      providers: [
        { provide: InventoryReceiptsService, useValue: receiptsService },
        { provide: InventoryReceiptsSummaryService, useValue: summaryService },
      ],
    }).compile();
    controller = moduleRef.get(ProductReceiptsController);
  });

  describe('forwarding to the services', () => {
    it('lists, reads and prints receipts always as PRODUCT stock', async () => {
      const query = { q: 'PNK' } as never;

      await controller.getProductReceipts(query);
      await controller.getProductReceipt(receiptId);
      await controller.exportProductReceiptPdf(receiptId);

      expect(receiptsService.getInventoryReceipts).toHaveBeenCalledWith(
        query,
        ReceiptStockKind.PRODUCT,
      );
      expect(receiptsService.getInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        ReceiptStockKind.PRODUCT,
      );
      expect(receiptsService.exportInventoryReceiptPdf).toHaveBeenCalledWith(
        receiptId,
        ReceiptStockKind.PRODUCT,
      );
    });

    it('sends the status stats to the summary service with PRODUCT stock', async () => {
      const query = { startDate: '2026-11-01' } as never;

      await controller.getProductReceiptStatusStats(query);

      expect(summaryService.getReceiptStatusStats).toHaveBeenCalledWith(
        query,
        ReceiptStockKind.PRODUCT,
      );
    });

    it('pages the receipt lines without a stock kind', async () => {
      const query = { limit: 5 } as never;

      await controller.getProductReceiptItems(receiptId, query);

      expect(receiptsService.getProductReceiptItems).toHaveBeenCalledWith(
        receiptId,
        query,
      );
    });

    it('creates a manual receipt as OTHER, whatever the body says', async () => {
      const body = {
        receiptDate: new Date('2026-11-30'),
        reason: 'Kiểm kê thừa',
        items: [],
      } as never;

      await controller.createProductReceipt(body, caller);

      expect(receiptsService.createInventoryReceipt).toHaveBeenCalledWith(
        { ...(body as object), receiptType: InventoryReceiptType.OTHER },
        'caller-user-id',
        ReceiptStockKind.PRODUCT,
      );
    });

    it('passes the id and body when updating a receipt and its files', async () => {
      const body = { note: 'x' } as never;
      const filesBody = { fileIds: ['file-id'] } as never;

      await controller.updateProductReceipt(receiptId, body);
      await controller.updateProductReceiptFiles(receiptId, filesBody);

      expect(receiptsService.updateInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        body,
        ReceiptStockKind.PRODUCT,
      );
      expect(receiptsService.updateInventoryReceiptFiles).toHaveBeenCalledWith(
        receiptId,
        filesBody,
        ReceiptStockKind.PRODUCT,
      );
    });

    it('deletes and cancels by id with PRODUCT stock', async () => {
      await controller.deleteProductReceipt(receiptId);
      await controller.cancelProductReceipt(receiptId);

      expect(receiptsService.deleteInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        ReceiptStockKind.PRODUCT,
      );
      expect(receiptsService.cancelInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        ReceiptStockKind.PRODUCT,
      );
    });

    it('confirms with the caller userId', async () => {
      await controller.confirmProductReceipt(receiptId, caller);

      expect(receiptsService.confirmInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        'caller-user-id',
        ReceiptStockKind.PRODUCT,
      );
    });

    it('posts with the caller userId and the counted lines of the body', async () => {
      const lines = [{ receiptItemId: 'line-id', actualQuantity: 4 }];

      await controller.postProductReceipt(receiptId, { lines }, caller);

      expect(receiptsService.postInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        'caller-user-id',
        ReceiptStockKind.PRODUCT,
        lines,
      );
    });

    it('posts without counted lines when the body is empty', async () => {
      await controller.postProductReceipt(receiptId, {}, caller);

      expect(receiptsService.postInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        'caller-user-id',
        ReceiptStockKind.PRODUCT,
        undefined,
      );
    });
  });

  describe('route metadata', () => {
    it.each([
      ['getProductReceipts', ['finished-goods-receipts:read']],
      ['getProductReceiptStatusStats', ['finished-goods-receipts:read']],
      ['getProductReceipt', ['finished-goods-receipts:read']],
      ['getProductReceiptItems', ['finished-goods-receipts:read']],
      ['createProductReceipt', ['finished-goods-receipts:create']],
      ['updateProductReceipt', ['finished-goods-receipts:update']],
      ['updateProductReceiptFiles', ['finished-goods-receipts:update']],
      ['deleteProductReceipt', ['finished-goods-receipts:delete']],
      ['confirmProductReceipt', ['finished-goods-receipts:update']],
      ['postProductReceipt', ['finished-goods-receipts:update']],
      ['cancelProductReceipt', ['finished-goods-receipts:update']],
      ['exportProductReceiptPdf', ['finished-goods-receipts:read']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          ProductReceiptsController.prototype[handler],
        ),
      ).toEqual(permissions);
    });

    it.each([
      'getProductReceipts',
      'getProductReceiptStatusStats',
      'getProductReceipt',
      'getProductReceiptItems',
      'createProductReceipt',
      'updateProductReceipt',
      'updateProductReceiptFiles',
      'deleteProductReceipt',
      'confirmProductReceipt',
      'postProductReceipt',
      'cancelProductReceipt',
      'exportProductReceiptPdf',
    ] as const)('keeps %s behind login', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          ProductReceiptsController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
