import { HttpStatus, StreamableFile } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import {
  buildXlsxBuffer,
  EXPORT_ROW_LIMIT,
  XLSX_MIME,
} from '../../common/utils/excel.js';
import { formatDecimal } from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  FileKind,
  InventoryDocumentStatus,
  InventoryReceiptType,
  ReceiptStockKind,
  StockQualityStatus,
  SuppliedByParty,
  UploadType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { FormTemplateType } from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import { IqcService } from '../iqc/iqc.service.js';
import {
  getReceiptBillingStatuses,
  getReceiptLineBillings,
} from '../payment-requests/payment-requests.billing.query.js';
import { PaymentRequestsService } from '../payment-requests/payment-requests.service.js';
import { getReturnedQuantityByReceiptItemId } from '../supplier-returns/supplier-returns.query.js';
import { INVENTORY_RECEIPT_EXPORT_COLUMNS } from './inventory-receipts.export.js';
import {
  getPurchaseOrderIdsByReceiptIds,
  getPurchaseSourcesByReceiptId,
} from './inventory-receipts.query.js';
import { InventoryReceiptsService } from './inventory-receipts.service.js';
import { OrderBy } from '../../constants/app.constant.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));
vi.mock('../files/files.service.js', () => ({ FilesService: class {} }));
vi.mock('../inventory/inventory-posting.service.js', () => ({
  InventoryPostingService: class {},
}));
vi.mock('../iqc/iqc.service.js', () => ({ IqcService: class {} }));
vi.mock('../payment-requests/payment-requests.service.js', () => ({
  PaymentRequestsService: class {},
}));
vi.mock('../../common/utils/excel.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/excel.js')),
  buildXlsxBuffer: vi.fn(),
}));
vi.mock('./inventory-receipts.query.js', async () => ({
  ...(await vi.importActual<object>('./inventory-receipts.query.js')),
  getPurchaseOrderIdsByReceiptIds: vi.fn(),
  getPurchaseSourcesByReceiptId: vi.fn(),
  receiptIdsOfPurchaseOrder: vi.fn(() => 'receipt-ids-of-purchase-order'),
}));
vi.mock('../payment-requests/payment-requests.billing.query.js', async () => ({
  ...(await vi.importActual<object>(
    '../payment-requests/payment-requests.billing.query.js',
  )),
  getReceiptBillingStatuses: vi.fn(),
  getReceiptLineBillings: vi.fn(),
}));
vi.mock('../supplier-returns/supplier-returns.query.js', () => ({
  getReturnedQuantityByReceiptItemId: vi.fn(),
}));
// Các truy vấn con tồn kho là SQL, chỉ cần đưa ra cột thật để phần `join` dựng được.
vi.mock('../inventory/item-stock.query.js', async () => {
  const { items } = await vi.importActual<{ items: { id: unknown } }>(
    '../../database/schemas/index.js',
  );
  return {
    onHandQuantityByItemSubquery: vi.fn(() => ({ itemId: items.id })),
    jobIssueDemandSubquery: vi.fn(() => ({ itemId: items.id })),
    itemStockColumns: vi.fn(() => ({})),
  };
});
vi.mock('../inventory/available-quantity.query.js', async () => {
  const { items } = await vi.importActual<{ items: { id: unknown } }>(
    '../../database/schemas/index.js',
  );
  return {
    availableQuantityByItemSubquery: vi.fn(() => ({
      itemId: items.id,
      availableQuantity: items.id,
    })),
  };
});

const receiptId = 'receipt-id';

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

// Dòng đủ field: schema response bắt buộc đủ, thiếu field là lỗi 500.
const fullFile = (id: string) => ({
  id,
  storageKey: `uploads/${id}.png`,
  thumbnailStorageKey: null,
  originalName: `${id}.png`,
  mimetype: 'image/png',
  size: 1024,
  type: UploadType.SUPPLY_IMAGE,
  kind: FileKind.IMAGE,
  createdAt: new Date('2026-11-28T03:00:00Z'),
});

// Dòng đủ field: schema response bắt buộc đủ, thiếu field là lỗi 500.
const fullItem = (overrides: Record<string, unknown> = {}) => ({
  id: 'item-1',
  code: 'VT01',
  revision: 'A',
  name: 'Vật tư 1',
  ...overrides,
});

const receiptEntity = (overrides: Record<string, unknown> = {}) => ({
  id: receiptId,
  code: 'PNK-2026-0001',
  receiptType: InventoryReceiptType.PURCHASE,
  stockKind: ReceiptStockKind.MATERIAL,
  suppliedBy: SuppliedByParty.PURCHASED,
  status: InventoryDocumentStatus.POSTED,
  requiresIqc: false,
  receiptDate: new Date('2026-11-28T00:00:00Z'),
  createdAt: new Date('2026-11-28T03:00:00Z'),
  updatedAt: new Date('2026-11-29T10:00:00Z'),
  postedAt: new Date('2026-11-29T10:00:00Z'),
  confirmedAt: null,
  reason: null,
  note: null,
  supplier: {
    id: 'supplier-id',
    code: 'NCC-01',
    name: 'Công ty A',
    address: 'Hà Nội',
    taxCode: '0101',
  },
  partner: null,
  purchaseRequest: null,
  productionOrder: null,
  productionJob: null,
  confirmerBy: null,
  creatorBy: { id: 'creator-id', code: 'NV-01', fullName: 'Người lập' },
  posterBy: { id: 'poster-id', code: 'NV-02', fullName: 'Thủ kho' },
  items: [],
  ...overrides,
});

describe('InventoryReceiptsService reading', () => {
  let service: InventoryReceiptsService;
  let mockDb: {
    query: Record<string, Record<string, Mock>>;
    select: Mock;
  };
  let renderPdf: Mock;
  const purchaseSources = vi.mocked(getPurchaseSourcesByReceiptId);
  const purchaseOrderIds = vi.mocked(getPurchaseOrderIdsByReceiptIds);
  const returnedQuantity = vi.mocked(getReturnedQuantityByReceiptItemId);
  const buildXlsx = vi.mocked(buildXlsxBuffer);

  // Các `db.select` theo thứ tự service gọi.
  const queueSelects = (...selectResults: unknown[]) => {
    mockDb.select.mockReset();
    mockDb.select.mockReturnValue(chainable([]));
    for (const selectResult of selectResults) {
      mockDb.select.mockReturnValueOnce(chainable(selectResult));
    }
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    renderPdf = vi.fn().mockResolvedValue(Buffer.from('pdf'));
    mockDb = {
      query: {
        inventoryReceipts: {
          findMany: vi.fn().mockResolvedValue([]),
          findFirst: vi.fn(),
        },
        purchaseRequests: { findFirst: vi.fn() },
        qualityInspections: { findFirst: vi.fn() },
      },
      select: chainableMock([{ total: 0 }]),
    };
    purchaseSources.mockResolvedValue(new Map());
    purchaseOrderIds.mockResolvedValue(new Map());
    returnedQuantity.mockResolvedValue(new Map());
    vi.mocked(getReceiptBillingStatuses).mockResolvedValue(new Map());
    vi.mocked(getReceiptLineBillings).mockResolvedValue([]);
    buildXlsx.mockResolvedValue(Buffer.from('xlsx'));

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryReceiptsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: {} },
        { provide: InventoryPostingService, useValue: {} },
        { provide: IqcService, useValue: {} },
        { provide: PaymentRequestsService, useValue: {} },
        { provide: PdfRendererService, useValue: { render: renderPdf } },
      ],
    }).compile();
    service = moduleRef.get(InventoryReceiptsService);
  });

  describe('getInventoryReceipts', () => {
    const list = (query: Record<string, unknown> = {}) =>
      service.getInventoryReceipts(
        { limit: 10, page: 2, order: OrderBy.ASC, ...query },
        ReceiptStockKind.MATERIAL,
      );

    it('pages the receipts and reports the total counted by the second query', async () => {
      mockDb.query.inventoryReceipts.findMany.mockResolvedValue([
        receiptEntity({ id: 'receipt-1' }),
      ]);
      queueSelects([{ total: 25 }]);

      const page = await list();

      const [queryArgs] = mockDb.query.inventoryReceipts.findMany.mock
        .calls[0] as [{ limit: number; offset: number }];
      expect(queryArgs).toMatchObject({ limit: 10, offset: 10 });
      expect(page.data.map((receipt) => receipt.id)).toEqual(['receipt-1']);
      expect(page.pagination).toMatchObject({
        limit: 10,
        currentPage: 2,
        totalRecords: 25,
        totalPages: 3,
        nextPage: 3,
        previousPage: 1,
      });
    });

    it('looks up the sources and purchase orders of the receipts on the page only', async () => {
      mockDb.query.inventoryReceipts.findMany.mockResolvedValue([
        receiptEntity({ id: 'receipt-1' }),
        receiptEntity({ id: 'receipt-2' }),
      ]);
      queueSelects([{ total: 2 }]);

      await list();

      expect(purchaseSources).toHaveBeenCalledWith(mockDb, [
        'receipt-1',
        'receipt-2',
      ]);
      expect(purchaseOrderIds).toHaveBeenCalledWith(mockDb, [
        'receipt-1',
        'receipt-2',
      ]);
    });

    it('lists the purchase orders of each receipt in id order and drops ids that no longer exist', async () => {
      mockDb.query.inventoryReceipts.findMany.mockResolvedValue([
        receiptEntity({ id: 'receipt-1' }),
        receiptEntity({ id: 'receipt-2' }),
      ]);
      purchaseOrderIds.mockResolvedValue(
        new Map([
          ['receipt-1', ['po-1', 'po-2']],
          ['receipt-2', ['po-gone']],
        ]),
      );
      // Thứ tự select: đếm tổng, rồi tên các đơn mua.
      queueSelects(
        [{ total: 2 }],
        [
          { id: 'po-2', code: 'DMH-2' },
          { id: 'po-1', code: 'DMH-1' },
        ],
      );

      const page = await list();

      expect(page.data[0].purchaseOrders).toEqual([
        { id: 'po-1', code: 'DMH-1' },
        { id: 'po-2', code: 'DMH-2' },
      ]);
      expect(page.data[1].purchaseOrders).toEqual([]);
    });

    it('returns an empty page without reading purchase orders when nothing matches', async () => {
      queueSelects([{ total: 0 }]);

      const page = await list();

      expect(page.data).toEqual([]);
      expect(page.pagination.totalRecords).toBe(0);
      expect(mockDb.select).toHaveBeenCalledTimes(1);
    });

    describe('PO / Lý do column', () => {
      const poOrReasonOf = async (
        receipt: Record<string, unknown>,
        sources?: string[],
      ) => {
        mockDb.query.inventoryReceipts.findMany.mockResolvedValue([
          receiptEntity(receipt),
        ]);
        if (sources) {
          purchaseSources.mockResolvedValue(new Map([[receiptId, sources]]));
        }
        queueSelects([{ total: 1 }]);

        const page = await list();
        return page.data[0].poOrReason;
      };

      it.each([InventoryReceiptType.OTHER, InventoryReceiptType.RETURN])(
        'shows the warehouse reason of a %s receipt, ignoring any purchase source',
        async (receiptType) => {
          expect(
            await poOrReasonOf({ receiptType, reason: 'Kiểm kê thừa' }, [
              'PO-KH-01',
            ]),
          ).toBe('Kiểm kê thừa');
        },
      );

      it('shows null for an OTHER receipt without a reason', async () => {
        expect(
          await poOrReasonOf({ receiptType: InventoryReceiptType.OTHER }),
        ).toBeNull();
      });

      it('joins several purchase sources of a purchase receipt with a comma', async () => {
        expect(await poOrReasonOf({}, ['PO-KH-01', 'Bù hàng lỗi'])).toBe(
          'PO-KH-01, Bù hàng lỗi',
        );
      });

      it('falls back to the purchase request of the receipt: buyer PO number, else its note', async () => {
        expect(
          await poOrReasonOf({
            purchaseRequest: {
              id: 'purchase-request-id',
              code: 'DNMH-1',
              note: 'Mua gấp',
              productionOrder: { order: { buyerPoNo: 'PO-KH-09' } },
            },
          }),
        ).toBe('PO-KH-09');
        expect(
          await poOrReasonOf({
            purchaseRequest: {
              id: 'purchase-request-id',
              code: 'DNMH-1',
              note: 'Mua gấp',
              productionOrder: null,
            },
          }),
        ).toBe('Mua gấp');
      });

      it('falls back to the buyer PO number of the production order, then to null', async () => {
        expect(
          await poOrReasonOf({
            productionOrder: {
              id: 'production-order-id',
              code: 'LSX-1',
              order: { buyerPoNo: 'PO-KH-77' },
            },
          }),
        ).toBe('PO-KH-77');
        expect(await poOrReasonOf({})).toBeNull();
      });
    });
  });

  describe('exportInventoryReceipts', () => {
    const exportReceipts = () =>
      service.exportInventoryReceipts({}, ReceiptStockKind.MATERIAL);

    it('asks for one row more than the limit and rejects a list over it with 422 E336', async () => {
      mockDb.query.inventoryReceipts.findMany.mockResolvedValue(
        Array.from({ length: EXPORT_ROW_LIMIT + 1 }, (_, position) =>
          receiptEntity({ id: `receipt-${position}` }),
        ),
      );

      expect(await errorOf(exportReceipts())).toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.E336,
      });
      const [queryArgs] = mockDb.query.inventoryReceipts.findMany.mock
        .calls[0] as [{ limit: number }];
      expect(queryArgs.limit).toBe(EXPORT_ROW_LIMIT + 1);
      expect(buildXlsx).not.toHaveBeenCalled();
    });

    it('accepts a list of exactly the limit', async () => {
      mockDb.query.inventoryReceipts.findMany.mockResolvedValue(
        Array.from({ length: EXPORT_ROW_LIMIT }, (_, position) =>
          receiptEntity({ id: `receipt-${position}` }),
        ),
      );

      await exportReceipts();

      expect(buildXlsx).toHaveBeenCalledTimes(1);
    });

    it('builds the sheet from the receipts with their purchase orders and source', async () => {
      mockDb.query.inventoryReceipts.findMany.mockResolvedValue([
        receiptEntity(),
      ]);
      purchaseOrderIds.mockResolvedValue(new Map([[receiptId, ['po-1']]]));
      purchaseSources.mockResolvedValue(new Map([[receiptId, ['PO-KH-01']]]));
      queueSelects([{ id: 'po-1', code: 'DMH-1' }]);

      const file = await exportReceipts();

      expect(buildXlsx).toHaveBeenCalledWith(
        'Phiếu nhập kho',
        INVENTORY_RECEIPT_EXPORT_COLUMNS,
        [
          {
            code: 'PNK-2026-0001',
            purchaseOrderCodes: ['DMH-1'],
            poOrReason: 'PO-KH-01',
            receiptDate: new Date('2026-11-28T00:00:00Z'),
            receiptType: InventoryReceiptType.PURCHASE,
            supplierName: 'Công ty A',
            status: InventoryDocumentStatus.POSTED,
          },
        ],
      );
      expect(file).toBeInstanceOf(StreamableFile);
      expect(file.getHeaders().type).toBe(XLSX_MIME);
      expect(file.getHeaders().disposition).toMatch(
        /^attachment; filename="inventory-receipts-\d{8}-\d{4}\.xlsx"$/,
      );
    });

    it('exports an empty sheet when no receipt matches', async () => {
      await exportReceipts();

      expect(buildXlsx).toHaveBeenCalledWith(
        'Phiếu nhập kho',
        INVENTORY_RECEIPT_EXPORT_COLUMNS,
        [],
      );
    });
  });

  describe('getInventoryReceipt', () => {
    // Dòng đủ field: schema response bắt buộc đủ, thiếu field là lỗi 500.
    const lineRow = (overrides: Record<string, unknown> = {}) => ({
      id: 'line-1',
      quantity: 10,
      qualityStatus: StockQualityStatus.OK,
      unitPrice: null,
      quotationQuantity: null,
      note: null,
      item: fullItem(),
      imageFile: null,
      unit: { id: 'unit-id', code: 'CAI', name: 'cái' },
      purchaseOrderItem: null,
      purchaseOrder: null,
      quotationUnit: null,
      onHand: 0,
      bomDemand: 0,
      fromStock: 0,
      available: 0,
      ...overrides,
    });
    const detail = () =>
      service.getInventoryReceipt(receiptId, ReceiptStockKind.MATERIAL);

    it('rejects an unknown receipt, or one of the other stock kind, with 404 E096', async () => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(undefined);

      expect(await errorOf(detail())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E096,
      });
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('returns the lines with the returned and actual quantity per line', async () => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue({
        ...receiptEntity(),
        files: [],
      });
      queueSelects([
        lineRow({ id: 'line-1', quantity: 10 }),
        lineRow({ id: 'line-2', quantity: 4 }),
        lineRow({ id: 'line-3', quantity: 4 }),
      ]);
      returnedQuantity.mockResolvedValue(
        new Map([
          ['line-1', 3],
          ['line-3', 9],
        ]),
      );

      const receipt = await detail();

      expect(returnedQuantity).toHaveBeenCalledWith(mockDb, receiptId);
      expect(
        receipt.items.map((line) => [
          line.returnedQuantity,
          line.actualQuantity,
        ]),
      ).toEqual([
        [3, 7],
        [0, 4],
        // Trả nhiều hơn đã nhập thì thực nhập không âm.
        [9, 0],
      ]);
    });

    it('takes the ordered quotation quantity from the purchase order line', async () => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue({
        ...receiptEntity(),
        files: [],
      });
      queueSelects([
        lineRow({
          purchaseOrderItem: {
            id: 'po-line',
            quantity: 20,
            vatPercent: 8,
            quotationQuantity: 12,
          },
        }),
        lineRow({ id: 'line-2' }),
      ]);

      const receipt = await detail();

      expect(
        receipt.items.map((line) => line.orderedQuotationQuantity),
      ).toEqual([12, null]);
    });

    it('returns the purchase orders of the lines and the files of the receipt in order', async () => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue({
        ...receiptEntity(),
        files: [{ file: fullFile('file-1') }, { file: fullFile('file-2') }],
      });
      purchaseOrderIds.mockResolvedValue(new Map([[receiptId, ['po-1']]]));
      queueSelects([lineRow()], [], [{ id: 'po-1', code: 'DMH-1' }]);

      const receipt = await detail();

      expect(purchaseOrderIds).toHaveBeenCalledWith(mockDb, [receiptId]);
      expect(receipt.purchaseOrders).toEqual([{ id: 'po-1', code: 'DMH-1' }]);
      expect(receipt.files.map((file) => file.id)).toEqual([
        'file-1',
        'file-2',
      ]);
    });

    it('reads the job of the linked purchase request only when the receipt has one', async () => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue({
        ...receiptEntity(),
        files: [],
        purchaseRequestId: 'purchase-request-id',
      });
      mockDb.query.purchaseRequests.findFirst.mockResolvedValue({
        productionJobId: 'job-id',
      });
      queueSelects([lineRow()]);

      await detail();

      expect(mockDb.query.purchaseRequests.findFirst).toHaveBeenCalledTimes(1);
    });

    it('skips the purchase request lookup for a receipt without one', async () => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue({
        ...receiptEntity(),
        files: [],
        purchaseRequestId: null,
      });
      queueSelects([lineRow()]);

      await detail();

      expect(mockDb.query.purchaseRequests.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('getFinishedGoodsReceiptItems', () => {
    const itemRow = (overrides: Record<string, unknown> = {}) => ({
      id: 'line-1',
      quantity: 6,
      qualityStatus: StockQualityStatus.OK,
      unitPrice: null,
      note: 'ghi chú',
      item: fullItem({ id: 'item-fg', code: 'TP01', name: 'Thành phẩm 1' }),
      imageFile: fullFile('image-id'),
      unit: { id: 'unit-id', code: 'BO', name: 'bộ' },
      ...overrides,
    });
    const listItems = () =>
      service.getFinishedGoodsReceiptItems(receiptId, {
        limit: 5,
        page: 1,
        order: OrderBy.ASC,
      });

    it('rejects an unknown receipt, or a material one, with 404 E096 before reading lines', async () => {
      queueSelects([]);

      expect(await errorOf(listItems())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E096,
      });
      expect(mockDb.select).toHaveBeenCalledTimes(1);
    });

    it('pages the lines, nests the image under the item and reports the total', async () => {
      // Thứ tự select: kiểm tra phiếu, các dòng, tổng số dòng.
      queueSelects([{ id: receiptId }], [itemRow()], [{ total: 12 }]);

      const page = await listItems();

      expect(page.data).toHaveLength(1);
      expect(page.data[0]).toMatchObject({
        id: 'line-1',
        quantity: 6,
        note: 'ghi chú',
      });
      expect(page.data[0].item).toMatchObject({
        code: 'TP01',
        image: expect.objectContaining({ id: 'image-id' }) as unknown,
      });
      expect(page.pagination).toMatchObject({
        totalRecords: 12,
        totalPages: 3,
        nextPage: 2,
      });
    });
  });

  describe('exportInventoryReceiptPdf', () => {
    const lineForPdf = (overrides: Record<string, unknown> = {}) => ({
      item: { code: 'VT01', name: 'Vật tư 1' },
      unit: { name: 'cái' },
      quantity: 5,
      quotationQuantity: null,
      quotationUnit: null,
      purchaseOrderCode: 'DMH-1',
      note: null,
      ...overrides,
    });
    const printPdf = () =>
      service.exportInventoryReceiptPdf(receiptId, ReceiptStockKind.MATERIAL);
    const renderedContext = () =>
      (renderPdf.mock.calls[0] as unknown[])[1] as Record<string, unknown>;

    beforeEach(() => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(
        receiptEntity(),
      );
      mockDb.query.qualityInspections.findFirst.mockResolvedValue(undefined);
      queueSelects([lineForPdf()]);
    });

    it('rejects an unknown receipt, or one of the other stock kind, with 404 E096 and renders nothing', async () => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(undefined);

      expect(await errorOf(printPdf())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E096,
      });
      expect(renderPdf).not.toHaveBeenCalled();
    });

    it('renders the stock-in slip and names the file after the receipt code', async () => {
      const file = await printPdf();

      expect(renderPdf).toHaveBeenCalledWith(
        FormTemplateType.STOCK_IN_SLIP,
        expect.any(Object),
      );
      expect(file.getHeaders()).toMatchObject({
        type: 'application/pdf',
        disposition: 'attachment; filename="phieu-nhap-kho_PNK-2026-0001.pdf"',
      });
    });

    it('prints the header: date in Vietnam time, supplier block and the three signatures', async () => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(
        receiptEntity({
          // 20:00 UTC ngày 28/11 là 03:00 ngày 29/11 giờ VN.
          receiptDate: new Date('2026-11-28T20:00:00Z'),
        }),
      );
      mockDb.query.qualityInspections.findFirst.mockResolvedValue({
        inspectorBy: { fullName: 'Nhân viên QC' },
        startedAt: new Date('2026-11-28T08:00:00Z'),
      });

      await printPdf();

      expect(renderedContext()).toMatchObject({
        code: 'PNK-2026-0001',
        receipt_date: '29/11/2026',
        partner_title: 'Thông tin nhà cung cấp',
        partner_name: 'Công ty A',
        partner_address: 'Hà Nội',
        partner_tax_code: '0101',
        creator_name: 'Người lập',
        creator_date: '28/11/2026',
        qc_name: 'Nhân viên QC',
        qc_date: '28/11/2026',
        poster_name: 'Thủ kho',
        poster_date: '29/11/2026',
      });
    });

    it('prints the partner block for a receipt with a partner instead of a supplier', async () => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(
        receiptEntity({
          receiptType: InventoryReceiptType.RETURN,
          reason: 'Khách trả',
          supplier: null,
          partner: { name: 'Khách B', address: null, taxCode: null },
        }),
      );

      await printPdf();

      expect(renderedContext()).toMatchObject({
        partner_title: 'Thông tin khách hàng',
        partner_label: 'Tên khách hàng',
        partner_name: 'Khách B',
        partner_address: '',
        partner_tax_code: '',
        source: 'Khách trả',
      });
    });

    it('leaves the signatures and the partner blank when nobody has signed or there is no partner', async () => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(
        receiptEntity({
          supplier: null,
          creatorBy: null,
          posterBy: null,
          postedAt: null,
        }),
      );

      await printPdf();

      expect(renderedContext()).toMatchObject({
        partner_name: '',
        creator_name: '',
        qc_name: '',
        qc_date: '',
        poster_name: '',
        poster_date: '',
      });
    });

    it('lists the distinct purchase order codes of the lines and the source of the receipt', async () => {
      queueSelects([
        lineForPdf({ purchaseOrderCode: 'DMH-1' }),
        lineForPdf({ purchaseOrderCode: 'DMH-2' }),
        lineForPdf({ purchaseOrderCode: 'DMH-1' }),
        lineForPdf({ purchaseOrderCode: null }),
      ]);
      purchaseSources.mockResolvedValue(new Map([[receiptId, ['PO-KH-01']]]));

      await printPdf();

      expect(purchaseSources).toHaveBeenCalledWith(mockDb, [receiptId]);
      expect(renderedContext()).toMatchObject({
        purchase_order_codes: 'DMH-1, DMH-2',
        source: 'PO-KH-01',
      });
    });

    it('numbers the lines and shows the converted quantity only when the line has one', async () => {
      queueSelects([
        lineForPdf({
          quantity: 5,
          quotationQuantity: 2.5,
          quotationUnit: 'cuộn',
          note: 'Nhập đợt 1',
        }),
        lineForPdf({ item: { code: 'VT02', name: 'Vật tư 2' }, unit: null }),
      ]);

      await printPdf();

      expect(renderedContext().receipt_items).toEqual([
        {
          stt: 1,
          item_code: 'VT01',
          item_name: 'Vật tư 1',
          unit_name: 'cái',
          quantity: formatDecimal(5),
          converted_quantity: `${formatDecimal(2.5)} cuộn`,
          note: 'Nhập đợt 1',
        },
        {
          stt: 2,
          item_code: 'VT02',
          item_name: 'Vật tư 2',
          unit_name: '',
          quantity: formatDecimal(5),
          converted_quantity: '-',
          note: '',
        },
      ]);
    });
  });
});
