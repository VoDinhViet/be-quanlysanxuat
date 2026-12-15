import {
  NumberField,
  NumberFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class CreateJobOperationReportReqDto {
  @NumberField({ min: 0, description: 'SL hoàn thành (đạt) cộng thêm lần này' })
  readonly completedQuantityDelta!: number;

  @NumberFieldOptional({
    min: 0,
    description: 'SL không đạt (NG) cộng thêm lần này',
  })
  readonly rejectedQuantityDelta?: number;

  @StringFieldOptional({
    minLength: 0,
    maxLength: 1000,
    description: 'Ghi chú',
  })
  readonly note?: string;

  @UUIDFieldOptional({
    each: true,
    description:
      'File ids ảnh đính kèm (from POST /files, type=PRODUCTION_OPERATION_EVIDENCE)',
  })
  readonly imageFileIds?: string[];
}
