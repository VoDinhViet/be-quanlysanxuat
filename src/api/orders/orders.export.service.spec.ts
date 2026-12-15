import { HttpStatus, StreamableFile } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import { FormTemplateType } from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { ProductionOrdersService } from '../production-orders/production-orders.service.js';
import { OrdersService } from './orders.service.js';

// `chainable` trả `any` vì không thể kiểu hoá chuỗi vô hạn; ép về `unknown` để lint không báo rò.
const chain = (queryRecords: unknown): unknown => chainable(queryRecords);

// puppeteer chỉ có bản ESM nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class PdfRendererService {},
}));

const MAX_EXPORT_ROWS = 10_000;
const MAX_SUMMARY_PDF_ORDERS = 1_000;

describe('OrdersService (exports)', () => {
  let service: OrdersService;
  let mockDb: { select: Mock };
  let pdfRendererService: { render: Mock };

  const selectReturns = (...queryRecordSets: unknown[][]) => {
    for (const queryRecords of queryRecordSets) {
      mockDb.select.mockReturnValueOnce(chain(queryRecords));
    }
  };

  const renderedContext = () => {
    const [, context] = pdfRendererService.render.mock.calls[0] as [
      FormTemplateType,
      Record<string, unknown>,
    ];
    return context;
  };

  beforeEach(async () => {
    mockDb = { select: vi.fn() };
    pdfRendererService = {
      render: vi.fn().mockResolvedValue(Buffer.from('%PDF')),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: FilesService, useValue: {} },
        { provide: ProductionOrdersService, useValue: {} },
        { provide: PdfRendererService, useValue: pdfRendererService },
      ],
    }).compile();
    service = moduleRef.get(OrdersService);
  });

  describe('exportOrdersExcel', () => {
    const trackingLine = {
      itemCode: 'SP0001',
      buyerPoNo: 'PO-1',
      customerCode: 'KH01',
      customerName: 'Khách thử',
      itemName: 'Sản phẩm thử',
      unitName: 'Cái',
      orderedQuantity: 2,
      unitPriceVnd: 1000,
      exchangeRate: 1,
      discountPercent: 0,
      lineTotalVnd: 2000,
      orderDate: new Date('2026-11-30T00:00:00Z'),
      dueDate: new Date('2026-12-30T00:00:00Z'),
      isFullyDelivered: false,
      invoiceNumbers: null,
      latestInvoiceDate: null,
      note: null,
    };

    it('returns an xlsx attachment named with the export time', async () => {
      mockDb.select.mockImplementation(() => chain([trackingLine]));

      const file = await service.exportOrdersExcel({});

      expect(file).toBeInstanceOf(StreamableFile);
      const { type, disposition } = file.getHeaders();
      expect(type).toContain('spreadsheetml');
      expect(disposition).toMatch(
        /^attachment; filename="theo-doi-don-hang-.+\.xlsx"$/,
      );
    });

    it('rejects more than 10,000 lines with 422 E330 instead of cutting them silently', async () => {
      const tooManyLines = Array.from(
        { length: MAX_EXPORT_ROWS + 1 },
        () => trackingLine,
      );
      mockDb.select.mockImplementation(() => chain(tooManyLines));

      await expect(service.exportOrdersExcel({})).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        response: { errorCode: ErrorCode.E330 },
      });
    });
  });

  describe('exportOrdersSummaryPdf', () => {
    const summaryOrder = (overrides: Record<string, unknown> = {}) => ({
      code: 'SO0001',
      orderDate: new Date('2026-11-10T05:00:00Z'),
      vatPercent: 10,
      vatAmount: 100,
      total: 1100,
      customerCode: 'KH01',
      customerName: 'Khách thử',
      customerAddress: 'Hà Nội',
      ...overrides,
    });

    it('rejects a filter that matches no order with 404 E057 and never renders', async () => {
      selectReturns([]);

      await expect(
        service.exportOrdersSummaryPdf({}, 'user-id'),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E057 },
      });
      expect(pdfRendererService.render).not.toHaveBeenCalled();
    });

    it('rejects more than 1,000 orders with 422 E330 and never renders', async () => {
      selectReturns(
        Array.from({ length: MAX_SUMMARY_PDF_ORDERS + 1 }, () =>
          summaryOrder(),
        ),
      );

      await expect(
        service.exportOrdersSummaryPdf({}, 'user-id'),
      ).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        response: { errorCode: ErrorCode.E330 },
      });
      expect(pdfRendererService.render).not.toHaveBeenCalled();
    });

    it('accepts exactly 1,000 orders', async () => {
      selectReturns(
        Array.from({ length: MAX_SUMMARY_PDF_ORDERS }, () => summaryOrder()),
        [{ fullName: 'Người lập' }],
      );

      await expect(
        service.exportOrdersSummaryPdf({}, 'user-id'),
      ).resolves.toBeInstanceOf(StreamableFile);
    });

    it('renders the ORDER_SUMMARY template with one numbered row per order and the totals', async () => {
      selectReturns(
        [
          summaryOrder(),
          summaryOrder({
            code: 'SO0002',
            orderDate: new Date('2026-11-20T05:00:00Z'),
            vatAmount: 0,
            vatPercent: 0,
            total: 500,
          }),
        ],
        [{ fullName: 'Người lập' }],
      );

      const file = await service.exportOrdersSummaryPdf({}, 'user-id');

      expect(pdfRendererService.render).toHaveBeenCalledWith(
        FormTemplateType.ORDER_SUMMARY,
        expect.any(Object),
      );
      const context = renderedContext();
      expect(context).toMatchObject({
        period_from: '10/11/2026',
        period_to: '20/11/2026',
        creator_name: 'Người lập',
        subtotal: '1.500',
        vat_amount: '100',
        grand_total: '1.600',
      });
      expect(context.orders).toMatchObject([
        { stt: 1, code: 'SO0001', amount: '1.000', grand_total: '1.100' },
        { stt: 2, code: 'SO0002', amount: '500', grand_total: '500' },
      ]);
      expect(file.getHeaders().type).toBe('application/pdf');
    });

    it('leaves the preparer name empty when the user no longer exists', async () => {
      selectReturns([summaryOrder()], []);

      await service.exportOrdersSummaryPdf({}, 'user-id');

      expect(renderedContext().creator_name).toBe('');
    });
  });

  describe('exportOrderPdf', () => {
    const detailOrder = {
      code: 'SO0001',
      buyerPoNo: null,
      note: null,
      paymentTerm: null,
      orderDate: new Date('2026-11-30T05:00:00Z'),
      dueDate: null,
      subtotal: 1000,
      discountAmount: 0,
      shippingFee: 0,
      vatPercent: 10,
      vatAmount: 100,
      total: 1100,
      approvedAt: null,
      approverName: null,
      salesStaffName: 'Nhân viên KD',
      contactName: null,
      customer: null,
    };

    it('rejects an unknown order with 404 E057 before reading the lines', async () => {
      selectReturns([]);

      await expect(service.exportOrderPdf('order-id')).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E057 },
      });
      expect(mockDb.select).toHaveBeenCalledTimes(1);
      expect(pdfRendererService.render).not.toHaveBeenCalled();
    });

    it('renders the ORDER template from the stored amounts and numbers the lines', async () => {
      selectReturns(
        [detailOrder],
        [
          {
            item: { code: 'SP01', name: 'Sản phẩm 1' },
            unit: { name: 'Cái' },
            quantity: 2,
            unitPrice: 500,
            lineTotal: 1000,
            note: null,
          },
          {
            item: { code: 'SP02', name: 'Sản phẩm 2' },
            unit: null,
            quantity: 1,
            unitPrice: 0,
            lineTotal: 0,
            note: 'ghi chú',
          },
        ],
      );

      await service.exportOrderPdf('order-id');

      expect(pdfRendererService.render).toHaveBeenCalledWith(
        FormTemplateType.ORDER,
        expect.any(Object),
      );
      const context = renderedContext();
      expect(context).toMatchObject({
        code: 'SO0001',
        order_date: '30/11/2026',
        due_date: '',
        customer_name: '',
        approver_name: '',
        approver_date: '',
        sales_staff_name: 'Nhân viên KD',
        has_discount: false,
        subtotal: '1.000',
        vat_amount: '100',
        grand_total: '1.100',
      });
      expect(context.items).toMatchObject([
        { stt: 1, item_code: 'SP01', unit_name: 'Cái' },
        { stt: 2, item_code: 'SP02', unit_name: '', note: 'ghi chú' },
      ]);
    });

    it('flags a discount only when the stored discount amount is positive', async () => {
      selectReturns([{ ...detailOrder, discountAmount: 50 }], []);

      await service.exportOrderPdf('order-id');

      expect(renderedContext()).toMatchObject({
        has_discount: true,
        discount_amount: '50',
      });
    });
  });
});
