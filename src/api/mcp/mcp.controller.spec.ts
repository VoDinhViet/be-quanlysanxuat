import 'reflect-metadata';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { HttpStatus, Logger, RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { ThrottlerGuard } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import type { Request, Response } from 'express';
import { vi, type Mock, type MockInstance } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { AppException } from '../../exceptions/app.exception.js';
import { McpApiKeyGuard } from './guards/mcp-api-key.guard.js';
import { McpController } from './mcp.controller.js';
import { MCP_DOMAINS } from './mcp.constant.js';
import { McpServerFactory } from './mcp-server.factory.js';

// Token `McpServerFactory` kéo theo cả catalog, tức mọi controller và `PdfRendererService` (puppeteer
// chỉ có bản ESM)
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

vi.mock('@modelcontextprotocol/sdk/server/streamableHttp.js', () => ({
  StreamableHTTPServerTransport: vi.fn(),
}));

const SWAGGER_EXCLUDE_CONTROLLER = 'swagger/apiExcludeController';

function responseDouble() {
  const response = {
    headersSent: false,
    closeListeners: [] as Array<() => void>,
    status: vi.fn(),
    json: vi.fn(),
    set: vi.fn(),
    on: vi.fn((event: string, listener: () => void) => {
      if (event === 'close') {
        response.closeListeners.push(listener);
      }
    }),
  };
  response.status.mockReturnValue(response);
  response.set.mockReturnValue(response);

  return response;
}

describe('McpController', () => {
  let controller: McpController;
  let serverFactory: { create: Mock };
  let server: { connect: Mock; close: Mock };
  let transport: { handleRequest: Mock; close: Mock };
  let errorSpy: MockInstance;

  beforeEach(async () => {
    server = {
      connect: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    };
    transport = {
      handleRequest: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    };
    (StreamableHTTPServerTransport as unknown as Mock).mockReset();
    // Hàm thường (không phải arrow) để `new StreamableHTTPServerTransport()` trả về `transport`.
    (StreamableHTTPServerTransport as unknown as Mock).mockImplementation(
      function () {
        return transport;
      },
    );
    serverFactory = { create: vi.fn().mockReturnValue(server) };
    const moduleRef = await Test.createTestingModule({
      controllers: [McpController],
      providers: [{ provide: McpServerFactory, useValue: serverFactory }],
    })
      .overrideGuard(McpApiKeyGuard)
      .useValue({})
      .overrideGuard(ThrottlerGuard)
      .useValue({})
      .compile();
    controller = moduleRef.get(McpController);
    errorSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => vi.restoreAllMocks());

  describe('authentication metadata', () => {
    it('is @Public (skips the global JWT) and is protected only by the API key guard then the throttler', () => {
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, McpController)).toBe(true);
      expect(Reflect.getMetadata(GUARDS_METADATA, McpController)).toEqual([
        McpApiKeyGuard,
        ThrottlerGuard,
      ]);
    });

    it('keeps the route guards at class level, none on a single handler', () => {
      for (const handler of [
        'handleRequest',
        'rejectGet',
        'rejectDelete',
      ] as const) {
        expect(
          Reflect.getMetadata(
            GUARDS_METADATA,
            McpController.prototype[handler],
          ),
        ).toBeUndefined();
      }
    });

    it.each([
      ['handleRequest', RequestMethod.POST],
      ['rejectGet', RequestMethod.GET],
      ['rejectDelete', RequestMethod.DELETE],
    ] as const)('maps %s to the HTTP method %s on /mcp', (handler, method) => {
      expect(Reflect.getMetadata(PATH_METADATA, McpController)).toBe('mcp');
      expect(
        Reflect.getMetadata(METHOD_METADATA, McpController.prototype[handler]),
      ).toBe(method);
    });

    it.each(['handleRequest', 'rejectGet', 'rejectDelete'] as const)(
      'declares no @Permissions on %s (per-user permissions are not implemented)',
      (handler) => {
        expect(
          Reflect.getMetadata(
            PERMISSIONS_KEY,
            McpController.prototype[handler],
          ),
        ).toBeUndefined();
        expect(
          Reflect.getMetadata(PERMISSIONS_KEY, McpController),
        ).toBeUndefined();
      },
    );

    it('is hidden from Swagger', () => {
      expect(
        Reflect.getMetadata(SWAGGER_EXCLUDE_CONTROLLER, McpController),
      ).toEqual([true]);
    });
  });

  describe('POST /mcp', () => {
    const postRequest = (body: unknown) => ({ body }) as unknown as Request;

    it('rejects a JSON-RPC batch with 400 before building any server', async () => {
      const response = responseDouble();

      await controller.handleRequest(
        postRequest([{ jsonrpc: '2.0', method: 'tools/list', id: 1 }]),
        response as unknown as Response,
      );

      expect(response.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
      expect(response.json).toHaveBeenCalledWith({
        jsonrpc: '2.0',
        error: { code: -32600, message: 'Batch requests are not supported' },
        id: null,
      });
      expect(serverFactory.create).not.toHaveBeenCalled();
      expect(StreamableHTTPServerTransport).not.toHaveBeenCalled();
    });

    it('serves a single request with a stateless JSON transport, passing the already parsed body', async () => {
      const response = responseDouble();
      const request = postRequest({
        jsonrpc: '2.0',
        method: 'tools/list',
        id: 1,
      });

      await controller.handleRequest(request, response as unknown as Response);

      expect(StreamableHTTPServerTransport).toHaveBeenCalledWith({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      expect(server.connect).toHaveBeenCalledWith(transport);
      expect(transport.handleRequest).toHaveBeenCalledWith(
        request,
        response,
        request.body,
      );
      expect(server.connect.mock.invocationCallOrder[0]).toBeLessThan(
        transport.handleRequest.mock.invocationCallOrder[0],
      );
    });

    it('builds one server per request', async () => {
      await controller.handleRequest(
        postRequest({}),
        responseDouble() as unknown as Response,
      );
      await controller.handleRequest(
        postRequest({}),
        responseDouble() as unknown as Response,
      );

      expect(serverFactory.create).toHaveBeenCalledTimes(2);
    });

    it('closes the transport and the server when the response closes, not before', async () => {
      const response = responseDouble();

      await controller.handleRequest(
        postRequest({}),
        response as unknown as Response,
      );
      expect(transport.close).not.toHaveBeenCalled();
      expect(server.close).not.toHaveBeenCalled();

      response.closeListeners.forEach((listener) => listener());

      expect(transport.close).toHaveBeenCalledTimes(1);
      expect(server.close).toHaveBeenCalledTimes(1);
    });

    it('answers 500 JSON-RPC internal error when the transport fails before any header is sent', async () => {
      const response = responseDouble();
      transport.handleRequest.mockRejectedValue(
        new Error('socket gone: secret-detail'),
      );

      await controller.handleRequest(
        postRequest({}),
        response as unknown as Response,
      );

      expect(response.status).toHaveBeenCalledWith(
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
      expect(response.json).toHaveBeenCalledWith({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal error' },
        id: null,
      });
      expect(JSON.stringify(response.json.mock.calls)).not.toContain(
        'secret-detail',
      );
      expect(errorSpy).toHaveBeenCalledWith(
        'mcp_request_failed',
        expect.stringContaining('socket gone'),
      );
    });

    it('answers 500 when connecting the server fails', async () => {
      const response = responseDouble();
      server.connect.mockRejectedValue(new Error('connect failed'));

      await controller.handleRequest(
        postRequest({}),
        response as unknown as Response,
      );

      expect(response.status).toHaveBeenCalledWith(
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
      expect(transport.handleRequest).not.toHaveBeenCalled();
    });

    it('does not write a second response when the headers were already sent', async () => {
      const response = responseDouble();
      response.headersSent = true;
      transport.handleRequest.mockRejectedValue('broken pipe');

      await controller.handleRequest(
        postRequest({}),
        response as unknown as Response,
      );

      expect(response.status).not.toHaveBeenCalled();
      expect(response.json).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith(
        'mcp_request_failed',
        'broken pipe',
      );
    });
  });

  describe('?domains= filter', () => {
    const callWith = (domainsQuery?: string) =>
      controller.handleRequest(
        { body: {} } as unknown as Request,
        responseDouble() as unknown as Response,
        domainsQuery,
      );

    it.each([undefined, ''])(
      'passes no filter to the factory when domains is %j',
      async (domainsQuery) => {
        await callWith(domainsQuery);

        expect(serverFactory.create).toHaveBeenCalledWith(undefined);
      },
    );

    it('passes the requested domains, trimmed and without empty parts', async () => {
      await callWith(' sales , inventory,,quality ');

      expect(serverFactory.create).toHaveBeenCalledWith([
        'sales',
        'inventory',
        'quality',
      ]);
    });

    it.each(MCP_DOMAINS)('accepts the domain %s', async (domain) => {
      await callWith(domain);

      expect(serverFactory.create).toHaveBeenCalledWith([domain]);
    });

    it('answers 422 V000 naming every unknown domain and builds no server', async () => {
      const failure = await callWith('sales,hr,finance').catch(
        (error: unknown) => error,
      );

      expect(failure).toBeInstanceOf(AppException);
      const appException = failure as AppException;
      expect(appException.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
      expect(appException.getResponse()).toMatchObject({
        errorCode: ErrorCode.V000,
        message: expect.stringContaining(
          'Unknown domains: hr, finance',
        ) as string,
      });
      expect(serverFactory.create).not.toHaveBeenCalled();
    });

    it('is case sensitive, as the SDK domain names are lower case', async () => {
      await expect(callWith('Sales')).rejects.toBeInstanceOf(AppException);
    });

    it('answers 400 for a batch before it looks at the domains', async () => {
      const response = responseDouble();

      await controller.handleRequest(
        { body: [] } as unknown as Request,
        response as unknown as Response,
        'not-a-domain',
      );

      expect(response.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    });
  });

  describe('GET and DELETE', () => {
    it.each(['rejectGet', 'rejectDelete'] as const)(
      '%s answers 405 with Allow: POST and a JSON-RPC error',
      (handler) => {
        const response = responseDouble();

        controller[handler](response as unknown as Response);

        expect(response.status).toHaveBeenCalledWith(
          HttpStatus.METHOD_NOT_ALLOWED,
        );
        expect(response.set).toHaveBeenCalledWith('Allow', 'POST');
        expect(response.json).toHaveBeenCalledWith({
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Method not allowed.' },
          id: null,
        });
        expect(serverFactory.create).not.toHaveBeenCalled();
      },
    );
  });
});
