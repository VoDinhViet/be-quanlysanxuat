import { Exclude, Expose } from 'class-transformer';

import {
  DateField,
  StringField,
} from '../../../decorators/field.decorators.js';

@Exclude()
export class UploadTicketResDto {
  @Expose()
  @StringField({
    description: 'Send it in the `X-Upload-Ticket` header of `POST /files`',
  })
  ticket!: string;

  @Expose()
  @DateField()
  expiresAt!: Date;
}
