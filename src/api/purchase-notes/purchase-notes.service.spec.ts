import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { vi } from 'vitest';

import { inventoryReceipts } from '../../database/schemas/index.js';
import { PurchaseNotesService } from './purchase-notes.service.js';

type NoteRow = { id: string; code: string; note: string | null };

// Mỗi `select` nhận kết quả kế tiếp trong hàng đợi, đúng thứ tự service gọi (kể cả hai truy vấn
// song song trong `Promise.all`, được gọi theo thứ tự khai báo).
describe('PurchaseNotesService', () => {
  let service: PurchaseNotesService;
  let queuedResults: unknown[];
  let selectedTables: unknown[];
  const mockDb = { select: vi.fn() };

  const noteRow = (code: string, note: string | null = null): NoteRow => ({
    id: `${code}-id`,
    code,
    note,
  });

  beforeEach(async () => {
    queuedResults = [];
    selectedTables = [];
    mockDb.select.mockReset();
    mockDb.select.mockImplementation(() => {
      const proxy: unknown = new Proxy(
        {},
        {
          get: (_target, property) =>
            property === 'then'
              ? (resolve: (value: unknown) => void) =>
                  resolve(queuedResults.shift())
              : property === 'from'
                ? (table: unknown) => {
                    selectedTables.push(table);
                    return proxy;
                  }
                : () => proxy,
        },
      );
      return proxy;
    });
    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseNotesService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(PurchaseNotesService);
  });

  describe('getChainNotesFromRequest', () => {
    it('reads only the notes of the request itself when nothing is linked to it', async () => {
      queuedResults = [
        [], // dòng đề xuất
        [], // phiếu nhập gắn thẳng đề xuất
        [noteRow('PR-1', 'Cần gấp')],
      ];

      const chainNotes = await service.getChainNotesFromRequest('request-1');

      expect(mockDb.select).toHaveBeenCalledTimes(3);
      expect(chainNotes).toEqual({
        purchaseRequests: [noteRow('PR-1', 'Cần gấp')],
        quotations: [],
        purchaseOrders: [],
        inventoryReceipts: [],
      });
    });

    it('returns empty lists without failing when the request does not exist', async () => {
      queuedResults = [[], [], []];

      const chainNotes = await service.getChainNotesFromRequest('unknown-id');

      expect(chainNotes).toEqual({
        purchaseRequests: [],
        quotations: [],
        purchaseOrders: [],
        inventoryReceipts: [],
      });
    });

    it('follows the request lines to quotations, purchase orders and receipts', async () => {
      queuedResults = [
        [
          { itemId: 'line-1', requestId: 'request-1' },
          { itemId: 'line-1', requestId: 'request-1' },
          { itemId: 'line-2', requestId: 'request-1' },
        ],
        [
          { itemId: 'line-1', quotationId: 'quotation-1' },
          { itemId: 'line-2', quotationId: 'quotation-1' },
        ],
        [
          { itemId: 'line-1', orderId: 'order-1' },
          { itemId: 'line-2', orderId: 'order-1' },
        ],
        [{ receiptId: 'receipt-1', requestId: 'request-1' }],
        [{ receiptId: 'receipt-2', orderId: 'order-1' }],
        [noteRow('PR-1')],
        [noteRow('RFQ-1', 'Giá tốt')],
        [noteRow('DMH-1')],
        [noteRow('NK-1'), noteRow('NK-2')],
      ];

      const chainNotes = await service.getChainNotesFromRequest('request-1');

      expect(mockDb.select).toHaveBeenCalledTimes(9);
      expect(chainNotes.purchaseRequests.map((note) => note.code)).toEqual([
        'PR-1',
      ]);
      expect(chainNotes.quotations).toEqual([noteRow('RFQ-1', 'Giá tốt')]);
      expect(chainNotes.purchaseOrders.map((note) => note.code)).toEqual([
        'DMH-1',
      ]);
      expect(chainNotes.inventoryReceipts.map((note) => note.code)).toEqual([
        'NK-1',
        'NK-2',
      ]);
    });
  });

  describe('getChainNotesFromQuotation', () => {
    it('collects every request behind the quotation lines', async () => {
      queuedResults = [
        [
          { itemId: 'line-1', quotationId: 'quotation-1' },
          { itemId: 'line-2', quotationId: 'quotation-1' },
        ],
        [
          { itemId: 'line-1', requestId: 'request-1' },
          { itemId: 'line-2', requestId: 'request-2' },
        ],
        [{ orderId: 'order-1', quotationId: 'quotation-1' }], // DMH sinh từ báo giá
        [], // DMH chọn NCC đã báo giá
        [], // phiếu nhập gắn thẳng đề xuất
        [{ receiptId: 'receipt-1', orderId: 'order-1' }],
        [noteRow('PR-1'), noteRow('PR-2')],
        [noteRow('RFQ-1')],
        [noteRow('DMH-1')],
        [noteRow('NK-1')],
      ];

      const chainNotes =
        await service.getChainNotesFromQuotation('quotation-1');

      expect(mockDb.select).toHaveBeenCalledTimes(10);
      expect(chainNotes.purchaseRequests.map((note) => note.code)).toEqual([
        'PR-1',
        'PR-2',
      ]);
      expect(chainNotes.quotations.map((note) => note.code)).toEqual(['RFQ-1']);
    });

    it('skips the lookups that have nothing to start from', async () => {
      queuedResults = [[], [], [], [noteRow('RFQ-1')]];

      const chainNotes =
        await service.getChainNotesFromQuotation('quotation-1');

      // Không có dòng nào: bỏ truy vấn đề xuất, hai nguồn đơn mua vẫn chạy vì đã biết báo giá.
      expect(mockDb.select).toHaveBeenCalledTimes(4);
      expect(chainNotes.quotations).toEqual([noteRow('RFQ-1')]);
      expect(chainNotes.purchaseRequests).toEqual([]);
    });
  });

  describe('getChainNotesFromOrder', () => {
    it('merges the quotation of the order header with the quotations of its lines', async () => {
      queuedResults = [
        [{ itemId: 'line-1', orderId: 'order-1' }],
        [{ itemId: 'line-1', requestId: 'request-1' }],
        [{ orderId: 'order-1', quotationId: 'quotation-1' }],
        [{ orderId: 'order-1', quotationId: 'quotation-2' }],
        [],
        [{ receiptId: 'receipt-1', orderId: 'order-1' }],
        [noteRow('PR-1')],
        [noteRow('RFQ-1'), noteRow('RFQ-2')],
        [noteRow('DMH-1')],
        [noteRow('NK-1')],
      ];

      const chainNotes = await service.getChainNotesFromOrder('order-1');

      expect(chainNotes.quotations.map((note) => note.code)).toEqual([
        'RFQ-1',
        'RFQ-2',
      ]);
      expect(chainNotes.purchaseOrders.map((note) => note.code)).toEqual([
        'DMH-1',
      ]);
    });

    it('leaves out quotations for an order that was not made from one', async () => {
      queuedResults = [
        [{ itemId: 'line-1', orderId: 'order-1' }],
        [{ itemId: 'line-1', requestId: 'request-1' }],
        [{ orderId: 'order-1', quotationId: null }],
        [],
        [],
        [],
        [noteRow('PR-1')],
        [noteRow('DMH-1')],
      ];

      const chainNotes = await service.getChainNotesFromOrder('order-1');

      expect(mockDb.select).toHaveBeenCalledTimes(8);
      expect(chainNotes.quotations).toEqual([]);
      expect(chainNotes.inventoryReceipts).toEqual([]);
    });
  });

  describe('getChainNotesFromOrder without a request behind it', () => {
    it('never selects from inventory_receipts without a receipt or request id to filter by', async () => {
      queuedResults = [
        [], // dòng đơn mua không gắn dòng đề xuất nào
        [{ orderId: 'order-1', quotationId: null }],
        [],
        [], // phiếu nhập qua dòng đơn mua
        [noteRow('DMH-1')],
      ];

      const chainNotes = await service.getChainNotesFromOrder('order-1');

      // Không có id phiếu nhập hay đề xuất, `or(undefined, undefined)` bỏ cả WHERE và trả mọi phiếu nhập.
      expect(selectedTables).not.toContain(inventoryReceipts);
      expect(chainNotes.inventoryReceipts).toEqual([]);
      expect(chainNotes.purchaseOrders).toEqual([noteRow('DMH-1')]);
    });
  });

  describe('getChainNotesFromReceipt', () => {
    it('joins the request on the receipt header with the requests behind its order lines', async () => {
      queuedResults = [
        [{ receiptId: 'receipt-1', requestId: 'request-9' }],
        [{ receiptId: 'receipt-1', orderId: 'order-1' }],
        [{ itemId: 'line-1', orderId: 'order-1' }],
        [{ itemId: 'line-1', requestId: 'request-1' }],
        [{ orderId: 'order-1', quotationId: 'quotation-1' }],
        [{ orderId: 'order-1', quotationId: 'quotation-1' }],
        [noteRow('PR-9'), noteRow('PR-1')],
        [noteRow('RFQ-1')],
        [noteRow('DMH-1')],
        [noteRow('NK-1')],
      ];

      const chainNotes = await service.getChainNotesFromReceipt('receipt-1');

      expect(mockDb.select).toHaveBeenCalledTimes(10);
      expect(chainNotes.purchaseRequests.map((note) => note.code)).toEqual([
        'PR-9',
        'PR-1',
      ]);
      expect(chainNotes.inventoryReceipts.map((note) => note.code)).toEqual([
        'NK-1',
      ]);
    });

    it('reads a receipt with no order lines and no request as just itself', async () => {
      queuedResults = [
        [{ receiptId: 'receipt-1', requestId: null }],
        [],
        [noteRow('NK-1', 'Nhập lẻ')],
      ];

      const chainNotes = await service.getChainNotesFromReceipt('receipt-1');

      expect(chainNotes).toEqual({
        purchaseRequests: [],
        quotations: [],
        purchaseOrders: [],
        inventoryReceipts: [noteRow('NK-1', 'Nhập lẻ')],
      });
    });
  });

  it('keeps only id, code and note of every note row', async () => {
    queuedResults = [
      [],
      [],
      [{ ...noteRow('PR-1', 'Cần gấp'), createdAt: new Date(), cost: 5 }],
    ];

    const chainNotes = await service.getChainNotesFromRequest('request-1');

    expect(Object.keys(chainNotes.purchaseRequests[0]).sort()).toEqual([
      'code',
      'id',
      'note',
    ]);
  });
});
