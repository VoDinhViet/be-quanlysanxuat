import { DOCUMENT_CODE_MAX_LENGTH } from '../../../common/summary/summary.constant.js';
import { getPurchaseTraceReqSchema } from './get-purchase-trace.req.schema.js';

// Mã truy vết: chỉ chữ, số, . _ / - và tối đa 40 ký tự
describe('getPurchaseTraceReqSchema', () => {
  const parse = (code: unknown) =>
    getPurchaseTraceReqSchema.safeParse({ code: code });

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
    expect(result.error?.issues[0].path).toEqual(['code']);
  });

  it('trims a leading space instead of rejecting the code', () => {
    expect(parse(' SO-1').data).toEqual({ code: 'SO-1' });
  });

  it('rejects a missing or null code', () => {
    expect(getPurchaseTraceReqSchema.safeParse({}).success).toBe(false);
    expect(parse(null).success).toBe(false);
  });
});
