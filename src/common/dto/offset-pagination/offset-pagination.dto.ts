import { Expose } from 'class-transformer';

export class OffsetPaginationDto {
  @Expose()
  readonly limit: number;

  @Expose()
  readonly currentPage: number;

  @Expose()
  readonly nextPage?: number;

  @Expose()
  readonly previousPage?: number;

  @Expose()
  readonly totalRecords: number;

  @Expose()
  readonly totalPages: number;

  constructor(
    totalRecords: number,
    pageOptions: { limit: number; page: number },
  ) {
    this.limit = pageOptions.limit;
    this.currentPage = pageOptions.page;
    this.totalRecords = totalRecords;
    this.totalPages =
      this.limit > 0 ? Math.ceil(totalRecords / pageOptions.limit) : 0;
    this.nextPage =
      this.currentPage < this.totalPages ? this.currentPage + 1 : undefined;
    this.previousPage =
      this.currentPage > 1 && this.currentPage - 1 < this.totalPages
        ? this.currentPage - 1
        : undefined;
  }
}
