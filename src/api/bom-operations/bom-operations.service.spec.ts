import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { SQL } from 'drizzle-orm';
import { PgDialect, type SelectedFields } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/postgres-js';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import {
  bomOperations,
  ItemOperationLogAction,
  itemOperationLogs,
  OperationType,
} from '../../database/schemas';
import { AppException } from '../../exceptions/app.exception';
import { chainable } from '../../test-utils/chainable-mock';
import { BomsService } from '../boms/boms.service';
import { BomOperationsService } from './bom-operations.service';

// `chainable` trả `any` vì chuỗi Drizzle không có kiểu tĩnh; ép về `unknown` để không rò `any` vào mock.
const chained = (resolvedValue: unknown): unknown => chainable(resolvedValue);

const itemId = 'item-id';
const bomItemId = 'node-id';
const stepId = 'step-id';
const operationId = 'operation-id';
const userId = 'user-id';

type RecordedWrite = {
  kind: 'insert' | 'update';
  table: unknown;
  values: unknown;
};

const storedStep = {
  id: stepId,
  bomItemId,
  operationId,
  operationCode: 'CAT',
  operationName: 'Cắt',
  type: OperationType.INHOUSE,
  sortOrder: 2,
  note: 'cũ',
  partCode: 'CHA',
};

const stepWithOperation = {
  id: stepId,
  type: OperationType.OUTSOURCE,
  sortOrder: 0,
  note: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  operation: {
    id: operationId,
    code: 'CAT',
    name: 'Cắt',
    type: OperationType.OUTSOURCE,
  },
};

describe('BomOperationsService', () => {
  let service: BomOperationsService;
  let writes: RecordedWrite[];
  let mockDb: {
    query: {
      bomOperations: { findMany: jest.Mock; findFirst: jest.Mock };
      operations: { findFirst: jest.Mock };
    };
    select: jest.Mock;
    transaction: jest.Mock;
  };
  let tx: { select: jest.Mock; insert: jest.Mock; update: jest.Mock };
  let bomsService: {
    ensureItemExists: jest.Mock;
    ensureBomItemInBom: jest.Mock;
    ensureBomItemCanHaveOperations: jest.Mock;
    lockActiveBomItem: jest.Mock;
  };

  const recordingWriter = (kind: RecordedWrite['kind']) =>
    jest.fn((table: unknown) => {
      const record = (values: unknown) => {
        writes.push({ kind, table, values });
        return chained([
          {
            id: stepId,
            bomItemId,
            operationId,
            type: OperationType.OUTSOURCE,
            sortOrder: 0,
            note: null,
          },
        ]);
      };
      return kind === 'insert' ? { values: record } : { set: record };
    });

  const writesTo = (kind: RecordedWrite['kind'], table: unknown) =>
    writes.filter((write) => write.kind === kind && write.table === table);

  beforeEach(async () => {
    writes = [];
    mockDb = {
      query: {
        bomOperations: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(stepWithOperation),
        },
        operations: {
          findFirst: jest.fn().mockResolvedValue({
            id: operationId,
            code: 'CAT',
            name: 'Cắt',
            type: OperationType.OUTSOURCE,
          }),
        },
      },
      select: jest.fn(() => chained([{ total: 0 }])),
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
    bomsService = {
      ensureItemExists: jest.fn().mockResolvedValue({}),
      ensureBomItemInBom: jest.fn().mockResolvedValue({}),
      ensureBomItemCanHaveOperations: jest.fn().mockResolvedValue(undefined),
      lockActiveBomItem: jest.fn().mockResolvedValue({ level: 1, code: 'CHA' }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        BomOperationsService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: BomsService, useValue: bomsService },
      ],
    }).compile();
    service = moduleRef.get(BomOperationsService);
  });

  const failWith = (code: ErrorCode, status: HttpStatus) =>
    new AppException(code, status);

  describe('getBomOperations', () => {
    const query = { limit: 5, page: 2, offset: 5 } as never;

    it('checks the product before the node and stops on the first failure', async () => {
      bomsService.ensureItemExists.mockRejectedValue(
        failWith(ErrorCode.E007, HttpStatus.NOT_FOUND),
      );

      await expect(
        service.getBomOperations(itemId, bomItemId, query),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E007 } });
      expect(bomsService.ensureBomItemInBom).not.toHaveBeenCalled();
      expect(mockDb.query.bomOperations.findMany).not.toHaveBeenCalled();
    });

    it('answers 404 E051 for a node outside the product BOM', async () => {
      bomsService.ensureBomItemInBom.mockRejectedValue(
        failWith(ErrorCode.E051, HttpStatus.NOT_FOUND),
      );

      await expect(
        service.getBomOperations(itemId, bomItemId, query),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E051 },
      });
    });

    it('passes limit and offset to the query and totals the matching steps', async () => {
      mockDb.query.bomOperations.findMany.mockResolvedValue([
        stepWithOperation,
      ]);
      mockDb.select.mockReturnValue(chainable([{ total: 11 }]));

      const page = await service.getBomOperations(itemId, bomItemId, query);

      const findArgs = mockDb.query.bomOperations.findMany.mock
        .calls[0] as unknown[];
      expect(findArgs[0]).toMatchObject({ limit: 5, offset: 5 });
      expect(page.data).toHaveLength(1);
      expect(page.pagination).toMatchObject({
        limit: 5,
        currentPage: 2,
        totalRecords: 11,
        totalPages: 3,
      });
    });

    it('matches the operation through an uncorrelated subquery, not a column findMany cannot see', async () => {
      // `findMany` chỉ nạp `operation` qua `with`, nên `where` không được tham chiếu cột `operations`.
      const queryBuilderDb = drizzle.mock();
      mockDb.select.mockImplementation((fields: SelectedFields): unknown =>
        'total' in fields
          ? chainable([{ total: 0 }])
          : queryBuilderDb.select(fields),
      );

      await service.getBomOperations(itemId, bomItemId, {
        limit: 5,
        page: 1,
        offset: 0,
        q: 'laser',
      });

      const { where } = (
        mockDb.query.bomOperations.findMany.mock.calls[0] as unknown[]
      )[0] as { where: { RAW: (table: typeof bomOperations) => SQL } };
      const { sql, params } = new PgDialect().sqlToQuery(
        where.RAW(bomOperations),
      );
      expect(sql).toContain(
        '"bom_operations"."operation_id" in (select "id" from "operations" where',
      );
      expect(params).toEqual([bomItemId, '%laser%', '%laser%']);
    });

    it('does not leak columns outside the response shape', async () => {
      mockDb.query.bomOperations.findMany.mockResolvedValue([
        { ...stepWithOperation, bomItemId, createdBy: 'someone' },
      ]);

      const page = await service.getBomOperations(itemId, bomItemId, query);

      expect(Object.keys(page.data[0]).sort()).toEqual([
        'createdAt',
        'id',
        'note',
        'operation',
        'sortOrder',
        'type',
        'updatedAt',
      ]);
    });
  });

  describe('createBomOperation', () => {
    const body = { operationId, sortOrder: 3, note: 'ghi chú' };

    it.each([
      ['the product is missing', 'ensureItemExists', ErrorCode.E007, 404],
      [
        'the node is outside the BOM',
        'ensureBomItemInBom',
        ErrorCode.E051,
        404,
      ],
      [
        'the node is a DIRECT leaf',
        'ensureBomItemCanHaveOperations',
        ErrorCode.E063,
        400,
      ],
    ] as const)(
      'stops before any write when %s',
      async (_label, guard, errorCode, status) => {
        bomsService[guard].mockRejectedValue(failWith(errorCode, status));

        await expect(
          service.createBomOperation(itemId, bomItemId, body, userId),
        ).rejects.toMatchObject({ status, response: { errorCode } });
        expect(mockDb.transaction).not.toHaveBeenCalled();
        expect(writes).toHaveLength(0);
      },
    );

    it('checks the node guards in the order product, node, leaf, then the operation', async () => {
      const callOrder: string[] = [];
      bomsService.ensureItemExists.mockImplementation(() => {
        callOrder.push('item');
        return Promise.resolve({});
      });
      bomsService.ensureBomItemInBom.mockImplementation(() => {
        callOrder.push('node');
        return Promise.resolve({});
      });
      bomsService.ensureBomItemCanHaveOperations.mockImplementation(() => {
        callOrder.push('leaf');
        return Promise.resolve();
      });
      mockDb.query.operations.findFirst.mockImplementation(() => {
        callOrder.push('operation');
        return Promise.resolve(undefined);
      });

      await expect(
        service.createBomOperation(itemId, bomItemId, body, userId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E046 } });
      expect(callOrder).toEqual(['item', 'node', 'leaf', 'operation']);
    });

    it('answers 404 E046 for an unknown or deleted operation without opening a transaction', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createBomOperation(itemId, bomItemId, body, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E046 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('copies the lane from the operation, keeps the sent order and note, and logs CREATED with the Part code', async () => {
      await service.createBomOperation(itemId, bomItemId, body, userId);

      expect(bomsService.lockActiveBomItem).toHaveBeenCalledWith(tx, bomItemId);
      expect(writesTo('insert', bomOperations)[0].values).toEqual({
        bomItemId,
        operationId,
        type: OperationType.OUTSOURCE,
        sortOrder: 3,
        note: 'ghi chú',
        createdBy: userId,
      });
      const log = writesTo('insert', itemOperationLogs)[0].values as {
        action: ItemOperationLogAction;
        content: string;
      };
      expect(log.action).toBe(ItemOperationLogAction.CREATED);
      expect(log.content).toContain('vào Part CHA');
    });

    it('defaults the order to 0 when none is sent', async () => {
      await service.createBomOperation(
        itemId,
        bomItemId,
        { operationId },
        userId,
      );

      expect(writesTo('insert', bomOperations)[0].values).toMatchObject({
        sortOrder: 0,
      });
    });

    it('answers 404 E051 and writes nothing when the node was deleted before the lock', async () => {
      bomsService.lockActiveBomItem.mockRejectedValue(
        failWith(ErrorCode.E051, HttpStatus.NOT_FOUND),
      );

      await expect(
        service.createBomOperation(itemId, bomItemId, body, userId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E051 } });
      expect(writes).toHaveLength(0);
    });

    it('returns the step read back with its operation', async () => {
      const created = await service.createBomOperation(
        itemId,
        bomItemId,
        body,
        userId,
      );

      expect(created).toMatchObject({
        id: stepId,
        type: OperationType.OUTSOURCE,
      });
      expect(created.operation).toEqual(stepWithOperation.operation);
    });
  });

  describe('updateBomOperation', () => {
    it('answers 404 E109 and writes nothing when the step is not an active step of this node', async () => {
      tx.select.mockReturnValueOnce(chainable([]));

      await expect(
        service.updateBomOperation(
          itemId,
          bomItemId,
          stepId,
          { sortOrder: 5 },
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E109 },
      });
      expect(writes).toHaveLength(0);
    });

    it.each([
      ['ensureItemExists', ErrorCode.E007],
      ['ensureBomItemInBom', ErrorCode.E051],
    ] as const)(
      'stops on %s before locking the step',
      async (guard, errorCode) => {
        bomsService[guard].mockRejectedValue(
          failWith(errorCode, HttpStatus.NOT_FOUND),
        );

        await expect(
          service.updateBomOperation(itemId, bomItemId, stepId, {}, userId),
        ).rejects.toMatchObject({ response: { errorCode } });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      },
    );

    it('writes the sent fields and logs one UPDATED line naming the change', async () => {
      tx.select.mockReturnValueOnce(chainable([storedStep]));

      await service.updateBomOperation(
        itemId,
        bomItemId,
        stepId,
        { sortOrder: 9 },
        userId,
      );

      expect(writesTo('update', bomOperations)[0].values).toEqual({
        sortOrder: 9,
      });
      const log = writesTo('insert', itemOperationLogs)[0].values as {
        action: ItemOperationLogAction;
        content: string;
      };
      expect(log.action).toBe(ItemOperationLogAction.UPDATED);
      expect(log.content).toContain('STT 2 → 9');
    });

    it('writes the update but no log when the values do not change', async () => {
      tx.select.mockReturnValueOnce(chainable([storedStep]));

      await service.updateBomOperation(
        itemId,
        bomItemId,
        stepId,
        { sortOrder: 2, note: 'cũ' },
        userId,
      );

      expect(writesTo('update', bomOperations)).toHaveLength(1);
      expect(writesTo('insert', itemOperationLogs)).toHaveLength(0);
    });
  });

  describe('deleteBomOperation', () => {
    it('answers 404 E109 and writes nothing for an unknown or already deleted step', async () => {
      tx.select.mockReturnValueOnce(chainable([]));

      await expect(
        service.deleteBomOperation(itemId, bomItemId, stepId, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E109 },
      });
      expect(writes).toHaveLength(0);
    });

    it.each([
      ['ensureItemExists', ErrorCode.E007],
      ['ensureBomItemInBom', ErrorCode.E051],
    ] as const)(
      'stops on %s before locking the step',
      async (guard, errorCode) => {
        bomsService[guard].mockRejectedValue(
          failWith(errorCode, HttpStatus.NOT_FOUND),
        );

        await expect(
          service.deleteBomOperation(itemId, bomItemId, stepId, userId),
        ).rejects.toMatchObject({ response: { errorCode } });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      },
    );

    it('logs DELETED, then soft-deletes the step with the caller and a timestamp', async () => {
      tx.select.mockReturnValueOnce(chainable([storedStep]));

      await service.deleteBomOperation(itemId, bomItemId, stepId, userId);

      expect(writes.map((write) => write.table)).toEqual([
        itemOperationLogs,
        bomOperations,
      ]);
      const log = writesTo('insert', itemOperationLogs)[0].values as {
        action: ItemOperationLogAction;
      };
      expect(log.action).toBe(ItemOperationLogAction.DELETED);
      const softDelete = writesTo('update', bomOperations)[0].values as {
        deletedAt: Date;
        deletedBy: string;
      };
      expect(softDelete.deletedBy).toBe(userId);
      expect(softDelete.deletedAt).toBeInstanceOf(Date);
    });
  });
});
