import { Test } from '@nestjs/testing';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { OutsourcingReceiptPdfService } from './outsourcing-receipt-pdf.service';
import { OutsourcingReceiptsController } from './outsourcing-receipts.controller';
import { OutsourcingReceiptsService } from './outsourcing-receipts.service';

// `OutsourcingReceiptPdfService` kéo theo puppeteer (chỉ có bản ESM) nên jest không nạp được.
jest.mock('./outsourcing-receipt-pdf.service', () => ({
  OutsourcingReceiptPdfService: class {},
}));

describe('OutsourcingReceiptsController', () => {
  let controller: OutsourcingReceiptsController;
  let receiptsService: Record<string, jest.Mock>;
  let pdfService: { exportOutsourcingReceiptPdf: jest.Mock };
  const caller = { sub: 'credential-id', userId: 'caller-user-id' } as never;
  const receiptId = 'outsourcing-receipt-id';

  beforeEach(async () => {
    receiptsService = {
      getOutsourcingReceipts: jest.fn(),
      getPendingOrderItems: jest.fn(),
      getOutsourcingReceipt: jest.fn(),
      getReceiptItems: jest.fn(),
      createOutsourcingReceipt: jest.fn(),
      cancelOutsourcingReceipt: jest.fn(),
    };
    pdfService = { exportOutsourcingReceiptPdf: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      controllers: [OutsourcingReceiptsController],
      providers: [
        { provide: OutsourcingReceiptsService, useValue: receiptsService },
        { provide: OutsourcingReceiptPdfService, useValue: pdfService },
      ],
    }).compile();
    controller = moduleRef.get(OutsourcingReceiptsController);
  });

  describe('forwarding to the services', () => {
    it('passes the query to the list and to the pending lines', async () => {
      const query = { q: 'OS-IN-1' } as never;

      await controller.getOutsourcingReceipts(query);
      await controller.getPendingOrderItems(query);

      expect(receiptsService.getOutsourcingReceipts).toHaveBeenCalledWith(
        query,
      );
      expect(receiptsService.getPendingOrderItems).toHaveBeenCalledWith(query);
    });

    it('passes the id to detail, lines and PDF, the PDF going to its own service', async () => {
      await controller.getOutsourcingReceipt(receiptId);
      await controller.getReceiptItems(receiptId);
      await controller.exportOutsourcingReceiptPdf(receiptId);

      expect(receiptsService.getOutsourcingReceipt).toHaveBeenCalledWith(
        receiptId,
      );
      expect(receiptsService.getReceiptItems).toHaveBeenCalledWith(receiptId);
      expect(pdfService.exportOutsourcingReceiptPdf).toHaveBeenCalledWith(
        receiptId,
      );
    });

    it('passes the body and the caller user id when creating', async () => {
      const body = { supplierId: 'supplier-id' } as never;

      await controller.createOutsourcingReceipt(body, caller);

      expect(receiptsService.createOutsourcingReceipt).toHaveBeenCalledWith(
        body,
        'caller-user-id',
      );
    });

    it('passes only the id when cancelling', async () => {
      await controller.cancelOutsourcingReceipt(receiptId);

      expect(receiptsService.cancelOutsourcingReceipt).toHaveBeenCalledWith(
        receiptId,
      );
    });
  });

  describe('guards', () => {
    it.each([
      ['getOutsourcingReceipts', ['outsourcing:read']],
      ['getPendingOrderItems', ['outsourcing:read']],
      ['getOutsourcingReceipt', ['outsourcing:read']],
      ['getReceiptItems', ['outsourcing:read']],
      ['exportOutsourcingReceiptPdf', ['outsourcing:read']],
      ['createOutsourcingReceipt', ['outsourcing:create']],
      ['cancelOutsourcingReceipt', ['outsourcing:update']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          OutsourcingReceiptsController.prototype[handler],
        ),
      ).toEqual(permissions);
    });

    it.each([
      'getOutsourcingReceipts',
      'getPendingOrderItems',
      'getOutsourcingReceipt',
      'getReceiptItems',
      'exportOutsourcingReceiptPdf',
      'createOutsourcingReceipt',
      'cancelOutsourcingReceipt',
    ] as const)('keeps %s behind a JWT', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          OutsourcingReceiptsController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
