import { DOCUMENT_CODE_MAX_LENGTH } from '../../../common/summary/summary.constant.js';
import { getItemTraceReqSchema } from './get-item-trace.req.schema.js';

// Mã truy vết: chỉ chữ, số, . _ / - và tối đa 40 ký tự
describe('getItemTraceReqSchema', () => {
  const parse = (code: unknown) =>
    getItemTraceReqSchema.safeParse({ itemCode: code });

  it.each(['SO-2026/001', 'DMH.01_A', 'a'.repeat(DOCUMENT_CODE_MAX_LENGTH)])(
    'accepts %s',
    (code) => {
      expect(parse(code).success).toBe(true);
    },
  );

  it.each([
    ['empty', ''],
    ['with a space', 'SO 1'],
    ['with a quote', "SO-1'"],
    ['with a percent sign', 'SO%'],
    ['too long', 'a'.repeat(DOCUMENT_CODE_MAX_LENGTH + 1)],
  ])('rejects a code %s', (_label, code) => {
    const result = parse(code);

    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(['itemCode']);
  });

  it('trims a leading space instead of rejecting the code', () => {
    expect(parse(' SO-1').data).toEqual({ itemCode: 'SO-1' });
  });

  it('rejects a missing or null code', () => {
    expect(getItemTraceReqSchema.safeParse({}).success).toBe(false);
    expect(parse(null).success).toBe(false);
  });
});
