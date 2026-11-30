import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import postgres from 'postgres';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import { ItemUnitsService } from './item-units.service';

const itemId = 'item-id';
const baseUnitId = 'base-unit-id';
const secondaryUnitId = 'secondary-unit-id';

// Kiểu khai báo của `postgres` chỉ nhận `message`, nhưng lớp thật nhận cả object trường lỗi.
const PostgresErrorWithFields =
  postgres.PostgresError as unknown as new (fields: {
    message: string;
    code: string;
  }) => postgres.PostgresError;

const postgresError = (code: string) =>
  new PostgresErrorWithFields({ message: 'db error', code });

describe('ItemUnitsService', () => {
  let service: ItemUnitsService;
  let insertedValues: jest.Mock;
  let updatedValues: jest.Mock;
  let updateWhere: jest.Mock;
  let deleteWhere: jest.Mock;
  let mockDb: {
    insert: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
    query: {
      items: { findFirst: jest.Mock };
      units: { findFirst: jest.Mock };
      itemUnits: { findFirst: jest.Mock; findMany: jest.Mock };
    };
  };

  beforeEach(async () => {
    insertedValues = jest.fn().mockResolvedValue(undefined);
    updateWhere = jest.fn().mockResolvedValue(undefined);
    updatedValues = jest.fn(() => ({ where: updateWhere }));
    deleteWhere = jest.fn().mockResolvedValue(undefined);
    mockDb = {
      insert: jest.fn(() => ({ values: insertedValues })),
      update: jest.fn(() => ({ set: updatedValues })),
      delete: jest.fn(() => ({ where: deleteWhere })),
      query: {
        // Mặc định: item còn sống, đơn vị phụ tồn tại, item chưa khai báo đơn vị phụ nào.
        items: {
          findFirst: jest.fn().mockResolvedValue({ unitId: baseUnitId }),
        },
        units: { findFirst: jest.fn().mockResolvedValue({ id: 'unit' }) },
        itemUnits: {
          findFirst: jest.fn().mockResolvedValue({ itemId }),
          findMany: jest.fn().mockResolvedValue([]),
        },
      },
    };

    const moduleRef = await Test.createTestingModule({
      providers: [ItemUnitsService, { provide: DRIZZLE, useValue: mockDb }],
    }).compile();
    service = moduleRef.get(ItemUnitsService);
  });

  const itemMissing = () =>
    mockDb.query.items.findFirst.mockResolvedValue(undefined);

  describe('getItemUnits', () => {
    it('answers 404 E007 when the item does not exist', async () => {
      itemMissing();

      await expect(service.getItemUnits(itemId)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E007 },
      });
      expect(mockDb.query.itemUnits.findMany).not.toHaveBeenCalled();
    });

    it('returns only the response fields, with the unit reduced to id, code and name', async () => {
      const createdAt = new Date('2026-01-01');
      const updatedAt = new Date('2026-01-02');
      mockDb.query.itemUnits.findMany.mockResolvedValue([
        {
          id: 'item-unit-id',
          itemId,
          unitId: secondaryUnitId,
          conversionFactor: 12,
          createdAt,
          updatedAt,
          unit: {
            id: secondaryUnitId,
            code: 'HOP',
            name: 'Hộp',
            type: 'QUANTITY',
            status: 'ACTIVE',
          },
        },
      ]);

      const itemUnits = await service.getItemUnits(itemId);

      expect(itemUnits).toEqual([
        {
          id: 'item-unit-id',
          conversionFactor: 12,
          createdAt,
          updatedAt,
          unit: { id: secondaryUnitId, code: 'HOP', name: 'Hộp' },
        },
      ]);
    });
  });

  describe('createItemUnit', () => {
    const reqDto = { unitId: secondaryUnitId, conversionFactor: 12 };

    it('inserts the secondary unit with the item id', async () => {
      await expect(
        service.createItemUnit(itemId, reqDto),
      ).resolves.toBeUndefined();

      expect(insertedValues).toHaveBeenCalledWith({ itemId, ...reqDto });
    });

    it('answers 404 E007 and writes nothing when the item does not exist', async () => {
      itemMissing();

      await expect(
        service.createItemUnit(itemId, reqDto),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E007 },
      });
      expect(mockDb.query.units.findFirst).not.toHaveBeenCalled();
      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it('answers 404 E011 and writes nothing when the unit does not exist', async () => {
      mockDb.query.units.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createItemUnit(itemId, reqDto),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E011 },
      });
      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it('rejects the base unit of the item with 409 E263 and writes nothing', async () => {
      await expect(
        service.createItemUnit(itemId, { ...reqDto, unitId: baseUnitId }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E263 },
      });
      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it('turns a unique violation (unit already declared) into 409 E263', async () => {
      insertedValues.mockRejectedValue(postgresError('23505'));

      await expect(
        service.createItemUnit(itemId, reqDto),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E263 },
      });
    });

    it('rethrows any other database error untouched', async () => {
      const failure = postgresError('08006');
      insertedValues.mockRejectedValue(failure);

      await expect(service.createItemUnit(itemId, reqDto)).rejects.toBe(
        failure,
      );
    });
  });

  describe('updateItemUnit', () => {
    it('writes the new conversion factor', async () => {
      await service.updateItemUnit(itemId, secondaryUnitId, {
        conversionFactor: 24,
      });

      expect(updatedValues).toHaveBeenCalledWith({ conversionFactor: 24 });
      expect(updateWhere).toHaveBeenCalledTimes(1);
    });

    it('answers 404 E007 and writes nothing when the item does not exist', async () => {
      itemMissing();

      await expect(
        service.updateItemUnit(itemId, secondaryUnitId, {
          conversionFactor: 2,
        }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E007 },
      });
      expect(mockDb.query.itemUnits.findFirst).not.toHaveBeenCalled();
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('answers 404 E262 and writes nothing when the item has no such secondary unit', async () => {
      mockDb.query.itemUnits.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateItemUnit(itemId, secondaryUnitId, {
          conversionFactor: 2,
        }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E262 },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });
  });

  describe('deleteItemUnit', () => {
    it('removes the secondary unit', async () => {
      await service.deleteItemUnit(itemId, secondaryUnitId);

      expect(mockDb.delete).toHaveBeenCalledTimes(1);
      expect(deleteWhere).toHaveBeenCalledTimes(1);
    });

    it('answers 404 E007 and deletes nothing when the item does not exist', async () => {
      itemMissing();

      await expect(
        service.deleteItemUnit(itemId, secondaryUnitId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E007 },
      });
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it('answers 404 E262 and deletes nothing when the item has no such secondary unit', async () => {
      mockDb.query.itemUnits.findFirst.mockResolvedValue(undefined);

      await expect(
        service.deleteItemUnit(itemId, secondaryUnitId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E262 },
      });
      expect(mockDb.delete).not.toHaveBeenCalled();
    });
  });
});
