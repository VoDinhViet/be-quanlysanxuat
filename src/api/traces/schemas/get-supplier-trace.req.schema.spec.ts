import { TRACE_SUPPLIER_KEYWORD_MAX_LENGTH } from '../traces.constant.js';
import { getSupplierTraceReqSchema } from './get-supplier-trace.req.schema.js';

describe('getSupplierTraceReqSchema', () => {
  const parse = (supplier: unknown) =>
    getSupplierTraceReqSchema.safeParse({ supplier });

  it.each([
    'NCC-01',
    'Công ty TNHH A & B',
    'a'.repeat(TRACE_SUPPLIER_KEYWORD_MAX_LENGTH),
  ])(
    'accepts the keyword %s (a name keyword is free text, not a document code)',
    (keyword) => {
      expect(parse(keyword).success).toBe(true);
    },
  );

  it.each([
    ['empty', ''],
    ['too long', 'a'.repeat(TRACE_SUPPLIER_KEYWORD_MAX_LENGTH + 1)],
    ['null', null],
  ])('rejects a keyword that is %s', (_label, keyword) => {
    const result = parse(keyword);

    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(['supplier']);
  });

  it('rejects a missing keyword', () => {
    expect(getSupplierTraceReqSchema.safeParse({}).success).toBe(false);
  });
});
