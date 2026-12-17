import { BomType } from '../../../database/schemas/index.js';
import { createBomItemReqSchema } from './create-bom-item.req.schema.js';
import { updateBomItemReqSchema } from './update-bom-item.req.schema.js';

// Cột `bom_items.quantity` là numeric(12, 6): từ 1.000.000 trở lên Postgres báo tràn số (500).
describe('BOM item quantity limit', () => {
  const createErrors = (quantity: number) =>
    createBomItemReqSchema.safeParse({
      type: BomType.SUPPLY,
      itemId: '0b0e2d4e-6d0e-4b7e-9d3a-2f6a7c1d9e11',
      quantity,
    });
  const updateErrors = (quantity: number) =>
    updateBomItemReqSchema.safeParse({ quantity });

  it.each([createErrors, updateErrors])(
    'accepts the largest quantity the column holds',
    (parse) => {
      expect(parse(999_999.999999).success).toBe(true);
    },
  );

  it.each([
    ['create', createErrors],
    ['update', updateErrors],
  ])('rejects 1,000,000 on %s with a quantity error', (_, parse) => {
    const result = parse(1_000_000);

    expect(result.success).toBe(false);
    expect(result.error?.issues).toHaveLength(1);
    expect(result.error?.issues[0].path).toEqual(['quantity']);
  });

  it.each([createErrors, updateErrors])('still rejects zero', (parse) => {
    expect(parse(0).error?.issues[0].path).toEqual(['quantity']);
  });
});
