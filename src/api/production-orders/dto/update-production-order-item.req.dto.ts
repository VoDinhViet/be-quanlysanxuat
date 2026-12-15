import { MAX_DOCUMENT_QUANTITY } from '../../../constants/app.constant.js';
import {
  NumberField,
  UUIDField,
} from '../../../decorators/field.decorators.js';

export class UpdateProductionOrderItemReqDto {
  @UUIDField({
    description: 'order_items.id — phải là một dòng của chính LSX này',
  })
  readonly orderItemId!: string;

  @NumberField({
    min: 0,
    max: MAX_DOCUMENT_QUANTITY,
    description: 'Số lượng sản xuất (Đề xuất SX) — nhập tay',
  })
  readonly quantity!: number;
}
