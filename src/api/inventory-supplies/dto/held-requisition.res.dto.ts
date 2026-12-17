import { Exclude, Expose, Type } from 'class-transformer';

/** Một phiếu lãnh `APPROVED` đang giữ chỗ vật tư — một dòng của "Chi tiết số lượng đã giữ". */
@Exclude()
export class HeldRequisitionResDto {
  @Expose()
  requisitionId!: string;

  @Expose()
  code!: string;

  @Expose()
  @Type(() => Date)
  approvedAt!: Date | null;

  @Expose()
  jobCode!: string | null;

  @Expose()
  poOrReason!: string | null;

  @Expose()
  departmentName!: string | null;

  @Expose()
  creatorName!: string | null;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  note!: string | null;
}
