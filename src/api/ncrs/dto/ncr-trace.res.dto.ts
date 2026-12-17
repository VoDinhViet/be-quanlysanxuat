import { Exclude, Expose, Type } from 'class-transformer';

import {
  NcrStatus,
  QualityInspectionDecision,
  QualityInspectionStatus,
} from '../../../database/schemas/index.js';

/** Tham chiếu NCR để truy vết (NCR cha / NCR con / NCR sinh ra từ một phiếu OQC). */
@Exclude()
export class NcrRefResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  status!: NcrStatus;
}

/** Tham chiếu phiếu OQC để truy vết (OQC nguồn của NCR, OQC lại của NCR). */
@Exclude()
export class NcrOqcRefResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  status!: QualityInspectionStatus;

  @Expose()
  result!: QualityInspectionDecision | null;

  @Expose()
  @Type(() => Number)
  quantity!: number;
}
