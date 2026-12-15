import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { FulfillmentType } from '../../../database/schemas/index.js';
import { CreateOutboundOrderReqDto } from './create-outbound-order.req.dto.js';
import { UpdateOutboundOrderReqDto } from './update-outbound-order.req.dto.js';

// Một phiếu xuất không dòng làm `insert ... values []` ném lỗi Drizzle và trả 500.
describe('outbound order items', () => {
  const line = {
    orderItemId: '0b0e2d4e-6d0e-4b7e-9d3a-2f6a7c1d9e11',
    itemId: '1c1f3e5f-7e1f-4c8f-8e4b-3a7b8d2e0f22',
    quantity: 3,
  };
  const createErrors = (items: unknown[]) =>
    validate(
      plainToInstance(CreateOutboundOrderReqDto, {
        customerId: '2d2a4f6a-8f2a-4d9a-9f5c-4b8c9e3f1a33',
        fulfillmentDate: '2026-12-05',
        fulfillmentType: FulfillmentType.STANDARD,
        items,
      }),
    );
  const updateErrors = (items: unknown[]) =>
    validate(plainToInstance(UpdateOutboundOrderReqDto, { items }));

  it.each([
    ['create', createErrors],
    ['update', updateErrors],
  ])('accepts one line on %s', async (_, errorsOf) => {
    expect(await errorsOf([line])).toEqual([]);
  });

  it.each([
    ['create', createErrors],
    ['update', updateErrors],
  ])('rejects an empty line list on %s', async (_, errorsOf) => {
    const errors = await errorsOf([]);

    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('items');
  });
});
