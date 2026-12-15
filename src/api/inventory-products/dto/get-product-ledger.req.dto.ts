import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { DateFieldOptional } from '../../../decorators/field.decorators.js';

export class GetProductLedgerReqDto extends PageOptionsDto {
  @DateFieldOptional({ description: 'Filter: transactionDate >= startDate' })
  readonly startDate?: Date;

  @DateFieldOptional({ description: 'Filter: transactionDate <= endDate' })
  readonly endDate?: Date;
}
