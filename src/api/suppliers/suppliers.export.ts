import { type ExcelColumn } from '../../common/utils/excel.js';
import { SupplierStatus } from '../../database/schemas/index.js';

export interface SupplierExport {
  code: string;
  name: string;
  groupName: string | null;
  taxCode: string | null;
  representativeName: string | null;
  phoneNumber: string | null;
  status: SupplierStatus;
}

const SUPPLIER_STATUS_LABELS: Record<SupplierStatus, string> = {
  [SupplierStatus.ACTIVE]: 'Đang hoạt động',
  [SupplierStatus.PAUSED]: 'Tạm ngưng',
  [SupplierStatus.STOPPED]: 'Đã ngừng hợp tác',
};

export const SUPPLIER_EXPORT_COLUMNS: ExcelColumn<SupplierExport>[] = [
  { header: 'Mã NCC', value: (supplier) => supplier.code },
  { header: 'Tên nhà cung cấp', value: (supplier) => supplier.name, width: 35 },
  { header: 'Nhóm NCC', value: (supplier) => supplier.groupName, width: 25 },
  { header: 'Mã số thuế', value: (supplier) => supplier.taxCode },
  {
    header: 'Đại diện / Người liên hệ',
    value: (supplier) => supplier.representativeName,
    width: 25,
  },
  { header: 'Điện thoại', value: (supplier) => supplier.phoneNumber },
  {
    header: 'Trạng thái',
    value: (supplier) => SUPPLIER_STATUS_LABELS[supplier.status],
  },
];
