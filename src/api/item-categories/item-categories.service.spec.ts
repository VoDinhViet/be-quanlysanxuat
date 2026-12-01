import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import postgres from 'postgres';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import { chainable } from '../../test-utils/chainable-mock';
import { ItemCategoriesService } from './item-categories.service';

const itemCategoryId = 'item-category-id';
const storedItemCategory = {
  id: itemCategoryId,
  code: 'BULONG',
  name: 'Bulong',
  description: null,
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

describe('ItemCategoriesService', () => {
  let service: ItemCategoriesService;
  let insertedValues: jest.Mock;
  let updatedValues: jest.Mock;
  let updateWhere: jest.Mock;
  let deleteWhere: jest.Mock;
  let mockDb: {
    select: jest.Mock;
    insert: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
    query: { itemCategories: { findMany: jest.Mock; findFirst: jest.Mock } };
  };

  // `select` chỉ còn dùng cho kiểm tra vật tư đang dùng nhóm; mỗi lần gọi trả kết quả kế tiếp.
  const selectReturns = (...results: unknown[][]) => {
    mockDb.select = jest.fn();
    results.forEach((result) =>
      mockDb.select.mockReturnValueOnce(chainable(result)),
    );
  };

  beforeEach(async () => {
    insertedValues = jest.fn().mockResolvedValue(undefined);
    updateWhere = jest.fn().mockResolvedValue(undefined);
    updatedValues = jest.fn(() => ({ where: updateWhere }));
    deleteWhere = jest.fn().mockResolvedValue(undefined);
    mockDb = {
      select: jest.fn(),
      insert: jest.fn(() => ({ values: insertedValues })),
      update: jest.fn(() => ({ set: updatedValues })),
      delete: jest.fn(() => ({ where: deleteWhere })),
      query: {
        itemCategories: { findMany: jest.fn(), findFirst: jest.fn() },
      },
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ItemCategoriesService,
        { provide: DRIZZLE, useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(ItemCategoriesService);
  });

  describe('getItemCategories', () => {
    it('returns only the response fields of each category', async () => {
      mockDb.query.itemCategories.findMany.mockResolvedValue([
        { ...storedItemCategory, secret: 'x' },
      ]);

      const itemCategories = await service.getItemCategories({});

      expect(itemCategories).toEqual([
        {
          id: itemCategoryId,
          code: 'BULONG',
          name: 'Bulong',
          description: null,
          updatedAt: storedItemCategory.updatedAt,
        },
      ]);
    });
  });

  describe('getItemCategory', () => {
    it('answers 404 E323 when the category does not exist', async () => {
      mockDb.query.itemCategories.findFirst.mockResolvedValue(undefined);

      await expect(
        service.getItemCategory(itemCategoryId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E323 },
      });
    });

    it('returns the category when it exists', async () => {
      mockDb.query.itemCategories.findFirst.mockResolvedValue(
        storedItemCategory,
      );

      await expect(
        service.getItemCategory(itemCategoryId),
      ).resolves.toMatchObject({ id: itemCategoryId, code: 'BULONG' });
    });
  });

  describe('createItemCategory', () => {
    const reqDto = { code: 'OCVIT', name: 'Ốc vít' };

    it('inserts the category with the entered code', async () => {
      mockDb.query.itemCategories.findFirst.mockResolvedValue(undefined);

      await expect(service.createItemCategory(reqDto)).resolves.toBeUndefined();

      expect(insertedValues).toHaveBeenCalledWith(reqDto);
    });

    it('rejects a duplicate code with 409 E324 and does not insert', async () => {
      mockDb.query.itemCategories.findFirst.mockResolvedValue({
        id: 'other-id',
      });

      await expect(service.createItemCategory(reqDto)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E324 },
      });
      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it('turns a unique violation from a racing request into 409 E324', async () => {
      mockDb.query.itemCategories.findFirst.mockResolvedValue(undefined);
      insertedValues.mockRejectedValue(postgresError('23505'));

      await expect(service.createItemCategory(reqDto)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E324 },
      });
    });

    it('rethrows any other database error untouched', async () => {
      mockDb.query.itemCategories.findFirst.mockResolvedValue(undefined);
      const failure = postgresError('08006');
      insertedValues.mockRejectedValue(failure);

      await expect(service.createItemCategory(reqDto)).rejects.toBe(failure);
    });
  });

  describe('updateItemCategory', () => {
    it('answers 404 E323 and writes nothing when the category does not exist', async () => {
      mockDb.query.itemCategories.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateItemCategory(itemCategoryId, { name: 'Mới' }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E323 },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('rejects a code taken by another category with 409 E324 and writes nothing', async () => {
      mockDb.query.itemCategories.findFirst
        .mockResolvedValueOnce(storedItemCategory)
        .mockResolvedValueOnce({ id: 'other-id' });

      await expect(
        service.updateItemCategory(itemCategoryId, { code: 'OCVIT' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E324 },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('writes the sent fields and skips the code check when the code is not sent', async () => {
      mockDb.query.itemCategories.findFirst.mockResolvedValue(
        storedItemCategory,
      );

      await service.updateItemCategory(itemCategoryId, {
        name: 'Bu lông',
        description: null,
      });

      expect(mockDb.query.itemCategories.findFirst).toHaveBeenCalledTimes(1);
      expect(updatedValues).toHaveBeenCalledWith({
        name: 'Bu lông',
        description: null,
      });
    });

    it('does not write when every field is undefined', async () => {
      mockDb.query.itemCategories.findFirst.mockResolvedValue(
        storedItemCategory,
      );

      await service.updateItemCategory(itemCategoryId, {
        code: undefined,
        name: undefined,
        description: undefined,
      });

      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('turns a unique violation from a racing request into 409 E324', async () => {
      mockDb.query.itemCategories.findFirst
        .mockResolvedValueOnce(storedItemCategory)
        .mockResolvedValueOnce(undefined);
      updateWhere.mockRejectedValue(postgresError('23505'));

      await expect(
        service.updateItemCategory(itemCategoryId, { code: 'OCVIT' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E324 },
      });
    });

    it('rethrows any other database error untouched', async () => {
      mockDb.query.itemCategories.findFirst.mockResolvedValue(
        storedItemCategory,
      );
      const failure = postgresError('08006');
      updateWhere.mockRejectedValue(failure);

      await expect(
        service.updateItemCategory(itemCategoryId, { name: 'Mới' }),
      ).rejects.toBe(failure);
    });
  });

  describe('deleteItemCategory', () => {
    it('answers 404 E323 and deletes nothing when the category does not exist', async () => {
      mockDb.query.itemCategories.findFirst.mockResolvedValue(undefined);

      await expect(
        service.deleteItemCategory(itemCategoryId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E323 },
      });
      expect(mockDb.select).not.toHaveBeenCalled();
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it('hard deletes an unused category', async () => {
      mockDb.query.itemCategories.findFirst.mockResolvedValue(
        storedItemCategory,
      );
      selectReturns([]);

      await service.deleteItemCategory(itemCategoryId);

      expect(deleteWhere).toHaveBeenCalledTimes(1);
    });

    it('blocks the delete with 409 E325 when an item uses the category', async () => {
      mockDb.query.itemCategories.findFirst.mockResolvedValue(
        storedItemCategory,
      );
      selectReturns([{ id: 'item-id' }]);

      await expect(
        service.deleteItemCategory(itemCategoryId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E325 },
      });
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it('turns a foreign key violation from a racing request into 409 E325', async () => {
      mockDb.query.itemCategories.findFirst.mockResolvedValue(
        storedItemCategory,
      );
      selectReturns([]);
      deleteWhere.mockRejectedValue(postgresError('23503'));

      await expect(
        service.deleteItemCategory(itemCategoryId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E325 },
      });
    });

    it('rethrows any other database error untouched', async () => {
      mockDb.query.itemCategories.findFirst.mockResolvedValue(
        storedItemCategory,
      );
      selectReturns([]);
      const failure = postgresError('08006');
      deleteWhere.mockRejectedValue(failure);

      await expect(service.deleteItemCategory(itemCategoryId)).rejects.toBe(
        failure,
      );
    });
  });
});
