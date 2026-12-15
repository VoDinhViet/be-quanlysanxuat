import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { vi, type Mock } from 'vitest';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';

describe('AuthController', () => {
  let controller: AuthController;
  let authService: Record<'login' | 'refresh' | 'logout', Mock>;

  beforeEach(async () => {
    authService = {
      login: vi.fn(),
      refresh: vi.fn(),
      logout: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = moduleRef.get(AuthController);
  });

  it('hands login, refresh and logout to the service with their arguments', async () => {
    const credentials = { identifier: 'admin', password: '123456' };
    const payload = { sub: 'credential-id', sessionId: 'session-id' } as never;

    await controller.login(credentials);
    await controller.refresh({ refreshToken: 'refresh-token' });
    await controller.logout(payload);

    expect(authService.login).toHaveBeenCalledWith(credentials);
    expect(authService.refresh).toHaveBeenCalledWith({
      refreshToken: 'refresh-token',
    });
    expect(authService.logout).toHaveBeenCalledWith(payload);
  });

  it.each([
    ['login', true],
    ['refresh', true],
    ['logout', undefined],
  ] as const)('marks %s as public: %s', (handler, isPublic) => {
    expect(
      Reflect.getMetadata(IS_PUBLIC_KEY, AuthController.prototype[handler]),
    ).toBe(isPublic);
  });
});
