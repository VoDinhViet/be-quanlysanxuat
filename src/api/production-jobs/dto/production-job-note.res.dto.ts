import { Exclude, Expose, Type } from 'class-transformer';

import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class ProductionJobNoteResDto {
  @Expose()
  id!: string;

  @Expose()
  content!: string;

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;
}
