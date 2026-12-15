import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { TRACE_SUPPLIER_KEYWORD_MAX_LENGTH } from '../traces.constant.js';
import { GetSupplierTraceReqDto } from './get-supplier-trace.req.dto.js';

describe('GetSupplierTraceReqDto', () => {
  const errorsOf = (supplier: unknown) =>
    validate(plainToInstance(GetSupplierTraceReqDto, { supplier }));

  it.each([
    'NCC-01',
    'Công ty TNHH A & B',
    'a'.repeat(TRACE_SUPPLIER_KEYWORD_MAX_LENGTH),
  ])(
    'accepts the keyword %s (a name keyword is free text, not a document code)',
    async (keyword) => {
      expect(await errorsOf(keyword)).toEqual([]);
    },
  );

  it.each([
    ['empty', ''],
    ['too long', 'a'.repeat(TRACE_SUPPLIER_KEYWORD_MAX_LENGTH + 1)],
    ['null', null],
  ])('rejects a keyword that is %s', async (_label, keyword) => {
    const errors = await errorsOf(keyword);

    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('supplier');
  });

  it('rejects a missing keyword', async () => {
    expect(
      await validate(plainToInstance(GetSupplierTraceReqDto, {})),
    ).toHaveLength(1);
  });
});
