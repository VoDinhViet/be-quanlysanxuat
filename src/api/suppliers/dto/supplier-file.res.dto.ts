import { Exclude, Expose } from 'class-transformer';

import { ClassField, UUIDField } from '../../../decorators/field.decorators.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';

@Exclude()
export class SupplierFileResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @ClassField(() => FileResDto)
  file!: FileResDto;
}
