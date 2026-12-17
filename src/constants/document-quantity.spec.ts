import { MAX_DOCUMENT_QUANTITY } from './app.constant.js';
import { orderItemReqSchema } from '../api/orders/schemas/order-item.req.schema.js';
import { updateProductionOrderItemReqSchema } from '../api/production-orders/schemas/update-production-order-item.req.schema.js';

const itemId = '1c1f3e5f-7e1f-4c8f-8e4b-3a7b8d2e0f22';

describe('document quantity limit', () => {
  it('accepts an order line at the limit', () => {
    const result = orderItemReqSchema.safeParse({
      itemId,
      quantity: MAX_DOCUMENT_QUANTITY,
    });

    expect(result.success).toBe(true);
  });

  it('rejects an order line over the limit', () => {
    const result = orderItemReqSchema.safeParse({
      itemId,
      quantity: 1_000_000_000,
    });

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([
      ['quantity'],
    ]);
  });

  it('rejects a production order line over the limit', () => {
    const result = updateProductionOrderItemReqSchema.safeParse({
      orderItemId: itemId,
      quantity: 100_000_000_000,
    });

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([
      ['quantity'],
    ]);
  });
});
