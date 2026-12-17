import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class IqcStatsResDto {
  @Expose()
  @Type(() => Number)
  total!: number;

  @Expose()
  @Type(() => Number)
  notInspected!: number;

  @Expose()
  @Type(() => Number)
  pass!: number;

  @Expose()
  @Type(() => Number)
  fail!: number;

  @Expose()
  @Type(() => Number)
  pending!: number;

  @Expose()
  @Type(() => Number)
  waitingReturn!: number;

  @Expose()
  @Type(() => Number)
  completed!: number;

  @Expose()
  @Type(() => Number)
  cancelled!: number;
}
