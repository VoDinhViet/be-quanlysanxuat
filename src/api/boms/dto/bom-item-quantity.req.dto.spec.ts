import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { BomType } from '../../../database/schemas/index.js';
import { CreateBomItemReqDto } from './create-bom-item.req.dto.js';
import { UpdateBomItemReqDto } from './update-bom-item.req.dto.js';

// Cột `bom_items.quantity` là numeric(12, 6): từ 1.000.000 trở lên Postgres báo tràn số (500).
describe('BOM item quantity limit', () => {
  const createErrors = (quantity: number) =>
    validate(
      plainToInstance(CreateBomItemReqDto, {
        type: BomType.SUPPLY,
        itemId: '0b0e2d4e-6d0e-4b7e-9d3a-2f6a7c1d9e11',
        quantity,
      }),
    );
  const updateErrors = (quantity: number) =>
    validate(plainToInstance(UpdateBomItemReqDto, { quantity }));

  it.each([createErrors, updateErrors])(
    'accepts the largest quantity the column holds',
    async (errorsOf) => {
      expect(await errorsOf(999_999.999999)).toEqual([]);
    },
  );

  it.each([
    ['create', createErrors],
    ['update', updateErrors],
  ])('rejects 1,000,000 on %s with a quantity error', async (_, errorsOf) => {
    const errors = await errorsOf(1_000_000);

    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('quantity');
  });

  it.each([createErrors, updateErrors])(
    'still rejects zero',
    async (errorsOf) => {
      expect((await errorsOf(0))[0].property).toBe('quantity');
    },
  );
});
