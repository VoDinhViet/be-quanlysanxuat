import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { compareSync } from 'bcryptjs';
import { vi, type Mock } from 'vitest';

import { generateDocumentCode } from '../../common/utils/document-sequence.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import { UserStatus } from '../../database/schemas/index.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { AuthService } from '../auth/auth.service.js';
import { PermissionsService } from '../auth/permissions.service.js';
import { FilesService } from '../files/files.service.js';
import { UsersService } from './users.service.js';

vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));

const actorCredentialId = 'actor-credential-id';
const actorUserId = 'actor-user-id';
const departmentId = 'department-id';
const positionId = 'position-id';
const userId = 'user-id';

describe('UsersService', () => {
  let service: UsersService;
  let permissionsService: { getPermissionCodes: Mock };
  let filesService: { linkFiles: Mock };
  let authService: { revokeCredentialSessions: Mock };
  let transactionInsertValues: Mock;
  let transactionUpdateSet: Mock;
  let mockDb: {
    query: Record<
      'departments' | 'positions' | 'users' | 'roles' | 'credentials',
      { findFirst: Mock; findMany?: Mock }
    >;
    select: Mock;
    update: Mock;
    transaction: Mock;
  };

  const givenValidDepartmentAndPosition = () => {
    mockDb.query.departments.findFirst.mockResolvedValue({ id: departmentId });
    mockDb.query.positions.findFirst.mockResolvedValue({
      id: positionId,
      departmentId,
    });
  };
  const newUser = {
    fullName: 'Nguyễn Văn A',
    gender: 'MALE',
    departmentId,
    positionId,
    hireDate: new Date('2026-01-01'),
  };
  const newCredential = {
    username: 'nva',
    email: 'nva@example.com',
    password: '123456',
  };

  beforeEach(async () => {
    (generateDocumentCode as Mock).mockResolvedValue('NV0001');
    transactionInsertValues = chainableMock([{ id: 'new-user-id' }]);
    transactionUpdateSet = vi.fn(() => ({ where: vi.fn() }));
    const transaction = {
      insert: vi.fn(() => ({ values: transactionInsertValues })),
      update: vi.fn(() => ({ set: transactionUpdateSet })),
    };
    mockDb = {
      query: {
        departments: { findFirst: vi.fn() },
        positions: { findFirst: vi.fn() },
        users: { findFirst: vi.fn(), findMany: vi.fn() },
        roles: { findFirst: vi.fn() },
        credentials: { findFirst: vi.fn() },
      },
      select: chainableMock([]),
      update: vi.fn(() => ({ set: transactionUpdateSet })),
      transaction: vi.fn((callback: (tx: unknown) => unknown) =>
        callback(transaction),
      ),
    };
    permissionsService = { getPermissionCodes: vi.fn() };
    filesService = { linkFiles: vi.fn() };
    authService = { revokeCredentialSessions: vi.fn() };

    const moduleRef = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: AuthService, useValue: authService },
        { provide: PermissionsService, useValue: permissionsService },
        { provide: FilesService, useValue: filesService },
      ],
    }).compile();
    service = moduleRef.get(UsersService);
  });

  describe('createUser', () => {
    it('creates a working user with a generated code and the creator recorded', async () => {
      givenValidDepartmentAndPosition();

      await service.createUser(
        newUser as never,
        actorCredentialId,
        actorUserId,
      );

      expect(transactionInsertValues).toHaveBeenCalledTimes(1);
      expect(transactionInsertValues).toHaveBeenCalledWith(
        expect.objectContaining({
          fullName: 'Nguyễn Văn A',
          code: 'NV0001',
          status: 'WORKING',
          createdBy: actorUserId,
        }),
      );
    });

    it('creates the login credential in the same transaction with a hashed password', async () => {
      givenValidDepartmentAndPosition();

      await service.createUser(
        { ...newUser, credential: newCredential } as never,
        actorCredentialId,
        actorUserId,
      );

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      expect(transactionInsertValues).toHaveBeenCalledTimes(2);
      const credentialValues = (
        transactionInsertValues.mock.calls[1] as unknown[]
      )[0] as {
        userId: string;
        password: string;
        credentialEnabled: boolean;
      };
      expect(credentialValues.userId).toBe('new-user-id');
      expect(credentialValues.credentialEnabled).toBe(true);
      expect(credentialValues.password).not.toBe('123456');
      expect(compareSync('123456', credentialValues.password)).toBe(true);
    });

    it('links the avatar file', async () => {
      givenValidDepartmentAndPosition();

      await service.createUser(
        { ...newUser, avatarFileId: 'file-id' } as never,
        actorCredentialId,
        actorUserId,
      );

      expect(filesService.linkFiles).toHaveBeenCalledWith(['file-id']);
    });

    it('answers 404 E014 for an unknown department and writes nothing', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue(undefined);
      mockDb.query.positions.findFirst.mockResolvedValue({
        id: positionId,
        departmentId,
      });

      await expect(
        service.createUser(newUser as never, actorCredentialId, actorUserId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E014 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('answers 404 E015 for an unknown position', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue({
        id: departmentId,
      });
      mockDb.query.positions.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createUser(newUser as never, actorCredentialId, actorUserId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E015 } });
    });

    it('rejects a position that belongs to another department with 400 E064', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue({
        id: departmentId,
      });
      mockDb.query.positions.findFirst.mockResolvedValue({
        id: positionId,
        departmentId: 'other-department',
      });

      await expect(
        service.createUser(newUser as never, actorCredentialId, actorUserId),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E064 },
      });
    });

    it('rejects a taken id number with 409 E013', async () => {
      givenValidDepartmentAndPosition();
      mockDb.query.users.findFirst.mockResolvedValue({ id: 'other-user' });

      await expect(
        service.createUser(
          { ...newUser, idNumber: '012345678901' } as never,
          actorCredentialId,
          actorUserId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E013 },
      });
    });

    it('reports a taken username (E001) before a taken email (E003)', async () => {
      givenValidDepartmentAndPosition();
      mockDb.select = chainableMock([{ id: 'taken' }]);

      await expect(
        service.createUser(
          { ...newUser, credential: newCredential } as never,
          actorCredentialId,
          actorUserId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E001 },
      });
    });

    it('rejects a taken email with 409 E003 when the username is free', async () => {
      givenValidDepartmentAndPosition();
      mockDb.select
        .mockReturnValueOnce(chainable([]))
        .mockReturnValueOnce(chainable([{ id: 'taken' }]));

      await expect(
        service.createUser(
          { ...newUser, credential: newCredential } as never,
          actorCredentialId,
          actorUserId,
        ),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E003 } });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    describe('assigning a role', () => {
      const withRole = {
        ...newUser,
        credential: { ...newCredential, roleId: 'role-id' },
      } as never;

      it('refuses an actor who may not manage roles with 403 E033', async () => {
        givenValidDepartmentAndPosition();
        permissionsService.getPermissionCodes.mockResolvedValue([
          'users:create',
        ]);

        await expect(
          service.createUser(withRole, actorCredentialId, actorUserId),
        ).rejects.toMatchObject({
          status: HttpStatus.FORBIDDEN,
          response: { errorCode: ErrorCode.E033 },
        });
      });

      it('answers 404 E027 for an unknown role', async () => {
        givenValidDepartmentAndPosition();
        permissionsService.getPermissionCodes.mockResolvedValue([
          'roles:update',
        ]);
        mockDb.query.roles.findFirst.mockResolvedValue(undefined);

        await expect(
          service.createUser(withRole, actorCredentialId, actorUserId),
        ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E027 } });
      });

      it('refuses a system:manage role to an actor without it with 403 E034', async () => {
        givenValidDepartmentAndPosition();
        permissionsService.getPermissionCodes.mockResolvedValue([
          'roles:update',
        ]);
        mockDb.query.roles.findFirst.mockResolvedValue({
          id: 'role-id',
          permissions: ['system:manage'],
        });

        await expect(
          service.createUser(withRole, actorCredentialId, actorUserId),
        ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E034 } });
      });

      it('lets an actor with roles:update assign an ordinary role', async () => {
        givenValidDepartmentAndPosition();
        permissionsService.getPermissionCodes.mockResolvedValue([
          'roles:update',
        ]);
        mockDb.query.roles.findFirst.mockResolvedValue({
          id: 'role-id',
          permissions: ['iqc:read'],
        });

        await service.createUser(withRole, actorCredentialId, actorUserId);

        expect(
          (transactionInsertValues.mock.calls[1] as unknown[])[0],
        ).toMatchObject({
          roleId: 'role-id',
        });
      });
    });
  });

  describe('updateUser', () => {
    const existingUser = { id: userId, departmentId, positionId };

    it('answers 404 E012 for an unknown user', async () => {
      mockDb.query.users.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateUser(userId, { note: 'x' }, actorCredentialId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E012 },
      });
    });

    it('updates the profile without touching credentials when none is sent', async () => {
      mockDb.query.users.findFirst.mockResolvedValue(existingUser);

      await service.updateUser(userId, { note: 'Ghi chú' }, actorCredentialId);

      expect(transactionUpdateSet).toHaveBeenCalledWith({ note: 'Ghi chú' });
      expect(mockDb.query.credentials.findFirst).not.toHaveBeenCalled();
    });

    it('rejects a department change that leaves the old position behind with 400 E064', async () => {
      mockDb.query.users.findFirst.mockResolvedValue(existingUser);
      mockDb.query.departments.findFirst.mockResolvedValue({
        id: 'new-department',
      });
      mockDb.query.positions.findFirst.mockResolvedValue({
        id: positionId,
        departmentId,
      });

      await expect(
        service.updateUser(
          userId,
          { departmentId: 'new-department' },
          actorCredentialId,
        ),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E064 } });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('accepts a department and position changed together', async () => {
      mockDb.query.users.findFirst.mockResolvedValue(existingUser);
      mockDb.query.departments.findFirst.mockResolvedValue({
        id: 'new-department',
      });
      mockDb.query.positions.findFirst.mockResolvedValue({
        id: 'new-position',
        departmentId: 'new-department',
      });

      await service.updateUser(
        userId,
        { departmentId: 'new-department', positionId: 'new-position' },
        actorCredentialId,
      );

      expect(transactionUpdateSet).toHaveBeenCalledWith({
        departmentId: 'new-department',
        positionId: 'new-position',
      });
    });

    it('rejects an id number another user holds with 409 E013', async () => {
      mockDb.query.users.findFirst
        .mockResolvedValueOnce(existingUser)
        .mockResolvedValueOnce({ id: 'other-user' });

      await expect(
        service.updateUser(
          userId,
          { idNumber: '012345678901' },
          actorCredentialId,
        ),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E013 } });
    });

    it('requires a password to create a first credential with 400 E207', async () => {
      mockDb.query.users.findFirst.mockResolvedValue(existingUser);
      mockDb.query.credentials.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateUser(
          userId,
          { credential: { username: 'nva', email: 'nva@example.com' } },
          actorCredentialId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E207 },
      });
    });

    it('keeps the stored password when an existing credential is saved without one', async () => {
      mockDb.query.users.findFirst.mockResolvedValue(existingUser);
      mockDb.query.credentials.findFirst.mockResolvedValue({ id: 'cred-id' });

      await service.updateUser(
        userId,
        { credential: { username: 'nva', email: 'nva@example.com' } },
        actorCredentialId,
      );

      expect(transactionUpdateSet).toHaveBeenCalledTimes(1);
      expect(
        (transactionUpdateSet.mock.calls[0] as unknown[])[0],
      ).not.toHaveProperty('password');
    });

    it('stores a new password hashed', async () => {
      mockDb.query.users.findFirst.mockResolvedValue(existingUser);
      mockDb.query.credentials.findFirst.mockResolvedValue({ id: 'cred-id' });

      await service.updateUser(
        userId,
        {
          credential: {
            username: 'nva',
            email: 'nva@example.com',
            password: 'new-secret',
          },
        },
        actorCredentialId,
      );

      const { password } = (
        transactionUpdateSet.mock.calls[0] as unknown[]
      )[0] as {
        password: string;
      };
      expect(compareSync('new-secret', password)).toBe(true);
    });

    it('revokes the live sessions of a credential that gets disabled', async () => {
      mockDb.query.users.findFirst.mockResolvedValue(existingUser);
      mockDb.query.credentials.findFirst.mockResolvedValue({ id: 'cred-id' });

      await service.updateUser(
        userId,
        {
          credential: {
            username: 'nva',
            email: 'nva@example.com',
            credentialEnabled: false,
          },
        },
        actorCredentialId,
      );

      expect(authService.revokeCredentialSessions).toHaveBeenCalledWith(
        'cred-id',
      );
    });

    it('keeps the live sessions while the credential stays enabled', async () => {
      mockDb.query.users.findFirst.mockResolvedValue(existingUser);
      mockDb.query.credentials.findFirst.mockResolvedValue({ id: 'cred-id' });

      await service.updateUser(
        userId,
        {
          credential: {
            username: 'nva',
            email: 'nva@example.com',
            credentialEnabled: true,
          },
        },
        actorCredentialId,
      );

      expect(authService.revokeCredentialSessions).not.toHaveBeenCalled();
    });

    it('revokes the live sessions when the user is marked as resigned', async () => {
      mockDb.query.users.findFirst.mockResolvedValue(existingUser);
      mockDb.query.credentials.findFirst.mockResolvedValue({ id: 'cred-id' });

      await service.updateUser(
        userId,
        { status: UserStatus.RESIGNED },
        actorCredentialId,
      );

      expect(authService.revokeCredentialSessions).toHaveBeenCalledWith(
        'cred-id',
      );
    });

    it('does not look for a credential when the status stays working and no credential is sent', async () => {
      mockDb.query.users.findFirst.mockResolvedValue(existingUser);

      await service.updateUser(
        userId,
        { status: UserStatus.WORKING },
        actorCredentialId,
      );

      expect(mockDb.query.credentials.findFirst).not.toHaveBeenCalled();
      expect(authService.revokeCredentialSessions).not.toHaveBeenCalled();
    });
  });

  describe('assignRole', () => {
    it('answers 404 E012 for an unknown user', async () => {
      mockDb.query.users.findFirst.mockResolvedValue(undefined);

      await expect(
        service.assignRole(userId, { roleId: 'role-id' }, actorCredentialId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E012 } });
    });

    it('refuses a user without a login credential with 400 E032', async () => {
      mockDb.query.users.findFirst.mockResolvedValue({ id: userId });
      mockDb.query.credentials.findFirst.mockResolvedValue(undefined);

      await expect(
        service.assignRole(userId, { roleId: 'role-id' }, actorCredentialId),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E032 },
      });
    });

    it('refuses an actor without roles:update with 403 E033', async () => {
      mockDb.query.users.findFirst.mockResolvedValue({ id: userId });
      mockDb.query.credentials.findFirst.mockResolvedValue({ id: 'cred-id' });
      permissionsService.getPermissionCodes.mockResolvedValue([]);

      await expect(
        service.assignRole(userId, { roleId: 'role-id' }, actorCredentialId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E033 } });
    });

    it('lets system:manage pass the role-management check', async () => {
      mockDb.query.users.findFirst.mockResolvedValue({ id: userId });
      mockDb.query.credentials.findFirst.mockResolvedValue({ id: 'cred-id' });
      permissionsService.getPermissionCodes.mockResolvedValue([
        'system:manage',
      ]);
      mockDb.query.roles.findFirst.mockResolvedValue({
        id: 'role-id',
        permissions: ['system:manage'],
      });

      await service.assignRole(
        userId,
        { roleId: 'role-id' },
        actorCredentialId,
      );

      expect(transactionUpdateSet).toHaveBeenCalledWith({ roleId: 'role-id' });
    });

    it('refuses a system:manage role to an actor who only has roles:update with 403 E034', async () => {
      mockDb.query.users.findFirst.mockResolvedValue({ id: userId });
      mockDb.query.credentials.findFirst.mockResolvedValue({ id: 'cred-id' });
      permissionsService.getPermissionCodes.mockResolvedValue(['roles:update']);
      mockDb.query.roles.findFirst.mockResolvedValue({
        id: 'role-id',
        permissions: ['system:manage'],
      });

      await expect(
        service.assignRole(userId, { roleId: 'role-id' }, actorCredentialId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E034 } });
      expect(mockDb.update).not.toHaveBeenCalled();
    });
  });

  describe('getCurrentUser and getCurrentPermissions', () => {
    it('answers 404 E002 when the credential has no profile', async () => {
      mockDb.select = chainableMock([]);

      await expect(service.getCurrentUser('cred-id')).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E002 },
      });
    });

    it('wraps the permission codes of the credential', async () => {
      permissionsService.getPermissionCodes.mockResolvedValue(['roles:read']);

      const current = await service.getCurrentPermissions('cred-id');

      expect(current).toEqual({ permissions: ['roles:read'] });
      expect(permissionsService.getPermissionCodes).toHaveBeenCalledWith(
        'cred-id',
      );
    });
  });

  describe('getUserDepartmentId', () => {
    it('returns the department of the user', async () => {
      mockDb.select = chainableMock([{ departmentId }]);

      await expect(
        service.getUserDepartmentId(mockDb as never, userId),
      ).resolves.toBe(departmentId);
    });

    it('answers 404 E012 when the user row is gone', async () => {
      mockDb.select = chainableMock([]);

      await expect(
        service.getUserDepartmentId(mockDb as never, userId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E012 } });
    });
  });

  describe('getUserOptions', () => {
    it('lists at most 100 working users ordered by name', async () => {
      mockDb.query.users.findMany!.mockResolvedValue([
        { id: userId, code: 'NV0001', fullName: 'Nguyễn Văn A', note: 'ẩn' },
      ]);

      const options = await service.getUserOptions({ q: 'nguyen' });

      expect(mockDb.query.users.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 100 }),
      );
      expect(options).toEqual([
        { id: userId, code: 'NV0001', fullName: 'Nguyễn Văn A' },
      ]);
    });
  });
});
