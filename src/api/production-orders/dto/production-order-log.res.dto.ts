import { Exclude, Expose, Type } from 'class-transformer';

import { ProductionOrderLogAction } from '../../../database/schemas/index.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class ProductionOrderLogResDto {
  @Expose()
  id!: string;

  @Expose()
  action!: ProductionOrderLogAction;

  @Expose()
  content!: string;

  @Expose()
  @Type(() => UserRefResDto)
  performerBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;
}
