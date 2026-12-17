import { StringField } from '../../../decorators/field.decorators.js';

export class UpdatePurchaseRequestNoteReqDto {
  @StringField({ nullable: true, maxLength: 1000 })
  readonly note!: string | null;
}
