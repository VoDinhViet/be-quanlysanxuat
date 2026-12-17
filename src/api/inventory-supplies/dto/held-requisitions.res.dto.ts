import { Exclude, Expose, Type } from 'class-transformer';

import { OffsetPaginationDto } from '../../../common/dto/offset-pagination/offset-pagination.dto.js';
import { HeldRequisitionResDto } from './held-requisition.res.dto.js';

/** Trang `OffsetPaginatedDto` kèm tổng số lượng giữ của toàn bộ kết quả lọc, để dòng TỔNG CỘNG
 * đúng cả khi có nhiều trang. */
@Exclude()
export class HeldRequisitionsResDto {
  @Expose()
  @Type(() => HeldRequisitionResDto)
  readonly data: HeldRequisitionResDto[];

  @Expose()
  @Type(() => OffsetPaginationDto)
  readonly pagination: OffsetPaginationDto;

  @Expose()
  @Type(() => Number)
  readonly totalQuantity: number;

  constructor(
    data: HeldRequisitionResDto[],
    pagination: OffsetPaginationDto,
    totalQuantity: number,
  ) {
    this.data = data;
    this.pagination = pagination;
    this.totalQuantity = totalQuantity;
  }
}
