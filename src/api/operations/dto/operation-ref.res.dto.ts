import { Exclude, Expose } from 'class-transformer';

import { OperationType } from '../../../database/schemas/index.js';

@Exclude()
export class OperationRefResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;

  @Expose()
  type!: OperationType;
}
