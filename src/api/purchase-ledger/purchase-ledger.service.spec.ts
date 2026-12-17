import { StreamableFile } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { vi, type Mock } from 'vitest';

import { XLSX_MIME } from '../../common/utils/excel.js';
import { exportPurchaseLedgerReqSchema } from './schemas/export-purchase-ledger.req.schema.js';
import { getPurchaseLedgerReqSchema } from './schemas/get-purchase-ledger.req.schema.js';
import { PurchaseLedgerStatus } from './purchase-ledger.constant.js';
import { PurchaseLedgerService } from './purchase-ledger.service.js';

// Các subquery là SQL thật, kiểm ở e2e; ở đây chỉ cần cột để service ráp biểu thức.
vi.mock('./purchase-ledger.query.js', () => ({
  orderedQuantitySubquery: () => ({ orderedQuantity: sql`ordered_quantity` }),
  receivedQuantitySubquery: () => ({
    receivedQuantity: sql`received_quantity`,
  }),
  quotedQuantitySubquery: () => ({ quotedQuantity: sql`quoted_quantity` }),
  awardedSupplierSubquery: () => ({
    purchaseRequestItemId: sql`purchase_request_item_id`,
    supplierId: sql`supplier_id`,
    supplierCode: sql`supplier_code`,
    supplierName: sql`supplier_name`,
  }),
}));

type RecordedQuery = Record<string, Mock>;

describe('PurchaseLedgerService', () => {
  let service: PurchaseLedgerService;
  let selectQueries: RecordedQuery[];
  let queuedResults: unknown[][];

  // Mỗi `select` nhận kết quả kế tiếp trong hàng đợi; mọi bước dựng câu lệnh đều được ghi lại.
  const mockDb = {
    select: vi.fn(() => {
      const query: RecordedQuery = {};
      for (const step of [
        'from',
        'innerJoin',
        'leftJoin',
        'where',
        'groupBy',
        'orderBy',
        'limit',
        'offset',
      ]) {
        query[step] = vi.fn(() => proxy);
      }
      const proxy = new Proxy(query, {
        get: (target, property: string) =>
          property === 'then'
            ? (resolve: (value: unknown) => void) =>
                resolve(queuedResults.shift())
            : target[property],
      });
      selectQueries.push(query);
      return proxy;
    }),
  };

  // Dòng đủ field: schema response bắt buộc đủ, thiếu field là lỗi 500.
  const buildLedgerRow = (overrides: Record<string, unknown> = {}) => ({
    id: 'line-1',
    quantity: 10,
    note: null,
    item: {
      id: 'item-1',
      code: 'VT-1',
      revision: 'A',
      name: 'Vật tư 1',
      secretCost: 99,
    },
    imageFile: null,
    unit: { id: 'unit-1', code: 'CAI', name: 'Cái' },
    purchaseRequest: { id: 'pr-1', code: 'PR-1', internalField: 'x' },
    productionOrder: null,
    supplier: null,
    buyerPoNo: null,
    requestNote: 'Lý do',
    neededDate: new Date('2026-12-15'),
    createdAt: new Date('2026-11-30'),
    orderedQuantity: 0,
    receivedQuantity: 0,
    quotedQuantity: 0,
    status: PurchaseLedgerStatus.WAITING_TO_PURCHASE,
    ...overrides,
  });

  const readFile = async (file: StreamableFile) => {
    const chunks: Buffer[] = [];
    for await (const chunk of file.getStream()) {
      chunks.push(chunk as Buffer);
    }
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.concat(chunks) as never);
    return workbook.worksheets[0];
  };

  beforeEach(async () => {
    selectQueries = [];
    queuedResults = [];
    mockDb.select.mockClear();
    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseLedgerService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(PurchaseLedgerService);
  });

  describe('getPurchaseLedgers', () => {
    it('reads one page of lines and the total of the whole filter in two queries', async () => {
      queuedResults = [[buildLedgerRow()], [{ total: 45 }]];
      const query = getPurchaseLedgerReqSchema.parse({
        limit: 20,
        page: 3,
      });

      const ledgerPage = await service.getPurchaseLedgers(query);

      expect(mockDb.select).toHaveBeenCalledTimes(2);
      expect(selectQueries[0].limit).toHaveBeenCalledWith(20);
      expect(selectQueries[0].offset).toHaveBeenCalledWith(40);
      expect(selectQueries[1].limit).not.toHaveBeenCalled();
      expect(ledgerPage.data).toHaveLength(1);
      expect(ledgerPage.pagination).toMatchObject({
        totalRecords: 45,
        currentPage: 3,
        limit: 20,
        totalPages: 3,
      });
    });

    it('sorts once by request code then item code', async () => {
      queuedResults = [[], [{ total: 0 }]];

      await service.getPurchaseLedgers(getPurchaseLedgerReqSchema.parse({}));

      expect(selectQueries[0].orderBy).toHaveBeenCalledTimes(1);
      expect(selectQueries[0].orderBy.mock.calls[0] as unknown[]).toHaveLength(
        2,
      );
    });

    it('keeps only the fields of the response dto', async () => {
      queuedResults = [[buildLedgerRow()], [{ total: 1 }]];

      const ledgerPage = await service.getPurchaseLedgers(
        getPurchaseLedgerReqSchema.parse({}),
      );

      const [line] = ledgerPage.data as unknown as {
        item: Record<string, unknown>;
        purchaseRequest: Record<string, unknown>;
      }[];
      expect(line.item).not.toHaveProperty('secretCost');
      expect(line.purchaseRequest).not.toHaveProperty('internalField');
      expect(line).toMatchObject({
        id: 'line-1',
        requestNote: 'Lý do',
        status: PurchaseLedgerStatus.WAITING_TO_PURCHASE,
      });
    });

    it('returns an empty page with zero total when nothing matches', async () => {
      queuedResults = [[], [{ total: 0 }]];

      const ledgerPage = await service.getPurchaseLedgers(
        getPurchaseLedgerReqSchema.parse({ q: 'khong-co' }),
      );

      expect(ledgerPage.data).toEqual([]);
      expect(ledgerPage.pagination.totalRecords).toBe(0);
    });
  });

  describe('exportPurchaseLedgers', () => {
    const exportRow = (overrides: Record<string, unknown> = {}) => ({
      requestCode: 'PR-1',
      itemCode: 'VT-1',
      itemName: 'Vật tư 1',
      unitName: 'Cái',
      buyerPoNo: null,
      requestNote: 'Lý do',
      quantity: 10,
      quotedQuantity: 6,
      orderedQuantity: 6,
      receivedQuantity: 6,
      status: PurchaseLedgerStatus.RECEIVING,
      neededDate: new Date('2026-12-15T00:00:00Z'),
      note: 'Ghi chú dòng',
      createdAt: new Date('2026-11-30T05:30:00Z'),
      ...overrides,
    });

    it('returns an xlsx attachment with a dated file name', async () => {
      queuedResults = [[exportRow()]];

      const file = await service.exportPurchaseLedgers(
        exportPurchaseLedgerReqSchema.parse({}),
      );

      expect(file).toBeInstanceOf(StreamableFile);
      expect(file.options.type).toBe(XLSX_MIME);
      expect(file.options.disposition).toMatch(
        /^attachment; filename="so-cai-mua-hang-.+\.xlsx"$/,
      );
    });

    it('reads in one query without paging', async () => {
      queuedResults = [[]];

      await service.exportPurchaseLedgers(
        exportPurchaseLedgerReqSchema.parse({}),
      );

      expect(mockDb.select).toHaveBeenCalledTimes(1);
      expect(selectQueries[0].offset).not.toHaveBeenCalled();
      expect(selectQueries[0].limit).toHaveBeenCalledTimes(1);
    });

    it('writes the header and a row with the Vietnamese status label and Vietnam dates', async () => {
      queuedResults = [[exportRow()]];

      const sheet = await readFile(
        await service.exportPurchaseLedgers(
          exportPurchaseLedgerReqSchema.parse({}),
        ),
      );

      expect(sheet.name).toBe('Sổ cái mua hàng');
      expect(sheet.getRow(1).getCell(1).value).toBe('Mã đề xuất');
      const row = sheet.getRow(2);
      expect(row.getCell(1).value).toBe('PR-1');
      expect(row.getCell(5).value).toBe('Lý do');
      expect([6, 7, 8].map((column) => row.getCell(column).value)).toEqual([
        10, 6, 6,
      ]);
      expect(row.getCell(9).value).toBe('Nhập một phần');
      expect(row.getCell(10).value).toBe('15/12/2026');
      expect(row.getCell(12).value).toBe('30/11/2026 12:30');
    });

    it('prefers the buyer PO number over the request reason', async () => {
      queuedResults = [[exportRow({ buyerPoNo: 'PO-KH-9' })]];

      const sheet = await readFile(
        await service.exportPurchaseLedgers(
          exportPurchaseLedgerReqSchema.parse({}),
        ),
      );

      expect(sheet.getRow(2).getCell(5).value).toBe('PO-KH-9');
    });

    it.each([
      [PurchaseLedgerStatus.WAITING_TO_PURCHASE, 'Chờ mua'],
      [PurchaseLedgerStatus.QUOTING, 'Đang báo giá'],
      [PurchaseLedgerStatus.ORDERED, 'Đã đặt hàng'],
      [PurchaseLedgerStatus.RECEIVING, 'Nhập một phần'],
      [PurchaseLedgerStatus.COMPLETED, 'Hoàn tất'],
    ])('labels status %s as %s', async (status, label) => {
      queuedResults = [[exportRow({ status })]];

      const sheet = await readFile(
        await service.exportPurchaseLedgers(
          exportPurchaseLedgerReqSchema.parse({}),
        ),
      );

      expect(sheet.getRow(2).getCell(9).value).toBe(label);
    });

    it('writes only the header row when nothing matches', async () => {
      queuedResults = [[]];

      const sheet = await readFile(
        await service.exportPurchaseLedgers(
          exportPurchaseLedgerReqSchema.parse({}),
        ),
      );

      expect(sheet.rowCount).toBe(1);
    });

    // Các export khác (xem `common/utils/excel.ts`) báo E336 khi vượt trần, sổ mua vẫn cắt im lặng.
    it.todo(
      'GET /purchase-ledger/export kỳ vọng 422 E336 khi quá 10.000 dòng, thực tế cắt im lặng ở 10.000 dòng',
    );
  });
});
