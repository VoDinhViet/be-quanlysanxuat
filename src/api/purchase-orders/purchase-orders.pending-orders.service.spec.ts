import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { vi, type Mock } from 'vitest';

import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import {
  Currency,
  purchaseOrderItems,
  purchaseOrders,
} from '../../database/schemas/index.js';
import { chainableMock } from '../../test-utils/chainable-mock.js';
import { PaymentRequestItemsService } from '../payment-requests/payment-request-items.service.js';
import { PaymentRequestsService } from '../payment-requests/payment-requests.service.js';
import type { PurchaseOrderPendingLine } from './types/pending-order.type.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';

vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));

const DAY_MS = 24 * 60 * 60 * 1000;

const pendingLine = (
  overrides: Partial<PurchaseOrderPendingLine> = {},
): PurchaseOrderPendingLine => ({
  purchaseRequestItemId: 'purchase-request-item-id',
  quotationItemSupplierId: 'quotation-item-supplier-id',
  quantity: 10,
  unitPrice: 1000,
  quotationUnit: null,
  quotationQuantity: null,
  leadTimeDays: null,
  quantityAdjustmentReason: null,
  ...overrides,
});

describe('PurchaseOrdersService createPendingOrdersFromQuotation', () => {
  let service: PurchaseOrdersService;
  let insertedValues: Mock;
  let tx: { insert: Mock; select: Mock };
  const generateCode = vi.mocked(generateDocumentCode);

  const valuesOfInsert = (table: unknown) => {
    const position = tx.insert.mock.calls.findIndex(
      (call: unknown[]) => call[0] === table,
    );
    return (insertedValues.mock.calls[position] as unknown[])[0];
  };
  const create = (linesBySupplierId: Map<string, PurchaseOrderPendingLine[]>) =>
    service.createPendingOrdersFromQuotation(tx as never, {
      quotationId: 'quotation-id',
      createdBy: 'user-id',
      exchangeRate: null,
      pendingOrders: [...linesBySupplierId].map(([supplierId, lines]) => ({
        supplierId,
        currency: Currency.VND,
        lines,
      })),
    });

  beforeEach(async () => {
    insertedValues = chainableMock([{ id: 'new-order-id' }]);
    tx = {
      insert: vi.fn(() => ({ values: insertedValues })),
      // Thuế suất VAT mặc định của vật tư, đọc trước khi chèn dòng
      select: chainableMock([
        {
          purchaseRequestItemId: 'purchase-request-item-id',
          vatPercent: 8,
        },
      ]),
    };
    generateCode.mockReset();
    generateCode.mockResolvedValue('DMH-2026-0001');

    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseOrdersService,
        { provide: getDrizzleToken(), useValue: {} },
        { provide: PaymentRequestsService, useValue: {} },
        { provide: PaymentRequestItemsService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(PurchaseOrdersService);
  });

  it('asks the code generator for a purchase order code through the transaction', async () => {
    await create(new Map([['supplier-a', [pendingLine()]]]));

    expect(generateCode).toHaveBeenCalledWith(tx, DocumentType.PURCHASE_ORDER);
  });

  it('opens one order per winning supplier, each with its own code', async () => {
    generateCode
      .mockResolvedValueOnce('DMH-2026-0001')
      .mockResolvedValueOnce('DMH-2026-0002');

    await create(
      new Map([
        ['supplier-a', [pendingLine()]],
        ['supplier-b', [pendingLine(), pendingLine()]],
      ]),
    );

    const orderInserts = tx.insert.mock.calls.filter(
      (call: unknown[]) => call[0] === purchaseOrders,
    );
    expect(orderInserts).toHaveLength(2);
    const orderValues = insertedValues.mock.calls
      .filter(
        (_call, position) =>
          (tx.insert.mock.calls[position] as unknown[])[0] === purchaseOrders,
      )
      .map((call) => (call as unknown[])[0]);
    expect(orderValues).toEqual([
      expect.objectContaining({
        code: 'DMH-2026-0001',
        supplierId: 'supplier-a',
      }),
      expect.objectContaining({
        code: 'DMH-2026-0002',
        supplierId: 'supplier-b',
      }),
    ]);
  });

  it('links the order to its quotation and the creator, and leaves the status to the default', async () => {
    await create(new Map([['supplier-a', [pendingLine()]]]));

    const orderValues = valuesOfInsert(purchaseOrders) as Record<
      string,
      unknown
    >;
    expect(orderValues).toMatchObject({
      quotationId: 'quotation-id',
      createdBy: 'user-id',
    });
    expect(orderValues).not.toHaveProperty('status');
  });

  it('copies the quantity, the price and the quotation unit of each line', async () => {
    const line = pendingLine({
      quantity: 12,
      unitPrice: 2500,
      quotationUnit: 'Thùng',
      quotationQuantity: 2,
      quantityAdjustmentReason: 'Mua theo thùng',
    });

    await create(new Map([['supplier-a', [line]]]));

    expect(valuesOfInsert(purchaseOrderItems)).toEqual([
      {
        vatPercent: 8,
        purchaseOrderId: 'new-order-id',
        purchaseRequestItemId: line.purchaseRequestItemId,
        quotationItemSupplierId: line.quotationItemSupplierId,
        quantity: 12,
        unitPrice: 2500,
        quotationUnit: 'Thùng',
        quotationQuantity: 2,
        quantityAdjustmentReason: 'Mua theo thùng',
      },
    ]);
  });

  it('sets the expected date from the longest lead time among the lines of one supplier', async () => {
    await create(
      new Map([
        [
          'supplier-a',
          [
            pendingLine({ leadTimeDays: 3 }),
            pendingLine({ leadTimeDays: 14 }),
            pendingLine({ leadTimeDays: null }),
          ],
        ],
      ]),
    );

    const { orderDate, expectedDate } = valuesOfInsert(purchaseOrders) as {
      orderDate: Date;
      expectedDate: Date;
    };
    expect(expectedDate.getTime() - orderDate.getTime()).toBe(14 * DAY_MS);
  });

  it('counts a lead time of 0 days as a real lead time', async () => {
    await create(new Map([['supplier-a', [pendingLine({ leadTimeDays: 0 })]]]));

    const { orderDate, expectedDate } = valuesOfInsert(purchaseOrders) as {
      orderDate: Date;
      expectedDate: Date;
    };
    expect(expectedDate.getTime()).toBe(orderDate.getTime());
  });

  it('leaves the expected date empty when no line has a lead time', async () => {
    await create(new Map([['supplier-a', [pendingLine()]]]));

    expect(valuesOfInsert(purchaseOrders)).toMatchObject({
      expectedDate: null,
    });
  });

  it('writes nothing when there is no winning supplier', async () => {
    await create(new Map());

    expect(tx.insert).not.toHaveBeenCalled();
  });
});
