import { Exclude, Expose } from 'class-transformer';

import { QualityEvidenceKind } from '../../../database/schemas/index.js';
import {
  ClassField,
  EnumField,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';

@Exclude()
export class QcFileResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @EnumField(() => QualityEvidenceKind)
  kind!: QualityEvidenceKind;

  @Expose()
  @ClassField(() => FileResDto)
  file!: FileResDto;
}
