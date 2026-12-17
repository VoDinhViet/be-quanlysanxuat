import { Exclude, Expose, Type } from 'class-transformer';

import { FileResDto } from '../../files/dto/file.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { SupplierReturnBaseResDto } from './supplier-return-base.res.dto.js';

@Exclude()
export class SupplierReturnResDto extends SupplierReturnBaseResDto {
  @Expose()
  @Type(() => UserRefResDto)
  posterBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  postedAt!: Date | null;

  // Lấy từ `supplier_returns.note`; nếu `null` thì lấy `dispositionNote` của
  // `quality_inspection_results` (lần IQC sinh phiếu, nơi QC ghi lý do khi chọn RETURN/SORT).
  // `null` khi phiếu không sinh từ IQC hoặc không có lý do.
  @Expose()
  returnReason!: string | null;

  @Expose()
  postNote!: string | null;

  @Expose()
  @Type(() => FileResDto)
  files!: FileResDto[];
}
