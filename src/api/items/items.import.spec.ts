import type { XlsxRow } from '../../common/utils/excel.js';
import {
  hasMatchingImportHeader,
  ITEM_IMPORT_FIELDS,
  parseImportRows,
} from './items.import.js';

const headerCells = ITEM_IMPORT_FIELDS.map((field) => field.header);

/** Một dòng đủ 17 ô; `cellsByHeader` ghi đè ô theo tên cột, ô còn lại trống. */
const importRow = (
  rowNumber: number,
  cellsByHeader: Record<string, string>,
): XlsxRow => ({
  rowNumber,
  cells: headerCells.map((header) => cellsByHeader[header] ?? ''),
});

const validCells = {
  'Mã vật tư': 'BL-01',
  'Tên vật tư': 'Bu lông',
  'Mã đơn vị tính': 'CAI',
};

describe('hasMatchingImportHeader', () => {
  it('accepts the exact header of the template', () => {
    expect(hasMatchingImportHeader(headerCells)).toBe(true);
  });

  it('rejects a renamed column', () => {
    const renamed = [...headerCells];
    renamed[1] = 'Revision';

    expect(hasMatchingImportHeader(renamed)).toBe(false);
  });

  it('rejects a header that is too short', () => {
    expect(hasMatchingImportHeader(headerCells.slice(0, 5))).toBe(false);
  });
});

describe('parseImportRows', () => {
  it('maps a row to item fields and keeps the row number', () => {
    const { parsed, errors } = parseImportRows([
      importRow(2, {
        ...validCells,
        'Phiên bản': 'R03',
        'Mã nhà cung cấp': 'NCC1',
        'Định mức tồn tối thiểu': '10',
        'Trọng lượng riêng': '7.85',
        'Mác vật tư': 'SS400',
      }),
    ]);

    expect(errors).toEqual([]);
    expect(parsed).toEqual([
      {
        rowNumber: 2,
        code: 'BL-01',
        name: 'Bu lông',
        unitCode: 'CAI',
        revision: 'R03',
        supplierCode: 'NCC1',
        minStock: 10,
        specificWeight: 7.85,
        supplyGrade: 'SS400',
      },
    ]);
  });

  it('leaves optional blank cells out of the parsed row', () => {
    const { parsed } = parseImportRows([importRow(2, validCells)]);

    expect(Object.keys(parsed[0]).sort()).toEqual(
      ['code', 'name', 'rowNumber', 'unitCode'].sort(),
    );
  });

  it.each([['Mã vật tư'], ['Tên vật tư'], ['Mã đơn vị tính']])(
    'reports a blank %s as required and drops the row',
    (header) => {
      const { parsed, errors } = parseImportRows([
        importRow(4, { ...validCells, [header]: '' }),
      ]);

      expect(parsed).toEqual([]);
      expect(errors).toEqual([
        {
          property: `Dòng 4 - ${header}`,
          code: 'required',
          message: 'Không được để trống',
        },
      ]);
    },
  );

  it('reports a text cell longer than its column limit', () => {
    const { parsed, errors } = parseImportRows([
      importRow(3, { ...validCells, 'Mã vật tư': 'X'.repeat(51) }),
    ]);

    expect(parsed).toEqual([]);
    expect(errors).toEqual([
      {
        property: 'Dòng 3 - Mã vật tư',
        code: 'too_long',
        message: 'Tối đa 50 ký tự',
      },
    ]);
  });

  it('accepts a text cell exactly at its limit', () => {
    const { parsed } = parseImportRows([
      importRow(3, { ...validCells, 'Mã vật tư': 'X'.repeat(50) }),
    ]);

    expect(parsed).toHaveLength(1);
  });

  it('reads thousands separators in numeric cells', () => {
    const { parsed } = parseImportRows([
      importRow(2, { ...validCells, 'Định mức tồn tối thiểu': '1,500.5' }),
    ]);

    expect(parsed[0].minStock).toBe(1500.5);
  });

  it.each([['abc'], ['-1'], ['1e999']])(
    'rejects %s in a numeric cell as a non-negative number',
    (value) => {
      const { parsed, errors } = parseImportRows([
        importRow(2, { ...validCells, 'Trọng lượng riêng': value }),
      ]);

      expect(parsed).toEqual([]);
      expect(errors).toEqual([
        {
          property: 'Dòng 2 - Trọng lượng riêng',
          code: 'invalid',
          message: 'Phải là số không âm',
        },
      ]);
    },
  );

  it('accepts zero in a numeric cell', () => {
    const { parsed } = parseImportRows([
      importRow(2, { ...validCells, 'Định mức tồn tối thiểu': '0' }),
    ]);

    expect(parsed[0].minStock).toBe(0);
  });

  it('collects every error of a row and still parses the other rows', () => {
    const { parsed, errors } = parseImportRows([
      importRow(2, {
        'Mã vật tư': '',
        'Tên vật tư': '',
        'Mã đơn vị tính': 'CAI',
      }),
      importRow(3, validCells),
    ]);

    expect(parsed.map((parsedRow) => parsedRow.rowNumber)).toEqual([3]);
    expect(errors.map((error) => error.property)).toEqual([
      'Dòng 2 - Mã vật tư',
      'Dòng 2 - Tên vật tư',
    ]);
  });
});
