import {
  type ExecutionContext,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { vi, type MockInstance } from 'vitest';

import { AllConfigType } from '../../../config/config.type.js';
import * as secureCompareModule from '../../../common/utils/secure-compare.js';
import { MCP_API_KEY_HEADER } from '../mcp.constant.js';
import { McpApiKeyGuard } from './mcp-api-key.guard.js';

const configuredKey = 'a-secret-api-key-with-32-chars-min!';

describe('McpApiKeyGuard', () => {
  let configuredApiKey: string | undefined;
  let guard: McpApiKeyGuard;
  let warnSpy: MockInstance;

  const configService = {
    get: vi.fn((path: string) =>
      path === 'mcp.apiKey' ? configuredApiKey : undefined,
    ),
  } as unknown as ConfigService<AllConfigType>;

  function contextWithHeaders(headers: Record<string, string>) {
    const request = {
      ip: '10.0.0.7',
      header: (name: string) => headers[name.toLowerCase()],
    };

    return {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
  }

  beforeEach(() => {
    configuredApiKey = configuredKey;
    guard = new McpApiKeyGuard(configService);
    warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => vi.restoreAllMocks());

  it('reads the key from the lower-case api-key header', () => {
    expect(MCP_API_KEY_HEADER).toBe('api-key');
  });

  it('lets a request with the configured key through', () => {
    const context = contextWithHeaders({ 'api-key': configuredKey });

    expect(guard.canActivate(context)).toBe(true);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['no header', {}],
    ['an empty header', { 'api-key': '' }],
    ['a wrong key', { 'api-key': 'not-the-configured-key-at-all-123456' }],
    ['a key that is a prefix of the real one', { 'api-key': 'a-secret' }],
    [
      'the real key with an extra character',
      { 'api-key': `${configuredKey}x` },
    ],
    ['the key in the wrong case', { 'api-key': configuredKey.toUpperCase() }],
    ['the key under another header name', { authorization: configuredKey }],
  ])('rejects %s with 401', (_label, headers) => {
    expect(() => guard.canActivate(contextWithHeaders(headers))).toThrow(
      UnauthorizedException,
    );
  });

  it.each([
    ['unset', undefined],
    ['empty', ''],
  ])('rejects every request with 401 when the key is %s', (_label, key) => {
    configuredApiKey = key;
    // Kể cả header rỗng cũng không được khớp với key rỗng
    const context = contextWithHeaders({ 'api-key': key ?? '' });

    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('mcp_disabled'),
    );
  });

  it('compares through secureCompare with the provided key first, not with ===', () => {
    const compareSpy = vi.spyOn(secureCompareModule, 'secureCompare');

    guard.canActivate(contextWithHeaders({ 'api-key': configuredKey }));

    expect(compareSpy).toHaveBeenCalledWith(configuredKey, configuredKey);
  });

  it('does not call secureCompare when the header is missing', () => {
    const compareSpy = vi.spyOn(secureCompareModule, 'secureCompare');

    expect(() => guard.canActivate(contextWithHeaders({}))).toThrow(
      UnauthorizedException,
    );
    expect(compareSpy).not.toHaveBeenCalled();
  });

  it('logs the client ip on a rejected key but never the key itself', () => {
    const wrongKey = 'wrong-key-that-must-not-reach-the-log';

    expect(() =>
      guard.canActivate(contextWithHeaders({ 'api-key': wrongKey })),
    ).toThrow(UnauthorizedException);

    const loggedMessages = warnSpy.mock.calls.map((call: unknown[]) =>
      String(call[0]),
    );
    expect(loggedMessages).toEqual(['mcp_api_key_rejected ip=10.0.0.7']);
    expect(loggedMessages.join()).not.toContain(wrongKey);
    expect(loggedMessages.join()).not.toContain(configuredKey);
  });

  it('answers a rejection with a bare 401 that does not hint which part was wrong', () => {
    let thrown: unknown;
    try {
      guard.canActivate(contextWithHeaders({ 'api-key': 'nope' }));
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(UnauthorizedException);
    expect((thrown as UnauthorizedException).getStatus()).toBe(401);
    expect((thrown as UnauthorizedException).message).toBe('Unauthorized');
  });
});
