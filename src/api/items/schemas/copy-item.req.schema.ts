import { StringFieldOptional } from '../../../decorators/field.decorators.js';

export class CopyItemReqDto {
  @StringFieldOptional({
    description:
      'FG: phiên bản của bản sao (bắt buộc) — mã giữ nguyên như bản gốc',
    maxLength: 50,
  })
  readonly revision?: string;

  @StringFieldOptional({
    description: 'SUPPLY: mã vật tư mới (bắt buộc)',
    maxLength: 50,
  })
  readonly code?: string;

  @StringFieldOptional({
    description: 'SUPPLY: tên vật tư mới — bỏ trống thì giữ tên bản gốc',
    maxLength: 255,
  })
  readonly name?: string;
}
