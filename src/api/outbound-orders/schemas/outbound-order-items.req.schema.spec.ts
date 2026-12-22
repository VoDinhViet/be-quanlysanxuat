import { FulfillmentType } from '../../../database/schemas/index.js';
import { createOutboundOrderReqSchema } from './create-outbound-order.req.schema.js';
import { updateOutboundOrderReqSchema } from './update-outbound-order.req.schema.js';

// Một phiếu xuất không dòng làm `insert ... values []` ném lỗi Drizzle và trả 500.
describe('outbound order items', () => {
  const line = {
    orderItemId: '0b0e2d4e-6d0e-4b7e-9d3a-2f6a7c1d9e11',
    itemId: '1c1f3e5f-7e1f-4c8f-8e4b-3a7b8d2e0f22',
    quantity: 3,
  };
  const createResult = (items: unknown[]) =>
    createOutboundOrderReqSchema.safeParse({
      partnerId: '2d2a4f6a-8f2a-4d9a-9f5c-4b8c9e3f1a33',
      fulfillmentDate: '2026-12-05',
      fulfillmentType: FulfillmentType.STANDARD,
      items,
    });
  const updateResult = (items: unknown[]) =>
    updateOutboundOrderReqSchema.safeParse({ items });

  it.each([
    ['create', createResult],
    ['update', updateResult],
  ])('accepts one line on %s', (_, resultOf) => {
    expect(resultOf([line]).success).toBe(true);
  });

  it.each([
    ['create', createResult],
    ['update', updateResult],
  ])('accepts a line that ships only NG quantity on %s', (_, resultOf) => {
    expect(resultOf([{ ...line, quantity: 0, ngQuantity: 2 }]).success).toBe(
      true,
    );
  });

  it.each([
    ['create', createResult],
    ['update', updateResult],
  ])('rejects a line with no OK and no NG quantity on %s', (_, resultOf) => {
    const result = resultOf([{ ...line, quantity: 0, ngQuantity: 0 }]);

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([
      ['items', 0, 'quantity'],
    ]);
  });

  it.each([
    ['create', createResult],
    ['update', updateResult],
  ])('rejects an empty line list on %s', (_, resultOf) => {
    const result = resultOf([]);

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([
      ['items'],
    ]);
  });
});
