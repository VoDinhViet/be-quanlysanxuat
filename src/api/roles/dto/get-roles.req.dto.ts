import { StringFieldOptional } from '../../../decorators/field.decorators.js';

export class GetRolesReqDto {
  @StringFieldOptional({
    description: 'Search on code or name (accent-insensitive)',
  })
  readonly q?: string;
}
