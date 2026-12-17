import { Exclude, Expose, Type } from 'class-transformer';

import { ProductionJobLogAction } from '../../../database/schemas/index.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class ProductionJobLogResDto {
  @Expose()
  id!: string;

  @Expose()
  action!: ProductionJobLogAction;

  @Expose()
  content!: string;

  @Expose()
  @Type(() => UserRefResDto)
  performerBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;
}
