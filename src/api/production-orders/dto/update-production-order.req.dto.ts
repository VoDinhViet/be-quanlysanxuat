import { ClassField } from '../../../decorators/field.decorators.js';
import { UpdateProductionOrderItemReqDto } from './update-production-order-item.req.dto.js';

export class UpdateProductionOrderReqDto {
  @ClassField(() => UpdateProductionOrderItemReqDto, { each: true })
  readonly items!: UpdateProductionOrderItemReqDto[];
}
