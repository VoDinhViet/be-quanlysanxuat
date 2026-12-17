import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class PendingDeliveryOutboundOrderResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  partnerName!: string;

  @Expose()
  fulfillmentDate!: string;

  @Expose()
  @Type(() => Number)
  daysRemaining!: number;
}
