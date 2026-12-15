import { SUMMARY_MAX_DAYS } from '../../../common/summary/summary.constant.js';
import { LimitReqDto } from '../../../common/summary/summary.dto.js';
import { NumberFieldOptional } from '../../../decorators/field.decorators.js';
import {
  DEFAULT_FAIL_RATE_SINCE_DAYS,
  DEFAULT_MIN_INSPECTIONS,
  MAX_MIN_INSPECTIONS,
} from '../iqc-summary.constant.js';

export class GetIqcSupplierFailRateReqDto extends LimitReqDto {
  @NumberFieldOptional({
    int: true,
    min: 1,
    max: SUMMARY_MAX_DAYS,
    description: `Chỉ phiếu kiểm xong trong ngần ấy ngày gần đây, mặc định ${DEFAULT_FAIL_RATE_SINCE_DAYS}`,
  })
  readonly sinceDays?: number;

  @NumberFieldOptional({
    int: true,
    min: 1,
    max: MAX_MIN_INSPECTIONS,
    description: `Bỏ nhà cung cấp có quá ít lần kiểm, mặc định ${DEFAULT_MIN_INSPECTIONS}`,
  })
  readonly minInspections?: number;
}
