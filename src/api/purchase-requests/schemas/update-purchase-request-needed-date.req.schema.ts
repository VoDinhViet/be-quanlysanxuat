import { DateField } from '../../../decorators/field.decorators.js';

export class UpdatePurchaseRequestNeededDateReqDto {
  @DateField({ description: 'Ngày cần vật tư' })
  readonly neededDate!: Date;
}
