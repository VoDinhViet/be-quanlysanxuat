import { Exclude, Expose } from 'class-transformer';

@Exclude()
export class NcrOperationResDto {
  @Expose()
  operationId!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;
}
