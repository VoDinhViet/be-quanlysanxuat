import {
  type RefreshTokenMapOptions,
  TokenService,
} from '@nestjs/authentication';
import { HttpStatus, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { compare as bcryptCompare, hashSync } from 'bcryptjs';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import { authSessions, UserStatus } from '../../database/schemas/index.js';
import { AuthService } from './auth.service.js';

vi.mock('bcryptjs', async () => {
  const actual = await vi.importActual<typeof import('bcryptjs')>('bcryptjs');

  return {
    ...actual,
    compare: vi.fn((password: string, hash: string) =>
      actual.compare(password, hash),
    ),
  };
});

const credential = {
  id: 'credential-id',
  userId: 'user-id',
  username: 'tpkd01',
  email: 'tpkd01@example.com',
  password: hashSync('123456', 4),
  credentialEnabled: true,
};

describe('AuthService', () => {
  let service: AuthService;
  let tokenService: Record<'issue' | 'refresh' | 'revokeAll', Mock>;
  let revokeWhere: Mock;
  let revokeSet: Mock;
  let mockDb: {
    query: {
      credentials: { findFirst: Mock };
      users: { findFirst: Mock };
    };
    update: Mock;
  };

  const givenEnabledCredential = (userStatus = UserStatus.WORKING) => {
    mockDb.query.credentials.findFirst.mockResolvedValueOnce(credential);
    mockDb.query.users.findFirst.mockResolvedValue({ status: userStatus });
  };

  // Giả lập `TokenService.refresh`: thư viện gọi hàm nạp claims trước khi đánh dấu token đã dùng.
  const refreshRunningMapper = (
    _refreshToken: string,
    options: Required<RefreshTokenMapOptions>,
  ) =>
    Promise.resolve(
      options.claims({ sid: 'session-id' }, 'credential-id'),
    ).then(() => ({ accessToken: 'new-access', refreshToken: 'new-refresh' }));

  beforeEach(async () => {
    revokeWhere = vi.fn().mockResolvedValue(undefined);
    revokeSet = vi.fn(() => ({ where: revokeWhere }));
    mockDb = {
      query: {
        credentials: { findFirst: vi.fn() },
        users: { findFirst: vi.fn() },
      },
      update: vi.fn(() => ({ set: revokeSet })),
    };
    tokenService = {
      issue: vi.fn().mockResolvedValue({
        accessToken: 'access',
        refreshToken: 'refresh',
        expiresIn: 900,
      }),
      refresh: vi.fn(refreshRunningMapper),
      revokeAll: vi.fn().mockResolvedValue(undefined),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: TokenService, useValue: tokenService },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
  });

  describe('login', () => {
    it('issues tokens for the credential with a fresh session id in the claims', async () => {
      givenEnabledCredential();

      const tokens = await service.login({
        identifier: 'tpkd01',
        password: '123456',
      });

      expect(tokens).toMatchObject({
        userId: 'user-id',
        accessToken: 'access',
        refreshToken: 'refresh',
        tokenType: 'Bearer',
      });
      expect(tokenService.issue).toHaveBeenCalledWith('credential-id', {
        claims: {
          userId: 'user-id',
          username: 'tpkd01',
          email: 'tpkd01@example.com',
          sid: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown,
        },
      });
    });

    it('rejects an unknown identifier with 401 E004 after still hashing the password', async () => {
      mockDb.query.credentials.findFirst.mockResolvedValue(undefined);
      const compareSpy = vi.mocked(bcryptCompare);
      compareSpy.mockClear();

      await expect(
        service.login({ identifier: 'nobody', password: '123456' }),
      ).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.E004 },
      });
      // Không có tài khoản vẫn phải tốn một lần bcrypt, nếu không thời gian phản hồi lộ ra
      // username nào tồn tại.
      expect(compareSpy).toHaveBeenCalledTimes(1);
      expect(tokenService.issue).not.toHaveBeenCalled();
    });

    it('rejects a wrong password with the same 401 E004', async () => {
      mockDb.query.credentials.findFirst.mockResolvedValue(credential);

      await expect(
        service.login({ identifier: 'tpkd01', password: 'wrong-password' }),
      ).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.E004 },
      });
      expect(tokenService.issue).not.toHaveBeenCalled();
    });

    it('rejects a disabled credential with 403 E018', async () => {
      mockDb.query.credentials.findFirst.mockResolvedValueOnce({
        ...credential,
        credentialEnabled: false,
      });

      await expect(
        service.login({ identifier: 'tpkd01', password: '123456' }),
      ).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.E018 },
      });
      expect(tokenService.issue).not.toHaveBeenCalled();
    });

    it('rejects a resigned user with 403 E018', async () => {
      givenEnabledCredential(UserStatus.RESIGNED);

      await expect(
        service.login({ identifier: 'tpkd01', password: '123456' }),
      ).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.E018 },
      });
      expect(tokenService.issue).not.toHaveBeenCalled();
    });
  });

  describe('refresh', () => {
    it('returns the rotated pair and reloads the identity claims from the database', async () => {
      // Mapper của thư viện chạy trong `refresh`, rồi test gọi lại lần hai để xem claims trả về.
      mockDb.query.credentials.findFirst.mockResolvedValue(credential);
      mockDb.query.users.findFirst.mockResolvedValue({
        status: UserStatus.WORKING,
      });

      const tokens = await service.refresh({ refreshToken: 'old-refresh' });

      expect(tokens).toMatchObject({
        userId: 'user-id',
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
      });
      expect(tokens).not.toHaveProperty('expiresIn');
      const [token, options] = tokenService.refresh.mock.calls[0] as [
        string,
        Required<RefreshTokenMapOptions>,
      ];
      expect(token).toBe('old-refresh');
      await expect(
        options.claims(
          { sid: 'session-id', username: 'old-name' },
          'credential-id',
        ),
      ).resolves.toEqual({
        sid: 'session-id',
        userId: 'user-id',
        username: 'tpkd01',
        email: 'tpkd01@example.com',
      });
    });

    it('refuses with 403 E018 when the credential was disabled since login', async () => {
      mockDb.query.credentials.findFirst.mockResolvedValueOnce({
        ...credential,
        credentialEnabled: false,
      });

      await expect(
        service.refresh({ refreshToken: 'old-refresh' }),
      ).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.E018 },
      });
    });

    it('refuses with 401 when the credential no longer exists', async () => {
      mockDb.query.credentials.findFirst.mockResolvedValue(undefined);

      await expect(
        service.refresh({ refreshToken: 'old-refresh' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe('logout', () => {
    it('revokes the session named by the access token', async () => {
      await service.logout({
        sub: 'credential-id',
        userId: 'user-id',
        username: 'tpkd01',
        email: 'tpkd01@example.com',
        sessionId: 'session-id',
      });

      expect(mockDb.update).toHaveBeenCalledWith(authSessions);
      const [revoked] = revokeSet.mock.calls[0] as [{ revokedAt: unknown }];
      expect(revoked.revokedAt).toBeInstanceOf(Date);
      expect(revokeWhere).toHaveBeenCalledTimes(1);
    });
  });

  describe('revokeCredentialSessions', () => {
    it('revokes every session of the credential through the token service', async () => {
      await service.revokeCredentialSessions('credential-id');

      expect(tokenService.revokeAll).toHaveBeenCalledWith('credential-id');
    });
  });
});
