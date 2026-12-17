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
  productOperations,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { BomsService } from '../boms/boms.service.js';
import { ProductOperationsService } from './product-operations.service.js';

// `chainable` trả `any` vì chuỗi Drizzle không có kiểu tĩnh; ép về `unknown` để không rò `any` vào mock.
const chained = (resolvedValue: unknown): unknown => chainable(resolvedValue);

const itemId = 'item-id';
const productOperationId = 'step-id';
const operationId = 'operation-id';
const userId = 'user-id';

type RecordedWrite = {
  kind: 'insert' | 'update';
  table: unknown;
  values: unknown;
};

const storedStep = {
  id: productOperationId,
  operationId,
  operationCode: 'HAN',
  operationName: 'Hàn',
  type: OperationType.INHOUSE,
  sortOrder: 4,
  note: null,
};

const stepWithOperation = {
  id: productOperationId,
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

describe('ProductOperationsService', () => {
  let service: ProductOperationsService;
  let writes: RecordedWrite[];
  let mockDb: {
    query: {
      productOperations: { findMany: Mock };
      operations: { findFirst: Mock };
    };
    select: Mock;
    transaction: Mock;
  };
  let tx: {
    select: Mock;
    insert: Mock;
    update: Mock;
    query: { bomLines: { findFirst: Mock } };
  };
  let bomsService: {
    ensureItemExists: Mock;
    ensureProductExists: Mock;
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
            id: productOperationId,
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
        productOperations: {
          findMany: vi.fn().mockResolvedValue([]),
        },
        operations: { findFirst: vi.fn() },
      },
      select: vi.fn(),
      transaction: vi.fn(),
    };
    tx = {
      select: vi.fn(),
      insert: recordingWriter('insert'),
      update: recordingWriter('update'),
      query: { bomLines: { findFirst: vi.fn().mockResolvedValue(undefined) } },
    };
    mockDb.transaction.mockImplementation((work: (tx: unknown) => unknown) =>
      work(tx),
    );
    bomsService = {
      ensureItemExists: vi
        .fn()
        .mockResolvedValue({ id: itemId, type: ItemType.FG }),
      ensureProductExists: vi.fn().mockResolvedValue(undefined),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductOperationsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: BomsService, useValue: bomsService },
      ],
    }).compile();
    service = moduleRef.get(ProductOperationsService);
  });

  describe('getProductOperations', () => {
    const query = { limit: 10, page: 1, offset: 0 } as never;

    it('answers 404 E007 for a missing product', async () => {
      bomsService.ensureItemExists.mockRejectedValue(
        new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND),
      );

      await expect(
        service.getProductOperations(itemId, query),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E007 },
      });
    });

    it('asks for the requested page and totals the matching steps', async () => {
      queueSelects(mockDb.select, [{ total: 12 }]);
      mockDb.query.productOperations.findMany.mockResolvedValue([
        stepWithOperation,
      ]);

      const page = await service.getProductOperations(itemId, {
        limit: 5,
        page: 3,
        order: OrderBy.ASC,
      });

      const findArgs = mockDb.query.productOperations.findMany.mock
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

  describe('getProductOperations keyword filter', () => {
    it('matches the operation through an uncorrelated subquery, not a column findMany cannot see', async () => {
      // `findMany` chỉ nạp `operation` qua `with`, nên `where` không được tham chiếu cột `operations`.
      const queryBuilderDb = drizzle.mock();
      mockDb.select.mockImplementation((fields: SelectedFields): unknown =>
        'total' in fields
          ? chainable([{ total: 0 }])
          : queryBuilderDb.select(fields),
      );

      await service.getProductOperations(itemId, {
        limit: 10,
        page: 1,
        order: OrderBy.ASC,
        q: 'laser',
      });

      const { where } = (
        mockDb.query.productOperations.findMany.mock.calls[0] as unknown[]
      )[0] as { where: { RAW: (table: typeof productOperations) => SQL } };
      const { sql, params } = new PgDialect().sqlToQuery(
        where.RAW(productOperations),
      );
      expect(sql).toContain(
        '"product_operations"."operation_id" in (select "id" from "operations" where',
      );
      expect(params).toEqual([itemId, '%laser%', '%laser%']);
    });
  });

  describe('createProductOperation', () => {
    const body = { operationId, sortOrder: 2, note: 'ghi chú' };

    it('answers 404 E007 for a missing product before reading anything', async () => {
      bomsService.ensureProductExists.mockRejectedValue(
        new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND),
      );

      await expect(
        service.createProductOperation(itemId, body, userId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E007 } });
      expect(mockDb.query.operations.findFirst).not.toHaveBeenCalled();
    });

    it('rejects an operation on a SUPPLY item with 400 E111 before looking up the operation', async () => {
      bomsService.ensureProductExists.mockRejectedValue(
        new AppException(ErrorCode.E111, HttpStatus.BAD_REQUEST),
      );

      await expect(
        service.createProductOperation(itemId, body, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E111 },
      });
      expect(mockDb.query.operations.findFirst).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('answers 404 E046 for an unknown or deleted operation without opening a transaction', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createProductOperation(itemId, body, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E046 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('anchors the step on the product and copies the type from the catalogue', async () => {
      stubOperation();

      await service.createProductOperation(itemId, body, userId);

      expect(writesTo('insert', productOperations)[0].values).toEqual({
        productId: itemId,
        operationId,
        type: OperationType.OUTSOURCE,
        sortOrder: 2,
        note: 'ghi chú',
        createdBy: userId,
      });
    });

    it('logs CREATED in the same transaction', async () => {
      stubOperation();

      await service.createProductOperation(itemId, body, userId);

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
      expect(log.content).toContain('Thêm công đoạn HAN - Hàn');
      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateProductOperation', () => {
    it('answers 404 E109 and writes nothing when the step is not an active step of this product', async () => {
      tx.select.mockReturnValueOnce(chainable([]));

      await expect(
        service.updateProductOperation(
          itemId,
          productOperationId,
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

      await service.updateProductOperation(
        itemId,
        productOperationId,
        { sortOrder: 1, type: OperationType.OUTSOURCE },
        userId,
      );

      expect(writesTo('update', productOperations)[0].values).toEqual({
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

      await service.updateProductOperation(
        itemId,
        productOperationId,
        { sortOrder: 4, type: OperationType.INHOUSE },
        userId,
      );

      expect(writesTo('update', productOperations)).toHaveLength(1);
      expect(writesTo('insert', itemOperationLogs)).toHaveLength(0);
    });
  });

  describe('deleteProductOperation', () => {
    it('answers 404 E109 and writes nothing for an unknown or already deleted step', async () => {
      tx.select.mockReturnValueOnce(chainable([]));

      await expect(
        service.deleteProductOperation(itemId, productOperationId, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E109 },
      });
      expect(writes).toHaveLength(0);
    });

    it('answers 409 E372 and writes nothing while a BOM line uses the step', async () => {
      tx.select.mockReturnValueOnce(chainable([storedStep]));
      tx.query.bomLines.findFirst.mockResolvedValue({ id: 'line-id' });

      await expect(
        service.deleteProductOperation(itemId, productOperationId, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E372 },
      });
      expect(writes).toHaveLength(0);
    });

    it('logs DELETED, then soft-deletes the step with the caller and a timestamp', async () => {
      tx.select.mockReturnValueOnce(chainable([storedStep]));

      await service.deleteProductOperation(itemId, productOperationId, userId);

      expect(writes.map((write) => write.table)).toEqual([
        itemOperationLogs,
        productOperations,
      ]);
      const log = writesTo('insert', itemOperationLogs)[0].values as {
        action: ItemOperationLogAction;
      };
      expect(log.action).toBe(ItemOperationLogAction.DELETED);
      const softDelete = writesTo('update', productOperations)[0].values as {
        deletedAt: Date;
        deletedBy: string;
      };
      expect(softDelete.deletedBy).toBe(userId);
      expect(softDelete.deletedAt).toBeInstanceOf(Date);
    });
  });
});
