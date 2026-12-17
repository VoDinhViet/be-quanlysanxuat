import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import postgres from 'postgres';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  bomLines,
  itemFiles,
  ItemOperationLogAction,
  itemOperationLogs,
  items,
  ItemStatus,
  ItemType,
  OperationType,
  productOperations,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { ItemsService } from './items.service.js';

const userId = 'user-id';
const sourceItemId = 'source-item-id';
const copiedItemId = 'copied-item-id';

const sourceFinishedGood = {
  id: sourceItemId,
  code: 'SP0001',
  revision: 'R01',
  name: 'Khung máy',
  type: ItemType.FG,
  status: ItemStatus.ACTIVE,
  note: 'ghi chú gốc',
  partnerId: 'partner-id',
  unitId: 'unit-id',
  imageFileId: 'image-file-id',
  clonedFromItemId: null,
  supplierId: null,
  itemCategoryId: null,
  minStock: 0,
  createdBy: 'old-creator-id',
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-02'),
  deletedAt: null,
};
const sourceSupply = {
  ...sourceFinishedGood,
  id: 'source-supply-id',
  code: 'BL-01',
  name: 'Bu lông',
  type: ItemType.SUPPLY,
  partnerId: null,
  supplierId: 'supplier-id',
};

const sourceStep = {
  sourceId: 'old-step-id',
  operationId: 'operation-id',
  type: OperationType.INHOUSE,
  sortOrder: 1,
  note: 'hàn',
  operationCode: 'HAN',
  operationName: 'Hàn',
};

// Kiểu khai báo của `postgres` chỉ nhận chuỗi, còn lúc chạy constructor nhận cả object trường lỗi.
const PostgresErrorFromFields =
  postgres.PostgresError as unknown as new (fields: {
    message: string;
    code: string;
  }) => Error;

const postgresError = (code: string) =>
  new PostgresErrorFromFields({ message: 'db error', code });

describe('ItemsService.copyItem', () => {
  let service: ItemsService;
  let insertValuesByTable: Map<unknown, Mock>;
  let transactionSelect: Mock;
  let mockTx: {
    insert: Mock;
    select: Mock;
    delete: Mock;
    query: { bomLines: { findMany: Mock } };
  };
  let mockDb: {
    select: Mock;
    transaction: Mock;
    query: { items: { findFirst: Mock } };
  };

  const insertedRows = (table: unknown) =>
    (insertValuesByTable.get(table)?.mock.calls[0] as unknown[])?.[0];

  /** `db.select` ngoài transaction chỉ còn đọc `item_files`. */
  const stubItemFiles = (itemFileRows: { fileId: string }[]) => {
    mockDb.select.mockReturnValueOnce(chainable(itemFileRows));
  };

  /** Trong transaction: `tx.select` đọc công đoạn, `tx.query.bomLines` đọc dòng BOM. */
  const stubSourceStructure = (steps: unknown[], lines: unknown[]) => {
    transactionSelect.mockReturnValueOnce(chainable(steps));
    mockTx.query.bomLines.findMany.mockResolvedValue(lines);
  };

  beforeEach(async () => {
    insertValuesByTable = new Map();
    const valuesFor = (table: unknown, returned?: { id: string }[]) => {
      const values = vi.fn(() =>
        returned
          ? { returning: vi.fn().mockResolvedValue(returned) }
          : Promise.resolve(undefined),
      );
      insertValuesByTable.set(table, values);
    };
    valuesFor(items, [{ id: copiedItemId }]);
    valuesFor(bomLines);
    valuesFor(productOperations);
    valuesFor(itemOperationLogs);
    valuesFor(itemFiles);

    transactionSelect = vi.fn();
    mockTx = {
      insert: vi.fn((table: unknown) => ({
        values: insertValuesByTable.get(table),
      })),
      select: transactionSelect,
      delete: vi.fn(() => ({ where: vi.fn() })),
      query: { bomLines: { findMany: vi.fn().mockResolvedValue([]) } },
    };
    mockDb = {
      select: vi.fn(),
      transaction: vi.fn((callback: (tx: unknown) => Promise<unknown>) =>
        callback(mockTx),
      ),
      query: { items: { findFirst: vi.fn() } },
    };
    // Mặc định: item gốc tồn tại, mã và phiên bản mới còn trống, không có BOM, không có tệp.
    mockDb.query.items.findFirst
      .mockResolvedValueOnce(sourceFinishedGood)
      .mockResolvedValue(undefined);
    stubItemFiles([]);
    transactionSelect.mockReturnValue(chainable([]));

    const moduleRef = await Test.createTestingModule({
      providers: [
        ItemsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles: vi.fn() } },
      ],
    }).compile();
    service = moduleRef.get(ItemsService);
  });

  describe('identity of the copy', () => {
    it('keeps the code of a finished good and takes the revision the user typed', async () => {
      await service.copyItem(sourceItemId, { revision: 'R02' }, userId);

      expect(insertedRows(items)).toMatchObject({
        code: 'SP0001',
        revision: 'R02',
        name: 'Khung máy',
        clonedFromItemId: sourceItemId,
        createdBy: userId,
        note: 'ghi chú gốc',
        partnerId: 'partner-id',
        type: ItemType.FG,
      });
    });

    it('does not carry over the identity columns of the source row', async () => {
      await service.copyItem(sourceItemId, { revision: 'R02' }, userId);

      const copiedValues = insertedRows(items) as Record<string, unknown>;
      expect(copiedValues).not.toHaveProperty('id');
      expect(copiedValues).not.toHaveProperty('createdAt');
      expect(copiedValues).not.toHaveProperty('updatedAt');
      expect(copiedValues).not.toHaveProperty('deletedAt');
      expect(copiedValues.createdBy).toBe(userId);
    });

    it('ignores the code and name of the request for a finished good', async () => {
      await service.copyItem(
        sourceItemId,
        { revision: 'R02', code: 'KHAC', name: 'Tên khác' },
        userId,
      );

      expect(insertedRows(items)).toMatchObject({
        code: 'SP0001',
        name: 'Khung máy',
      });
    });

    it('takes the new code of a SUPPLY item, keeps its name by default and resets the revision', async () => {
      mockDb.query.items.findFirst.mockReset();
      mockDb.query.items.findFirst
        .mockResolvedValueOnce({ ...sourceSupply, revision: 'R05' })
        .mockResolvedValue(undefined);

      await service.copyItem(sourceSupply.id, { code: 'BL-02' }, userId);

      expect(insertedRows(items)).toMatchObject({
        code: 'BL-02',
        name: 'Bu lông',
        revision: 'R01',
        supplierId: 'supplier-id',
        clonedFromItemId: sourceSupply.id,
      });
    });

    it('lets a SUPPLY copy take a new name', async () => {
      mockDb.query.items.findFirst.mockReset();
      mockDb.query.items.findFirst
        .mockResolvedValueOnce(sourceSupply)
        .mockResolvedValue(undefined);

      await service.copyItem(
        sourceSupply.id,
        { code: 'BL-02', name: 'Bu lông M10' },
        userId,
      );

      expect(insertedRows(items)).toMatchObject({ name: 'Bu lông M10' });
    });
  });

  describe('rejected copies', () => {
    it('answers 404 E007 when the source item does not exist', async () => {
      mockDb.query.items.findFirst.mockReset();
      mockDb.query.items.findFirst.mockResolvedValue(undefined);

      await expect(
        service.copyItem(sourceItemId, { revision: 'R02' }, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E007 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a finished good copy without a revision with 400 E277', async () => {
      await expect(
        service.copyItem(sourceItemId, {}, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E277 },
      });
      expect(mockDb.select).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a SUPPLY copy without a code with 400 E276', async () => {
      mockDb.query.items.findFirst.mockReset();
      mockDb.query.items.findFirst.mockResolvedValue(sourceSupply);

      await expect(
        service.copyItem(sourceSupply.id, { name: 'Chỉ có tên' }, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E276 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a code and revision that already exist with 409 E008 before reading anything else', async () => {
      mockDb.query.items.findFirst.mockReset();
      mockDb.query.items.findFirst
        .mockResolvedValueOnce(sourceFinishedGood)
        .mockResolvedValueOnce({ id: 'other-item-id' });

      await expect(
        service.copyItem(sourceItemId, { revision: 'R01' }, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E008 },
      });
      expect(mockDb.select).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('turns a unique violation lost in a race into 409 E008', async () => {
      mockTx.insert.mockImplementation(() => {
        throw postgresError('23505');
      });

      await expect(
        service.copyItem(sourceItemId, { revision: 'R02' }, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E008 },
      });
    });

    it('rethrows any other database error untouched', async () => {
      const failure = new Error('connection lost');
      mockTx.insert.mockImplementation(() => {
        throw failure;
      });

      await expect(
        service.copyItem(sourceItemId, { revision: 'R02' }, userId),
      ).rejects.toBe(failure);
    });
  });

  describe('BOM and attachments', () => {
    it('writes no operation, line or log for a product that has none', async () => {
      await service.copyItem(sourceItemId, { revision: 'R02' }, userId);

      expect(insertValuesByTable.get(productOperations)).not.toHaveBeenCalled();
      expect(insertValuesByTable.get(bomLines)).not.toHaveBeenCalled();
      expect(insertValuesByTable.get(itemOperationLogs)).not.toHaveBeenCalled();
    });

    it('copies each operation with a fresh id and logs it as COPIED from the source code', async () => {
      stubSourceStructure([sourceStep], []);

      await service.copyItem(sourceItemId, { revision: 'R02' }, userId);

      const [copiedStep] = insertedRows(productOperations) as Record<
        string,
        unknown
      >[];
      expect(copiedStep).toMatchObject({
        productId: copiedItemId,
        operationId: 'operation-id',
        type: OperationType.INHOUSE,
        sortOrder: 1,
        note: 'hàn',
        createdBy: userId,
      });
      expect(copiedStep.id).not.toBe(sourceStep.sourceId);
      const [stepLog] = insertedRows(itemOperationLogs) as Record<
        string,
        unknown
      >[];
      expect(stepLog).toMatchObject({
        itemId: copiedItemId,
        action: ItemOperationLogAction.COPIED,
        stepId: copiedStep.id,
        performedBy: userId,
      });
      expect(String(stepLog.content)).toContain('SP0001');
    });

    it('copies the lines onto the new product and moves each operation link to the copied step', async () => {
      stubSourceStructure(
        [sourceStep],
        [
          {
            itemId: 'bolt-id',
            quantity: 4,
            productOperationId: sourceStep.sourceId,
            sortOrder: 0,
            note: null,
          },
          {
            itemId: 'sub-product-id',
            quantity: 2,
            productOperationId: null,
            sortOrder: 1,
            note: 'lắp',
          },
        ],
      );

      await service.copyItem(sourceItemId, { revision: 'R02' }, userId);

      const [copiedStep] = insertedRows(productOperations) as { id: string }[];
      expect(insertedRows(bomLines)).toEqual([
        {
          itemId: 'bolt-id',
          quantity: 4,
          productOperationId: copiedStep.id,
          sortOrder: 0,
          note: null,
          productId: copiedItemId,
          createdBy: userId,
        },
        {
          itemId: 'sub-product-id',
          quantity: 2,
          productOperationId: null,
          sortOrder: 1,
          note: 'lắp',
          productId: copiedItemId,
          createdBy: userId,
        },
      ]);
    });

    it('links the same attachments to the copy', async () => {
      mockDb.select.mockReset();
      stubItemFiles([{ fileId: 'file-1' }, { fileId: 'file-2' }]);

      await service.copyItem(sourceItemId, { revision: 'R02' }, userId);

      expect(mockTx.delete).toHaveBeenCalledWith(itemFiles);
      expect(insertedRows(itemFiles)).toEqual([
        { itemId: copiedItemId, fileId: 'file-1' },
        { itemId: copiedItemId, fileId: 'file-2' },
      ]);
    });

    it('skips item_files when the source has no attachment', async () => {
      await service.copyItem(sourceItemId, { revision: 'R02' }, userId);

      expect(mockTx.delete).not.toHaveBeenCalled();
      expect(insertValuesByTable.get(itemFiles)).not.toHaveBeenCalled();
    });
  });
});
