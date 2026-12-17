import { Exclude, Expose } from 'class-transformer';

@Exclude()
export class OverdueOrderResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  partnerName!: string;

  @Expose()
  status!: string;

  @Expose()
  dueDate!: string;
}
