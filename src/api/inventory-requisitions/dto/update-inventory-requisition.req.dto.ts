import { InventoryRequisitionType } from '../../../database/schemas/index.js';
import {
  ClassField,
  DateFieldOptional,
  EnumFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';
import { CreateInventoryRequisitionItemReqDto } from './create-inventory-requisition-item.req.dto.js';

export class UpdateInventoryRequisitionReqDto {
  @DateFieldOptional({ description: 'Thời điểm lãnh (ISO, UTC)' })
  readonly requisitionDate?: Date;

  @EnumFieldOptional(() => InventoryRequisitionType)
  readonly type?: InventoryRequisitionType;

  @UUIDFieldOptional()
  readonly departmentId?: string;

  @UUIDFieldOptional()
  readonly productionOrderId?: string;

  @UUIDFieldOptional()
  readonly productionJobId?: string;

  @StringFieldOptional({ maxLength: 500 })
  readonly reason?: string;

  @StringFieldOptional({ maxLength: 1000, nullable: true })
  readonly note?: string | null;

  @ClassField(() => CreateInventoryRequisitionItemReqDto, {
    each: true,
    minItems: 1,
    description:
      'Dòng vật tư — replace-all, phải gửi lại toàn bộ; kho của phiếu không sửa được',
  })
  readonly items!: CreateInventoryRequisitionItemReqDto[];
}
