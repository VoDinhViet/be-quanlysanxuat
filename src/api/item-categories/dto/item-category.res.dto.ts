import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class ItemCategoryResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;

  @Expose()
  description!: string | null;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
