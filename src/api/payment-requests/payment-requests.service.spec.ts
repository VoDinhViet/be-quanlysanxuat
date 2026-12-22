import { HttpStatus, StreamableFile } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import ExcelJS from 'exceljs';
import { vi, type Mock } from 'vitest';

import { XLSX_MIME } from '../../common/utils/excel.js';
import { OrderBy } from '../../constants/app.constant.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  Currency,
  PaymentRequestItemType,
  PaymentRequestLogAction,
  FileKind,
  PaymentRequestStatus,
  UploadType,
  paymentRequestFiles,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { PaymentRequestItemsService } from './payment-request-items.service.js';
import { getReceiptLineBillings } from './payment-requests.billing.query.js';
import { PaymentRequestsService } from './payment-requests.service.js';

vi.mock('./payment-requests.billing.query.js', async () => ({
  ...(await vi.importActual<object>('./payment-requests.billing.query.js')),
  getReceiptLineBillings: vi.fn(),
}));

const paymentRequestId = 'payment-request-id';

describe('PaymentRequestsService reads and files', () => {
  let service: PaymentRequestsService;
  let mockDb: {
    select: Mock;
    selectDistinct: Mock;
    transaction: Mock;
    query: {
      paymentRequests: { findFirst: Mock };
      paymentRequestLogs: { findMany: Mock };
    };
  };
  let tx: {
    select: Mock;
    delete: Mock;
    insert: Mock;
  };
  let deleteWhere: Mock;
  let insertedValues: Mock;
  let linkFiles: Mock;
  const receiptLineBillings = vi.mocked(getReceiptLineBillings);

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
  const argOf = (mock: Mock, callIndex = 0) =>
    (mock.mock.calls[callIndex] as unknown[])[0];

  beforeEach(async () => {
    deleteWhere = vi.fn(() => Promise.resolve(undefined));
    insertedValues = vi.fn(() => ({
      onConflictDoNothing: () => Promise.resolve(undefined),
    }));
    tx = {
      select: vi.fn(),
      delete: vi.fn(() => ({ where: deleteWhere })),
      insert: vi.fn(() => ({ values: insertedValues })),
    };
    mockDb = {
      select: vi.fn(),
      selectDistinct: vi.fn(() => chainable([])),
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
      query: {
        paymentRequests: { findFirst: vi.fn() },
        paymentRequestLogs: { findMany: vi.fn() },
      },
    };
    linkFiles = vi.fn(() => Promise.resolve());
    receiptLineBillings.mockResolvedValue([]);

    const moduleRef = await Test.createTestingModule({
      providers: [
        PaymentRequestsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles } },
        { provide: PaymentRequestItemsService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(PaymentRequestsService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('getPaymentRequests', () => {
    const listedRow = {
      id: paymentRequestId,
      code: 'YCTT-00001',
      supplier: {
        id: 'supplier-id',
        code: 'NCC001',
        name: 'Nhà cung cấp A',
        phoneNumber: null,
        email: null,
        address: 'HCM',
        internalNote: 'must not leak',
      },
      currency: Currency.VND,
      exchangeRate: 1,
      purchaseOrderTotalAmount: 16000,
      advancePaymentAmount: 0,
      requestedAmount: 16000,
      extraCost: 0,
      extraCostNote: null,
      supplierInvoiceNo: null,
      isUrgent: false,
      status: PaymentRequestStatus.DRAFT,
      createdAt: new Date('2026-11-30T03:00:00Z'),
    };

    const listedOrder = (id: string, code: string) => ({
      paymentRequestId,
      purchaseOrder: {
        id,
        code,
        orderDate: new Date('2026-11-30'),
        paymentTerm: 'NET_30',
        expectedDate: null,
        assignedUser: null,
        note: 'must not leak',
      },
    });

    it('returns only the exposed fields of each request, with the pagination of the count', async () => {
      mockDb.select
        .mockReturnValueOnce(chainable([listedRow]))
        .mockReturnValueOnce(chainable([{ total: 5 }]));
      mockDb.selectDistinct.mockReturnValueOnce(
        chainable([
          listedOrder('second-order-id', 'DMH-00002'),
          listedOrder('purchase-order-id', 'DMH-00001'),
        ]),
      );

      const page = await service.getPaymentRequests({
        limit: 2,
        page: 2,
        order: OrderBy.ASC,
      });

      expect(page.data).toHaveLength(1);
      expect(page.data[0]).toMatchObject({
        id: paymentRequestId,
        code: 'YCTT-00001',
        requestedAmount: 16000,
        purchaseOrders: [{ code: 'DMH-00001' }, { code: 'DMH-00002' }],
        supplier: { name: 'Nhà cung cấp A' },
      });
      expect(page.data[0].purchaseOrders[0]).not.toHaveProperty('note');
      expect(page.data[0].supplier).not.toHaveProperty('internalNote');
      expect(page.pagination).toMatchObject({
        totalRecords: 5,
        totalPages: 3,
        currentPage: 2,
        limit: 2,
      });
    });

    it('runs the page query and the count query together', async () => {
      mockDb.select
        .mockReturnValueOnce(chainable([]))
        .mockReturnValueOnce(chainable([{ total: 0 }]));

      const page = await service.getPaymentRequests({
        limit: 20,
        page: 1,
        order: OrderBy.ASC,
      });

      expect(mockDb.select).toHaveBeenCalledTimes(2);
      expect(page.data).toEqual([]);
      expect(page.pagination.totalRecords).toBe(0);
    });
  });

  describe('getPaymentRequest', () => {
    // Dòng đủ field: schema response bắt buộc đủ, thiếu field là lỗi 500.
    const purchaseOrder = (overrides: Record<string, unknown> = {}) => ({
      id: 'purchase-order-id',
      code: 'DMH-00001',
      orderDate: new Date('2026-11-30'),
      expectedDate: null,
      paymentTerm: null,
      note: 'Ghi chú đơn mua',
      advancePaymentNote: null,
      otherCostNote: null,
      assignedUser: null,
      ...overrides,
    });
    const goodsItem = (overrides: Record<string, unknown> = {}) => ({
      id: 'item-1',
      itemType: PaymentRequestItemType.RECEIPT,
      inventoryReceiptId: 'receipt-id',
      inventoryReceiptItemId: 'receipt-item-1',
      billedQuantity: 10,
      unitPrice: 1000,
      vatPercent: 10,
      subtotal: 10000,
      vatAmount: 1000,
      amount: 11000,
      purchaseOrder: purchaseOrder(),
      ...overrides,
    });
    const orderItem = (itemType: PaymentRequestItemType, amount: number) => ({
      id: itemType,
      itemType,
      inventoryReceiptId: null,
      inventoryReceiptItemId: null,
      billedQuantity: null,
      unitPrice: null,
      vatPercent: null,
      subtotal: 0,
      vatAmount: 0,
      amount,
      purchaseOrder: purchaseOrder(),
    });
    const receiptLine = (overrides: Record<string, unknown> = {}) =>
      ({
        inventoryReceiptItemId: 'receipt-item-1',
        receiptCode: 'PNK-00001',
        supplyCode: 'VT001',
        supplyName: 'Vật tư 1',
        unit: 'Bộ',
        quotationUnit: null,
        orderedQuantity: 12,
        receivedQuantity: 10,
        unbilledQuantity: 0,
        ...overrides,
      }) as never;
    const paymentRequestRow = (
      items: Record<string, unknown>[],
      overrides: Record<string, unknown> = {},
    ) => ({
      id: paymentRequestId,
      code: 'YCTT-00001',
      status: PaymentRequestStatus.DRAFT,
      currency: Currency.VND,
      exchangeRate: 1,
      requestedAmount: 12500,
      advancePaymentAmount: 6000,
      extraCost: 2500,
      extraCostNote: null,
      dueDate: new Date('2026-12-30'),
      note: null,
      supplierInvoiceNo: null,
      isUrgent: false,
      createdAt: new Date('2026-11-30T03:00:00Z'),
      sentAt: null,
      rejectedAt: null,
      rejectionReason: null,
      paidAt: null,
      cancelledAt: null,
      cancellationReason: null,
      sentByUser: null,
      rejectedByUser: null,
      paidByUser: null,
      cancelledByUser: null,
      creatorBy: null,
      supplier: {
        id: 'supplier-id',
        code: 'NCC001',
        name: 'NCC A',
        address: 'HCM',
        phoneNumber: null,
        email: null,
      },
      items,
      files: [],
      ...overrides,
    });

    it('rejects an unknown request with 404 E157', async () => {
      mockDb.query.paymentRequests.findFirst.mockResolvedValue(undefined);

      expect(
        await errorOf(service.getPaymentRequest(paymentRequestId)),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E157 });
    });

    it('sums the goods lines and lists them before the order adjustments', async () => {
      mockDb.query.paymentRequests.findFirst.mockResolvedValue(
        paymentRequestRow([
          orderItem(PaymentRequestItemType.OTHER_COST, 5000),
          orderItem(PaymentRequestItemType.ADVANCE_PAYMENT, -6000),
          goodsItem(),
        ]),
      );
      receiptLineBillings.mockResolvedValue([receiptLine()]);

      const detail = await service.getPaymentRequest(paymentRequestId);

      expect(receiptLineBillings).toHaveBeenCalledWith(mockDb, {
        receiptItemIds: ['receipt-item-1'],
      });
      expect(detail).toMatchObject({
        purchaseOrderTotalAmount: 16000,
        subtotal: 10000,
        vatAmount: 1000,
        vatByRate: [{ vatPercent: 10, vatAmount: 1000 }],
        otherCost: 5000,
        purchaseOrderNote: 'Ghi chú đơn mua',
        purchaseOrders: [{ code: 'DMH-00001' }],
      });
      expect(detail.items).toEqual([
        expect.objectContaining({
          itemType: PaymentRequestItemType.RECEIPT,
          purchaseOrderCode: 'DMH-00001',
          receiptCode: 'PNK-00001',
          supplyCode: 'VT001',
          supplyName: 'Vật tư 1',
          unit: 'Bộ',
          orderedQty: 12,
          receivedQty: 10,
          billedQuantity: 10,
          unitPrice: 1000,
          lineTotal: 10000,
          amountWithVat: 11000,
        }),
        expect.objectContaining({ receiptCode: null, amountWithVat: 5000 }),
        expect.objectContaining({ receiptCode: null, amountWithVat: -6000 }),
      ]);
    });

    it('lists each purchase order once by code, joins their notes and splits VAT by rate', async () => {
      const secondOrder = purchaseOrder({
        id: 'second-order-id',
        code: 'DMH-00002',
        note: 'Giao gấp',
      });
      mockDb.query.paymentRequests.findFirst.mockResolvedValue(
        paymentRequestRow([
          goodsItem({
            id: 'item-2',
            inventoryReceiptItemId: 'receipt-item-2',
            vatPercent: 8,
            vatAmount: 800,
            purchaseOrder: secondOrder,
          }),
          goodsItem(),
          orderItem(PaymentRequestItemType.OTHER_COST, 5000),
        ]),
      );

      const detail = await service.getPaymentRequest(paymentRequestId);

      expect(detail.purchaseOrders.map((order) => order.code)).toEqual([
        'DMH-00001',
        'DMH-00002',
      ]);
      expect(detail.purchaseOrderNote).toBe('Ghi chú đơn mua · Giao gấp');
      expect(detail.vatByRate).toEqual([
        { vatPercent: 8, vatAmount: 800 },
        { vatPercent: 10, vatAmount: 1000 },
      ]);
      expect(detail.vatAmount).toBe(1800);
    });

    it('lists the attached files and the people behind each step', async () => {
      mockDb.query.paymentRequests.findFirst.mockResolvedValue(
        paymentRequestRow([goodsItem()], {
          files: [
            {
              file: {
                id: 'file-id',
                storageKey: 'uploads/a.png',
                thumbnailStorageKey: null,
                originalName: 'a.png',
                mimetype: 'image/png',
                size: 1024,
                type: UploadType.PAYMENT_REQUEST_DOCUMENT,
                kind: FileKind.IMAGE,
                createdAt: new Date('2026-11-30T03:00:00Z'),
              },
            },
          ],
          sentByUser: { id: 'sender-id', code: 'NV1', fullName: 'Người gửi' },
          creatorBy: null,
        }),
      );

      const detail = await service.getPaymentRequest(paymentRequestId);

      expect(detail.files).toHaveLength(1);
      expect(detail.sentBy).toMatchObject({ id: 'sender-id' });
      expect(detail.createdBy).toBeNull();
    });
  });

  describe('getPaymentRequestLogs', () => {
    it('rejects an unknown request with 404 E157 before reading logs', async () => {
      mockDb.select.mockReturnValueOnce(chainable([]));

      expect(
        await errorOf(
          service.getPaymentRequestLogs(paymentRequestId, {
            limit: 20,
            page: 1,
            order: OrderBy.ASC,
          }),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E157 });
      expect(mockDb.query.paymentRequestLogs.findMany).not.toHaveBeenCalled();
    });

    it('pages the logs newest first and counts them', async () => {
      mockDb.select
        .mockReturnValueOnce(chainable([{ id: paymentRequestId }]))
        .mockReturnValueOnce(chainable([{ total: 7 }]));
      mockDb.query.paymentRequestLogs.findMany.mockResolvedValue([
        {
          id: 'log-id',
          action: PaymentRequestLogAction.SENT,
          content: 'Đề nghị thanh toán',
          performerBy: { id: 'user-id', code: 'NV1', fullName: 'Người gửi' },
          createdAt: new Date('2026-11-30T03:00:00Z'),
          paymentRequestId: 'must not leak',
        },
      ]);

      const page = await service.getPaymentRequestLogs(paymentRequestId, {
        limit: 5,
        page: 2,
        order: OrderBy.ASC,
      });

      const queryArgs = argOf(mockDb.query.paymentRequestLogs.findMany) as {
        limit: number;
        offset: number;
        with: unknown;
      };
      expect(queryArgs).toMatchObject({
        limit: 5,
        offset: 5,
        with: { performerBy: true },
      });
      expect(page.data).toEqual([
        expect.objectContaining({
          id: 'log-id',
          action: PaymentRequestLogAction.SENT,
          performerBy: expect.objectContaining({ id: 'user-id' }) as unknown,
        }),
      ]);
      expect(page.data[0]).not.toHaveProperty('paymentRequestId');
      expect(page.pagination).toMatchObject({
        totalRecords: 7,
        totalPages: 2,
        currentPage: 2,
      });
    });
  });

  describe('updatePaymentRequestFiles', () => {
    const lockStatus = (status: PaymentRequestStatus | null) =>
      tx.select.mockReturnValueOnce(chainable(status ? [{ status }] : []));

    it('links the files once each before opening the transaction', async () => {
      lockStatus(PaymentRequestStatus.DRAFT);

      await service.updatePaymentRequestFiles(paymentRequestId, {
        fileIds: ['file-a', 'file-b', 'file-a'],
      });

      expect(linkFiles).toHaveBeenCalledWith(['file-a', 'file-b']);
      expect(linkFiles.mock.invocationCallOrder[0]).toBeLessThan(
        mockDb.transaction.mock.invocationCallOrder[0],
      );
    });

    it('stops before the transaction when a file does not exist', async () => {
      linkFiles.mockRejectedValue(
        new AppException(ErrorCode.E042, HttpStatus.NOT_FOUND),
      );

      expect(
        await errorOf(
          service.updatePaymentRequestFiles(paymentRequestId, {
            fileIds: ['missing-file'],
          }),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E042 });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects an unknown request with 404 E157 and changes no link', async () => {
      lockStatus(null);

      expect(
        await errorOf(
          service.updatePaymentRequestFiles(paymentRequestId, {
            fileIds: ['file-a'],
          }),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E157 });
      expect(tx.delete).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('rejects a cancelled request with 409 E158 and changes no link', async () => {
      lockStatus(PaymentRequestStatus.CANCELLED);

      expect(
        await errorOf(
          service.updatePaymentRequestFiles(paymentRequestId, {
            fileIds: ['file-a'],
          }),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E158 });
      expect(tx.delete).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it.each([
      PaymentRequestStatus.DRAFT,
      PaymentRequestStatus.PENDING,
      PaymentRequestStatus.REJECTED,
      PaymentRequestStatus.PAID,
    ])(
      'on a %s request drops the files left out and adds the new ones',
      async (status) => {
        lockStatus(status);

        await service.updatePaymentRequestFiles(paymentRequestId, {
          fileIds: ['file-a', 'file-b'],
        });

        expect(tx.delete).toHaveBeenCalledWith(paymentRequestFiles);
        expect(deleteWhere).toHaveBeenCalledTimes(1);
        expect(tx.insert).toHaveBeenCalledWith(paymentRequestFiles);
        expect(argOf(insertedValues)).toEqual([
          { paymentRequestId, fileId: 'file-a' },
          { paymentRequestId, fileId: 'file-b' },
        ]);
      },
    );

    it('removes every file and inserts nothing for an empty list', async () => {
      lockStatus(PaymentRequestStatus.DRAFT);

      await service.updatePaymentRequestFiles(paymentRequestId, {
        fileIds: [],
      });

      expect(tx.delete).toHaveBeenCalledWith(paymentRequestFiles);
      expect(tx.insert).not.toHaveBeenCalled();
    });
  });

  describe('exportPaymentRequests', () => {
    let limit: Mock;

    beforeEach(() => {
      limit = vi.fn(() => Promise.resolve([]));
      const chain: Record<string, Mock> = {};
      for (const name of [
        'from',
        'innerJoin',
        'leftJoin',
        'where',
        'orderBy',
      ]) {
        chain[name] = vi.fn(() => chain);
      }
      chain.limit = limit;
      mockDb.select.mockReturnValue(chain);
    });

    it('caps the file at 10000 requests without paging', async () => {
      await service.exportPaymentRequests({});

      expect(limit).toHaveBeenCalledWith(10_000);
    });

    it('answers an Excel file named after the export time', async () => {
      const file = await service.exportPaymentRequests({});

      expect(file).toBeInstanceOf(StreamableFile);
      expect(file.getHeaders()).toMatchObject({
        type: XLSX_MIME,
        disposition: expect.stringMatching(
          /^attachment; filename="yeu-cau-thanh-toan-.+\.xlsx"$/,
        ) as string,
      });
    });

    it('writes one worksheet row per request under the header', async () => {
      limit.mockResolvedValue([
        {
          id: paymentRequestId,
          code: 'YCTT-00001',
          supplier: { name: 'NCC A', code: 'NCC001' },
          requestedAmount: 16000,
          extraCost: 0,
          extraCostNote: null,
          dueDate: new Date('2026-12-30T00:00:00Z'),
          status: PaymentRequestStatus.PAID,
          paidAt: new Date('2026-12-01T03:00:00Z'),
          cancellationReason: null,
          supplierInvoiceNo: 'HD-1',
          currency: Currency.VND,
          isUrgent: true,
          note: null,
          creatorName: null,
          createdAt: new Date('2026-11-30T03:00:00Z'),
        },
      ]);

      mockDb.selectDistinct.mockReturnValueOnce(
        chainable(
          ['DMH-00002', 'DMH-00001'].map((code) => ({
            paymentRequestId,
            purchaseOrder: { id: code, code, note: null },
          })),
        ),
      );

      const file = await service.exportPaymentRequests({});

      const workbook = new ExcelJS.Workbook();
      const chunks: Buffer[] = [];
      for await (const chunk of file.getStream()) {
        chunks.push(chunk as Buffer);
      }
      await workbook.xlsx.load(Buffer.concat(chunks) as never);
      const worksheet = workbook.worksheets[0];
      expect(worksheet.name).toBe('Yêu cầu thanh toán');
      expect(worksheet.rowCount).toBe(2);
      expect(worksheet.getRow(2).getCell(1).value).toBe('YCTT-00001');
      expect(worksheet.getRow(2).values).toContain('DMH-00001, DMH-00002');
      expect(worksheet.getRow(2).getCell(11).value).toBe('Gấp');
      expect(worksheet.getRow(2).getCell(12).value).toBe('Đã thanh toán');
    });
  });
});
