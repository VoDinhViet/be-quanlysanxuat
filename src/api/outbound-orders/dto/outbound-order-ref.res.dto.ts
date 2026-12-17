import { Exclude, Expose } from 'class-transformer';

@Exclude()
export class OutboundOrderRefResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;
}
