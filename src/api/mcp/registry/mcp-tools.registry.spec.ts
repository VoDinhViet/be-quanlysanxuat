/* eslint-disable @typescript-eslint/no-unused-vars -- tham số handler chỉ để decorator của Nest ghi metadata */
import 'reflect-metadata';
import {
  Controller,
  Delete,
  Get,
  Logger,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import type { CanActivate, NestInterceptor } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { ApiOperation } from '@nestjs/swagger';
import { vi, type Mock, type MockInstance } from 'vitest';

import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { CurrentUser } from '../../../decorators/current-user.decorator.js';
import { StringFieldOptional } from '../../../decorators/field.decorators.js';
import { UUIDParam } from '../../../decorators/param.decorators.js';
import { MCP_CATALOG } from '../catalog/index.js';
import type { McpCatalogEntry } from '../catalog/define-mcp-tool.js';
import { McpToolsRegistry } from './mcp-tools.registry.js';

vi.mock('../catalog/index.js', () => ({ MCP_CATALOG: [] }));

class AllowGuard implements CanActivate {
  canActivate() {
    return true;
  }
}

class PassInterceptor implements NestInterceptor {
  intercept(_context: unknown, next: { handle: () => unknown }) {
    return next.handle() as never;
  }
}

class SampleQueryDto {
  @StringFieldOptional()
  readonly keyword?: string;
}

class SamplePagedQueryDto extends PageOptionsDto {}

@Controller('samples')
class SampleController {
  @Get()
  @ApiOperation({ summary: 'List samples.' })
  getSamples(@Query() _query: SamplePagedQueryDto) {}

  @Get('stats')
  @ApiOperation({ summary: 'Sample stats' })
  getStats(@Query() _query: SampleQueryDto) {}

  @Get(':sampleId')
  @ApiOperation({ summary: 'Get one sample' })
  getSample(@UUIDParam('sampleId') _sampleId: string) {}

  @Get('no-summary')
  getWithoutSummary() {}

  @Post()
  @ApiOperation({ summary: 'Create' })
  createSample() {}

  @Delete(':sampleId')
  @ApiOperation({ summary: 'Remove' })
  removeSample() {}

  @Get('guarded')
  @UseGuards(AllowGuard)
  @ApiOperation({ summary: 'Guarded' })
  getGuarded() {}

  @Get('intercepted')
  @UseInterceptors(PassInterceptor)
  @ApiOperation({ summary: 'Intercepted' })
  getIntercepted() {}

  @Get('piped')
  @UsePipes(new ValidationPipe())
  @ApiOperation({ summary: 'Piped' })
  getPiped() {}

  @Get('mine')
  @ApiOperation({ summary: 'Mine' })
  getMine(@CurrentUser() _user: object) {}

  @Get('mine-with-id')
  @ApiOperation({ summary: 'Mine with id' })
  getMineWithKeyword(
    @Query() _query: SampleQueryDto,
    @CurrentUser() _user: object,
  ) {}

  @Get('request')
  @ApiOperation({ summary: 'Reads the request' })
  getRequest(@Req() _request: object) {}

  @Get('dup/:keyword')
  @ApiOperation({ summary: 'Duplicate parameter' })
  getDuplicate(
    @UUIDParam('keyword') _keyword: string,
    @Query() _query: SampleQueryDto,
  ) {}
}

@UseGuards(AllowGuard)
@Controller('class-guarded')
class ClassGuardedController {
  @Get()
  @ApiOperation({ summary: 'Class guarded' })
  getAll() {}
}

@Controller('other-things')
class OtherController {
  @Get()
  @ApiOperation({ summary: 'List other things' })
  getOtherThings() {}

  @Get('options')
  @ApiOperation({ summary: 'Options' })
  getOptions() {}

  @Get('export')
  @ApiOperation({ summary: 'Export' })
  exportOtherThings() {}
}

const entry = (overrides: Partial<McpCatalogEntry>): McpCatalogEntry => ({
  name: 'purchasing_sample_list',
  title: 'Mẫu',
  hint: 'Samples for tests.',
  controller: SampleController,
  method: 'getSamples',
  ...overrides,
});

describe('McpToolsRegistry', () => {
  const apiKey = 'k'.repeat(32);
  let configuredApiKey: string | undefined;
  let discoveredControllers: Array<{ metatype: unknown }>;
  let getControllers: Mock;
  let warnSpy: MockInstance;
  let logSpy: MockInstance;
  let registry: McpToolsRegistry;

  const boot = (...entries: McpCatalogEntry[]) => {
    MCP_CATALOG.splice(0, MCP_CATALOG.length, ...entries);
    registry.onApplicationBootstrap();
  };

  beforeEach(() => {
    configuredApiKey = apiKey;
    discoveredControllers = [];
    getControllers = vi.fn(() => discoveredControllers);
    warnSpy = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    logSpy = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    registry = new McpToolsRegistry(
      { get: () => configuredApiKey } as unknown as ConfigService,
      { getControllers } as unknown as DiscoveryService,
      new MetadataScanner(),
    );
  });

  afterEach(() => {
    MCP_CATALOG.splice(0, MCP_CATALOG.length);
    vi.restoreAllMocks();
  });

  describe('when MCP_API_KEY is not set', () => {
    it.each([undefined, ''])(
      'registers no tool and scans no route when the key is %j',
      (missingKey) => {
        configuredApiKey = missingKey;

        boot(entry({}));

        expect(registry.listTools()).toEqual([]);
        expect(registry.getTool('purchasing_sample_list')).toBeUndefined();
        expect(getControllers).not.toHaveBeenCalled();
        expect(logSpy).toHaveBeenCalledWith(
          expect.stringContaining('mcp_disabled'),
        );
      },
    );

    it('does not even validate the catalog, so a broken entry cannot stop an app that has the endpoint off', () => {
      configuredApiKey = undefined;

      expect(() => boot(entry({ name: 'BAD NAME' }))).not.toThrow();
    });
  });

  describe('registering a tool', () => {
    it('builds the tool from the route metadata', () => {
      boot(entry({ domain: 'sales', name: 'sample_list' }));

      const tool = registry.getTool('sample_list');
      expect(tool).toMatchObject({
        name: 'sample_list',
        title: 'Mẫu',
        domain: 'sales',
        controller: SampleController,
        method: 'getSamples',
      });
      expect(tool?.handlerArgs).toEqual([
        expect.objectContaining({ kind: 'query-dto', index: 0 }),
      ]);
    });

    it('joins the swagger summary and the hint, trimming trailing dots', () => {
      boot(entry({ name: 'purchasing_sample_stats', method: 'getStats' }));

      expect(registry.getTool('purchasing_sample_stats')?.description).toBe(
        'Sample stats. Samples for tests',
      );
    });

    it('adds the paging note only when the route has both page and limit', () => {
      boot(
        entry({}),
        entry({ name: 'purchasing_sample_stats', method: 'getStats' }),
      );

      expect(registry.getTool('purchasing_sample_list')?.description).toBe(
        'List samples. Samples for tests. Paginated: use page and limit (max 50)',
      );
      expect(
        registry.getTool('purchasing_sample_stats')?.description,
      ).not.toContain('Paginated');
    });

    it('takes the domain from the name prefix when the entry does not declare one', () => {
      boot(entry({ name: 'inventory_sample_list' }));

      expect(registry.getTool('inventory_sample_list')?.domain).toBe(
        'inventory',
      );
    });

    it('prefers the declared domain over the name prefix', () => {
      boot(entry({ name: 'sample_list', domain: 'org' }));

      expect(registry.getTool('sample_list')?.domain).toBe('org');
    });

    it('turns a uuid path param into a required uuid argument', () => {
      boot(entry({ name: 'purchasing_sample_get', method: 'getSample' }));

      const { inputSchema } = registry.getTool('purchasing_sample_get') ?? {};
      expect(Object.keys(inputSchema?.shape ?? {})).toEqual(['sampleId']);
      expect(inputSchema?.safeParse({}).success).toBe(false);
      expect(inputSchema?.safeParse({ sampleId: 'SP-1' }).success).toBe(false);
      expect(
        inputSchema?.safeParse({
          sampleId: '3f2b1a9e-8c4d-4e6f-9a1b-2c3d4e5f6a7b',
        }).success,
      ).toBe(true);
    });

    it('makes the input strict so an unknown argument is an error', () => {
      boot(entry({}));

      const { inputSchema } = registry.getTool('purchasing_sample_list') ?? {};
      expect(inputSchema?.safeParse({ unknown: 1 }).success).toBe(false);
      expect(inputSchema?.safeParse({}).success).toBe(true);
    });

    it('hides an omitted argument from the input and accepts a user-bound route then', () => {
      boot(
        entry({
          name: 'purchasing_sample_mine_list',
          method: 'getMineWithKeyword',
          omitArguments: ['keyword'],
        }),
      );

      const tool = registry.getTool('purchasing_sample_mine_list');
      expect(Object.keys(tool?.inputSchema.shape ?? {})).toEqual([]);
      expect(tool?.handlerArgs.map((handlerArg) => handlerArg.kind)).toEqual([
        'query-dto',
        'custom',
      ]);
    });
  });

  describe('refusing a broken catalog entry (the app must not start)', () => {
    it('rejects a duplicate tool name', () => {
      expect(() =>
        boot(
          entry({}),
          entry({ method: 'getStats' }), // cùng tên, route khác
        ),
      ).toThrow('tên tool trùng "purchasing_sample_list"');
    });

    it.each([
      ['an upper-case name', 'Purchasing_sample_list'],
      ['a name with a dash', 'purchasing-sample-list'],
      ['a name with no action suffix', 'purchasing_sample'],
      ['an unknown action', 'purchasing_sample_fetch'],
      ['a name with only the action', 'list'],
      ['a name over 64 characters', `purchasing_${'a'.repeat(60)}_list`],
    ])('rejects %s', (_label, name) => {
      expect(() => boot(entry({ name }))).toThrow('mcp_catalog_invalid');
    });

    it('rejects a name with no domain prefix and no declared domain', () => {
      expect(() => boot(entry({ name: 'sample_list' }))).toThrow(
        'nên entry phải khai domain',
      );
    });

    it.each([
      ['POST', 'createSample'],
      ['DELETE', 'removeSample'],
    ])('rejects a %s route', (_label, method) => {
      expect(() => boot(entry({ method }))).toThrow('không phải route GET');
    });

    it('rejects a method that does not exist on the controller', () => {
      expect(() => boot(entry({ method: 'doesNotExist' }))).toThrow(
        'không phải route GET',
      );
    });

    it.each([
      ['a route guard', 'getGuarded', 'SampleController', '__guards__'],
      [
        'a route interceptor',
        'getIntercepted',
        'SampleController',
        '__interceptors__',
      ],
      ['a route pipe', 'getPiped', 'SampleController', '__pipes__'],
    ])(
      'rejects %s because the invoker would skip it',
      (_label, method, _c, metadataKey) => {
        expect(() => boot(entry({ method }))).toThrow(metadataKey);
      },
    );

    it('rejects a controller-level guard', () => {
      expect(() =>
        boot(entry({ controller: ClassGuardedController, method: 'getAll' })),
      ).toThrow('__guards__');
    });

    it('rejects a route without a swagger summary', () => {
      expect(() => boot(entry({ method: 'getWithoutSummary' }))).toThrow(
        'thiếu summary',
      );
    });

    it('rejects a route that reads the request', () => {
      expect(() => boot(entry({ method: 'getRequest' }))).toThrow(
        'mcp_unsupported_handler_arg',
      );
    });

    it('rejects a @CurrentUser route with no omitArguments', () => {
      expect(() => boot(entry({ method: 'getMine' }))).toThrow('omitArguments');
      expect(() =>
        boot(entry({ method: 'getMine', omitArguments: [] })),
      ).toThrow('omitArguments');
    });

    it('rejects an omitArguments name that is not an argument of the route', () => {
      expect(() =>
        boot(
          entry({
            method: 'getMineWithKeyword',
            omitArguments: ['operationId'],
          }),
        ),
      ).toThrow('omitArguments "operationId" không phải tham số của route');
    });

    it('rejects a parameter declared twice by the path and the query DTO', () => {
      expect(() => boot(entry({ method: 'getDuplicate' }))).toThrow(
        'tham số "keyword" bị khai hai lần',
      );
    });
  });

  describe('listTools and getTool', () => {
    beforeEach(() => {
      boot(
        entry({ name: 'purchasing_sample_list' }),
        entry({ name: 'inventory_sample_list' }),
        entry({ name: 'sample_list', domain: 'sales' }),
      );
    });

    it('lists every tool without a filter, in catalog order', () => {
      expect(registry.listTools().map((tool) => tool.name)).toEqual([
        'purchasing_sample_list',
        'inventory_sample_list',
        'sample_list',
      ]);
    });

    it('filters by domain, including a declared domain', () => {
      expect(registry.listTools(['sales']).map((tool) => tool.name)).toEqual([
        'sample_list',
      ]);
      expect(
        registry
          .listTools(['purchasing', 'inventory'])
          .map((tool) => tool.name),
      ).toEqual(['purchasing_sample_list', 'inventory_sample_list']);
    });

    it('returns an empty list for a domain with no tool', () => {
      expect(registry.listTools(['quality'])).toEqual([]);
    });

    it('returns undefined for an unknown tool name', () => {
      expect(registry.getTool('nope_list')).toBeUndefined();
    });
  });

  describe('route coverage report', () => {
    const wrap = (...controllers: unknown[]) =>
      controllers.map((metatype) => ({ metatype }));

    it('warns once per GET route that has no tool and no exclusion rule', () => {
      discoveredControllers = wrap(OtherController);

      boot(
        entry({
          name: 'purchasing_other_list',
          controller: OtherController,
          method: 'getOtherThings',
        }),
      );

      // `options` không thuộc quy tắc nào (không phải đường dẫn ô chọn đã khai) nên bị báo
      expect(warnSpy.mock.calls.map((call: unknown[]) => call[0])).toEqual([
        'mcp_route_not_covered OtherController.getOptions GET /other-things/options',
      ]);
      expect(logSpy).toHaveBeenCalledWith(
        'mcp_tools_registered count=1 excluded=1 uncovered=1',
      );
    });

    it('counts an export route as excluded, not as uncovered', () => {
      discoveredControllers = wrap(OtherController);

      boot(
        entry({
          name: 'purchasing_other_list',
          controller: OtherController,
          method: 'getOtherThings',
        }),
        entry({
          name: 'purchasing_other_option_list',
          controller: OtherController,
          method: 'getOptions',
        }),
      );

      expect(warnSpy).not.toHaveBeenCalled();
      expect(logSpy).toHaveBeenCalledWith(
        'mcp_tools_registered count=2 excluded=1 uncovered=0',
      );
    });

    it('ignores non-GET routes and providers that are not controllers', () => {
      discoveredControllers = [{ metatype: null }, ...wrap(SampleController)];

      boot(entry({}));

      const warnings = warnSpy.mock.calls.map((call: unknown[]) =>
        String(call[0]),
      );
      expect(warnings.some((line) => line.includes('createSample'))).toBe(
        false,
      );
      expect(warnings.some((line) => line.includes('removeSample'))).toBe(
        false,
      );
      expect(warnings).toContain(
        'mcp_route_not_covered SampleController.getSample GET /samples/:sampleId',
      );
    });
  });
});
