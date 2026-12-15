import { Exclude, Expose } from 'class-transformer';

import { NumberField } from '../../../decorators/field.decorators.js';

@Exclude()
export class NcrSummaryResDto {
  @NumberField({ int: true, description: 'Số phiếu NCR khớp bộ lọc' })
  @Expose()
  count!: number;

  @NumberField({ description: 'Tổng SL hàng lỗi của các phiếu đó' })
  @Expose()
  totalNgQty!: number;
}
