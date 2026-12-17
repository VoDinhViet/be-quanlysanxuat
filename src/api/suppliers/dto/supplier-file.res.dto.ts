import { Exclude, Expose, Type } from 'class-transformer';

import { FileResDto } from '../../files/dto/file.res.dto.js';

@Exclude()
export class SupplierFileResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => FileResDto)
  file!: FileResDto;
}
