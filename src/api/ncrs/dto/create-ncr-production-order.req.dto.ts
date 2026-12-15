import { ProductionOrderNcrAction } from '../../../database/schemas/index.js';
import { EnumField } from '../../../decorators/field.decorators.js';

export class CreateNcrProductionOrderReqDto {
  @EnumField(() => ProductionOrderNcrAction, {
    description: 'REWORK = LSX sửa chữa, REMAKE = LSX làm mới',
  })
  readonly action!: ProductionOrderNcrAction;
}
