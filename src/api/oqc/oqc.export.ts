import { format } from 'date-fns';
import {
  type ExcelColumn,
  getDecimalNumFmt,
} from '../../common/utils/excel.js';
import { vnZone } from '../../common/utils/time.js';
import {
  OqcDisposition,
  QualityInspectionDecision,
  QualityInspectionStatus,
} from '../../database/schemas/index.js';

export interface OqcExport {
  code: string;
  jobCode: string;
  orderCode: string | null;
  buyerPoNo: string | null;
  operationCode: string;
  operationName: string;
  itemCode: string;
  itemRevision: string | null;
  itemName: string;
  bomItemCode: string;
  bomItemName: string;
  unitName: string;
  quantity: number;
  inspectionDate: Date;
  result: QualityInspectionDecision | null;
  disposition: OqcDisposition | null;
  status: QualityInspectionStatus;
  note: string | null;
  creatorName: string | null;
  createdAt: Date;
}

// Enum `decision` DB rộng hơn `IqcResult` — nhãn dưới đây phủ đủ mọi giá trị để Record exhaustive,
// dù dòng OQC trên thực tế chỉ rơi vào null/PASS/FAIL.
const OQC_RESULT_LABELS: Record<QualityInspectionDecision, string> = {
  [QualityInspectionDecision.PENDING]: '',
  [QualityInspectionDecision.PASS]: 'PASS',
  [QualityInspectionDecision.FAIL]: 'FAIL',
  [QualityInspectionDecision.HOLD]: '',
  [QualityInspectionDecision.PARTIAL]: '',
};

const OQC_DISPOSITION_LABELS: Record<OqcDisposition, string> = {
  [OqcDisposition.ACCEPT]: 'Chấp nhận đặc biệt',
  [OqcDisposition.REWORK]: 'Trả xưởng sửa lại',
  [OqcDisposition.SCRAP]: 'Loại bỏ (Scrap)',
  [OqcDisposition.SORT]: 'Sàng lọc',
};

// Nhãn riêng cho OQC — cùng enum DB với IQC (`QualityInspectionStatus`) nhưng ý nghĩa nghiệp vụ
// khác (IN_PROGRESS = "đang rework", không phải "chờ trả NCC"): không tái dùng nhãn của
// `iqc.export.ts`.
const OQC_STATUS_LABELS: Record<QualityInspectionStatus, string> = {
  [QualityInspectionStatus.DRAFT]: 'Chờ kiểm',
  [QualityInspectionStatus.PENDING]: 'FAIL - chờ xử lý',
  [QualityInspectionStatus.IN_PROGRESS]: 'Đang rework',
  [QualityInspectionStatus.COMPLETED]: 'Đã QC',
  [QualityInspectionStatus.CANCELLED]: 'Đã huỷ',
};

export const OQC_EXPORT_COLUMNS: ExcelColumn<OqcExport>[] = [
  { header: 'Mã OQC', value: (row) => row.code },
  { header: 'Mã LSX', value: (row) => row.jobCode },
  { header: 'Mã đơn hàng', value: (row) => row.orderCode },
  { header: 'Số PO', value: (row) => row.buyerPoNo },
  { header: 'Mã công đoạn', value: (row) => row.operationCode },
  { header: 'Tên công đoạn', value: (row) => row.operationName, width: 25 },
  { header: 'Mã thành phẩm', value: (row) => row.itemCode },
  { header: 'Phiên bản (Rev)', value: (row) => row.itemRevision },
  { header: 'Tên thành phẩm', value: (row) => row.itemName, width: 30 },
  { header: 'Mã BOM item', value: (row) => row.bomItemCode },
  { header: 'Tên BOM item', value: (row) => row.bomItemName, width: 30 },
  { header: 'Đơn vị tính', value: (row) => row.unitName },
  {
    header: 'Số lượng',
    value: (row) => row.quantity,
    numFmt: getDecimalNumFmt,
  },
  {
    header: 'Ngày kiểm',
    value: (row) =>
      format(row.inspectionDate, 'dd/MM/yyyy HH:mm', { in: vnZone }),
  },
  {
    header: 'Kết quả',
    value: (row) => (row.result ? OQC_RESULT_LABELS[row.result] : null),
  },
  {
    header: 'Hướng xử lý',
    value: (row) =>
      row.disposition ? OQC_DISPOSITION_LABELS[row.disposition] : null,
  },
  { header: 'Trạng thái', value: (row) => OQC_STATUS_LABELS[row.status] },
  { header: 'Ghi chú', value: (row) => row.note, width: 30 },
  { header: 'Người tạo', value: (row) => row.creatorName },
  {
    header: 'Ngày tạo',
    value: (row) => format(row.createdAt, 'dd/MM/yyyy HH:mm', { in: vnZone }),
  },
];
