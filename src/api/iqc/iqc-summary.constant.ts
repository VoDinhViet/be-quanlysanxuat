// Số phiếu đã kiểm tối thiểu của một nhà cung cấp mới đưa vào xếp hạng: tỉ lệ trên mẫu nhỏ gây hiểu nhầm
export const DEFAULT_MIN_INSPECTIONS = 3;
export const MAX_MIN_INSPECTIONS = 100;

// Xếp hạng nhà cung cấp mặc định nhìn 90 ngày gần nhất
export const DEFAULT_FAIL_RATE_SINCE_DAYS = 90;

// Trần cứng cho thống kê theo ngày/nhà cung cấp, vốn không có `limit`
export const INSPECTION_RATE_MAX_ROWS = 500;

export enum IqcInspectionRateGroupBy {
  DECISION = 'decision',
  DAY = 'day',
  SUPPLIER = 'supplier',
}
