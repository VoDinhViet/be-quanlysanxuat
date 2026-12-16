import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { chainableMock } from '../../test-utils/chainable-mock.js';
import { AppException } from '../../exceptions/app.exception.js';
import { PermissionsService } from '../auth/permissions.service.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OperationAccessService } from './operation-access.service.js';

const payload = {
  sub: 'credential-id',
  userId: 'user-id',
} as JwtPayloadType;

describe('OperationAccessService', () => {
  let service: OperationAccessService;
  let permissionsService: { getPermissionCodes: Mock };
  let mockDb: { select: Mock };

  beforeEach(async () => {
    permissionsService = {
      getPermissionCodes: vi.fn().mockResolvedValue([]),
    };
    mockDb = { select: chainableMock([]) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OperationAccessService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PermissionsService, useValue: permissionsService },
      ],
    }).compile();
    service = moduleRef.get(OperationAccessService);
  });

  describe('getAllowedOperationIds', () => {
    it.each(['system:manage', 'production-execution:read-all'])(
      'returns null (no limit) and reads no assignment for %s',
      async (permission) => {
        permissionsService.getPermissionCodes.mockResolvedValue([permission]);

        await expect(
          service.getAllowedOperationIds(payload),
        ).resolves.toBeNull();
        expect(mockDb.select).not.toHaveBeenCalled();
      },
    );

    it('looks permissions up by the credential id (sub)', async () => {
      await service.getAllowedOperationIds(payload);

      expect(permissionsService.getPermissionCodes).toHaveBeenCalledWith(
        'credential-id',
      );
    });

    it('returns the ids of the active operations assigned to the user', async () => {
      permissionsService.getPermissionCodes.mockResolvedValue([
        'production-execution:read',
      ]);
      mockDb.select = chainableMock([
        { operationId: 'op-1' },
        { operationId: 'op-2' },
      ]);

      await expect(service.getAllowedOperationIds(payload)).resolves.toEqual([
        'op-1',
        'op-2',
      ]);
    });

    it('returns an empty list, not null, for a user with no assignment', async () => {
      await expect(service.getAllowedOperationIds(payload)).resolves.toEqual(
        [],
      );
    });
  });

  describe('assertOperationAllowed', () => {
    it('lets everything through when there is no limit', () => {
      expect(() => service.assertOperationAllowed(null, null)).not.toThrow();
      expect(() => service.assertOperationAllowed(null, 'op-9')).not.toThrow();
    });

    it('accepts an operation inside the allowed list', () => {
      expect(() =>
        service.assertOperationAllowed(['op-1', 'op-2'], 'op-2'),
      ).not.toThrow();
    });

    it.each([
      ['an operation outside the list', ['op-1'], 'op-9'],
      ['no operation at all', ['op-1'], null],
      ['any operation when the list is empty', [], 'op-1'],
    ] as const)('answers 403 E279 for %s', (_case, allowed, operationId) => {
      expect(() =>
        service.assertOperationAllowed([...allowed], operationId),
      ).toThrow(AppException);
      try {
        service.assertOperationAllowed([...allowed], operationId);
      } catch (error) {
        expect(error).toMatchObject({
          status: HttpStatus.FORBIDDEN,
          response: { errorCode: ErrorCode.E279 },
        });
      }
    });
  });

  describe('assertCanAccess', () => {
    it('lets a user with read-all access any operation', async () => {
      permissionsService.getPermissionCodes.mockResolvedValue([
        'production-execution:read-all',
      ]);

      await expect(
        service.assertCanAccess(payload, 'op-1'),
      ).resolves.toBeUndefined();
    });

    it('rejects an operation the user is not assigned to with 403 E279', async () => {
      mockDb.select = chainableMock([{ operationId: 'op-1' }]);

      await expect(
        service.assertCanAccess(payload, 'op-2'),
      ).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.E279 },
      });
    });
  });
});
