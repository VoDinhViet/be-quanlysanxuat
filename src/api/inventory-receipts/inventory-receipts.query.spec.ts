import { chainableMock } from '../../test-utils/chainable-mock.js';
import {
  getPurchaseOrderIdsByReceiptIds,
  getPurchaseSourcesByReceiptId,
  purchaseRequestSource,
} from './inventory-receipts.query.js';

type Executor = Parameters<typeof getPurchaseOrderIdsByReceiptIds>[0];

const executorReturning = (queryRows: unknown[]) => {
  const selectDistinct = chainableMock(queryRows);
  return {
    executor: { selectDistinct } as unknown as Executor,
    selectDistinct,
  };
};

describe('purchaseRequestSource', () => {
  it('prefers the customer PO number over the request note', () => {
    expect(
      purchaseRequestSource({
        note: 'Mua gấp',
        productionOrder: { order: { buyerPoNo: 'PO-KH-01' } },
      }),
    ).toBe('PO-KH-01');
  });

  it('falls back to the note when the order has no buyer PO number', () => {
    expect(
      purchaseRequestSource({
        note: 'Mua gấp',
        productionOrder: { order: { buyerPoNo: null } },
      }),
    ).toBe('Mua gấp');
    expect(purchaseRequestSource({ note: 'Mua gấp' })).toBe('Mua gấp');
    expect(
      purchaseRequestSource({ note: 'Mua gấp', productionOrder: null }),
    ).toBe('Mua gấp');
  });

  it('returns null when there is neither a buyer PO number nor a note', () => {
    expect(purchaseRequestSource({ note: null })).toBeNull();
    expect(
      purchaseRequestSource({
        note: '',
        productionOrder: { order: null },
      }),
    ).toBeNull();
  });
});

describe('getPurchaseSourcesByReceiptId', () => {
  it('returns an empty map without querying when there is no receipt id', async () => {
    const { executor, selectDistinct } = executorReturning([]);

    const sourcesByReceiptId = await getPurchaseSourcesByReceiptId(
      executor,
      [],
    );

    expect(sourcesByReceiptId.size).toBe(0);
    expect(selectDistinct).not.toHaveBeenCalled();
  });

  it('uses the buyer PO number first and the request note when there is none', async () => {
    const { executor } = executorReturning([
      { receiptId: 'receipt-1', buyerPoNo: 'PO-KH-01', note: 'Mua gấp' },
      { receiptId: 'receipt-2', buyerPoNo: null, note: 'Bù hàng lỗi' },
    ]);

    const sourcesByReceiptId = await getPurchaseSourcesByReceiptId(executor, [
      'receipt-1',
      'receipt-2',
    ]);

    expect(sourcesByReceiptId.get('receipt-1')).toEqual(['PO-KH-01']);
    expect(sourcesByReceiptId.get('receipt-2')).toEqual(['Bù hàng lỗi']);
  });

  it('drops duplicate sources of one receipt and keeps several different ones in order', async () => {
    const { executor } = executorReturning([
      { receiptId: 'receipt-1', buyerPoNo: 'PO-KH-01', note: 'a' },
      { receiptId: 'receipt-1', buyerPoNo: 'PO-KH-01', note: 'b' },
      { receiptId: 'receipt-1', buyerPoNo: 'PO-KH-02', note: null },
    ]);

    const sourcesByReceiptId = await getPurchaseSourcesByReceiptId(executor, [
      'receipt-1',
    ]);

    expect(sourcesByReceiptId.get('receipt-1')).toEqual([
      'PO-KH-01',
      'PO-KH-02',
    ]);
  });

  it('leaves a receipt out of the map when none of its sources has text', async () => {
    const { executor } = executorReturning([
      { receiptId: 'receipt-1', buyerPoNo: null, note: null },
      { receiptId: 'receipt-2', buyerPoNo: '', note: '' },
    ]);

    const sourcesByReceiptId = await getPurchaseSourcesByReceiptId(executor, [
      'receipt-1',
      'receipt-2',
    ]);

    expect(sourcesByReceiptId.size).toBe(0);
  });
});

describe('getPurchaseOrderIdsByReceiptIds', () => {
  it('returns an empty map without querying when there is no receipt id', async () => {
    const { executor, selectDistinct } = executorReturning([]);

    const purchaseOrderIdsByReceiptId = await getPurchaseOrderIdsByReceiptIds(
      executor,
      [],
    );

    expect(purchaseOrderIdsByReceiptId.size).toBe(0);
    expect(selectDistinct).not.toHaveBeenCalled();
  });

  it('groups the purchase order ids of each receipt in the order the query gave', async () => {
    const { executor } = executorReturning([
      { receiptId: 'receipt-1', purchaseOrderId: 'order-1' },
      { receiptId: 'receipt-2', purchaseOrderId: 'order-1' },
      { receiptId: 'receipt-1', purchaseOrderId: 'order-2' },
    ]);

    const purchaseOrderIdsByReceiptId = await getPurchaseOrderIdsByReceiptIds(
      executor,
      ['receipt-1', 'receipt-2', 'receipt-3'],
    );

    expect(purchaseOrderIdsByReceiptId.get('receipt-1')).toEqual([
      'order-1',
      'order-2',
    ]);
    expect(purchaseOrderIdsByReceiptId.get('receipt-2')).toEqual(['order-1']);
    expect(purchaseOrderIdsByReceiptId.has('receipt-3')).toBe(false);
  });
});
