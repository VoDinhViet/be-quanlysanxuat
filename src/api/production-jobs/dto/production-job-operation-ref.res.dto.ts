import { PickType } from '@nestjs/mapped-types';
import { Exclude } from 'class-transformer';

import { ProductionJobOperationResDto } from './production-job-operation.res.dto.js';

@Exclude()
export class ProductionJobOperationRefResDto extends PickType(
  ProductionJobOperationResDto,
  ['code', 'name'] as const,
) {}
