import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { DepartmentsService } from './departments.service.js';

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
  let insertedValues: Mock;
  let updatedValues: Mock;
  let deleteWhere: Mock;
  let mockDb: {
    query: {
      departments: { findFirst: Mock };
      positions: { findFirst: Mock };
      users: { findFirst: Mock };
      ncrs: { findFirst: Mock };
      purchaseRequests: { findFirst: Mock };
      inventoryRequisitions: { findFirst: Mock };
      inventoryIssues: { findFirst: Mock };
    };
    insert: Mock;
    update: Mock;
    delete: Mock;
  };

  beforeEach(async () => {
    insertedValues = vi.fn().mockResolvedValue(undefined);
    updatedValues = vi.fn(() => ({ where: vi.fn() }));
    deleteWhere = vi.fn().mockResolvedValue(undefined);
    mockDb = {
      query: {
        departments: { findFirst: vi.fn() },
        positions: { findFirst: vi.fn() },
        users: { findFirst: vi.fn() },
        ncrs: { findFirst: vi.fn() },
        purchaseRequests: { findFirst: vi.fn() },
        inventoryRequisitions: { findFirst: vi.fn() },
        inventoryIssues: { findFirst: vi.fn() },
      },
      insert: vi.fn(() => ({ values: insertedValues })),
      update: vi.fn(() => ({ set: updatedValues })),
      delete: vi.fn(() => ({ where: deleteWhere })),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        DepartmentsService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(DepartmentsService);
  });

  describe('createDepartment', () => {
    it('inserts only what was sent and leaves isActive to the column default', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue(undefined);

      await service.createDepartment({ code: 'KT', name: 'Kỹ thuật' });

      expect(insertedValues).toHaveBeenCalledWith({
        code: 'KT',
        name: 'Kỹ thuật',
      });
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

    it('writes only the fields that were sent', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue(storedDepartment);

      await service.updateDepartment(departmentId, { name: 'Tên mới' });

      expect(updatedValues).toHaveBeenCalledWith({ name: 'Tên mới' });
    });

    it('lets a department keep its own code', async () => {
      mockDb.query.departments.findFirst
        .mockResolvedValueOnce(storedDepartment)
        .mockResolvedValueOnce(undefined);

      await service.updateDepartment(departmentId, { code: 'KT' });

      expect(mockDb.update).toHaveBeenCalledTimes(1);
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
      'positions',
      'users',
      'ncrs',
      'purchaseRequests',
      'inventoryRequisitions',
      'inventoryIssues',
    ] as const)(
      'refuses to delete a department still referenced by %s with 409 E267',
      async (referencingTable) => {
        mockDb.query.departments.findFirst.mockResolvedValue(storedDepartment);
        mockDb.query[referencingTable].findFirst.mockResolvedValue({
          id: 'referencing-id',
        });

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
