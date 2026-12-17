import { PickType } from '@nestjs/mapped-types';
import { Exclude } from 'class-transformer';

import { InventoryIssueResDto } from './inventory-issue.res.dto.js';

@Exclude()
export class InventoryIssueRefResDto extends PickType(InventoryIssueResDto, [
  'id',
  'code',
  'issueType',
] as const) {}
