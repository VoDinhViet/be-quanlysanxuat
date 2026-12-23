import {
  type ExcelColumn,
  getDecimalNumFmt,
} from '../../common/utils/excel.js';

export const INVENTORY_IMPORT_MAX_ROWS = 1000;
export const INVENTORY_IMPORT_TEMPLATE_NAME = 'mau-nhap-ton-kho.xlsx';

export interface InventoryImportTemplateRow {
  code: string;
  revision: string;
  name: string;
  unitName: string;
  onHand: number;
}

export const INVENTORY_IMPORT_TEMPLATE_COLUMNS: ExcelColumn<InventoryImportTemplateRow>[] =
  [
    {
      header: 'Mã vật tư',
      width: 20,
      value: (templateRow) => templateRow.code,
    },
    {
      header: 'Phiên bản',
      width: 12,
      value: (templateRow) => templateRow.revision,
    },
    {
      header: 'Tên vật tư',
      width: 40,
      value: (templateRow) => templateRow.name,
    },
    { header: 'ĐVT', width: 10, value: (templateRow) => templateRow.unitName },
    {
      header: 'Tồn hiện tại',
      width: 15,
      numFmt: getDecimalNumFmt,
      value: (templateRow) => templateRow.onHand,
    },
    { header: 'Tồn thực tế', width: 15, value: () => null },
    { header: 'Ghi chú', width: 30, value: () => null },
  ];

const actualQuantityPattern = /^\d{1,12}([.,]\d{1,4})?$/;

export function parseActualQuantity(raw: string): number | null {
  const value = raw.trim();
  if (!actualQuantityPattern.test(value)) return null;

  return Number(value.replace(',', '.'));
}
