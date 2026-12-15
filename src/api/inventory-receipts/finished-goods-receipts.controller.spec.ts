import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import {
  InventoryReceiptType,
  ReceiptStockKind,
} from '../../database/schemas/index.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { FinishedGoodsReceiptsController } from './finished-goods-receipts.controller.js';
import { InventoryReceiptsService } from './inventory-receipts.service.js';
import { InventoryReceiptsSummaryService } from './inventory-receipts-summary.service.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

describe('FinishedGoodsReceiptsController', () => {
  let controller: FinishedGoodsReceiptsController;
  let receiptsService: Record<string, Mock>;
  let summaryService: { getReceiptStatusStats: Mock };
  const caller = { userId: 'caller-user-id' } as never;
  const receiptId = 'receipt-id';

  beforeEach(async () => {
    receiptsService = {
      getInventoryReceipts: vi.fn(),
      getInventoryReceipt: vi.fn(),
      getFinishedGoodsReceiptItems: vi.fn(),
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
      controllers: [FinishedGoodsReceiptsController],
      providers: [
        { provide: InventoryReceiptsService, useValue: receiptsService },
        { provide: InventoryReceiptsSummaryService, useValue: summaryService },
      ],
    }).compile();
    controller = moduleRef.get(FinishedGoodsReceiptsController);
  });

  describe('forwarding to the services', () => {
    it('lists, reads and prints receipts always as FINISHED_GOODS stock', async () => {
      const query = { q: 'PNK' } as never;

      await controller.getFinishedGoodsReceipts(query);
      await controller.getFinishedGoodsReceipt(receiptId);
      await controller.exportFinishedGoodsReceiptPdf(receiptId);

      expect(receiptsService.getInventoryReceipts).toHaveBeenCalledWith(
        query,
        ReceiptStockKind.FINISHED_GOODS,
      );
      expect(receiptsService.getInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        ReceiptStockKind.FINISHED_GOODS,
      );
      expect(receiptsService.exportInventoryReceiptPdf).toHaveBeenCalledWith(
        receiptId,
        ReceiptStockKind.FINISHED_GOODS,
      );
    });

    it('sends the status stats to the summary service with FINISHED_GOODS stock', async () => {
      const query = { startDate: '2026-11-01' } as never;

      await controller.getFinishedGoodsReceiptStatusStats(query);

      expect(summaryService.getReceiptStatusStats).toHaveBeenCalledWith(
        query,
        ReceiptStockKind.FINISHED_GOODS,
      );
    });

    it('pages the receipt lines without a stock kind', async () => {
      const query = { limit: 5 } as never;

      await controller.getFinishedGoodsReceiptItems(receiptId, query);

      expect(receiptsService.getFinishedGoodsReceiptItems).toHaveBeenCalledWith(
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

      await controller.createFinishedGoodsReceipt(body, caller);

      expect(receiptsService.createInventoryReceipt).toHaveBeenCalledWith(
        { ...(body as object), receiptType: InventoryReceiptType.OTHER },
        'caller-user-id',
        ReceiptStockKind.FINISHED_GOODS,
      );
    });

    it('passes the id and body when updating a receipt and its files', async () => {
      const body = { note: 'x' } as never;
      const filesBody = { fileIds: ['file-id'] } as never;

      await controller.updateFinishedGoodsReceipt(receiptId, body);
      await controller.updateFinishedGoodsReceiptFiles(receiptId, filesBody);

      expect(receiptsService.updateInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        body,
        ReceiptStockKind.FINISHED_GOODS,
      );
      expect(receiptsService.updateInventoryReceiptFiles).toHaveBeenCalledWith(
        receiptId,
        filesBody,
        ReceiptStockKind.FINISHED_GOODS,
      );
    });

    it('deletes and cancels by id with FINISHED_GOODS stock', async () => {
      await controller.deleteFinishedGoodsReceipt(receiptId);
      await controller.cancelFinishedGoodsReceipt(receiptId);

      expect(receiptsService.deleteInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        ReceiptStockKind.FINISHED_GOODS,
      );
      expect(receiptsService.cancelInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        ReceiptStockKind.FINISHED_GOODS,
      );
    });

    it('confirms with the caller userId', async () => {
      await controller.confirmFinishedGoodsReceipt(receiptId, caller);

      expect(receiptsService.confirmInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        'caller-user-id',
        ReceiptStockKind.FINISHED_GOODS,
      );
    });

    it('posts with the caller userId and the counted lines of the body', async () => {
      const lines = [{ receiptItemId: 'line-id', actualQuantity: 4 }];

      await controller.postFinishedGoodsReceipt(receiptId, { lines }, caller);

      expect(receiptsService.postInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        'caller-user-id',
        ReceiptStockKind.FINISHED_GOODS,
        lines,
      );
    });

    it('posts without counted lines when the body is empty', async () => {
      await controller.postFinishedGoodsReceipt(receiptId, {}, caller);

      expect(receiptsService.postInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        'caller-user-id',
        ReceiptStockKind.FINISHED_GOODS,
        undefined,
      );
    });
  });

  describe('route metadata', () => {
    it.each([
      ['getFinishedGoodsReceipts', ['finished-goods-receipts:read']],
      ['getFinishedGoodsReceiptStatusStats', ['finished-goods-receipts:read']],
      ['getFinishedGoodsReceipt', ['finished-goods-receipts:read']],
      ['getFinishedGoodsReceiptItems', ['finished-goods-receipts:read']],
      ['createFinishedGoodsReceipt', ['finished-goods-receipts:create']],
      ['updateFinishedGoodsReceipt', ['finished-goods-receipts:update']],
      ['updateFinishedGoodsReceiptFiles', ['finished-goods-receipts:update']],
      ['deleteFinishedGoodsReceipt', ['finished-goods-receipts:delete']],
      ['confirmFinishedGoodsReceipt', ['finished-goods-receipts:update']],
      ['postFinishedGoodsReceipt', ['finished-goods-receipts:update']],
      ['cancelFinishedGoodsReceipt', ['finished-goods-receipts:update']],
      ['exportFinishedGoodsReceiptPdf', ['finished-goods-receipts:read']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          FinishedGoodsReceiptsController.prototype[handler],
        ),
      ).toEqual(permissions);
    });

    it.each([
      'getFinishedGoodsReceipts',
      'getFinishedGoodsReceiptStatusStats',
      'getFinishedGoodsReceipt',
      'getFinishedGoodsReceiptItems',
      'createFinishedGoodsReceipt',
      'updateFinishedGoodsReceipt',
      'updateFinishedGoodsReceiptFiles',
      'deleteFinishedGoodsReceipt',
      'confirmFinishedGoodsReceipt',
      'postFinishedGoodsReceipt',
      'cancelFinishedGoodsReceipt',
      'exportFinishedGoodsReceiptPdf',
    ] as const)('keeps %s behind login', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          FinishedGoodsReceiptsController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
