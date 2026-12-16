import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { PositionsService } from './positions.service.js';

const positionId = 'position-id';
const departmentId = 'department-id';
const storedPosition = {
  id: positionId,
  departmentId,
  code: 'TP',
  name: 'Trưởng phòng',
  description: 'Mô tả',
};

describe('PositionsService', () => {
  let service: PositionsService;
  let insertedValues: Mock;
  let updatedValues: Mock;
  let deleteWhere: Mock;
  let mockDb: {
    query: {
      departments: { findFirst: Mock };
      positions: { findFirst: Mock };
      users: { findFirst: Mock };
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
      },
      insert: vi.fn(() => ({ values: insertedValues })),
      update: vi.fn(() => ({ set: updatedValues })),
      delete: vi.fn(() => ({ where: deleteWhere })),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PositionsService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(PositionsService);
  });

  describe('createPosition', () => {
    const newPosition = { departmentId, code: 'TP', name: 'Trưởng phòng' };

    it('inserts the position when the department exists and the code is free', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue({
        id: departmentId,
      });
      mockDb.query.positions.findFirst.mockResolvedValue(undefined);

      await service.createPosition(newPosition);

      expect(insertedValues).toHaveBeenCalledWith({
        ...newPosition,
        description: undefined,
      });
    });

    it('answers 404 E014 when the department does not exist', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue(undefined);

      await expect(service.createPosition(newPosition)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E014 },
      });
      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it('rejects a taken code with 409 E268', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue({
        id: departmentId,
      });
      mockDb.query.positions.findFirst.mockResolvedValue(storedPosition);

      await expect(service.createPosition(newPosition)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E268 },
      });
      expect(mockDb.insert).not.toHaveBeenCalled();
    });
  });

  describe('updatePosition', () => {
    it('answers 404 E015 when the position does not exist', async () => {
      mockDb.query.positions.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updatePosition(positionId, { name: 'Mới' }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E015 },
      });
    });

    it('writes only the fields that were sent', async () => {
      mockDb.query.positions.findFirst.mockResolvedValue(storedPosition);

      await service.updatePosition(positionId, { name: 'Tên mới' });

      expect(updatedValues).toHaveBeenCalledWith({ name: 'Tên mới' });
    });

    it('checks the target department only when it is sent', async () => {
      mockDb.query.positions.findFirst.mockResolvedValue(storedPosition);
      mockDb.query.departments.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updatePosition(positionId, {
          departmentId: 'other-department',
        }),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E014 } });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    describe('when the department changes', () => {
      const otherDepartmentId = 'other-department-id';

      beforeEach(() => {
        mockDb.query.positions.findFirst.mockResolvedValue(storedPosition);
        mockDb.query.departments.findFirst.mockResolvedValue({
          id: otherDepartmentId,
        });
      });

      it('refuses with 409 E337 while an employee holds the position', async () => {
        mockDb.query.users.findFirst.mockResolvedValue({ id: 'user-id' });

        await expect(
          service.updatePosition(positionId, {
            departmentId: otherDepartmentId,
          }),
        ).rejects.toMatchObject({
          status: HttpStatus.CONFLICT,
          response: { errorCode: ErrorCode.E337 },
        });
        expect(mockDb.update).not.toHaveBeenCalled();
      });

      it('moves the position when no employee holds it', async () => {
        mockDb.query.users.findFirst.mockResolvedValue(undefined);

        await service.updatePosition(positionId, {
          departmentId: otherDepartmentId,
        });

        expect(updatedValues).toHaveBeenCalledWith({
          departmentId: otherDepartmentId,
        });
      });

      it('does not look at employees when the department stays the same', async () => {
        await service.updatePosition(positionId, {
          departmentId,
          name: 'Tên mới',
        });

        expect(mockDb.query.users.findFirst).not.toHaveBeenCalled();
        expect(mockDb.update).toHaveBeenCalledTimes(1);
      });
    });

    it('lets a position keep its own code', async () => {
      mockDb.query.positions.findFirst
        .mockResolvedValueOnce(storedPosition)
        .mockResolvedValueOnce(undefined);

      await service.updatePosition(positionId, { code: 'TP' });

      expect(mockDb.update).toHaveBeenCalledTimes(1);
    });

    it('rejects a code another position uses with 409 E268', async () => {
      mockDb.query.positions.findFirst
        .mockResolvedValueOnce(storedPosition)
        .mockResolvedValueOnce({ ...storedPosition, id: 'other-position' });

      await expect(
        service.updatePosition(positionId, { code: 'TAKEN' }),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E268 } });
    });
  });

  describe('deletePosition', () => {
    it('answers 404 E015 when the position does not exist', async () => {
      mockDb.query.positions.findFirst.mockResolvedValue(undefined);

      await expect(service.deletePosition(positionId)).rejects.toMatchObject({
        response: { errorCode: ErrorCode.E015 },
      });
    });

    it('refuses a position an employee holds with 409 E269', async () => {
      mockDb.query.positions.findFirst.mockResolvedValue(storedPosition);
      mockDb.query.users.findFirst.mockResolvedValue({ id: 'user-id' });

      await expect(service.deletePosition(positionId)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E269 },
      });
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it('deletes an unused position', async () => {
      mockDb.query.positions.findFirst.mockResolvedValue(storedPosition);
      mockDb.query.users.findFirst.mockResolvedValue(undefined);

      await service.deletePosition(positionId);

      expect(mockDb.delete).toHaveBeenCalledTimes(1);
    });
  });
});
