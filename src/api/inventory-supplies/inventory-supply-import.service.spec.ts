import { HttpStatus, StreamableFile } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import ExcelJS from 'exceljs';
import { vi, type Mock } from 'vitest';

import { XLSX_MIME } from '../../common/utils/excel.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  InventoryAdjustmentReason,
  InventoryAdjustmentType,
  inventoryBalances,
  ItemStatus,
  ItemType,
  StockQualityStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { InventoryAdjustmentsService } from '../inventory-adjustments/inventory-adjustments.service.js';
import { INVENTORY_IMPORT_MAX_ROWS } from './inventory-supply.import.js';
import { InventorySupplyImportService } from './inventory-supply-import.service.js';

const userId = 'user-id';
const adjustmentDate = new Date('2026-11-30T00:00:00.000Z');

const candidate = (code: string, overrides: Record<string, unknown> = {}) => ({
  id: `id-${code}`,
  code,
  revision: 'A',
  type: ItemType.SUPPLY,
  status: ItemStatus.ACTIVE,
  unitId: `unit-${code}`,
  ...overrides,
});
const importRow = (
  rowNumber: number,
  itemCode: string | undefined,
  actualQuantity: string,
  overrides: Record<string, unknown> = {},
) => ({ rowNumber, itemCode, actualQuantity, ...overrides });

describe('InventorySupplyImportService', () => {
  let service: InventorySupplyImportService;
  let createPostedAdjustment: Mock;
  let mockDb: { select: Mock; transaction: Mock };
  let tx: { insert: Mock; select: Mock };
  let insertValues: Mock;
  let onConflictDoNothing: Mock;

  // `db.select` của bước tra mã, rồi `tx.select` của lượt khoá tồn.
  const givenCandidates = (...candidates: unknown[]) =>
    mockDb.select.mockReturnValueOnce(chainable(candidates));
  // `getInventoryBalancesForUpdate` returns every compartment of the item; supplies only have OK.
  const givenLockedBalances = (...balances: object[]) =>
    tx.select.mockReturnValueOnce(
      chainable(
        balances.map((balance) => ({
          ...balance,
          qualityStatus: StockQualityStatus.OK,
        })),
      ),
    );
  const errorOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      return error as AppException;
    }
    throw new Error('expected the call to throw');
  };
  const rowErrorsOf = async (
    rows: ReturnType<typeof importRow>[],
  ): Promise<string[]> => {
    const exception = await errorOf(
      service.importStock({ rows, adjustmentDate }, userId),
    );
    const { details } = exception.getResponse() as {
      details: { property: string; message: string }[];
    };
    return details.map(({ property, message }) => `${property}: ${message}`);
  };
  const adjustmentInputs = () =>
    (createPostedAdjustment.mock.calls as unknown[][]).map(
      (call) =>
        call[1] as {
          adjustmentType: InventoryAdjustmentType;
          reason: InventoryAdjustmentReason;
          adjustmentDate: Date;
          note: string | null;
          lines: {
            itemId: string;
            unitId: string;
            quantity: number;
            note?: string;
          }[];
        },
    );
  const worksheetOf = async (file: StreamableFile) => {
    const chunks: Buffer[] = [];
    for await (const chunk of file.getStream()) {
      chunks.push(chunk as Buffer);
    }
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.concat(chunks) as unknown as ArrayBuffer);
    return workbook.worksheets[0];
  };

  beforeEach(async () => {
    onConflictDoNothing = vi.fn().mockResolvedValue(undefined);
    insertValues = vi.fn(() => ({ onConflictDoNothing }));
    tx = {
      insert: vi.fn(() => ({ values: insertValues })),
      select: vi.fn(),
    };
    mockDb = {
      select: vi.fn(),
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    createPostedAdjustment = vi.fn(
      (_tx: unknown, input: { adjustmentType: string }) =>
        Promise.resolve({
          id: `adjustment-${input.adjustmentType}`,
          code: `PDC-${input.adjustmentType}`,
        }),
    );

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventorySupplyImportService,
        { provide: getDrizzleToken(), useValue: mockDb },
        {
          provide: InventoryAdjustmentsService,
          useValue: { createPostedAdjustment },
        },
      ],
    }).compile();
    service = moduleRef.get(InventorySupplyImportService);
  });

  describe('downloadImportTemplate', () => {
    it('lists the active materials with the current balance, zero when there is no balance row', async () => {
      mockDb.select.mockReturnValueOnce(
        chainable([
          {
            code: 'VT-1',
            revision: 'A',
            name: 'Vật tư 1',
            unitName: 'Cái',
            balanceQuantity: 7.5,
          },
          {
            code: 'VT-2',
            revision: 'B',
            name: 'Vật tư 2',
            unitName: 'Kg',
            balanceQuantity: null,
          },
        ]),
      );

      const file = await service.downloadImportTemplate();

      expect(file.getHeaders()).toMatchObject({
        type: XLSX_MIME,
        disposition: 'attachment; filename="mau-nhap-ton-kho.xlsx"',
      });
      const worksheet = await worksheetOf(file);
      expect(worksheet.rowCount).toBe(3);
      expect(worksheet.getRow(2).getCell(5).value).toBe(7.5);
      expect(worksheet.getRow(3).getCell(5).value).toBe(0);
      expect(worksheet.getRow(3).getCell(6).value).toBeNull();
    });
  });

  describe('importStock validation', () => {
    it('rejects more than the maximum number of rows with 422 E321 without reading or writing anything', async () => {
      const rows = Array.from(
        { length: INVENTORY_IMPORT_MAX_ROWS + 1 },
        (_u, position) => importRow(position + 1, 'VT-1', '1'),
      );

      const exception = await errorOf(
        service.importStock({ rows, adjustmentDate }, userId),
      );

      expect(exception.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
      expect(exception.getResponse()).toMatchObject({
        errorCode: ErrorCode.E321,
        message: `Tối đa ${INVENTORY_IMPORT_MAX_ROWS} dòng mỗi lần nhập`,
      });
      expect(mockDb.select).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('accepts exactly the maximum number of rows', async () => {
      const rows = Array.from(
        { length: INVENTORY_IMPORT_MAX_ROWS },
        (_u, position) => importRow(position + 1, `VT-${position}`, '1'),
      );
      givenCandidates(...rows.map((row) => candidate(row.itemCode as string)));
      givenLockedBalances();

      const imported = await service.importStock(
        { rows, adjustmentDate },
        userId,
      );

      expect(imported.documents).toHaveLength(1);
    });

    it('reports every invalid row with its row number and writes nothing', async () => {
      givenCandidates(
        candidate('VT-OK'),
        candidate('VT-RAW', { type: ItemType.FG }),
        candidate('VT-OFF', { status: ItemStatus.INACTIVE }),
        candidate('VT-MULTI', { revision: 'A', id: 'multi-a' }),
        candidate('VT-MULTI', { revision: 'B', id: 'multi-b' }),
      );

      const rowErrors = await rowErrorsOf([
        importRow(2, 'VT-OK', '5'),
        importRow(3, undefined, '5'),
        importRow(4, '  ', '5'),
        importRow(5, 'VT-UNKNOWN', '5'),
        importRow(6, 'VT-RAW', '5'),
        importRow(7, 'VT-OFF', '5'),
        importRow(8, 'VT-MULTI', '5'),
        importRow(9, 'VT-MULTI', '5', { revision: 'C' }),
        importRow(10, 'VT-OK', 'abc'),
      ]);

      expect(rowErrors).toEqual([
        'Dòng 3: Thiếu mã vật tư',
        'Dòng 4: Thiếu mã vật tư',
        'Dòng 5: Mã vật tư không tồn tại',
        'Dòng 6: Không phải vật tư',
        'Dòng 7: Vật tư đã ngừng sử dụng',
        'Dòng 8: Mã có nhiều phiên bản, cần ghi rõ phiên bản',
        'Dòng 9: Không có phiên bản C',
        'Dòng 10: Tồn thực tế phải là số không âm, tối đa 4 số lẻ',
        'Dòng 10: Trùng vật tư với dòng 2',
      ]);
      expect(mockDb.transaction).not.toHaveBeenCalled();
      expect(createPostedAdjustment).not.toHaveBeenCalled();
    });

    it('answers 422 E321 with the count of invalid rows in the message', async () => {
      givenCandidates(candidate('VT-1'));

      const exception = await errorOf(
        service.importStock(
          {
            rows: [
              importRow(1, 'VT-1', '-3'),
              importRow(2, 'VT-X', '1'),
              importRow(3, 'VT-1', '1'),
            ],
            adjustmentDate,
          },
          userId,
        ),
      );

      expect(exception.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
      expect(exception.getResponse()).toMatchObject({
        errorCode: ErrorCode.E321,
        message: 'File có 3 dòng lỗi, chưa ghi sổ dòng nào',
      });
    });

    it.each(['1.23456', '1.000,5', '-1', '', '1e3'])(
      'rejects the quantity %j',
      async (actualQuantity) => {
        givenCandidates(candidate('VT-1'));

        const rowErrors = await rowErrorsOf([
          importRow(2, 'VT-1', actualQuantity),
        ]);

        expect(rowErrors).toEqual([
          'Dòng 2: Tồn thực tế phải là số không âm, tối đa 4 số lẻ',
        ]);
      },
    );

    it('matches a revision after trimming the code and the revision', async () => {
      givenCandidates(
        candidate('VT-1', { revision: 'A', id: 'item-a' }),
        candidate('VT-1', { revision: 'B', id: 'item-b' }),
      );
      givenLockedBalances({ itemId: 'item-b', quantity: 0 });

      await service.importStock(
        {
          rows: [importRow(2, ' VT-1 ', '4', { revision: ' B ' })],
          adjustmentDate,
        },
        userId,
      );

      expect(adjustmentInputs()[0].lines).toEqual([
        expect.objectContaining({ itemId: 'item-b', quantity: 4 }),
      ]);
    });

    it('flags a row for an item that is not a material and still catches a duplicate of it', async () => {
      givenCandidates(candidate('VT-RAW', { type: ItemType.FG }));

      const rowErrors = await rowErrorsOf([
        importRow(2, 'VT-RAW', '1'),
        importRow(3, 'VT-RAW', '1'),
      ]);

      expect(rowErrors).toEqual([
        'Dòng 2: Không phải vật tư',
        'Dòng 3: Không phải vật tư',
        'Dòng 3: Trùng vật tư với dòng 2',
      ]);
    });

    it('does not look the codes up when no row has one', async () => {
      const rowErrors = await rowErrorsOf([importRow(2, undefined, '1')]);

      expect(rowErrors).toEqual(['Dòng 2: Thiếu mã vật tư']);
      expect(mockDb.select).not.toHaveBeenCalled();
    });
  });

  describe('importStock posting', () => {
    it('creates the balance rows first, then locks them, in one transaction', async () => {
      givenCandidates(candidate('VT-B'), candidate('VT-A'));
      givenLockedBalances();

      await service.importStock(
        {
          rows: [importRow(2, 'VT-B', '1'), importRow(3, 'VT-A', '1')],
          adjustmentDate,
        },
        userId,
      );

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      expect(tx.insert).toHaveBeenCalledWith(inventoryBalances);
      // Sắp theo itemId để hai lượt nhập chạy cùng lúc khoá cùng một thứ tự.
      expect(insertValues).toHaveBeenCalledWith([
        { itemId: 'id-VT-A', quantity: 0 },
        { itemId: 'id-VT-B', quantity: 0 },
      ]);
      expect(onConflictDoNothing).toHaveBeenCalledWith({
        target: [inventoryBalances.itemId, inventoryBalances.qualityStatus],
      });
      expect(insertValues.mock.invocationCallOrder[0]).toBeLessThan(
        tx.select.mock.invocationCallOrder[0],
      );
    });

    it('posts an INCREASE adjustment for a shortfall and a DECREASE one for a surplus, as stocktake', async () => {
      givenCandidates(candidate('VT-UP'), candidate('VT-DOWN'));
      givenLockedBalances(
        { itemId: 'id-VT-UP', quantity: 10 },
        { itemId: 'id-VT-DOWN', quantity: 10 },
      );

      const imported = await service.importStock(
        {
          rows: [
            importRow(2, 'VT-UP', '14,5', { note: 'Đếm lại' }),
            importRow(3, 'VT-DOWN', '4'),
          ],
          adjustmentDate,
          note: 'Kiểm kê cuối tháng',
        },
        userId,
      );

      const [increase, decrease] = adjustmentInputs();
      expect(increase).toEqual({
        adjustmentType: InventoryAdjustmentType.INCREASE,
        reason: InventoryAdjustmentReason.STOCKTAKE,
        adjustmentDate,
        note: 'Kiểm kê cuối tháng',
        lines: [
          {
            itemId: 'id-VT-UP',
            unitId: 'unit-VT-UP',
            quantity: 4.5,
            note: 'Đếm lại',
          },
        ],
      });
      expect(decrease).toEqual({
        adjustmentType: InventoryAdjustmentType.DECREASE,
        reason: InventoryAdjustmentReason.STOCKTAKE,
        adjustmentDate,
        note: 'Kiểm kê cuối tháng',
        lines: [
          {
            itemId: 'id-VT-DOWN',
            unitId: 'unit-VT-DOWN',
            quantity: 6,
            note: undefined,
          },
        ],
      });
      expect(createPostedAdjustment).toHaveBeenCalledWith(
        tx,
        expect.anything(),
        userId,
      );
      expect(imported).toEqual({
        documents: [
          {
            id: 'adjustment-INCREASE',
            code: 'PDC-INCREASE',
            adjustmentType: InventoryAdjustmentType.INCREASE,
            itemCount: 1,
          },
          {
            id: 'adjustment-DECREASE',
            code: 'PDC-DECREASE',
            adjustmentType: InventoryAdjustmentType.DECREASE,
            itemCount: 1,
          },
        ],
        unchangedCount: 0,
      });
    });

    it('computes the difference against the locked balance and treats a missing balance as zero', async () => {
      givenCandidates(candidate('VT-1'), candidate('VT-2'));
      givenLockedBalances({ itemId: 'id-VT-1', quantity: 3 });

      await service.importStock(
        {
          rows: [importRow(2, 'VT-1', '5'), importRow(3, 'VT-2', '2')],
          adjustmentDate,
        },
        userId,
      );

      const [increase] = adjustmentInputs();
      expect(
        increase.lines.map(({ itemId, quantity }) => [itemId, quantity]),
      ).toEqual([
        ['id-VT-1', 2],
        ['id-VT-2', 2],
      ]);
    });

    it('sends the note of the document as null when the file has none', async () => {
      givenCandidates(candidate('VT-1'));
      givenLockedBalances({ itemId: 'id-VT-1', quantity: 0 });

      await service.importStock(
        { rows: [importRow(2, 'VT-1', '1')], adjustmentDate },
        userId,
      );

      expect(adjustmentInputs()[0].note).toBeNull();
    });

    it('creates only the document that has lines', async () => {
      givenCandidates(candidate('VT-1'));
      givenLockedBalances({ itemId: 'id-VT-1', quantity: 10 });

      const imported = await service.importStock(
        { rows: [importRow(2, 'VT-1', '3')], adjustmentDate },
        userId,
      );

      expect(
        adjustmentInputs().map(({ adjustmentType }) => adjustmentType),
      ).toEqual([InventoryAdjustmentType.DECREASE]);
      expect(imported.documents).toHaveLength(1);
    });

    it('creates no document when every row already matches the balance', async () => {
      givenCandidates(candidate('VT-1'), candidate('VT-2'));
      givenLockedBalances(
        { itemId: 'id-VT-1', quantity: 5 },
        { itemId: 'id-VT-2', quantity: 2.5 },
      );

      const imported = await service.importStock(
        {
          rows: [importRow(2, 'VT-1', '5'), importRow(3, 'VT-2', '2,5')],
          adjustmentDate,
        },
        userId,
      );

      expect(createPostedAdjustment).not.toHaveBeenCalled();
      expect(imported).toEqual({ documents: [], unchangedCount: 2 });
    });

    it('counts the unchanged rows next to the adjusted ones', async () => {
      givenCandidates(candidate('VT-1'), candidate('VT-2'));
      givenLockedBalances(
        { itemId: 'id-VT-1', quantity: 5 },
        { itemId: 'id-VT-2', quantity: 5 },
      );

      const imported = await service.importStock(
        {
          rows: [importRow(2, 'VT-1', '5'), importRow(3, 'VT-2', '6')],
          adjustmentDate,
        },
        userId,
      );

      expect(imported.unchangedCount).toBe(1);
      expect(imported.documents).toHaveLength(1);
    });

    it('does not turn floating point noise into an adjustment', async () => {
      givenCandidates(candidate('VT-1'));
      givenLockedBalances({ itemId: 'id-VT-1', quantity: 0.1 + 0.2 });

      const imported = await service.importStock(
        { rows: [importRow(2, 'VT-1', '0.3')], adjustmentDate },
        userId,
      );

      expect(imported).toEqual({ documents: [], unchangedCount: 1 });
    });

    it('lets the failure of an adjustment through so the transaction rolls back every document', async () => {
      givenCandidates(candidate('VT-UP'), candidate('VT-DOWN'));
      givenLockedBalances(
        { itemId: 'id-VT-UP', quantity: 0 },
        { itemId: 'id-VT-DOWN', quantity: 10 },
      );
      createPostedAdjustment.mockRejectedValueOnce(new Error('boom'));

      await expect(
        service.importStock(
          {
            rows: [importRow(2, 'VT-UP', '1'), importRow(3, 'VT-DOWN', '1')],
            adjustmentDate,
          },
          userId,
        ),
      ).rejects.toThrow('boom');
      expect(createPostedAdjustment).toHaveBeenCalledTimes(1);
    });
  });
});
