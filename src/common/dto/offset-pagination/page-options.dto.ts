import {
  DEFAULT_CURRENT_PAGE,
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  OrderBy,
} from '../../../constants/app.constant.js';
import {
  EnumFieldOptional,
  NumberFieldOptional,
  StringFieldOptional,
} from '../../../decorators/field.decorators.js';

export class PageOptionsDto {
  @NumberFieldOptional({
    min: 1,
    max: MAX_PAGE_LIMIT,
    default: DEFAULT_PAGE_LIMIT,
    int: true,
  })
  readonly limit: number = DEFAULT_PAGE_LIMIT;

  @NumberFieldOptional({
    min: 1,
    default: DEFAULT_CURRENT_PAGE,
    int: true,
  })
  readonly page: number = DEFAULT_CURRENT_PAGE;

  @StringFieldOptional({
    description:
      'Search keyword; which fields it matches depends on the list (usually the code and name)',
  })
  readonly q?: string;

  @EnumFieldOptional(() => OrderBy, {
    default: OrderBy.ASC,
    description: 'Sort direction; the sorted column depends on the list',
  })
  readonly order?: OrderBy = OrderBy.ASC;

  get offset() {
    return this.page ? (this.page - 1) * this.limit : 0;
  }
}
