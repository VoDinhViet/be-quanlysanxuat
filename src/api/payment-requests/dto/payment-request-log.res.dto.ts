import { Exclude, Expose, Type } from 'class-transformer';

import { PaymentRequestLogAction } from '../../../database/schemas/index.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class PaymentRequestLogResDto {
  @Expose()
  id!: string;

  @Expose()
  action!: PaymentRequestLogAction;

  @Expose()
  content!: string;

  @Expose()
  @Type(() => UserRefResDto)
  performerBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;
}
