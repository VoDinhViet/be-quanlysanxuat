import { Exclude, Expose } from 'class-transformer';

import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemRefResDto } from './item-ref.res.dto.js';

/** `ItemRefResDto` kèm ảnh vật tư — nguồn dữ liệu phải có quan hệ `imageFile` trên object item. */
@Exclude()
export class ItemImageRefResDto extends ItemRefResDto {
  @Expose()
  @FileField('imageFile', 'Ảnh vật tư')
  image!: FileResDto | null;
}
