// Nạp trước `ItemRefResDto`: `item.res.dto` và `item-ref.res.dto` import vòng nhau, nạp `item.res.dto`
// trước thì `PickType` nhận class chưa khai báo.
import './dto/item-ref.res.dto';

import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import postgres from 'postgres';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import {
  bomItems,
  bomOperations,
  boms,
  BomType,
  itemFiles,
  ItemOperationLogAction,
  itemOperationLogs,
  items,
  ItemStatus,
  ItemType,
  OperationType,
  routingOperations,
} from '../../database/schemas';
import { chainable } from '../../test-utils/chainable-mock';
import { FilesService } from '../files/files.service';
import { ItemsService } from './items.service';

const userId = 'user-id';
const sourceItemId = 'source-item-id';
const copiedItemId = 'copied-item-id';
const newBomId = 'new-bom-id';

const sourceFinishedGood = {
  id: sourceItemId,
  code: 'SP0001',
  revision: 'R01',
  name: 'Khung máy',
  type: ItemType.FG,
  status: ItemStatus.ACTIVE,
  note: 'ghi chú gốc',
  customerId: 'customer-id',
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
const sourceDirect = {
  ...sourceFinishedGood,
  id: 'source-direct-id',
  code: 'BL-01',
  name: 'Bu lông',
  type: ItemType.DIRECT,
  customerId: null,
  supplierId: 'supplier-id',
};

const rootNode = {
  id: 'old-root-id',
  parentId: null,
  bomId: 'old-bom-id',
  type: BomType.COMPONENT,
  level: 1,
  sortOrder: 0,
  code: 'KHUNG',
  name: 'Khung',
  quantity: 1,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
};
const childNode = {
  ...rootNode,
  id: 'old-child-id',
  parentId: 'old-root-id',
  level: 2,
  code: 'THANH',
  name: 'Thanh',
  quantity: 4,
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
  let insertValuesByTable: Map<unknown, jest.Mock>;
  let transactionSelect: jest.Mock;
  let mockTx: { insert: jest.Mock; select: jest.Mock; delete: jest.Mock };
  let mockDb: {
    select: jest.Mock;
    transaction: jest.Mock;
    query: {
      items: { findFirst: jest.Mock };
      bomItems: { findMany: jest.Mock };
    };
  };

  const insertedRows = (table: unknown) =>
    (insertValuesByTable.get(table)?.mock.calls[0] as unknown[])?.[0];

  /** Hai lần `db.select` ngoài transaction, theo thứ tự service gọi: header BOM rồi `item_files`. */
  const stubOutsideReads = (
    bomRows: { id: string }[],
    itemFileRows: { fileId: string }[],
  ) => {
    mockDb.select
      .mockReturnValueOnce(chainable(bomRows))
      .mockReturnValueOnce(chainable(itemFileRows));
  };

  /** Hai lần `tx.select` trong transaction: công đoạn node rồi công đoạn Cấp 0. */
  const stubTransactionReads = (
    bomSteps: unknown[],
    routingSteps: unknown[],
  ) => {
    transactionSelect
      .mockReturnValueOnce(chainable(bomSteps))
      .mockReturnValueOnce(chainable(routingSteps));
  };

  beforeEach(async () => {
    insertValuesByTable = new Map();
    const valuesFor = (table: unknown, returned?: { id: string }[]) => {
      const values = jest.fn(() =>
        returned
          ? { returning: jest.fn().mockResolvedValue(returned) }
          : Promise.resolve(undefined),
      );
      insertValuesByTable.set(table, values);
    };
    valuesFor(items, [{ id: copiedItemId }]);
    valuesFor(boms, [{ id: newBomId }]);
    valuesFor(bomItems);
    valuesFor(bomOperations);
    valuesFor(routingOperations);
    valuesFor(itemOperationLogs);
    valuesFor(itemFiles);

    transactionSelect = jest.fn();
    mockTx = {
      insert: jest.fn((table: unknown) => ({
        values: insertValuesByTable.get(table),
      })),
      select: transactionSelect,
      delete: jest.fn(() => ({ where: jest.fn() })),
    };
    mockDb = {
      select: jest.fn(),
      transaction: jest.fn((callback: (tx: unknown) => Promise<unknown>) =>
        callback(mockTx),
      ),
      query: {
        items: { findFirst: jest.fn() },
        bomItems: { findMany: jest.fn().mockResolvedValue([]) },
      },
    };
    // Mặc định: item gốc tồn tại, mã và phiên bản mới còn trống, không có BOM, không có tệp.
    mockDb.query.items.findFirst
      .mockResolvedValueOnce(sourceFinishedGood)
      .mockResolvedValue(undefined);
    stubOutsideReads([], []);

    const moduleRef = await Test.createTestingModule({
      providers: [
        ItemsService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles: jest.fn() } },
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
        customerId: 'customer-id',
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

    it('takes the new code of a DIRECT item, keeps its name by default and resets the revision', async () => {
      mockDb.query.items.findFirst.mockReset();
      mockDb.query.items.findFirst
        .mockResolvedValueOnce({ ...sourceDirect, revision: 'R05' })
        .mockResolvedValue(undefined);

      await service.copyItem(sourceDirect.id, { code: 'BL-02' }, userId);

      expect(insertedRows(items)).toMatchObject({
        code: 'BL-02',
        name: 'Bu lông',
        revision: 'R01',
        supplierId: 'supplier-id',
        clonedFromItemId: sourceDirect.id,
      });
    });

    it('lets a DIRECT copy take a new name', async () => {
      mockDb.query.items.findFirst.mockReset();
      mockDb.query.items.findFirst
        .mockResolvedValueOnce(sourceDirect)
        .mockResolvedValue(undefined);

      await service.copyItem(
        sourceDirect.id,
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

    it('rejects a DIRECT copy without a code with 400 E276', async () => {
      mockDb.query.items.findFirst.mockReset();
      mockDb.query.items.findFirst.mockResolvedValue(sourceDirect);

      await expect(
        service.copyItem(sourceDirect.id, { name: 'Chỉ có tên' }, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E276 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a code and revision that already exist with 409 E008 before reading the BOM', async () => {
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
    it('writes no BOM at all for an item that has none', async () => {
      await service.copyItem(sourceItemId, { revision: 'R02' }, userId);

      expect(mockDb.query.bomItems.findMany).not.toHaveBeenCalled();
      expect(insertValuesByTable.get(boms)).not.toHaveBeenCalled();
      expect(insertValuesByTable.get(bomItems)).not.toHaveBeenCalled();
      expect(insertValuesByTable.get(itemOperationLogs)).not.toHaveBeenCalled();
    });

    it('rebuilds the node tree under a new header with fresh ids and the new parent links', async () => {
      mockDb.select.mockReset();
      stubOutsideReads([{ id: 'old-bom-id' }], []);
      mockDb.query.bomItems.findMany.mockResolvedValue([rootNode, childNode]);
      stubTransactionReads([], []);

      await service.copyItem(sourceItemId, { revision: 'R02' }, userId);

      expect(insertedRows(boms)).toEqual({
        itemId: copiedItemId,
        createdBy: userId,
      });
      const copiedNodes = insertedRows(bomItems) as {
        id: string;
        parentId: string | null;
        bomId: string;
        code: string;
        quantity: number;
        createdBy: string;
      }[];
      expect(copiedNodes).toHaveLength(2);
      const [copiedRoot, copiedChild] = copiedNodes;
      expect(copiedRoot).toMatchObject({
        parentId: null,
        bomId: newBomId,
        code: 'KHUNG',
        createdBy: userId,
      });
      expect(copiedChild).toMatchObject({
        parentId: copiedRoot.id,
        bomId: newBomId,
        code: 'THANH',
        quantity: 4,
      });
      expect([rootNode.id, childNode.id]).not.toContain(copiedRoot.id);
      expect([rootNode.id, childNode.id]).not.toContain(copiedChild.id);
      expect(copiedChild).not.toHaveProperty('createdAt');
    });

    it('copies node steps onto the new nodes and logs each one as COPIED from the source code', async () => {
      mockDb.select.mockReset();
      stubOutsideReads([{ id: 'old-bom-id' }], []);
      mockDb.query.bomItems.findMany.mockResolvedValue([rootNode]);
      stubTransactionReads(
        [
          {
            bomItemId: rootNode.id,
            operationId: 'operation-id',
            type: OperationType.INHOUSE,
            sortOrder: 1,
            note: 'hàn',
            operationCode: 'HAN',
            operationName: 'Hàn',
            partCode: 'KHUNG',
          },
        ],
        [],
      );

      await service.copyItem(sourceItemId, { revision: 'R02' }, userId);

      const [copiedRoot] = insertedRows(bomItems) as { id: string }[];
      const [copiedStep] = insertedRows(bomOperations) as Record<
        string,
        unknown
      >[];
      expect(copiedStep).toMatchObject({
        bomItemId: copiedRoot.id,
        operationId: 'operation-id',
        type: OperationType.INHOUSE,
        sortOrder: 1,
        note: 'hàn',
        createdBy: userId,
      });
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

    it('copies the Level-0 routing steps onto the new header even when the BOM has no node', async () => {
      mockDb.select.mockReset();
      stubOutsideReads([{ id: 'old-bom-id' }], []);
      mockDb.query.bomItems.findMany.mockResolvedValue([]);
      transactionSelect.mockReturnValueOnce(
        chainable([
          {
            operationId: 'operation-id',
            type: OperationType.OUTSOURCE,
            sortOrder: 2,
            note: null,
            operationCode: 'SON',
            operationName: 'Sơn',
          },
        ]),
      );

      await service.copyItem(sourceItemId, { revision: 'R02' }, userId);

      expect(insertValuesByTable.get(bomItems)).not.toHaveBeenCalled();
      expect(insertValuesByTable.get(bomOperations)).not.toHaveBeenCalled();
      expect(insertedRows(routingOperations)).toEqual([
        expect.objectContaining({
          bomId: newBomId,
          operationId: 'operation-id',
          type: OperationType.OUTSOURCE,
          sortOrder: 2,
          createdBy: userId,
        }),
      ]);
      expect(insertedRows(itemOperationLogs)).toEqual([
        expect.objectContaining({
          action: ItemOperationLogAction.COPIED,
          itemId: copiedItemId,
        }),
      ]);
    });

    it('links the same attachments to the copy', async () => {
      mockDb.select.mockReset();
      stubOutsideReads([], [{ fileId: 'file-1' }, { fileId: 'file-2' }]);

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
