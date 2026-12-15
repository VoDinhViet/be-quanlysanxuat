import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { MAX_PAGE_LIMIT } from '../../constants/app.constant.js';
import { PageOptionsDto as CursorPageOptionsDto } from './cursor-pagination/page-options.dto.js';
import { PageOptionsDto } from './offset-pagination/page-options.dto.js';

describe.each([
  ['offset', PageOptionsDto],
  ['cursor', CursorPageOptionsDto],
])('%s PageOptionsDto limit', (_label, PageOptions) => {
  const errorsOf = (limit: number) =>
    validate(plainToInstance(PageOptions, { limit }));

  it('accepts the maximum limit', async () => {
    expect(await errorsOf(MAX_PAGE_LIMIT)).toEqual([]);
  });

  it('rejects a limit above the maximum', async () => {
    const errors = await errorsOf(MAX_PAGE_LIMIT + 1);

    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('limit');
  });
});
