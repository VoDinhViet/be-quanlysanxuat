import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ReceiptStockKind } from '../../database/schemas/index.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PurchaseNotesService } from '../purchase-notes/purchase-notes.service.js';
import { InventoryReceiptCorrectionsService } from './inventory-receipt-corrections.service.js';
import { InventoryReceiptsController } from './inventory-receipts.controller.js';
import { ReceivablePurchaseOrdersService } from './receivable-purchase-orders.service.js';
import { InventoryReceiptsService } from './inventory-receipts.service.js';
import { InventoryReceiptsSummaryService } from './inventory-receipts-summary.service.js';

vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

describe('InventoryReceiptsController', () => {
  let controller: InventoryReceiptsController;
  let receiptsService: Record<string, Mock>;
  let summaryService: { getReceiptStatusStats: Mock };
  let notesService: { getChainNotesFromReceipt: Mock };
  const caller = { userId: 'caller-user-id' } as never;
  const receiptId = 'receipt-id';

  beforeEach(async () => {
    receiptsService = {
      getInventoryReceipts: vi.fn(),
      exportInventoryReceipts: vi.fn(),
      getInventoryReceipt: vi.fn(),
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
    notesService = { getChainNotesFromReceipt: vi.fn() };

    const moduleRef = await Test.createTestingModule({
      controllers: [InventoryReceiptsController],
      providers: [
        { provide: InventoryReceiptsService, useValue: receiptsService },
        { provide: InventoryReceiptsSummaryService, useValue: summaryService },
        { provide: PurchaseNotesService, useValue: notesService },
        { provide: InventoryReceiptCorrectionsService, useValue: {} },
        { provide: ReceivablePurchaseOrdersService, useValue: {} },
      ],
    }).compile();
    controller = moduleRef.get(InventoryReceiptsController);
  });

  describe('forwarding to the services', () => {
    it('lists, exports and reads receipts always as MATERIAL stock', async () => {
      const query = { q: 'PNK' } as never;

      await controller.getInventoryReceipts(query);
      await controller.exportInventoryReceipts(query);
      await controller.getInventoryReceipt(receiptId);
      await controller.exportInventoryReceiptPdf(receiptId);

      expect(receiptsService.getInventoryReceipts).toHaveBeenCalledWith(
        query,
        ReceiptStockKind.MATERIAL,
      );
      expect(receiptsService.exportInventoryReceipts).toHaveBeenCalledWith(
        query,
        ReceiptStockKind.MATERIAL,
      );
      expect(receiptsService.getInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        ReceiptStockKind.MATERIAL,
      );
      expect(receiptsService.exportInventoryReceiptPdf).toHaveBeenCalledWith(
        receiptId,
        ReceiptStockKind.MATERIAL,
      );
    });

    it('sends the status stats to the summary service with MATERIAL stock', async () => {
      const query = { startDate: '2026-11-01' } as never;

      await controller.getReceiptStatusStats(query);

      expect(summaryService.getReceiptStatusStats).toHaveBeenCalledWith(
        query,
        ReceiptStockKind.MATERIAL,
      );
    });

    it('creates with the caller userId and MATERIAL stock', async () => {
      const body = { receiptType: 'PURCHASE' } as never;

      await controller.createInventoryReceipt(body, caller);

      expect(receiptsService.createInventoryReceipt).toHaveBeenCalledWith(
        body,
        'caller-user-id',
        ReceiptStockKind.MATERIAL,
      );
    });

    it('passes the id and body when updating a receipt and its files', async () => {
      const body = { note: 'x' } as never;
      const filesBody = { fileIds: ['file-id'] } as never;

      await controller.updateInventoryReceipt(receiptId, body);
      await controller.updateInventoryReceiptFiles(receiptId, filesBody);

      expect(receiptsService.updateInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        body,
        ReceiptStockKind.MATERIAL,
      );
      expect(receiptsService.updateInventoryReceiptFiles).toHaveBeenCalledWith(
        receiptId,
        filesBody,
        ReceiptStockKind.MATERIAL,
      );
    });

    it('deletes and cancels by id with MATERIAL stock', async () => {
      await controller.deleteInventoryReceipt(receiptId);
      await controller.cancelInventoryReceipt(receiptId);

      expect(receiptsService.deleteInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        ReceiptStockKind.MATERIAL,
      );
      expect(receiptsService.cancelInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        ReceiptStockKind.MATERIAL,
      );
    });

    it('confirms and posts with the caller userId and never sends counted lines', async () => {
      await controller.confirmInventoryReceipt(receiptId, caller);
      await controller.postInventoryReceipt(receiptId, caller);

      expect(receiptsService.confirmInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        'caller-user-id',
        ReceiptStockKind.MATERIAL,
      );
      expect(receiptsService.postInventoryReceipt).toHaveBeenCalledWith(
        receiptId,
        'caller-user-id',
        ReceiptStockKind.MATERIAL,
      );
    });

    it('reads the related notes from the notes service, not the receipt service', async () => {
      await controller.getRelatedNotes(receiptId);

      expect(notesService.getChainNotesFromReceipt).toHaveBeenCalledWith(
        receiptId,
      );
    });
  });

  describe('route metadata', () => {
    it.each([
      ['getInventoryReceipts', ['inventory:read']],
      ['exportInventoryReceipts', ['inventory:read']],
      ['getReceiptStatusStats', ['inventory:read']],
      ['getInventoryReceipt', ['inventory:read']],
      ['getReceivablePurchaseOrders', ['inventory:read']],
      ['getReceivablePurchaseOrder', ['inventory:read']],
      ['createInventoryReceipt', ['inventory:create']],
      ['updateInventoryReceipt', ['inventory:update']],
      ['updateInventoryReceiptFiles', ['inventory:update']],
      ['deleteInventoryReceipt', ['inventory:delete']],
      ['confirmInventoryReceipt', ['inventory:update']],
      ['postInventoryReceipt', ['inventory:update']],
      ['cancelInventoryReceipt', ['inventory:update']],
      ['exportInventoryReceiptPdf', ['inventory:read']],
      ['getRelatedNotes', ['inventory:read']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          InventoryReceiptsController.prototype[handler],
        ),
      ).toEqual(permissions);
    });

    it.each([
      'getInventoryReceipts',
      'exportInventoryReceipts',
      'getReceiptStatusStats',
      'getInventoryReceipt',
      'getReceivablePurchaseOrders',
      'getReceivablePurchaseOrder',
      'createInventoryReceipt',
      'updateInventoryReceipt',
      'updateInventoryReceiptFiles',
      'deleteInventoryReceipt',
      'confirmInventoryReceipt',
      'postInventoryReceipt',
      'cancelInventoryReceipt',
      'exportInventoryReceiptPdf',
      'getRelatedNotes',
    ] as const)('keeps %s behind login', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          InventoryReceiptsController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
