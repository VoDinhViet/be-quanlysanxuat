import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import {
  bomItems,
  bomOperations,
  BomType,
  ItemOperationLogAction,
  itemOperationLogs,
  ItemType,
  OperationType,
} from '../../database/schemas';
import { chainable } from '../../test-utils/chainable-mock';
import { FilesService } from '../files/files.service';
import { UnitsService } from '../units/units.service';
import { AppException } from '../../exceptions/app.exception';
import { BomsService } from './boms.service';

// `chainable` trả `any` vì chuỗi Drizzle không có kiểu tĩnh; ép về `unknown` để không rò `any` vào mock.
const chained = (resolvedValue: unknown): unknown => chainable(resolvedValue);

const itemId = 'fg-item-id';
const bomId = 'bom-id';
const bomItemId = 'node-id';
const userId = 'user-id';

type RecordedWrite = {
  kind: 'insert' | 'update';
  table: unknown;
  values: unknown;
};

describe('BomsService update, delete and shared guards', () => {
  let service: BomsService;
  let writes: RecordedWrite[];
  let mockDb: {
    query: {
      items: { findFirst: jest.Mock };
      bomItems: { findFirst: jest.Mock };
    };
    select: jest.Mock;
    update: jest.Mock;
    transaction: jest.Mock;
  };
  let tx: { select: jest.Mock; insert: jest.Mock; update: jest.Mock };
  let filesService: { linkFiles: jest.Mock };
  let unitsService: { ensureUnitExists: jest.Mock };

  const queueSelects = (select: jest.Mock, ...resultsInOrder: unknown[]) => {
    resultsInOrder.forEach((selectResult) =>
      select.mockReturnValueOnce(chainable(selectResult)),
    );
  };

  const writesTo = (kind: RecordedWrite['kind'], table: unknown) =>
    writes.filter((write) => write.kind === kind && write.table === table);

  const recordingWriter = (kind: RecordedWrite['kind']) =>
    jest.fn((table: unknown) => {
      const record = (values: unknown) => {
        writes.push({ kind, table, values });
        return chained(undefined);
      };
      return kind === 'insert' ? { values: record } : { set: record };
    });

  beforeEach(async () => {
    writes = [];
    mockDb = {
      query: {
        items: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ id: itemId, type: ItemType.FG }),
        },
        bomItems: { findFirst: jest.fn() },
      },
      select: jest.fn(),
      update: recordingWriter('update'),
      transaction: jest.fn(),
    };
    tx = {
      select: jest.fn(),
      insert: recordingWriter('insert'),
      update: recordingWriter('update'),
    };
    mockDb.transaction.mockImplementation((work: (tx: unknown) => unknown) =>
      work(tx),
    );
    filesService = { linkFiles: jest.fn() };
    unitsService = { ensureUnitExists: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      providers: [
        BomsService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: FilesService, useValue: filesService },
        { provide: UnitsService, useValue: unitsService },
      ],
    }).compile();
    service = moduleRef.get(BomsService);
  });

  describe('updateBomItem', () => {
    const existingNode = (type: BomType) =>
      queueSelects(mockDb.select, [{ id: bomId }], [{ id: bomItemId, type }]);

    it('answers 404 E007 when the product does not exist', async () => {
      mockDb.query.items.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateBomItem(itemId, bomItemId, { quantity: 1 }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E007 },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('answers 404 E050 when the product has no BOM yet', async () => {
      queueSelects(mockDb.select, []);

      await expect(
        service.updateBomItem(itemId, bomItemId, { quantity: 1 }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E050 },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('answers 404 E050 when the node is not an active node of this BOM', async () => {
      queueSelects(mockDb.select, [{ id: bomId }], []);

      await expect(
        service.updateBomItem(itemId, bomItemId, { quantity: 1 }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E050 },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it.each([
      ['code', { code: 'MOI' }],
      ['name', { name: 'Tên mới' }],
    ] as const)(
      'rejects %s on a DIRECT node with 400 E271',
      async (_field, changes) => {
        existingNode(BomType.DIRECT);

        await expect(
          service.updateBomItem(itemId, bomItemId, changes),
        ).rejects.toMatchObject({
          status: HttpStatus.BAD_REQUEST,
          response: { errorCode: ErrorCode.E271 },
        });
        expect(mockDb.update).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['unitId', { unitId: 'unit-id' }],
      ['an explicit null unitId', { unitId: null }],
      ['imageFileId', { imageFileId: 'file-id' }],
      ['an explicit null imageFileId', { imageFileId: null }],
    ] as const)(
      'rejects %s on a DIRECT node with 400 E271',
      async (_label, changes) => {
        existingNode(BomType.DIRECT);

        await expect(
          service.updateBomItem(itemId, bomItemId, changes),
        ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E271 } });
        expect(mockDb.update).not.toHaveBeenCalled();
      },
    );

    it('rejects a fractional quantity on a COMPONENT node with 400 E055', async () => {
      existingNode(BomType.COMPONENT);

      await expect(
        service.updateBomItem(itemId, bomItemId, { quantity: 2.5 }),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E055 },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('accepts a fractional quantity on a DIRECT node', async () => {
      existingNode(BomType.DIRECT);

      await service.updateBomItem(itemId, bomItemId, { quantity: 0.25 });

      expect(writesTo('update', bomItems)[0].values).toEqual({
        quantity: 0.25,
      });
    });

    it('stops before writing when the new unit does not exist', async () => {
      existingNode(BomType.COMPONENT);
      unitsService.ensureUnitExists.mockRejectedValue(
        new AppException(ErrorCode.E011, HttpStatus.NOT_FOUND),
      );

      await expect(
        service.updateBomItem(itemId, bomItemId, {
          unitId: 'missing-unit',
          imageFileId: 'file-id',
        }),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E011 } });
      expect(filesService.linkFiles).not.toHaveBeenCalled();
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('writes the sent fields of a COMPONENT node and links a new image', async () => {
      existingNode(BomType.COMPONENT);

      await service.updateBomItem(itemId, bomItemId, {
        code: 'MOI',
        name: 'Tên mới',
        quantity: 3,
        unitId: 'unit-id',
        imageFileId: 'file-id',
        note: null,
      });

      expect(unitsService.ensureUnitExists).toHaveBeenCalledWith('unit-id');
      expect(filesService.linkFiles).toHaveBeenCalledWith(['file-id']);
      expect(writesTo('update', bomItems)[0].values).toEqual({
        code: 'MOI',
        name: 'Tên mới',
        quantity: 3,
        unitId: 'unit-id',
        imageFileId: 'file-id',
        note: null,
      });
    });

    it('writes nothing when the body carries no value', async () => {
      existingNode(BomType.COMPONENT);

      await service.updateBomItem(itemId, bomItemId, {
        quantity: undefined,
      });

      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('does not touch the unit lookup for an explicit null unitId', async () => {
      existingNode(BomType.COMPONENT);

      await service.updateBomItem(itemId, bomItemId, { unitId: null });

      expect(unitsService.ensureUnitExists).not.toHaveBeenCalled();
      expect(writesTo('update', bomItems)[0].values).toEqual({ unitId: null });
    });
  });

  describe('deleteBomItem', () => {
    const deletedPartCode = 'CHA';
    const step = {
      id: 'step-id',
      bomItemId: 'child-id',
      operationId: 'operation-id',
      type: OperationType.INHOUSE,
      sortOrder: 1,
      note: null,
      operationCode: 'CAT',
      operationName: 'Cắt',
      partCode: 'CON',
    };

    const stubExistingNode = () =>
      queueSelects(
        mockDb.select,
        [{ id: bomId }],
        [{ id: bomItemId, type: BomType.COMPONENT }],
      );

    it('answers 404 E007 when the product does not exist', async () => {
      mockDb.query.items.findFirst.mockResolvedValue(undefined);

      await expect(
        service.deleteBomItem(itemId, bomItemId, userId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E007 } });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('answers 404 E050 when the product has no BOM', async () => {
      queueSelects(mockDb.select, []);

      await expect(
        service.deleteBomItem(itemId, bomItemId, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E050 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('answers 404 E050 when the node is not in this BOM', async () => {
      queueSelects(mockDb.select, [{ id: bomId }], []);

      await expect(
        service.deleteBomItem(itemId, bomItemId, userId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E050 } });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('answers 404 E050 and writes nothing when a concurrent delete won the lock', async () => {
      stubExistingNode();
      queueSelects(
        tx.select,
        [{ id: bomId }], // khoá cấu trúc
        [{ id: 'other-node', parentId: null, code: 'KHAC' }], // node đã bị xoá khỏi danh sách đang sống
      );

      await expect(
        service.deleteBomItem(itemId, bomItemId, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E050 },
      });
      expect(writes).toHaveLength(0);
    });

    it('soft-deletes the node and its whole subtree with one timestamp and no log when it has no step', async () => {
      stubExistingNode();
      queueSelects(
        tx.select,
        [{ id: bomId }],
        [
          { id: bomItemId, parentId: null, code: deletedPartCode },
          { id: 'child-id', parentId: bomItemId, code: 'CON' },
          { id: 'grandchild-id', parentId: 'child-id', code: null },
          { id: 'sibling-id', parentId: null, code: 'ANH-EM' },
        ],
        [], // không có công đoạn nào
      );

      await service.deleteBomItem(itemId, bomItemId, userId);

      expect(writesTo('insert', itemOperationLogs)).toHaveLength(0);
      expect(writesTo('update', bomOperations)).toHaveLength(0);
      const [nodeUpdate] = writesTo('update', bomItems);
      expect(nodeUpdate.values).toMatchObject({ deletedBy: userId });
      expect(
        (nodeUpdate.values as { deletedAt: Date }).deletedAt,
      ).toBeInstanceOf(Date);
    });

    it('logs DELETED_WITH_PART for every active step and soft-deletes the steps before the nodes', async () => {
      stubExistingNode();
      queueSelects(
        tx.select,
        [{ id: bomId }],
        [
          { id: bomItemId, parentId: null, code: deletedPartCode },
          { id: 'child-id', parentId: bomItemId, code: 'CON' },
        ],
        [step, { ...step, id: 'step-2', sortOrder: 2 }],
      );

      await service.deleteBomItem(itemId, bomItemId, userId);

      const [logInsert] = writesTo('insert', itemOperationLogs);
      const logs = logInsert.values as {
        action: ItemOperationLogAction;
        itemId: string;
        stepId: string;
        content: string;
        performedBy: string;
      }[];
      expect(logs).toHaveLength(2);
      expect(logs[0]).toMatchObject({
        action: ItemOperationLogAction.DELETED_WITH_PART,
        itemId,
        stepId: 'step-id',
        performedBy: userId,
      });
      expect(logs[0].content).toContain(`do xoá Part ${deletedPartCode}`);
      expect(logs[1].stepId).toBe('step-2');

      const writeTables = writes.map((write) => write.table);
      expect(writeTables).toEqual([itemOperationLogs, bomOperations, bomItems]);
      const stepUpdate = writesTo('update', bomOperations)[0].values;
      const nodeUpdate = writesTo('update', bomItems)[0].values;
      expect(stepUpdate).toEqual(nodeUpdate);
    });
  });

  describe('shared guards used by the other BOM modules', () => {
    it('ensureItemExists returns the id and type of an active item', async () => {
      await expect(service.ensureItemExists(itemId)).resolves.toEqual({
        id: itemId,
        type: ItemType.FG,
      });
    });

    it('ensureItemExists answers 404 E007 for a missing or deleted item', async () => {
      mockDb.query.items.findFirst.mockResolvedValue(undefined);

      await expect(service.ensureItemExists(itemId)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E007 },
      });
    });

    it('ensureBomItemInBom returns the bom id of a node that belongs to the product', async () => {
      mockDb.query.bomItems.findFirst.mockResolvedValue({
        id: bomItemId,
        bomId,
        bom: { itemId },
      });

      await expect(
        service.ensureBomItemInBom(itemId, bomItemId),
      ).resolves.toEqual({ bomId });
    });

    it('ensureBomItemInBom answers 404 E051 for a node of another product', async () => {
      mockDb.query.bomItems.findFirst.mockResolvedValue({
        id: bomItemId,
        bomId,
        bom: { itemId: 'another-item-id' },
      });

      await expect(
        service.ensureBomItemInBom(itemId, bomItemId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E051 },
      });
    });

    it('ensureBomItemInBom answers 404 E051 for a node that does not exist', async () => {
      mockDb.query.bomItems.findFirst.mockResolvedValue(undefined);

      await expect(
        service.ensureBomItemInBom(itemId, bomItemId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E051 } });
    });

    it('ensureBomItemCanHaveOperations passes for a COMPONENT node', async () => {
      queueSelects(mockDb.select, [{ type: BomType.COMPONENT }]);

      await expect(
        service.ensureBomItemCanHaveOperations(bomItemId),
      ).resolves.toBeUndefined();
    });

    it('ensureBomItemCanHaveOperations rejects a DIRECT leaf with 400 E063', async () => {
      queueSelects(mockDb.select, [{ type: BomType.DIRECT }]);

      await expect(
        service.ensureBomItemCanHaveOperations(bomItemId),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E063 },
      });
    });

    it('ensureBomItemCanHaveOperations answers 404 E050 for an unknown node', async () => {
      queueSelects(mockDb.select, []);

      await expect(
        service.ensureBomItemCanHaveOperations(bomItemId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E050 },
      });
    });

    it('lockActiveBomItem returns level and code of the locked node', async () => {
      queueSelects(tx.select, [{ level: 2, code: 'CHA' }]);

      await expect(
        service.lockActiveBomItem(tx as never, bomItemId),
      ).resolves.toEqual({ level: 2, code: 'CHA' });
    });

    it('lockActiveBomItem answers 404 E051 when the node is deleted', async () => {
      queueSelects(tx.select, []);

      await expect(
        service.lockActiveBomItem(tx as never, bomItemId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E051 },
      });
    });

    it('getOrCreateBomId returns the known header without any query', async () => {
      await expect(
        service.getOrCreateBomId(tx as never, itemId, bomId, userId),
      ).resolves.toEqual({ bomId });
      expect(tx.insert).not.toHaveBeenCalled();
      expect(tx.select).not.toHaveBeenCalled();
    });
  });
});
