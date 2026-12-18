import { createBomLineReqSchema } from './create-bom-line.req.schema.js';
import { updateBomLineReqSchema } from './update-bom-line.req.schema.js';

// Định mức giữ trần của `bom_items` cũ (numeric(12, 6)): dưới 1.000.000.
describe('BOM line quantity limit', () => {
  const createErrors = (quantity: number) =>
    createBomLineReqSchema.safeParse({
      itemId: '0b0e2d4e-6d0e-4b7e-9d3a-2f6a7c1d9e11',
      productOperationId: '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b',
      quantity,
    });
  const updateErrors = (quantity: number) =>
    updateBomLineReqSchema.safeParse({ quantity });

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
