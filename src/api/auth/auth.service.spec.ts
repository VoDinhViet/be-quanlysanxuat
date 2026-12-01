import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { HttpStatus, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { hashSync } from 'bcryptjs';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import { UserStatus } from '../../database/schemas';
import { AuthService } from './auth.service';
import type { JwtPayloadType } from './types/jwt-payload.type';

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
  let jwtService: JwtService;
  let storedValues: Map<string, unknown>;
  let mockDb: {
    query: {
      credentials: { findFirst: jest.Mock };
      users: { findFirst: jest.Mock };
    };
  };

  const givenEnabledCredential = (userStatus = UserStatus.WORKING) => {
    mockDb.query.credentials.findFirst.mockResolvedValueOnce(credential);
    mockDb.query.users.findFirst.mockResolvedValue({ status: userStatus });
  };

  beforeEach(async () => {
    storedValues = new Map();
    mockDb = {
      query: {
        credentials: { findFirst: jest.fn() },
        users: { findFirst: jest.fn() },
      },
    };
    const configValues: Record<string, string> = {
      'auth.refreshSecret': 'refresh-secret',
      'auth.refreshTokenExpiresIn': '7d',
      'auth.jwtTokenExpiresIn': '15m',
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        JwtModule.register({
          secret: 'access-secret',
          signOptions: { expiresIn: '15m' },
        }),
      ],
      providers: [
        AuthService,
        { provide: DRIZZLE, useValue: mockDb },
        {
          provide: CACHE_MANAGER,
          useValue: {
            get: jest.fn((key: string) =>
              Promise.resolve(storedValues.get(key)),
            ),
            set: jest.fn((key: string, value: unknown) => {
              storedValues.set(key, value);
              return Promise.resolve();
            }),
            del: jest.fn((key: string) => {
              storedValues.delete(key);
              return Promise.resolve();
            }),
          },
        },
        {
          provide: ConfigService,
          useValue: { getOrThrow: (key: string) => configValues[key] },
        },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
    jwtService = moduleRef.get(JwtService);
  });

  describe('login', () => {
    it('returns a token pair and remembers the session', async () => {
      givenEnabledCredential();

      const tokens = await service.login({
        identifier: 'tpkd01',
        password: '123456',
      });

      expect(tokens).toMatchObject({ userId: 'user-id', tokenType: 'Bearer' });
      const payload = await jwtService.verifyAsync<JwtPayloadType>(
        tokens.accessToken,
      );
      expect(payload).toMatchObject({
        sub: 'credential-id',
        userId: 'user-id',
        username: 'tpkd01',
      });
      expect(
        storedValues.get(`session_hash:${payload.sessionId}`),
      ).toMatchObject({ credentialId: 'credential-id' });
    });

    it('rejects an unknown identifier with 401 E004', async () => {
      mockDb.query.credentials.findFirst.mockResolvedValue(undefined);

      await expect(
        service.login({ identifier: 'nobody', password: '123456' }),
      ).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.E004 },
      });
    });

    it('rejects a wrong password with the same 401 E004', async () => {
      mockDb.query.credentials.findFirst.mockResolvedValue(credential);

      await expect(
        service.login({ identifier: 'tpkd01', password: 'wrong-password' }),
      ).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        response: { errorCode: ErrorCode.E004 },
      });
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
    });

    it('rejects a resigned user with 403 E018', async () => {
      givenEnabledCredential(UserStatus.RESIGNED);

      await expect(
        service.login({ identifier: 'tpkd01', password: '123456' }),
      ).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
        response: { errorCode: ErrorCode.E018 },
      });
    });
  });

  describe('refresh', () => {
    const login = async () => {
      givenEnabledCredential();
      return service.login({ identifier: 'tpkd01', password: '123456' });
    };

    it('rotates the refresh token and keeps the session id', async () => {
      const first = await login();
      const firstSession = await jwtService.verifyAsync<JwtPayloadType>(
        first.accessToken,
      );
      mockDb.query.credentials.findFirst.mockResolvedValueOnce(credential);

      const second = await service.refresh({
        refreshToken: first.refreshToken,
      });

      const secondSession = await jwtService.verifyAsync<JwtPayloadType>(
        second.accessToken,
      );
      expect(secondSession.sessionId).toBe(firstSession.sessionId);
      expect(second.refreshToken).not.toBe(first.refreshToken);
    });

    it('refuses the old refresh token once it has been rotated', async () => {
      const first = await login();
      mockDb.query.credentials.findFirst.mockResolvedValueOnce(credential);
      await service.refresh({ refreshToken: first.refreshToken });

      await expect(
        service.refresh({ refreshToken: first.refreshToken }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('refuses a token that is not a refresh token', async () => {
      await expect(
        service.refresh({ refreshToken: 'garbage' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe('logout and verifyAccessToken', () => {
    it('blacklists the session so the access token stops working', async () => {
      givenEnabledCredential();
      const tokens = await service.login({
        identifier: 'tpkd01',
        password: '123456',
      });
      const payload = await service.verifyAccessToken(tokens.accessToken);

      await service.logout(payload);

      await expect(
        service.verifyAccessToken(tokens.accessToken),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(storedValues.has(`session_hash:${payload.sessionId}`)).toBe(false);
    });

    it('rejects a token signed with another secret', async () => {
      const forged = await new JwtService({ secret: 'other' }).signAsync({
        sub: 'credential-id',
        sessionId: 'session-id',
      });

      await expect(service.verifyAccessToken(forged)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('rejects a token issued before the credential was disabled', async () => {
      const accessToken = await jwtService.signAsync({
        sub: 'credential-id',
        sessionId: 'session-id',
      });
      storedValues.set('credential_disabled:credential-id', Date.now() + 1000);

      await expect(
        service.verifyAccessToken(accessToken),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('revokes the tokens already issued to a credential', async () => {
      const accessToken = await jwtService.signAsync({
        sub: 'credential-id',
        sessionId: 'session-id',
        iat: Math.floor(Date.now() / 1000) - 10,
      });
      await expect(
        service.verifyAccessToken(accessToken),
      ).resolves.toMatchObject({ sub: 'credential-id' });

      await service.revokeCredentialSessions('credential-id');

      await expect(
        service.verifyAccessToken(accessToken),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('accepts a token issued after the credential was disabled and enabled again', async () => {
      storedValues.set(
        'credential_disabled:credential-id',
        Date.now() - 60_000,
      );
      const accessToken = await jwtService.signAsync({
        sub: 'credential-id',
        sessionId: 'session-id',
      });

      await expect(
        service.verifyAccessToken(accessToken),
      ).resolves.toMatchObject({ sub: 'credential-id' });
    });
  });
});
