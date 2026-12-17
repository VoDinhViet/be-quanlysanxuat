import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class HoldDraftFilesResDto {
  @Expose()
  @Type(() => Date)
  expiresAt!: Date;

  @Expose()
  missingFileIds!: string[];
}
