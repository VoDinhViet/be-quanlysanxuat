import { Exclude, Expose, Type } from 'class-transformer';

import { QualityEvidenceKind } from '../../../database/schemas/index.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';

@Exclude()
export class QcFileResDto {
  @Expose()
  id!: string;

  @Expose()
  kind!: QualityEvidenceKind;

  @Expose()
  @Type(() => FileResDto)
  file!: FileResDto;
}
