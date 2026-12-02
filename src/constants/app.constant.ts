export enum Environment {
  LOCAL = 'local',
  DEVELOPMENT = 'development',
  STAGING = 'staging',
  PRODUCTION = 'production',
  TEST = 'test',
}

export enum OrderBy {
  ASC = 'ASC',
  DESC = 'DESC',
}

export const DEFAULT_PAGE_LIMIT = 10;
export const MAX_PAGE_LIMIT = 200;
export const DEFAULT_CURRENT_PAGE = 1;

// Trần SL một dòng SO/LSX: cột `numeric(18,3)` chịu được xa hơn nhưng phép nhân ra thành tiền tràn
// trước đó và trả lỗi 500.
export const MAX_DOCUMENT_QUANTITY = 99_999_999;
