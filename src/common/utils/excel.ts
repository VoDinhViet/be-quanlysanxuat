import { HttpStatus } from '@nestjs/common';
import ExcelJS from 'exceljs';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { AppException } from '../../exceptions/app.exception.js';

export const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const EXPORT_ROW_LIMIT = 10_000;

export function ensureExportWithinLimit(rowCount: number): void {
  if (rowCount > EXPORT_ROW_LIMIT) {
    throw new AppException(ErrorCode.E336, HttpStatus.UNPROCESSABLE_ENTITY);
  }
}

export interface ExcelColumn<T> {
  header: string;
  width?: number;
  numFmt?: (value: number) => string;
  value: (row: T) => string | number | null;
}

export function getDecimalNumFmt(value: number): string {
  return Number.isInteger(value) ? '#,##0' : '#,##0.####';
}

export type ExcelCellValue =
  string | number | Date | null | { formula: string; result: number };

export interface ExcelTemplateColumn<T> {
  value: (record: T, rowNumber: number) => ExcelCellValue;
  numFmtOf?: (record: T) => string | undefined;
}

export async function buildXlsxBuffer<T>(
  sheetName: string,
  columns: ExcelColumn<T>[],
  rows: T[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet(sheetName, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  worksheet.columns = columns.map((column) => ({
    header: column.header,
    width: column.width ?? 20,
  }));
  worksheet.getRow(1).font = { bold: true };
  worksheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: columns.length },
  };

  for (const row of rows) {
    const values = columns.map((column) => column.value(row));
    const worksheetRow = worksheet.addRow(values);

    columns.forEach(({ numFmt }, index) => {
      const value = values[index];
      if (numFmt && typeof value === 'number') {
        worksheetRow.getCell(index + 1).numFmt = numFmt(value);
      }
    });
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function buildXlsxFromTemplate<T>(options: {
  template: Buffer;
  firstDataRow: number;
  columns: ExcelTemplateColumn<T>[];
  records: T[];
}): Promise<Buffer> {
  const { template, firstDataRow, columns, records } = options;

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(template as unknown as ArrayBuffer);
  const worksheet = workbook.worksheets[0];

  const skeletonRow = worksheet.getRow(firstDataRow);
  const rowHeight = skeletonRow.height;
  const columnStyles = columns.map((_, index) =>
    structuredClone(skeletonRow.getCell(index + 1).style),
  );
  const columnValidations = columns.map(
    (_, index) => skeletonRow.getCell(index + 1).dataValidation,
  );

  const lastRowNumber = firstDataRow + Math.max(records.length, 1) - 1;
  const lastColumnLetter = worksheet.getColumn(columns.length).letter;

  records.forEach((record, recordIndex) => {
    const rowNumber = firstDataRow + recordIndex;
    const worksheetRow = worksheet.getRow(rowNumber);
    worksheetRow.height = rowHeight;

    columns.forEach((column, columnIndex) => {
      const cell = worksheetRow.getCell(columnIndex + 1);
      const style = structuredClone(columnStyles[columnIndex]);
      const numFmt = column.numFmtOf?.(record);
      if (numFmt) {
        style.numFmt = numFmt;
      }

      cell.value = column.value(record, rowNumber);
      cell.style = style;
      if (columnValidations[columnIndex]) {
        cell.dataValidation = { ...columnValidations[columnIndex] };
      }
    });
  });

  const { conditionalFormattings } = worksheet as unknown as {
    conditionalFormattings: { ref: string }[];
  };
  for (const formatting of conditionalFormattings) {
    formatting.ref = formatting.ref.replace(
      /[A-Z]+\d+$/,
      `${lastColumnLetter}${lastRowNumber}`,
    );
  }

  if (typeof worksheet.autoFilter === 'string') {
    const [filterStart] = worksheet.autoFilter.split(':');
    worksheet.autoFilter = `${filterStart}:${lastColumnLetter}${lastRowNumber}`;
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export interface XlsxRow {
  rowNumber: number;
  cells: string[];
}

export async function readXlsxRows(
  buffer: Buffer,
  columnCount: number,
): Promise<XlsxRow[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);

  const worksheet = workbook.worksheets[0];
  if (!worksheet) return [];

  const rows: XlsxRow[] = [];
  worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const cells = Array.from({ length: columnCount }, (_, index) =>
      row.getCell(index + 1).text.trim(),
    );
    if (cells.some((cell) => cell !== '')) rows.push({ rowNumber, cells });
  });

  return rows;
}
