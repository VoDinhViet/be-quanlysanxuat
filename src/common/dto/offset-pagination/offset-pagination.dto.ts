export class OffsetPaginationDto {
  readonly limit: number;

  readonly currentPage: number;

  readonly nextPage?: number;

  readonly previousPage?: number;

  readonly totalRecords: number;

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
