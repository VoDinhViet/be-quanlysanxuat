import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import { DepartmentsService } from './departments.service';

const departmentId = 'department-id';
const storedDepartment = {
  id: departmentId,
  code: 'KT',
  name: 'Kỹ thuật',
  description: 'Mô tả',
  isActive: true,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
};

describe('DepartmentsService', () => {
  let service: DepartmentsService;
  let insertedValues: jest.Mock;
  let updatedValues: jest.Mock;
  let deleteWhere: jest.Mock;
  let mockDb: {
    query: {
      departments: { findFirst: jest.Mock };
      positions: { findFirst: jest.Mock };
      users: { findFirst: jest.Mock };
    };
    insert: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
  };

  beforeEach(async () => {
    insertedValues = jest.fn(() => ({
      returning: jest.fn().mockResolvedValue([storedDepartment]),
    }));
    updatedValues = jest.fn(() => ({
      where: jest.fn(() => ({
        returning: jest.fn().mockResolvedValue([storedDepartment]),
      })),
    }));
    deleteWhere = jest.fn().mockResolvedValue(undefined);
    mockDb = {
      query: {
        departments: { findFirst: jest.fn() },
        positions: { findFirst: jest.fn() },
        users: { findFirst: jest.fn() },
      },
      insert: jest.fn(() => ({ values: insertedValues })),
      update: jest.fn(() => ({ set: updatedValues })),
      delete: jest.fn(() => ({ where: deleteWhere })),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [DepartmentsService, { provide: DRIZZLE, useValue: mockDb }],
    }).compile();
    service = moduleRef.get(DepartmentsService);
  });

  describe('createDepartment', () => {
    it('creates an active department by default', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue(undefined);

      const department = await service.createDepartment({
        code: 'KT',
        name: 'Kỹ thuật',
      });

      expect(insertedValues).toHaveBeenCalledWith({
        code: 'KT',
        name: 'Kỹ thuật',
        description: undefined,
        isActive: true,
      });
      expect(department).toMatchObject({ id: departmentId, code: 'KT' });
    });

    it('keeps isActive false when the caller sends it', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue(undefined);

      await service.createDepartment({
        code: 'KT',
        name: 'Kỹ thuật',
        isActive: false,
      });

      expect(insertedValues).toHaveBeenCalledWith(
        expect.objectContaining({ isActive: false }),
      );
    });

    it('rejects a taken code with 409 E266', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue(storedDepartment);

      await expect(
        service.createDepartment({ code: 'KT', name: 'Kỹ thuật' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E266 },
      });
      expect(mockDb.insert).not.toHaveBeenCalled();
    });
  });

  describe('updateDepartment', () => {
    it('answers 404 E014 when the department does not exist', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateDepartment(departmentId, { name: 'Mới' }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E014 },
      });
    });

    it('keeps the stored value of every field that is not sent', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue(storedDepartment);

      await service.updateDepartment(departmentId, { name: 'Tên mới' });

      expect(updatedValues).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'KT',
          name: 'Tên mới',
          description: 'Mô tả',
          isActive: true,
        }),
      );
    });

    it('does not look the code up again when it is unchanged', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue(storedDepartment);

      await service.updateDepartment(departmentId, { code: 'KT' });

      expect(mockDb.query.departments.findFirst).toHaveBeenCalledTimes(1);
    });

    it('rejects a code another department uses with 409 E266', async () => {
      mockDb.query.departments.findFirst
        .mockResolvedValueOnce(storedDepartment)
        .mockResolvedValueOnce({ id: 'other-department' });

      await expect(
        service.updateDepartment(departmentId, { code: 'TAKEN' }),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E266 } });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('can switch isActive off', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue(storedDepartment);

      await service.updateDepartment(departmentId, { isActive: false });

      expect(updatedValues).toHaveBeenCalledWith(
        expect.objectContaining({ isActive: false }),
      );
    });
  });

  describe('deleteDepartment', () => {
    it('answers 404 E014 when the department does not exist', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue(undefined);

      await expect(
        service.deleteDepartment(departmentId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E014 } });
    });

    it.each([
      ['a position', { id: 'position-id' }, undefined],
      ['an employee', undefined, { id: 'user-id' }],
    ])(
      'refuses to delete a department that still has %s with 409 E267',
      async (_label, position, user) => {
        mockDb.query.departments.findFirst.mockResolvedValue(storedDepartment);
        mockDb.query.positions.findFirst.mockResolvedValue(position);
        mockDb.query.users.findFirst.mockResolvedValue(user);

        await expect(
          service.deleteDepartment(departmentId),
        ).rejects.toMatchObject({
          status: HttpStatus.CONFLICT,
          response: { errorCode: ErrorCode.E267 },
        });
        expect(mockDb.delete).not.toHaveBeenCalled();
      },
    );

    it('deletes an empty department', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue(storedDepartment);
      mockDb.query.positions.findFirst.mockResolvedValue(undefined);
      mockDb.query.users.findFirst.mockResolvedValue(undefined);

      await service.deleteDepartment(departmentId);

      expect(mockDb.delete).toHaveBeenCalledTimes(1);
    });
  });
});
