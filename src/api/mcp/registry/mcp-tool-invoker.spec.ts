import 'reflect-metadata';
import { HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Exclude, Expose } from 'class-transformer';
import { vi, type Mock, type MockInstance } from 'vitest';

import { ErrorCode } from '../../../constants/error-code.constant.js';
import {
  NumberFieldOptional,
  StringField,
  StringFieldOptional,
} from '../../../decorators/field.decorators.js';
import { AppException } from '../../../exceptions/app.exception.js';
import { MCP_MAX_RESULT_CHARS } from '../mcp.constant.js';
import type { HandlerArg } from './handler-args.js';
import { McpToolInvoker } from './mcp-tool-invoker.js';
import type { McpTool } from './mcp-tool.type.js';

class InvoiceQueryDto {
  @StringField({ minLength: 3 })
  readonly code!: string;

  @NumberFieldOptional({ int: true, min: 1 })
  readonly month?: number;
}

class OptionalQueryDto {
  @StringFieldOptional()
  readonly q?: string;
}

@Exclude()
class InvoiceResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  internalNote = 'must not leave the server';
}

interface SampleControllerMock {
  getInvoices: Mock;
}

class SampleController {}

const sampleToolWith = (handlerArgs: HandlerArg[]): McpTool => ({
  name: 'sample_invoice_list',
  title: 'Hoá đơn',
  description: 'Sample',
  domain: 'sales',
  inputSchema: undefined as unknown as McpTool['inputSchema'],
  controller: SampleController,
  method: 'getInvoices',
  handlerArgs,
});

const queryArg: HandlerArg = {
  kind: 'query-dto',
  index: 0,
  dto: InvoiceQueryDto,
};

function parseToolError(callResult: {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
}) {
  expect(callResult.isError).toBe(true);

  return JSON.parse(callResult.content[0].text ?? '{}') as {
    error: {
      status: number;
      errorCode?: string;
      message?: string;
      details?: Array<{ field: string; messages: string[] }>;
    };
  };
}

describe('McpToolInvoker', () => {
  let invoker: McpToolInvoker;
  let controller: SampleControllerMock;
  let moduleRefGet: Mock;
  let logSpy: MockInstance;
  let errorSpy: MockInstance;

  beforeEach(async () => {
    controller = { getInvoices: vi.fn().mockResolvedValue([]) };
    moduleRefGet = vi.fn().mockReturnValue(controller);
    const moduleRef = await Test.createTestingModule({
      providers: [
        McpToolInvoker,
        { provide: ModuleRef, useValue: { get: moduleRefGet } },
      ],
    }).compile();
    invoker = moduleRef.get(McpToolInvoker);
    logSpy = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    errorSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => vi.restoreAllMocks());

  describe('calling the controller', () => {
    it('looks the controller up outside the module boundary and calls the route method on it', async () => {
      controller.getInvoices.mockResolvedValue({ ok: true });

      await invoker.invoke(sampleToolWith([queryArg]), { code: 'SO0010' });

      expect(moduleRefGet).toHaveBeenCalledWith(SampleController, {
        strict: false,
      });
      expect(controller.getInvoices).toHaveBeenCalledTimes(1);
    });

    it('hands a query DTO instance, built from the arguments, to the route', async () => {
      await invoker.invoke(sampleToolWith([queryArg]), {
        code: 'SO0010',
        month: 3,
      });

      const dto = (controller.getInvoices.mock.calls[0] as unknown[])[0];
      expect(dto).toBeInstanceOf(InvoiceQueryDto);
      expect(dto).toMatchObject({ code: 'SO0010', month: 3 });
    });

    it('passes a path param as the argument value and keeps each argument at its position', async () => {
      const tool = sampleToolWith([
        { kind: 'path-param', index: 1, name: 'invoiceId' },
        { kind: 'query-dto', index: 0, dto: OptionalQueryDto },
      ]);

      await invoker.invoke(tool, { invoiceId: 'invoice-uuid', q: 'abc' });

      const calledWith = controller.getInvoices.mock.calls[0] as unknown[];
      expect(calledWith[0]).toBeInstanceOf(OptionalQueryDto);
      expect(calledWith[1]).toBe('invoice-uuid');
    });

    it('runs a custom argument factory against a request with no user', async () => {
      const factory = vi.fn(
        (data: unknown, context: { switchToHttp: () => unknown }) => {
          const request = (
            context.switchToHttp() as {
              getRequest: () => { user?: unknown };
            }
          ).getRequest();

          return { data, user: request.user };
        },
      );
      const tool = sampleToolWith([
        { kind: 'custom', index: 0, factory: factory as never, data: 'sub' },
      ]);

      await invoker.invoke(tool, {});

      expect(controller.getInvoices).toHaveBeenCalledWith({
        data: 'sub',
        user: undefined,
      });
    });

    it('does not check any permission: the API key is the whole trust boundary', async () => {
      // Không có PermissionsService trong constructor; route đọc được dù @Permissions đòi gì
      expect(McpToolInvoker.length).toBe(1);
      controller.getInvoices.mockResolvedValue([{ id: 'x' }]);

      const callResult = await invoker.invoke(sampleToolWith([queryArg]), {
        code: 'SO0010',
      });

      expect(callResult.isError).toBeUndefined();
    });
  });

  describe('validating the arguments again with the DTO rules', () => {
    it('answers 422 V000 with the failing fields and never calls the route', async () => {
      const callResult = await invoker.invoke(sampleToolWith([queryArg]), {
        code: 'ab',
        month: 0,
      });

      const { error } = parseToolError(callResult);
      expect(error).toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.V000,
        message: 'Invalid arguments',
      });
      expect(error.details?.map((detail) => detail.field).sort()).toEqual([
        'code',
        'month',
      ]);
      expect(controller.getInvoices).not.toHaveBeenCalled();
      expect(moduleRefGet).not.toHaveBeenCalled();
    });

    it('rejects a missing required field', async () => {
      const callResult = await invoker.invoke(sampleToolWith([queryArg]), {});

      const { error } = parseToolError(callResult);
      expect(error.details?.map((detail) => detail.field)).toContain('code');
      expect(controller.getInvoices).not.toHaveBeenCalled();
    });

    it('strips an argument the DTO does not declare instead of passing it on', async () => {
      await invoker.invoke(sampleToolWith([queryArg]), {
        code: 'SO0010',
        injected: 'DROP TABLE',
      });

      const dto = (controller.getInvoices.mock.calls[0] as unknown[])[0];
      expect(dto).not.toHaveProperty('injected');
    });
  });

  describe('serialising the output', () => {
    it('returns the controller output as JSON text through the serializer rules', async () => {
      const invoice = Object.assign(new InvoiceResDto(), {
        id: 'invoice-id',
        code: 'SO0010',
      });
      controller.getInvoices.mockResolvedValue({ data: [invoice] });

      const callResult = await invoker.invoke(sampleToolWith([queryArg]), {
        code: 'SO0010',
      });

      expect(callResult.isError).toBeUndefined();
      expect(callResult.content).toHaveLength(1);
      const body = JSON.parse(
        (callResult.content[0] as { text: string }).text,
      ) as unknown;
      expect(body).toEqual({ data: [{ id: 'invoice-id', code: 'SO0010' }] });
    });

    it.each([
      ['undefined', undefined],
      ['null', null],
    ])(
      'turns a controller output of %s into the JSON text null',
      async (_label, output) => {
        controller.getInvoices.mockResolvedValue(output);

        const callResult = await invoker.invoke(sampleToolWith([]), {});

        expect(callResult.content).toEqual([{ type: 'text', text: 'null' }]);
      },
    );

    it('turns a result over the size cap into a 413 asking for narrower filters', async () => {
      controller.getInvoices.mockResolvedValue({
        text: 'x'.repeat(MCP_MAX_RESULT_CHARS),
      });

      const callResult = await invoker.invoke(sampleToolWith([]), {});

      const { error } = parseToolError(callResult);
      expect(error.status).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
      expect(error.message).toContain('Narrow it with filters');
      expect(JSON.stringify(callResult).length).toBeLessThan(
        MCP_MAX_RESULT_CHARS,
      );
    });

    it('lets a result exactly at the cap through', async () => {
      // `{"t":"..."}` thêm 8 ký tự ngoài chuỗi
      controller.getInvoices.mockResolvedValue({
        t: 'x'.repeat(MCP_MAX_RESULT_CHARS - 8),
      });

      const callResult = await invoker.invoke(sampleToolWith([]), {});

      expect(callResult.isError).toBeUndefined();
    });
  });

  describe('turning an error into a tool result', () => {
    it('keeps the status, errorCode and message of an AppException', async () => {
      controller.getInvoices.mockRejectedValue(
        new AppException(ErrorCode.V000, HttpStatus.NOT_FOUND, 'Không thấy'),
      );

      const { error } = parseToolError(
        await invoker.invoke(sampleToolWith([]), {}),
      );

      expect(error).toMatchObject({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.V000,
        message: 'Không thấy',
      });
    });

    it('keeps a plain HttpException message', async () => {
      controller.getInvoices.mockRejectedValue(
        new HttpException('Forbidden resource', HttpStatus.FORBIDDEN),
      );

      const { error } = parseToolError(
        await invoker.invoke(sampleToolWith([]), {}),
      );

      expect(error).toEqual({
        status: HttpStatus.FORBIDDEN,
        message: 'Forbidden resource',
      });
    });

    it('answers 500 Internal error without the original message for any other error', async () => {
      controller.getInvoices.mockRejectedValue(
        new Error('connection to db-prod:5432 refused'),
      );

      const callResult = await invoker.invoke(sampleToolWith([]), {});

      const { error } = parseToolError(callResult);
      expect(error).toEqual({
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        message: 'Internal error',
      });
      expect(JSON.stringify(callResult)).not.toContain('db-prod');
      expect(errorSpy).toHaveBeenCalledWith(
        'mcp_tool_failed tool=sample_invoice_list',
        expect.stringContaining('connection to db-prod'),
      );
    });

    it('does not throw when the controller cannot be resolved', async () => {
      moduleRefGet.mockImplementation(() => {
        throw new Error('not found');
      });

      const { error } = parseToolError(
        await invoker.invoke(sampleToolWith([]), {}),
      );

      expect(error.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    });

    it('logs a non-Error rejection as text', async () => {
      controller.getInvoices.mockRejectedValue('boom');

      await invoker.invoke(sampleToolWith([]), {});

      expect(errorSpy).toHaveBeenCalledWith(
        'mcp_tool_failed tool=sample_invoice_list',
        'boom',
      );
    });
  });

  describe('logging', () => {
    it('logs the tool name and outcome with no argument values', async () => {
      await invoker.invoke(sampleToolWith([queryArg]), { code: 'SECRET-9' });
      controller.getInvoices.mockRejectedValue(new Error('x'));
      await invoker.invoke(sampleToolWith([]), {});

      const lines = logSpy.mock.calls.map((call: unknown[]) => String(call[0]));
      expect(lines[0]).toMatch(
        /^mcp_tool_call tool=sample_invoice_list ok=true ms=\d+$/,
      );
      expect(lines[1]).toMatch(
        /^mcp_tool_call tool=sample_invoice_list ok=false ms=\d+$/,
      );
      expect(lines.join()).not.toContain('SECRET-9');
    });

    it('counts a validation failure as ok=false', async () => {
      await invoker.invoke(sampleToolWith([queryArg]), {});

      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('ok=false'));
    });
  });
});
