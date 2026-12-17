import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class UploadTicketResDto {
  @Expose()
  ticket!: string;

  @Expose()
  @Type(() => Date)
  expiresAt!: Date;
}
