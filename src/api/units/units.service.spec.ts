import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import postgres from 'postgres';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { UnitStatus, UnitType } from '../../database/schemas/index.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { UnitsService } from './units.service.js';

const unitId = 'unit-id';
const storedUnit = {
  id: unitId,
  code: 'CAI',
  name: 'Cái',
  type: UnitType.QUANTITY,
  status: UnitStatus.ACTIVE,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-02'),
};

// Kiểu khai báo của `postgres` chỉ nhận `message`, nhưng lớp thật nhận cả object trường lỗi.
const PostgresErrorWithFields =
  postgres.PostgresError as unknown as new (fields: {
    message: string;
    code: string;
  }) => postgres.PostgresError;

const postgresError = (code: string) =>
  new PostgresErrorWithFields({ message: 'db error', code });

describe('UnitsService', () => {
  let service: UnitsService;
  let insertedValues: Mock;
  let updatedValues: Mock;
  let updateWhere: Mock;
  let deleteWhere: Mock;
  let mockDb: {
    select: Mock;
    insert: Mock;
    update: Mock;
    delete: Mock;
    query: { units: { findMany: Mock; findFirst: Mock } };
  };

  beforeEach(async () => {
    insertedValues = vi.fn().mockResolvedValue(undefined);
    updateWhere = vi.fn().mockResolvedValue(undefined);
    updatedValues = vi.fn(() => ({ where: updateWhere }));
    deleteWhere = vi.fn().mockResolvedValue(undefined);
    mockDb = {
      // Mặc định không có đơn vị trùng mã và không có chứng từ nào dùng đơn vị.
      select: chainableMock([]),
      insert: vi.fn(() => ({ values: insertedValues })),
      update: vi.fn(() => ({ set: updatedValues })),
      delete: vi.fn(() => ({ where: deleteWhere })),
      query: { units: { findMany: vi.fn(), findFirst: vi.fn() } },
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        UnitsService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(UnitsService);
  });

  describe('getUnits', () => {
    it('returns only the response fields of each unit', async () => {
      mockDb.query.units.findMany.mockResolvedValue([
        { ...storedUnit, secret: 'x' },
      ]);

      const units = await service.getUnits({});

      expect(units).toEqual([
        {
          id: unitId,
          code: 'CAI',
          name: 'Cái',
          type: UnitType.QUANTITY,
          status: UnitStatus.ACTIVE,
          updatedAt: storedUnit.updatedAt,
        },
      ]);
    });
  });

  describe('getUnit', () => {
    it('answers 404 E011 when the unit does not exist', async () => {
      mockDb.query.units.findFirst.mockResolvedValue(undefined);

      await expect(service.getUnit(unitId)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E011 },
      });
    });

    it('returns the unit when it exists', async () => {
      mockDb.query.units.findFirst.mockResolvedValue(storedUnit);

      await expect(service.getUnit(unitId)).resolves.toMatchObject({
        id: unitId,
        code: 'CAI',
      });
    });
  });

  describe('createUnit', () => {
    it('should create unit with the user-entered code', async () => {
      await expect(
        service.createUnit({ code: 'CUON', name: 'Cuộn' }),
      ).resolves.toBeUndefined();

      expect(mockDb.insert).toHaveBeenCalledTimes(1);
      expect(insertedValues).toHaveBeenCalledWith({
        code: 'CUON',
        name: 'Cuộn',
      });
    });

    it('should reject a duplicate code with 409 and not insert', async () => {
      mockDb.query.units.findFirst.mockResolvedValue({ id: 'unit-id-1' });

      await expect(
        service.createUnit({ code: 'CUON', name: 'Cuộn' }),
      ).rejects.toMatchObject({
        response: { errorCode: ErrorCode.E241 },
        status: HttpStatus.CONFLICT,
      });
      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it('turns a unique violation from a racing request into 409 E241', async () => {
      insertedValues.mockRejectedValue(postgresError('23505'));

      await expect(
        service.createUnit({ code: 'CUON', name: 'Cuộn' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E241 },
      });
    });

    it('rethrows any other database error untouched', async () => {
      const failure = postgresError('08006');
      insertedValues.mockRejectedValue(failure);

      await expect(
        service.createUnit({ code: 'CUON', name: 'Cuộn' }),
      ).rejects.toBe(failure);
    });
  });

  describe('updateUnit', () => {
    it('answers 404 E011 and writes nothing when the unit does not exist', async () => {
      mockDb.query.units.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateUnit(unitId, { name: 'Mới' }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E011 },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('rejects a code taken by another unit with 409 E241 and writes nothing', async () => {
      mockDb.query.units.findFirst
        .mockResolvedValueOnce(storedUnit)
        .mockResolvedValueOnce({ id: 'other-unit-id' });

      await expect(
        service.updateUnit(unitId, { code: 'KG' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E241 },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('writes only the fields that were sent', async () => {
      mockDb.query.units.findFirst.mockResolvedValue(storedUnit);

      await service.updateUnit(unitId, {
        name: 'Chiếc',
        status: UnitStatus.INACTIVE,
      });

      expect(updatedValues).toHaveBeenCalledWith({
        name: 'Chiếc',
        status: UnitStatus.INACTIVE,
      });
      expect(updateWhere).toHaveBeenCalledTimes(1);
    });

    it('skips the code check when the code is not sent', async () => {
      mockDb.query.units.findFirst.mockResolvedValue(storedUnit);

      await service.updateUnit(unitId, { name: 'Chiếc' });

      expect(mockDb.query.units.findFirst).toHaveBeenCalledTimes(1);
    });

    it('turns a unique violation from a racing request into 409 E241', async () => {
      mockDb.query.units.findFirst
        .mockResolvedValueOnce(storedUnit)
        .mockResolvedValueOnce(undefined);
      updateWhere.mockRejectedValue(postgresError('23505'));

      await expect(
        service.updateUnit(unitId, { code: 'KG' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E241 },
      });
    });

    it('does not write when every field of the body is undefined', async () => {
      mockDb.query.units.findFirst.mockResolvedValue(storedUnit);

      await service.updateUnit(unitId, { name: undefined, code: undefined });

      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('does not write when the body is empty', async () => {
      mockDb.query.units.findFirst.mockResolvedValue(storedUnit);

      await service.updateUnit(unitId, {});

      expect(mockDb.update).not.toHaveBeenCalled();
    });
  });

  describe('deleteUnit', () => {
    beforeEach(() => {
      mockDb.query.units.findFirst.mockResolvedValue(storedUnit);
    });

    it('answers 404 E011 and deletes nothing when the unit does not exist', async () => {
      mockDb.query.units.findFirst.mockResolvedValue(undefined);

      await expect(service.deleteUnit(unitId)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E011 },
      });
      expect(mockDb.select).not.toHaveBeenCalled();
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it('hard deletes an unused unit', async () => {
      await service.deleteUnit(unitId);

      expect(mockDb.delete).toHaveBeenCalledTimes(1);
      expect(deleteWhere).toHaveBeenCalledTimes(1);
    });

    // Ba bảng được kiểm theo thứ tự: items, production_job_units, outsourcing_order_items.
    it.each([
      ['an item', 0],
      ['a production job unit', 1],
      ['an outsourcing order line', 2],
    ] as const)(
      'blocks the delete with 409 E242 when %s uses the unit',
      async (_user, usedAtIndex) => {
        mockDb.select = vi.fn();
        [0, 1, 2].forEach((index) =>
          mockDb.select.mockReturnValueOnce(
            chainable(index === usedAtIndex ? [{ id: 'user-id' }] : []),
          ),
        );

        await expect(service.deleteUnit(unitId)).rejects.toMatchObject({
          status: HttpStatus.CONFLICT,
          response: { errorCode: ErrorCode.E242 },
        });
        expect(mockDb.delete).not.toHaveBeenCalled();
      },
    );

    it.each(['23001', '23503'])(
      'turns foreign key violation %s from another referencing table into 409 E242',
      async (code) => {
        deleteWhere.mockRejectedValue(postgresError(code));

        await expect(service.deleteUnit(unitId)).rejects.toMatchObject({
          status: HttpStatus.CONFLICT,
          response: { errorCode: ErrorCode.E242 },
        });
      },
    );

    it('rethrows any other database error untouched', async () => {
      const failure = postgresError('08006');
      deleteWhere.mockRejectedValue(failure);

      await expect(service.deleteUnit(unitId)).rejects.toBe(failure);
    });
  });
});
