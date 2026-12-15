import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { DOCUMENT_CODE_MAX_LENGTH } from '../../../common/summary/summary.constant.js';
import { GetOrderTraceReqDto } from './get-order-trace.req.dto.js';

// Mã truy vết dùng chung TRACE_CODE_FIELD_OPTIONS: chỉ chữ, số, . _ / - và tối đa 40 ký tự
describe('GetOrderTraceReqDto', () => {
  const errorsOf = (code: unknown) =>
    validate(plainToInstance(GetOrderTraceReqDto, { orderCode: code }));

  it.each(['SO-2026/001', 'DMH.01_A', 'a'.repeat(DOCUMENT_CODE_MAX_LENGTH)])(
    'accepts %s',
    async (code) => {
      expect(await errorsOf(code)).toEqual([]);
    },
  );

  it.each([
    ['empty', ''],
    ['with a space', 'SO 1'],
    ['with a quote', "SO-1'"],
    ['with a percent sign', 'SO%'],
    ['too long', 'a'.repeat(DOCUMENT_CODE_MAX_LENGTH + 1)],
  ])('rejects a code %s', async (_label, code) => {
    const errors = await errorsOf(code);

    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('orderCode');
  });

  it('trims a leading space instead of rejecting the code', async () => {
    expect(await errorsOf(' SO-1')).toHaveLength(0);
  });

  it('rejects a missing or null code', async () => {
    expect(
      await validate(plainToInstance(GetOrderTraceReqDto, {})),
    ).toHaveLength(1);
    expect(await errorsOf(null)).toHaveLength(1);
  });
});
