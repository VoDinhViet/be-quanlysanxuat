import { UploadType } from '../../../database/schemas/index.js';
import { EnumField } from '../../../decorators/field.decorators.js';

export class UploadFileReqDto {
  @EnumField(() => UploadType, {
    description: 'What this file is being uploaded for',
  })
  readonly type!: UploadType;
}
