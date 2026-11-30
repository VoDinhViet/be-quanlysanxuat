// Nạp `ItemRefResDto` trước để tránh vòng import giữa các DTO của item.
import '../items/dto/item-ref.res.dto';
import { Test } from '@nestjs/testing';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { SupplierReturnsController } from './supplier-returns.controller';
import { SupplierReturnsService } from './supplier-returns.service';
import { SupplierReturnsSummaryService } from './supplier-returns-summary.service';
import { SupplierReturnPdfService } from './supplier-return-pdf.service';

// `SupplierReturnPdfService` kéo theo puppeteer (chỉ có bản ESM) nên jest không nạp được.
jest.mock('./supplier-return-pdf.service', () => ({
  SupplierReturnPdfService: class {},
}));

describe('SupplierReturnsController', () => {
  let controller: SupplierReturnsController;
  let supplierReturnsService: Record<string, jest.Mock>;
  let summaryService: { getSummary: jest.Mock };
  let pdfService: { exportSupplierReturnPdf: jest.Mock };
  const caller = { userId: 'caller-user-id' } as never;
  const supplierReturnId = 'supplier-return-id';

  beforeEach(async () => {
    supplierReturnsService = {
      getSupplierReturns: jest.fn(),
      getSupplierReturn: jest.fn(),
      updateSupplierReturn: jest.fn(),
      postSupplierReturn: jest.fn(),
    };
    summaryService = { getSummary: jest.fn() };
    pdfService = { exportSupplierReturnPdf: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      controllers: [SupplierReturnsController],
      providers: [
        { provide: SupplierReturnsService, useValue: supplierReturnsService },
        { provide: SupplierReturnsSummaryService, useValue: summaryService },
        { provide: SupplierReturnPdfService, useValue: pdfService },
      ],
    }).compile();
    controller = moduleRef.get(SupplierReturnsController);
  });

  describe('forwarding to the services', () => {
    it('sends the list query to the main service and the summary query to the summary service', async () => {
      const query = { limit: 10 } as never;

      await controller.getSupplierReturns(query);
      await controller.getSupplierReturnSummary(query);

      expect(supplierReturnsService.getSupplierReturns).toHaveBeenCalledWith(
        query,
      );
      expect(summaryService.getSummary).toHaveBeenCalledWith(query);
    });

    it('sends the id to detail and the PDF each to its own service', async () => {
      await controller.getSupplierReturn(supplierReturnId);
      await controller.exportSupplierReturnPdf(supplierReturnId);

      expect(supplierReturnsService.getSupplierReturn).toHaveBeenCalledWith(
        supplierReturnId,
      );
      expect(pdfService.exportSupplierReturnPdf).toHaveBeenCalledWith(
        supplierReturnId,
      );
    });

    it('passes the id and body to update', async () => {
      const body = { returnReason: 'Sai màu' } as never;

      await controller.updateSupplierReturn(supplierReturnId, body);

      expect(supplierReturnsService.updateSupplierReturn).toHaveBeenCalledWith(
        supplierReturnId,
        body,
      );
    });

    it('passes the id, body and the caller userId to post', async () => {
      const body = { note: 'Đã giao' } as never;

      await controller.postSupplierReturn(supplierReturnId, body, caller);

      expect(supplierReturnsService.postSupplierReturn).toHaveBeenCalledWith(
        supplierReturnId,
        body,
        'caller-user-id',
      );
    });
  });

  describe('route guards', () => {
    it.each([
      ['getSupplierReturns', ['inventory:read']],
      ['getSupplierReturnSummary', ['inventory:read']],
      ['getSupplierReturn', ['inventory:read']],
      ['exportSupplierReturnPdf', ['inventory:read']],
      ['updateSupplierReturn', ['inventory:update']],
      ['postSupplierReturn', ['inventory:update']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          SupplierReturnsController.prototype[handler],
        ),
      ).toEqual(permissions);
    });

    it.each([
      'getSupplierReturns',
      'getSupplierReturnSummary',
      'getSupplierReturn',
      'exportSupplierReturnPdf',
      'updateSupplierReturn',
      'postSupplierReturn',
    ] as const)('keeps %s behind login', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          SupplierReturnsController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
