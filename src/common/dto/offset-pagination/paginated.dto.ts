import { OffsetPaginationDto } from './offset-pagination.dto.js';

export class OffsetPaginatedDto<TData> {
  readonly data: TData[];

  pagination: OffsetPaginationDto;

  constructor(data: TData[], meta: OffsetPaginationDto) {
    this.data = data;
    this.pagination = meta;
  }
}
