import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { MAX_DOCUMENT_QUANTITY } from './app.constant.js';
import { OrderItemReqDto } from '../api/orders/dto/order-item.req.dto.js';
import { UpdateProductionOrderItemReqDto } from '../api/production-orders/dto/update-production-order-item.req.dto.js';

const itemId = '1c1f3e5f-7e1f-4c8f-8e4b-3a7b8d2e0f22';

describe('document quantity limit', () => {
  it('accepts an order line at the limit', async () => {
    const line = plainToInstance(OrderItemReqDto, {
      itemId,
      quantity: MAX_DOCUMENT_QUANTITY,
    });

    expect(await validate(line)).toEqual([]);
  });

  it('rejects an order line over the limit', async () => {
    const line = plainToInstance(OrderItemReqDto, {
      itemId,
      quantity: 1_000_000_000,
    });

    const errors = await validate(line);

    expect(errors.map((error) => error.property)).toEqual(['quantity']);
  });

  it('rejects a production order line over the limit', async () => {
    const line = plainToInstance(UpdateProductionOrderItemReqDto, {
      orderItemId: itemId,
      quantity: 100_000_000_000,
    });

    const errors = await validate(line);

    expect(errors.map((error) => error.property)).toEqual(['quantity']);
  });
});
