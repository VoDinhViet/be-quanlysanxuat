import {
  type ExcelColumn,
  getDecimalNumFmt,
} from '../../common/utils/excel.js';
import type { NgSummaryGroupBy } from './schemas/get-ng-summary.req.schema.js';
import type { NgSummaryGroupRes } from './schemas/ng-summary.res.schema.js';

const GROUP_HEADERS: Record<NgSummaryGroupBy, string> = {
  PRODUCTION_ORDER: 'Lệnh sản xuất',
  PRODUCTION_JOB: 'Job',
  CUSTOMER: 'Khách hàng',
  MONTH: 'Tháng',
  DEFECT_SOURCE: 'Nguồn NG',
};

export function getNgSummaryExportColumns(
  groupBy: NgSummaryGroupBy,
): ExcelColumn<NgSummaryGroupRes>[] {
  return [
    {
      header: GROUP_HEADERS[groupBy],
      value: (group) => group.label,
      width: 28,
    },
    {
      header: 'NG công đoạn',
      value: (group) => group.operationNgQty,
      numFmt: getDecimalNumFmt,
    },
    {
      header: 'NG OQC',
      value: (group) => group.oqcNgQty,
      numFmt: getDecimalNumFmt,
    },
    {
      header: 'Tổng NG',
      value: (group) => group.totalNgQty,
      numFmt: getDecimalNumFmt,
    },
    {
      header: 'Đã chuyển NCR',
      value: (group) => group.ncrNgQty,
      numFmt: getDecimalNumFmt,
    },
  ];
}
