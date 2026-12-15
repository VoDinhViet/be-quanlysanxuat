import {
  InventoryDocumentStatus,
  InventoryIssueType,
} from '../../../database/schemas/index.js';
import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import {
  DateFieldOptional,
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class GetInventoryIssuesReqDto extends PageOptionsDto {
  @EnumFieldOptional(() => InventoryIssueType)
  readonly issueType?: InventoryIssueType;

  @EnumFieldOptional(() => InventoryIssueType, {
    description:
      'Loại trừ một loại phiếu xuất (vd. SALES cho màn "Xuất kho vật tư")',
  })
  readonly excludeIssueType?: InventoryIssueType;

  @EnumFieldOptional(() => InventoryDocumentStatus)
  readonly status?: InventoryDocumentStatus;

  @UUIDFieldOptional()
  readonly productionOrderId?: string;

  @UUIDFieldOptional()
  readonly productionJobId?: string;

  @UUIDFieldOptional()
  readonly departmentId?: string;

  @DateFieldOptional({ description: 'Filter: issueDate >= startDate' })
  readonly startDate?: Date;

  @DateFieldOptional({ description: 'Filter: issueDate <= endDate' })
  readonly endDate?: Date;
}
