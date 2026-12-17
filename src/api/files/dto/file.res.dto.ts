import { Exclude, Expose, Type } from 'class-transformer';

import { FileKind, UploadType } from '../../../database/schemas/index.js';
import { FileUrlField, ThumbnailUrlField } from './file-url.field.js';

@Exclude()
export class FileResDto {
  @Expose()
  id!: string;

  @Expose()
  @FileUrlField()
  url!: string;

  @Expose()
  @ThumbnailUrlField()
  thumbnailUrl!: string | null;

  @Expose()
  originalName!: string;

  @Expose()
  mimetype!: string;

  @Expose()
  @Type(() => Number)
  size!: number;

  @Expose()
  type!: UploadType;

  @Expose()
  kind!: FileKind;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;
}
