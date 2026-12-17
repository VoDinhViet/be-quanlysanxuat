import { PickType } from '@nestjs/mapped-types';
import { Exclude } from 'class-transformer';

import { IqcResDto } from './iqc.res.dto.js';

@Exclude()
export class IqcRefResDto extends PickType(IqcResDto, [
  'id',
  'code',
] as const) {}
