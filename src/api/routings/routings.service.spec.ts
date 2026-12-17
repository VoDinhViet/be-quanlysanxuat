import { OrderBy } from '../../constants/app.constant.js';
import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import type { SQL } from 'drizzle-orm';
import { PgDialect, type SelectedFields } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/postgres-js';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  ItemOperationLogAction,
  itemOperationLogs,
  ItemType,
  OperationType,
  routingOperations,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { BomsService } from '../boms/boms.service.js';
import { RoutingsService } from './routings.service.js';

// `chainable` trả `any` vì chuỗi Drizzle không có kiểu tĩnh; ép về `unknown` để không rò `any` vào mock.
const chained = (resolvedValue: unknown): unknown => chainable(resolvedValue);

const itemId = 'item-id';
const bomId = 'bom-id';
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
  operationId,
  operationCode: 'HAN',
  operationName: 'Hàn',
  type: OperationType.INHOUSE,
  sortOrder: 4,
  note: null,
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
    code: 'HAN',
    name: 'Hàn',
    type: OperationType.OUTSOURCE,
  },
};

describe('RoutingsService', () => {
  let service: RoutingsService;
  let writes: RecordedWrite[];
  let mockDb: {
    query: {
      routingOperations: { findMany: Mock };
      boms: { findFirst: Mock };
      operations: { findFirst: Mock };
    };
    select: Mock;
    transaction: Mock;
  };
  let tx: { select: Mock; insert: Mock; update: Mock };
  let bomsService: {
    ensureItemExists: Mock;
    getOrCreateBomId: Mock;
  };

  const queueSelects = (select: Mock, ...resultsInOrder: unknown[]) => {
    resultsInOrder.forEach((selectResult) =>
      select.mockReturnValueOnce(chainable(selectResult)),
    );
  };

  const recordingWriter = (kind: RecordedWrite['kind']) =>
    vi.fn((table: unknown) => {
      const record = (values: unknown) => {
        writes.push({ kind, table, values });
        return chained([
          {
            id: stepId,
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

  const stubOperation = (type = OperationType.OUTSOURCE) =>
    mockDb.query.operations.findFirst.mockResolvedValue({
      id: operationId,
      code: 'HAN',
      name: 'Hàn',
      type,
    });

  beforeEach(async () => {
    writes = [];
    mockDb = {
      query: {
        routingOperations: {
          findMany: vi.fn().mockResolvedValue([]),
        },
        boms: { findFirst: vi.fn() },
        operations: { findFirst: vi.fn() },
      },
      select: vi.fn(),
      transaction: vi.fn(),
    };
    tx = {
      select: vi.fn(),
      insert: recordingWriter('insert'),
      update: recordingWriter('update'),
    };
    mockDb.transaction.mockImplementation((work: (tx: unknown) => unknown) =>
      work(tx),
    );
    bomsService = {
      ensureItemExists: vi
        .fn()
        .mockResolvedValue({ id: itemId, type: ItemType.FG }),
      getOrCreateBomId: vi.fn().mockResolvedValue({ bomId }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        RoutingsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: BomsService, useValue: bomsService },
      ],
    }).compile();
    service = moduleRef.get(RoutingsService);
  });

  describe('getRoutingOperations', () => {
    const query = { limit: 10, page: 1, offset: 0 } as never;

    it('answers 404 E007 for a missing product', async () => {
      bomsService.ensureItemExists.mockRejectedValue(
        new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND),
      );

      await expect(
        service.getRoutingOperations(itemId, query),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E007 },
      });
    });

    it('returns an empty page, not an error, when the product has no header yet', async () => {
      mockDb.query.boms.findFirst.mockResolvedValue(undefined);

      const page = await service.getRoutingOperations(itemId, query);

      expect(page.data).toEqual([]);
      expect(page.pagination.totalRecords).toBe(0);
      expect(mockDb.query.routingOperations.findMany).not.toHaveBeenCalled();
    });

    it('asks for the requested page and totals the matching steps', async () => {
      mockDb.query.boms.findFirst.mockResolvedValue({ id: bomId });
      queueSelects(mockDb.select, [{ total: 12 }]);
      mockDb.query.routingOperations.findMany.mockResolvedValue([
        stepWithOperation,
      ]);

      const page = await service.getRoutingOperations(itemId, {
        limit: 5,
        page: 3,
        order: OrderBy.ASC,
      });

      const findArgs = mockDb.query.routingOperations.findMany.mock
        .calls[0] as unknown[];
      expect(findArgs[0]).toMatchObject({ limit: 5, offset: 10 });
      expect(page.data).toHaveLength(1);
      expect(page.pagination).toMatchObject({
        currentPage: 3,
        totalRecords: 12,
        totalPages: 3,
      });
    });
  });

  describe('getRoutingOperations keyword filter', () => {
    it('matches the operation through an uncorrelated subquery, not a column findMany cannot see', async () => {
      // `findMany` chỉ nạp `operation` qua `with`, nên `where` không được tham chiếu cột `operations`.
      const queryBuilderDb = drizzle.mock();
      mockDb.query.boms.findFirst.mockResolvedValue({ id: bomId });
      mockDb.select.mockImplementation((fields: SelectedFields): unknown =>
        'total' in fields
          ? chainable([{ total: 0 }])
          : queryBuilderDb.select(fields),
      );

      await service.getRoutingOperations(itemId, {
        limit: 10,
        page: 1,
        order: OrderBy.ASC,
        q: 'laser',
      });

      const { where } = (
        mockDb.query.routingOperations.findMany.mock.calls[0] as unknown[]
      )[0] as { where: { RAW: (table: typeof routingOperations) => SQL } };
      const { sql, params } = new PgDialect().sqlToQuery(
        where.RAW(routingOperations),
      );
      expect(sql).toContain(
        '"routing_operations"."operation_id" in (select "id" from "operations" where',
      );
      expect(params).toEqual([bomId, '%laser%', '%laser%']);
    });
  });

  describe('createRoutingOperation', () => {
    const body = { operationId, sortOrder: 2, note: 'ghi chú' };

    it('answers 404 E007 for a missing product before reading anything', async () => {
      bomsService.ensureItemExists.mockRejectedValue(
        new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND),
      );

      await expect(
        service.createRoutingOperation(itemId, body, userId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E007 } });
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('rejects a routing on a SUPPLY item with 400 E111 before looking up the operation', async () => {
      bomsService.ensureItemExists.mockResolvedValue({
        id: itemId,
        type: ItemType.SUPPLY,
      });

      await expect(
        service.createRoutingOperation(itemId, body, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E111 },
      });
      expect(mockDb.select).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('answers 404 E046 for an unknown or deleted operation without opening a transaction', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createRoutingOperation(itemId, body, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E046 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
      expect(bomsService.getOrCreateBomId).not.toHaveBeenCalled();
    });

    it('gets or creates the header inside the transaction and anchors the step on it', async () => {
      stubOperation();
      mockDb.query.boms.findFirst.mockResolvedValue({ id: 'known-bom-id' });

      await service.createRoutingOperation(itemId, body, userId);

      expect(bomsService.getOrCreateBomId).toHaveBeenCalledWith(
        tx,
        itemId,
        'known-bom-id',
        userId,
      );
      expect(writesTo('insert', routingOperations)[0].values).toEqual({
        bomId,
        operationId,
        type: OperationType.OUTSOURCE,
        sortOrder: 2,
        note: 'ghi chú',
        createdBy: userId,
      });
    });

    it('passes no known header when the product has none yet and defaults the order to 0', async () => {
      stubOperation(OperationType.INHOUSE);

      await service.createRoutingOperation(itemId, { operationId }, userId);

      expect(bomsService.getOrCreateBomId).toHaveBeenCalledWith(
        tx,
        itemId,
        undefined,
        userId,
      );
      expect(writesTo('insert', routingOperations)[0].values).toMatchObject({
        sortOrder: 0,
        type: OperationType.INHOUSE,
      });
    });

    it('logs CREATED on Level 0 in the same transaction', async () => {
      stubOperation();

      await service.createRoutingOperation(itemId, body, userId);

      const log = writesTo('insert', itemOperationLogs)[0].values as {
        action: ItemOperationLogAction;
        itemId: string;
        content: string;
        performedBy: string;
      };
      expect(log).toMatchObject({
        action: ItemOperationLogAction.CREATED,
        itemId,
        performedBy: userId,
      });
      expect(log.content).toContain('vào Cấp 0');
      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateRoutingOperation', () => {
    it('answers 404 E007 for a missing product', async () => {
      bomsService.ensureItemExists.mockRejectedValue(
        new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND),
      );

      await expect(
        service.updateRoutingOperation(itemId, stepId, {}, userId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E007 } });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('answers 404 E109 and writes nothing when the step is not an active step of this product', async () => {
      tx.select.mockReturnValueOnce(chainable([]));

      await expect(
        service.updateRoutingOperation(
          itemId,
          stepId,
          { sortOrder: 1 },
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E109 },
      });
      expect(writes).toHaveLength(0);
    });

    it('writes the sent fields and logs the change', async () => {
      tx.select.mockReturnValueOnce(chainable([storedStep]));

      await service.updateRoutingOperation(
        itemId,
        stepId,
        { sortOrder: 1, type: OperationType.OUTSOURCE },
        userId,
      );

      expect(writesTo('update', routingOperations)[0].values).toEqual({
        sortOrder: 1,
        type: OperationType.OUTSOURCE,
      });
      const log = writesTo('insert', itemOperationLogs)[0].values as {
        action: ItemOperationLogAction;
        content: string;
      };
      expect(log.action).toBe(ItemOperationLogAction.UPDATED);
      expect(log.content).toContain('STT 4 → 1');
      expect(log.content).toContain('loại INHOUSE → OUTSOURCE');
    });

    it('writes the update but no log when nothing changes', async () => {
      tx.select.mockReturnValueOnce(chainable([storedStep]));

      await service.updateRoutingOperation(
        itemId,
        stepId,
        { sortOrder: 4, type: OperationType.INHOUSE },
        userId,
      );

      expect(writesTo('update', routingOperations)).toHaveLength(1);
      expect(writesTo('insert', itemOperationLogs)).toHaveLength(0);
    });
  });

  describe('deleteRoutingOperation', () => {
    it('answers 404 E109 and writes nothing for an unknown or already deleted step', async () => {
      tx.select.mockReturnValueOnce(chainable([]));

      await expect(
        service.deleteRoutingOperation(itemId, stepId, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E109 },
      });
      expect(writes).toHaveLength(0);
    });

    it('answers 404 E007 for a missing product before the transaction', async () => {
      bomsService.ensureItemExists.mockRejectedValue(
        new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND),
      );

      await expect(
        service.deleteRoutingOperation(itemId, stepId, userId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E007 } });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('logs DELETED, then soft-deletes the step with the caller and a timestamp', async () => {
      tx.select.mockReturnValueOnce(chainable([storedStep]));

      await service.deleteRoutingOperation(itemId, stepId, userId);

      expect(writes.map((write) => write.table)).toEqual([
        itemOperationLogs,
        routingOperations,
      ]);
      const log = writesTo('insert', itemOperationLogs)[0].values as {
        action: ItemOperationLogAction;
      };
      expect(log.action).toBe(ItemOperationLogAction.DELETED);
      const softDelete = writesTo('update', routingOperations)[0].values as {
        deletedAt: Date;
        deletedBy: string;
      };
      expect(softDelete.deletedBy).toBe(userId);
      expect(softDelete.deletedAt).toBeInstanceOf(Date);
    });
  });
});
