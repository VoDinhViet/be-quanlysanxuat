import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { UUIDFieldOptional } from '../../../decorators/field.decorators.js';

/** `q` kế thừa từ `PageOptionsDto`, lọc được cả khi có lẫn không có `productionJobId`. */
export class GetRequisitionLinesReqDto extends PageOptionsDto {
  @UUIDFieldOptional({
    description:
      'Job cần lãnh vật tư — có thì khoanh vùng theo định mức BOM của Job',
  })
  readonly productionJobId?: string;
}
