import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import postgres from 'postgres';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  OperationStatus,
  OperationType,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { GetOperationAssignmentsReqDto } from './dto/get-operation-assignments.req.dto.js';
import { GetOperationsReqDto } from './dto/get-operations.req.dto.js';
import { OperationsService } from './operations.service.js';

const operationId = 'operation-id';
const creatorId = 'creator-id';
const storedOperation = {
  id: operationId,
  code: 'HAN',
  name: 'Hàn',
  type: OperationType.INHOUSE,
  note: null,
  status: OperationStatus.ACTIVE,
  createdBy: creatorId,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-02'),
  deletedAt: null,
  creatorBy: {
    id: creatorId,
    code: 'NV001',
    fullName: 'Người tạo',
    secret: 'x',
  },
};

// Kiểu khai báo của `postgres` chỉ nhận `message`, nhưng lớp thật nhận cả object trường lỗi.
const PostgresErrorWithFields =
  postgres.PostgresError as unknown as new (fields: {
    message: string;
    code: string;
  }) => postgres.PostgresError;

const postgresError = (code: string) =>
  new PostgresErrorWithFields({ message: 'db error', code });

describe('OperationsService', () => {
  let service: OperationsService;
  let insertedValues: Mock;
  let updatedValues: Mock;
  let updateWhere: Mock;
  let tx: {
    delete: Mock;
    insert: Mock;
  };
  let txDeleteWhere: Mock;
  let txInsertedValues: Mock;
  let mockDb: {
    select: Mock;
    insert: Mock;
    update: Mock;
    transaction: Mock;
    query: { operations: { findMany: Mock; findFirst: Mock } };
  };

  // Kiểm tra tồn tại đi qua `findFirst`; `select` chỉ còn cho các truy vấn đọc và đếm, mỗi lần gọi trả kết quả kế tiếp.
  const selectReturns = (...results: unknown[][]) => {
    mockDb.select = vi.fn();
    results.forEach((result) =>
      mockDb.select.mockReturnValueOnce(chainable(result)),
    );
  };

  beforeEach(async () => {
    insertedValues = vi.fn().mockResolvedValue(undefined);
    updateWhere = vi.fn().mockResolvedValue(undefined);
    updatedValues = vi.fn(() => ({ where: updateWhere }));
    txDeleteWhere = vi.fn().mockResolvedValue(undefined);
    txInsertedValues = vi.fn().mockResolvedValue(undefined);
    tx = {
      delete: vi.fn(() => ({ where: txDeleteWhere })),
      insert: vi.fn(() => ({ values: txInsertedValues })),
    };
    mockDb = {
      select: vi.fn(),
      insert: vi.fn(() => ({ values: insertedValues })),
      update: vi.fn(() => ({ set: updatedValues })),
      transaction: vi.fn((callback: (tx: unknown) => Promise<void>) =>
        callback(tx),
      ),
      query: { operations: { findMany: vi.fn(), findFirst: vi.fn() } },
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OperationsService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(OperationsService);
  });

  const notFound = {
    status: HttpStatus.NOT_FOUND,
    response: { errorCode: ErrorCode.E046 },
  };

  describe('getOperations', () => {
    it('wraps the page with the total and returns only the response fields', async () => {
      mockDb.query.operations.findMany.mockResolvedValue([storedOperation]);
      selectReturns([{ total: 7 }]);

      const page = await service.getOperations(
        Object.assign(new GetOperationsReqDto(), { limit: 5, page: 2 }),
      );

      expect(page.pagination).toMatchObject({
        limit: 5,
        currentPage: 2,
        totalRecords: 7,
        totalPages: 2,
      });
      expect(page.data).toEqual([
        {
          id: operationId,
          code: 'HAN',
          name: 'Hàn',
          type: OperationType.INHOUSE,
          note: null,
          status: OperationStatus.ACTIVE,
          creatorBy: { id: creatorId, code: 'NV001', fullName: 'Người tạo' },
          createdAt: storedOperation.createdAt,
          updatedAt: storedOperation.updatedAt,
        },
      ]);
      const [findArgs] = mockDb.query.operations.findMany.mock
        .calls[0] as unknown[];
      expect(findArgs).toMatchObject({ limit: 5, offset: 5 });
    });
  });

  describe('getOperationOptions', () => {
    it('returns the picker fields only, capped at 100 rows', async () => {
      mockDb.query.operations.findMany.mockResolvedValue([storedOperation]);

      const options = await service.getOperationOptions({});

      expect(options).toEqual([
        { id: operationId, code: 'HAN', name: 'Hàn', type: 'INHOUSE' },
      ]);
      const [findArgs] = mockDb.query.operations.findMany.mock
        .calls[0] as unknown[];
      expect(findArgs).toMatchObject({ limit: 100 });
    });
  });

  describe('getOperation', () => {
    it('answers 404 E046 when the operation does not exist or is soft deleted', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue(undefined);

      await expect(service.getOperation(operationId)).rejects.toMatchObject(
        notFound,
      );
    });

    it('returns the operation with its creator', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue(storedOperation);

      await expect(service.getOperation(operationId)).resolves.toMatchObject({
        id: operationId,
        creatorBy: { id: creatorId, fullName: 'Người tạo' },
      });
    });
  });

  describe('getOperationAssignments', () => {
    it('answers 404 E046 before reading any assignment', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue(undefined);

      await expect(
        service.getOperationAssignments(
          operationId,
          new GetOperationAssignmentsReqDto(),
        ),
      ).rejects.toMatchObject(notFound);
      expect(mockDb.select).not.toHaveBeenCalled();
    });
  });

  describe('getOperationAssignmentIds', () => {
    it('answers 404 E046 before reading any assignment', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue(undefined);

      await expect(
        service.getOperationAssignmentIds(operationId),
      ).rejects.toMatchObject(notFound);
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('returns the id of every assigned user', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue({ id: operationId });
      selectReturns([{ userId: 'u1' }, { userId: 'u2' }]);

      await expect(
        service.getOperationAssignmentIds(operationId),
      ).resolves.toEqual(['u1', 'u2']);
    });
  });

  describe('createOperation', () => {
    const reqDto = { code: 'SON', name: 'Sơn' };

    it('inserts the operation stamped with the creator', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createOperation(reqDto, creatorId),
      ).resolves.toBeUndefined();

      expect(insertedValues).toHaveBeenCalledWith({
        ...reqDto,
        createdBy: creatorId,
      });
    });

    it('rejects a duplicate code with 409 E047 and does not insert', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue({ id: 'other-id' });

      await expect(
        service.createOperation(reqDto, creatorId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E047 },
      });
      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it('turns a unique violation from a racing request into 409 E047', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue(undefined);
      insertedValues.mockRejectedValue(postgresError('23505'));

      await expect(
        service.createOperation(reqDto, creatorId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E047 },
      });
    });

    it('rethrows any other database error untouched', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue(undefined);
      const failure = postgresError('08006');
      insertedValues.mockRejectedValue(failure);

      await expect(service.createOperation(reqDto, creatorId)).rejects.toBe(
        failure,
      );
    });
  });

  describe('updateOperation', () => {
    it('answers 404 E046 and writes nothing when the operation does not exist', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateOperation(operationId, { name: 'Mới' }),
      ).rejects.toMatchObject(notFound);
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('rejects a code taken by another operation with 409 E047 and writes nothing', async () => {
      mockDb.query.operations.findFirst
        .mockResolvedValueOnce({ id: operationId })
        .mockResolvedValueOnce({ id: 'other-id' });

      await expect(
        service.updateOperation(operationId, { code: 'SON' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E047 },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('writes the sent fields and skips the code check when the code is not sent', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue({ id: operationId });

      await service.updateOperation(operationId, {
        name: 'Hàn hồ quang',
        status: OperationStatus.INACTIVE,
      });

      expect(mockDb.query.operations.findFirst).toHaveBeenCalledTimes(1);
      expect(updatedValues).toHaveBeenCalledWith({
        name: 'Hàn hồ quang',
        status: OperationStatus.INACTIVE,
      });
    });

    it('turns a unique violation from a racing request into 409 E047', async () => {
      mockDb.query.operations.findFirst
        .mockResolvedValueOnce({ id: operationId })
        .mockResolvedValueOnce(undefined);
      updateWhere.mockRejectedValue(postgresError('23505'));

      await expect(
        service.updateOperation(operationId, { code: 'SON' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E047 },
      });
    });

    it('does not write when every field is undefined', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue({ id: operationId });

      await service.updateOperation(operationId, {
        code: undefined,
        name: undefined,
      });

      expect(mockDb.update).not.toHaveBeenCalled();
    });
  });

  describe('setOperationAssignments', () => {
    it('answers 404 E046 and opens no transaction when the operation does not exist', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue(undefined);

      await expect(
        service.setOperationAssignments(operationId, { userIds: ['u1'] }),
      ).rejects.toMatchObject(notFound);
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a user who is not working with 400 E278 and changes nothing', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue({ id: operationId });
      selectReturns([{ id: 'u1' }]);

      await expect(
        service.setOperationAssignments(operationId, {
          userIds: ['u1', 'u2'],
        }),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E278 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('replaces the assignments in one transaction, once per distinct user', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue({ id: operationId });
      selectReturns([{ id: 'u1' }, { id: 'u2' }]);

      await service.setOperationAssignments(operationId, {
        userIds: ['u1', 'u2', 'u1'],
      });

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      expect(txDeleteWhere).toHaveBeenCalledTimes(1);
      expect(txInsertedValues).toHaveBeenCalledWith([
        { operationId, userId: 'u1' },
        { operationId, userId: 'u2' },
      ]);
    });

    it('clears the assignments without validating users or inserting when the list is empty', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue({ id: operationId });

      await service.setOperationAssignments(operationId, { userIds: [] });

      expect(mockDb.select).not.toHaveBeenCalled();
      expect(txDeleteWhere).toHaveBeenCalledTimes(1);
      expect(tx.insert).not.toHaveBeenCalled();
    });
  });

  describe('deleteOperation', () => {
    it('answers 404 E046 and checks no usage when the operation does not exist', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue(undefined);

      await expect(service.deleteOperation(operationId)).rejects.toMatchObject(
        notFound,
      );
      expect(mockDb.select).not.toHaveBeenCalled();
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it.each([
      ['an active BOM step', [{ id: 'step' }], []],
      ['an active routing step', [], [{ id: 'step' }]],
    ] as const)(
      'blocks the delete with 409 E248 when %s uses the operation',
      async (_user, bomSteps, routingSteps) => {
        mockDb.query.operations.findFirst.mockResolvedValue({
          id: operationId,
        });
        selectReturns([...bomSteps], [...routingSteps]);

        await expect(
          service.deleteOperation(operationId),
        ).rejects.toMatchObject({
          status: HttpStatus.CONFLICT,
          response: { errorCode: ErrorCode.E248 },
        });
        expect(mockDb.update).not.toHaveBeenCalled();
      },
    );

    it('soft deletes an unused operation by stamping deletedAt', async () => {
      mockDb.query.operations.findFirst.mockResolvedValue({ id: operationId });
      selectReturns([], []);

      await service.deleteOperation(operationId);

      const [setValues] = updatedValues.mock.calls[0] as unknown[];
      expect(setValues).toEqual({ deletedAt: expect.any(Date) as Date });
      expect(updateWhere).toHaveBeenCalledTimes(1);
    });
  });
});
