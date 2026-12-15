import { format } from 'date-fns';

import { type ExcelColumn } from '../../common/utils/excel.js';
import { vnZone } from '../../common/utils/time.js';
import {
  InventoryDocumentStatus,
  InventoryIssueType,
} from '../../database/schemas/index.js';

export interface InventoryIssueExport {
  code: string;
  requisitionCode: string | null;
  outboundOrderCode: string | null;
  customerName: string | null;
  issueDate: Date;
  issueType: InventoryIssueType;
  departmentName: string | null;
  poOrReason: string | null;
  productionJobCode: string | null;
  productionOrderCode: string | null;
  status: InventoryDocumentStatus;
  creatorName: string | null;
}

const ISSUE_TYPE_LABELS: Record<InventoryIssueType, string> = {
  [InventoryIssueType.PRODUCTION]: 'Sản xuất',
  [InventoryIssueType.SALES]: 'Bán hàng',
  [InventoryIssueType.RETURN]: 'Trả hàng',
};

// Phiếu xuất chỉ đi qua Nháp, Đã xuất kho và Đã huỷ; các trạng thái chờ IQC/nhập kho chỉ có để
// `Record` phủ đủ enum dùng chung của chứng từ kho.
const ISSUE_STATUS_LABELS: Record<InventoryDocumentStatus, string> = {
  [InventoryDocumentStatus.DRAFT]: 'Nháp',
  [InventoryDocumentStatus.PENDING_IQC]: 'Chờ IQC',
  [InventoryDocumentStatus.IQC_COMPLETED]: 'Đã xong IQC',
  [InventoryDocumentStatus.PENDING_RECEIPT]: 'Chờ nhập kho',
  [InventoryDocumentStatus.POSTED]: 'Đã xuất kho',
  [InventoryDocumentStatus.CANCELLED]: 'Đã huỷ',
};

export const INVENTORY_ISSUE_EXPORT_COLUMNS: ExcelColumn<InventoryIssueExport>[] =
  [
    { header: 'Mã phiếu xuất', value: (issue) => issue.code },
    { header: 'Phiếu lãnh', value: (issue) => issue.requisitionCode },
    { header: 'Mã DO', value: (issue) => issue.outboundOrderCode },
    {
      header: 'Khách hàng',
      value: (issue) => issue.customerName,
      width: 30,
    },
    {
      header: 'Thời gian xuất',
      value: (issue) => format(issue.issueDate, 'dd/MM/yyyy', { in: vnZone }),
    },
    {
      header: 'Loại xuất',
      value: (issue) => ISSUE_TYPE_LABELS[issue.issueType],
    },
    { header: 'Bộ phận', value: (issue) => issue.departmentName },
    { header: 'PO / Lý do', value: (issue) => issue.poOrReason, width: 35 },
    { header: 'Job', value: (issue) => issue.productionJobCode },
    { header: 'LSX', value: (issue) => issue.productionOrderCode },
    {
      header: 'Trạng thái',
      value: (issue) => ISSUE_STATUS_LABELS[issue.status],
    },
    { header: 'Người tạo', value: (issue) => issue.creatorName, width: 25 },
  ];
