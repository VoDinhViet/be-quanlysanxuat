import { NumberField } from '../../../decorators/field.decorators.js';

/** Đặt tối đa một trong hai mức; cả hai `null` = xoá mức NG cho phép. */
export class UpdateProductionOrderNgAllowanceReqDto {
  @NumberField({
    nullable: true,
    min: 0,
    max: 100,
    description: 'Mức NG cho phép theo % SL kế hoạch của từng công đoạn',
  })
  readonly percent!: number | null;

  @NumberField({
    nullable: true,
    min: 0,
    description: 'Mức NG cho phép theo SL cố định cho mỗi công đoạn',
  })
  readonly quantity!: number | null;
}
