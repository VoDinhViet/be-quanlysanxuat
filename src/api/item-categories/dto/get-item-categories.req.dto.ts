import { StringFieldOptional } from '../../../decorators/field.decorators.js';

export class GetItemCategoriesReqDto {
  @StringFieldOptional({
    description: 'Search on code or name (accent-insensitive)',
  })
  readonly q?: string;
}
