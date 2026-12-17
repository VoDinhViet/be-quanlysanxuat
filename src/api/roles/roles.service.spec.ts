import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { PermissionsService } from '../auth/permissions.service.js';
import { RolesService } from './roles.service.js';

const actorCredentialId = 'actor-credential-id';
const roleId = 'role-id';
const storedRole = {
  id: roleId,
  code: 'QC',
  name: 'Kiểm soát chất lượng',
  description: null,
  permissions: ['iqc:read'],
  isSystem: false,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  deletedAt: null,
};

describe('RolesService', () => {
  let service: RolesService;
  let insertedValues: Mock;
  let updatedValues: Mock;
  let mockDb: {
    query: {
      roles: { findFirst: Mock; findMany: Mock };
      credentials: { findFirst: Mock };
    };
    insert: Mock;
    update: Mock;
    select: Mock;
  };
  let permissionsService: { getPermissionCodes: Mock };

  beforeEach(async () => {
    insertedValues = vi.fn().mockResolvedValue(undefined);
    updatedValues = vi.fn(() => ({
      where: vi.fn(() => ({
        returning: vi.fn().mockResolvedValue([{ id: roleId }]),
      })),
    }));
    mockDb = {
      query: {
        roles: { findFirst: vi.fn(), findMany: vi.fn() },
        credentials: { findFirst: vi.fn() },
      },
      insert: vi.fn(() => ({ values: insertedValues })),
      update: vi.fn(() => ({ set: updatedValues })),
      // Truy vấn con `NOT EXISTS` của `deleteRole` chỉ được dựng, không chạy riêng.
      select: vi.fn(() => ({ from: () => ({ where: () => ({}) }) })),
    };
    permissionsService = { getPermissionCodes: vi.fn() };

    const moduleRef = await Test.createTestingModule({
      providers: [
        RolesService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PermissionsService, useValue: permissionsService },
      ],
    }).compile();
    service = moduleRef.get(RolesService);
  });

  describe('createRole', () => {
    const newRole = { code: 'NEW', name: 'Mới', permissions: ['iqc:read'] };

    it('inserts the role when the code is free and every permission is known', async () => {
      mockDb.query.roles.findFirst.mockResolvedValue(undefined);

      await service.createRole(newRole as never, actorCredentialId);

      expect(insertedValues).toHaveBeenCalledWith(newRole);
      expect(permissionsService.getPermissionCodes).not.toHaveBeenCalled();
    });

    it('rejects a taken code with 409 E028 and inserts nothing', async () => {
      mockDb.query.roles.findFirst.mockResolvedValue({ id: 'other-role' });

      await expect(
        service.createRole(newRole as never, actorCredentialId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E028 },
      });
      expect(insertedValues).not.toHaveBeenCalled();
    });

    it('rejects an unknown permission code with 400 E031', async () => {
      mockDb.query.roles.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createRole(
          { ...newRole, permissions: ['no-such:permission'] } as never,
          actorCredentialId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E031 },
      });
      expect(insertedValues).not.toHaveBeenCalled();
    });

    it('refuses system:manage to an actor who does not hold it with 403 E034', async () => {
      mockDb.query.roles.findFirst.mockResolvedValue(undefined);
      permissionsService.getPermissionCodes.mockResolvedValue(['roles:create']);

      await expect(
        service.createRole(
          { ...newRole, permissions: ['system:manage'] } as never,
          actorCredentialId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.E034 },
      });
      expect(permissionsService.getPermissionCodes).toHaveBeenCalledWith(
        actorCredentialId,
      );
      expect(insertedValues).not.toHaveBeenCalled();
    });

    it('lets an actor holding system:manage grant it', async () => {
      mockDb.query.roles.findFirst.mockResolvedValue(undefined);
      permissionsService.getPermissionCodes.mockResolvedValue([
        'system:manage',
      ]);

      await service.createRole(
        { ...newRole, permissions: ['system:manage'] } as never,
        actorCredentialId,
      );

      expect(insertedValues).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateRole', () => {
    it('answers 404 E027 when the role does not exist', async () => {
      mockDb.query.roles.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateRole(roleId, { name: 'X' }, actorCredentialId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E027 },
      });
    });

    it('refuses to edit a system role with 403 E030', async () => {
      mockDb.query.roles.findFirst.mockResolvedValue({
        ...storedRole,
        isSystem: true,
      });

      await expect(
        service.updateRole(roleId, { name: 'X' }, actorCredentialId),
      ).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.E030 },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('rejects a code that another role already uses with 409 E028', async () => {
      mockDb.query.roles.findFirst
        .mockResolvedValueOnce(storedRole)
        .mockResolvedValueOnce({ id: 'other-role' });

      await expect(
        service.updateRole(roleId, { code: 'TAKEN' }, actorCredentialId),
      ).rejects.toMatchObject({
        response: { errorCode: ErrorCode.E028 },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('skips the code lookup when no code is sent', async () => {
      mockDb.query.roles.findFirst.mockResolvedValue(storedRole);

      await service.updateRole(roleId, { name: 'Tên mới' }, actorCredentialId);

      expect(mockDb.query.roles.findFirst).toHaveBeenCalledTimes(1);
      expect(updatedValues).toHaveBeenCalledWith({ name: 'Tên mới' });
    });

    it('refuses to add system:manage for an actor without it with 403 E034', async () => {
      mockDb.query.roles.findFirst.mockResolvedValue(storedRole);
      permissionsService.getPermissionCodes.mockResolvedValue(['roles:update']);

      await expect(
        service.updateRole(
          roleId,
          { permissions: ['system:manage'] } as never,
          actorCredentialId,
        ),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E034 } });
      expect(mockDb.update).not.toHaveBeenCalled();
    });
  });

  describe('deleteRole', () => {
    it('refuses a system role with 403 E030', async () => {
      mockDb.query.roles.findFirst.mockResolvedValue({
        ...storedRole,
        isSystem: true,
      });

      await expect(service.deleteRole(roleId)).rejects.toMatchObject({
        response: { errorCode: ErrorCode.E030 },
      });
    });

    it('refuses a role still assigned to a credential with 409 E029', async () => {
      mockDb.query.roles.findFirst.mockResolvedValue(storedRole);
      mockDb.query.credentials.findFirst.mockResolvedValue({ id: 'cred-id' });

      await expect(service.deleteRole(roleId)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E029 },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('soft deletes an unused role by stamping deletedAt', async () => {
      mockDb.query.roles.findFirst.mockResolvedValue(storedRole);
      mockDb.query.credentials.findFirst.mockResolvedValue(undefined);

      await service.deleteRole(roleId);

      expect(updatedValues).toHaveBeenCalledWith({
        deletedAt: expect.any(Date) as Date,
      });
    });
  });

  describe('getRole', () => {
    it('returns only the fields of the response DTO', async () => {
      mockDb.query.roles.findFirst.mockResolvedValue({
        ...storedRole,
        isProtected: true,
      });

      const role = await service.getRole(roleId);

      expect(role).toEqual({
        id: roleId,
        code: 'QC',
        name: 'Kiểm soát chất lượng',
        description: null,
        permissions: ['iqc:read'],
        isSystem: false,
        createdAt: storedRole.createdAt,
        updatedAt: storedRole.updatedAt,
      });
    });
  });

  describe('getPermissionCatalogue', () => {
    it('lists the permission groups', () => {
      const groups = service.getPermissionCatalogue();

      expect(groups.length).toBeGreaterThan(0);
      expect(JSON.stringify(groups)).toContain('roles:read');
    });
  });
});
