import { Exclude, Expose, Type } from 'class-transformer';

import { FileResDto } from '../../files/dto/file.res.dto.js';

@Exclude()
export class OrderFileResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => FileResDto)
  file!: FileResDto;
}
