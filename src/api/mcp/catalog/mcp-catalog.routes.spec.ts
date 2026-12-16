import 'reflect-metadata';
import {
  type DynamicModule,
  Logger,
  RequestMethod,
  type Type,
} from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { vi, type MockInstance } from 'vitest';

import { AppModule } from '../../../app.module.js';
import { FILE_CONTENT_ROUTES } from '../../files/file-content.controller.js';
import {
  MCP_DEFAULT_PAGE_LIMIT,
  MCP_DOMAINS,
  MCP_MAX_PAGE_LIMIT,
  MCP_TOOL_NAME_MAX_LENGTH,
  MCP_TOOL_NAME_PATTERN,
} from '../mcp.constant.js';
import { readHandlerArgs } from '../registry/handler-args.js';
import { McpToolsRegistry } from '../registry/mcp-tools.registry.js';
import {
  readMetadata,
  readPrototypeMember,
} from '../registry/read-metadata.js';
import { MCP_CATALOG } from './index.js';
import { MCP_EXCLUDED_ROUTES, type McpRouteInfo } from './excluded-routes.js';

// `AppModule` kéo theo `PdfRendererService`, mà puppeteer chỉ có bản ESM nên spec mock nó thay vì nạp bản thật.
vi.mock('../../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

type ModuleRefLike = Type<object> | DynamicModule | { forwardRef: () => Type };

// Đi theo `imports` của AppModule để lấy đúng tập controller mà app thật đăng ký, thay vì quét thư
// mục (file controller không có trong module nào sẽ không phải route)
function collectControllers(
  rootModule: ModuleRefLike,
  visitedModules = new Set<object>(),
  controllers = new Set<Type<object>>(),
): Set<Type<object>> {
  const moduleClass: object =
    'module' in rootModule
      ? rootModule.module
      : 'forwardRef' in rootModule
        ? rootModule.forwardRef()
        : rootModule;
  if (visitedModules.has(moduleClass)) {
    return controllers;
  }
  visitedModules.add(moduleClass);

  const dynamicModule = 'module' in rootModule ? rootModule : undefined;
  const declaredControllers = [
    ...(readMetadata<Type<object>[]>('controllers', moduleClass) ?? []),
    ...((dynamicModule?.controllers ?? []) as Type<object>[]),
  ];
  for (const controller of declaredControllers) {
    controllers.add(controller);
  }

  const importedModules = [
    ...(readMetadata<ModuleRefLike[]>('imports', moduleClass) ?? []),
    ...((dynamicModule?.imports as ModuleRefLike[] | undefined) ?? []),
  ];
  for (const importedModule of importedModules) {
    collectControllers(importedModule, visitedModules, controllers);
  }

  return controllers;
}

function firstPath(pathMetadata: string | string[] | undefined): string {
  return (Array.isArray(pathMetadata) ? pathMetadata[0] : pathMetadata) ?? '';
}

function listGetRoutes(controllers: Type<object>[]): McpRouteInfo[] {
  const routes: McpRouteInfo[] = [];
  for (const controller of controllers) {
    const controllerPath = firstPath(
      readMetadata<string | string[]>(PATH_METADATA, controller),
    );
    for (const method of Object.getOwnPropertyNames(controller.prototype)) {
      const handler = readPrototypeMember(controller, method);
      if (
        typeof handler === 'function' &&
        readMetadata<RequestMethod>(METHOD_METADATA, handler) ===
          RequestMethod.GET
      ) {
        const handlerPath = firstPath(
          readMetadata<string | string[]>(PATH_METADATA, handler),
        );
        routes.push({
          controller,
          method,
          path: `/${controllerPath}/${handlerPath}`
            .replace(/\/+/g, '/')
            .replace(/(.)\/$/, '$1'),
        });
      }
    }
  }

  return routes;
}

const routeKey = (route: { controller: Type<object>; method: string }) =>
  `${route.controller.name}.${route.method}`;

const describeRoute = (route: McpRouteInfo) =>
  `${routeKey(route)} GET ${route.path}`;

// Route chỉ phục vụ file nhị phân hoặc nhập liệu: quy tắc `export*` / `import-template`
const FILE_ROUTE_PATTERN = /(^|\/)(export[\w-]*|import-template)$/;

// Các loại loại trừ còn lại là quyết định nghiệp vụ (ô chọn UI, theo người đăng nhập, hạ tầng):
// thêm một route vào đây phải đi qua review này, không được lọt vào im lặng
const EXPECTED_JUDGEMENT_EXCLUSIONS = [
  'AppController.getHello GET /',
  // Một handler khai nhiều đường dẫn theo năm; bộ quét route chỉ lấy đường dẫn đầu tiên
  `FileContentController.serve GET /${FILE_CONTENT_ROUTES[0]}`,
  'FilesController.getFile GET /files/:fileId',
  'HealthController.check GET /health',
  'McpController.rejectGet GET /mcp',
  'UsersController.getCurrentUser GET /users/me',
  'UsersController.getCurrentPermissions GET /users/me/permissions',
  'UsersController.getUserOptions GET /users/options',
  'BusinessPartnersController.getBusinessPartnerOptions GET /business-partners/options',
  'SuppliersController.getSupplierOptions GET /suppliers/options',
  'ItemsController.getItemOptions GET /items/options',
  'OperationsController.getOperationOptions GET /operations/options',
  'OperationsController.getOperationAssignmentIds GET /operations/:operationId/assignments/ids',
  'ReportsController.getPendingApprovals GET /reports/pending-approvals',
  'ProductionExecutionController.getOperations GET /production-execution/operations',
  'ProductionExecutionController.getJobs GET /production-execution/jobs',
  'ProductionExecutionController.getJob GET /production-execution/jobs/:productionJobId',
  'ProductionExecutionController.getJobOperations GET /production-execution/jobs/:productionJobId/operations',
  'ProductionExecutionController.getJobOperationReports GET /production-execution/jobs/:productionJobId/reports',
].sort();

describe('MCP catalog against the real controllers', () => {
  const controllers = [...collectControllers(AppModule)];
  const getRoutes = listGetRoutes(controllers);
  const routeByKey = new Map(
    getRoutes.map((route) => [routeKey(route), route]),
  );
  const catalogKeys = new Set(MCP_CATALOG.map(routeKey));
  const isExcluded = (route: McpRouteInfo) =>
    MCP_EXCLUDED_ROUTES.some((rule) => rule(route));
  const notInCatalog = getRoutes.filter(
    (route) => !catalogKeys.has(routeKey(route)),
  );

  it('finds the controllers the app registers, so the checks below are not vacuous', () => {
    const controllerNames = controllers.map((controller) => controller.name);

    expect(controllers.length).toBeGreaterThan(40);
    expect(controllerNames).toEqual(
      expect.arrayContaining([
        'McpController',
        'OrdersController',
        'TracesController',
        'ReportsController',
      ]),
    );
    expect(getRoutes.length).toBeGreaterThan(MCP_CATALOG.length);
  });

  describe('tool names', () => {
    it('are unique', () => {
      const names = MCP_CATALOG.map((entry) => entry.name);
      const duplicateNames = names.filter(
        (name, index) => names.indexOf(name) !== index,
      );

      expect(duplicateNames).toEqual([]);
    });

    it.each(MCP_CATALOG.map((entry) => [entry.name, entry] as const))(
      '%s follows <entity>_<action>, fits 64 chars and resolves to a domain',
      (name, entry) => {
        const domain = entry.domain ?? name.split('_')[0];

        expect(name.length).toBeLessThanOrEqual(MCP_TOOL_NAME_MAX_LENGTH);
        expect(name).toMatch(MCP_TOOL_NAME_PATTERN);
        expect(MCP_DOMAINS).toContain(domain);
        expect(entry.title.trim()).not.toBe('');
        expect(entry.hint.trim()).not.toBe('');
      },
    );

    it('has at least one tool in every domain', () => {
      const domainsInUse = new Set(
        MCP_CATALOG.map((entry) => entry.domain ?? entry.name.split('_')[0]),
      );

      expect([...MCP_DOMAINS].filter((d) => !domainsInUse.has(d))).toEqual([]);
    });
  });

  describe('tool to route', () => {
    it('points every tool at a GET route of a controller the app registers', () => {
      const brokenEntries = MCP_CATALOG.filter(
        (entry) => !routeByKey.has(routeKey(entry)),
      ).map(routeKey);

      expect(brokenEntries).toEqual([]);
    });

    it('does not expose one route through two tools', () => {
      const keys = MCP_CATALOG.map(routeKey);

      expect(keys.filter((key, index) => keys.indexOf(key) !== index)).toEqual(
        [],
      );
    });

    it('reads only path params that exist in the route path', () => {
      const mismatches = MCP_CATALOG.flatMap((entry) => {
        const route = routeByKey.get(routeKey(entry));
        if (!route) {
          return [];
        }

        return readHandlerArgs(entry.controller, entry.method)
          .flatMap((handlerArg) =>
            handlerArg.kind === 'path-param' ? [handlerArg.name] : [],
          )
          .filter((name) => !route.path.includes(`:${name}`))
          .map((name) => `${routeKey(entry)} reads :${name} of ${route.path}`);
      });

      expect(mismatches).toEqual([]);
    });

    it('does not list a tool for a route the exclusion rules also drop', () => {
      const overlappingRoutes = getRoutes
        .filter((route) => catalogKeys.has(routeKey(route)))
        .filter(isExcluded)
        .map(describeRoute);

      expect(overlappingRoutes).toEqual([]);
    });
  });

  describe('route coverage', () => {
    it('has every GET route either in the catalog or in an exclusion rule', () => {
      const uncoveredRoutes = notInCatalog
        .filter((route) => !isExcluded(route))
        .map(describeRoute);

      // Danh sách này là đúng những dòng `mcp_route_not_covered` lúc khởi động
      expect(uncoveredRoutes).toEqual([]);
    });

    it('keeps every exclusion rule alive (each one drops at least one route)', () => {
      const deadRuleIndexes = MCP_EXCLUDED_ROUTES.flatMap((rule, index) =>
        notInCatalog.some(rule) ? [] : [index],
      );

      expect(deadRuleIndexes).toEqual([]);
    });

    it('limits the file exclusions to export and import-template routes', () => {
      const judgementExclusions = notInCatalog
        .filter(isExcluded)
        .filter((route) => !FILE_ROUTE_PATTERN.test(route.path));
      const fileExclusions = notInCatalog
        .filter(isExcluded)
        .filter((route) => FILE_ROUTE_PATTERN.test(route.path));

      expect(judgementExclusions.map(describeRoute).sort()).toEqual(
        EXPECTED_JUDGEMENT_EXCLUSIONS,
      );
      // Mọi route export hay mẫu nhập đều phải bị loại, không route nào lọt thành tool
      expect(
        MCP_CATALOG.filter((entry) =>
          FILE_ROUTE_PATTERN.test(routeByKey.get(routeKey(entry))?.path ?? ''),
        ).map(routeKey),
      ).toEqual([]);
      expect(fileExclusions.length).toBeGreaterThan(0);
    });
  });

  describe('registry built on the real catalog', () => {
    const apiKey = 'k'.repeat(32);
    let warnSpy: MockInstance;
    let logSpy: MockInstance;
    let registry: McpToolsRegistry;

    beforeEach(() => {
      warnSpy = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      logSpy = vi
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined);
      const discoveryService = {
        getControllers: () =>
          controllers.map((controller) => ({ metatype: controller })),
      } as unknown as DiscoveryService;
      registry = new McpToolsRegistry(
        { get: () => apiKey } as unknown as ConfigService,
        discoveryService,
        new MetadataScanner(),
      );
    });

    afterEach(() => vi.restoreAllMocks());

    it('boots every entry, reports no uncovered route and counts the exclusions', () => {
      registry.onApplicationBootstrap();

      expect(registry.listTools()).toHaveLength(MCP_CATALOG.length);
      expect(warnSpy).not.toHaveBeenCalled();
      expect(logSpy).toHaveBeenCalledWith(
        `mcp_tools_registered count=${MCP_CATALOG.length} excluded=${notInCatalog.length} uncovered=0`,
      );
    });

    it('rejects an unknown argument on every tool', () => {
      registry.onApplicationBootstrap();

      const lenientTools = registry
        .listTools()
        .filter(
          (tool) =>
            !tool.inputSchema
              .safeParse({ unknownArgument: 1 })
              .error?.issues.some(
                (issue) => issue.code === 'unrecognized_keys',
              ),
        )
        .map((tool) => tool.name);

      expect(lenientTools).toEqual([]);
    });

    it('caps the page size of every paginated tool at the MCP maximum and defaults it', () => {
      registry.onApplicationBootstrap();
      const paginatedTools = registry
        .listTools()
        .filter(
          (tool) =>
            'page' in tool.inputSchema.shape &&
            'limit' in tool.inputSchema.shape,
        );

      expect(paginatedTools.length).toBeGreaterThan(20);
      const wrongLimits = paginatedTools.flatMap((tool) => {
        const limitSchema = tool.inputSchema.shape.limit;
        const cappedLimit: unknown = limitSchema.parse(1000);
        const defaultLimit: unknown = limitSchema.parse(undefined);

        return cappedLimit === MCP_MAX_PAGE_LIMIT &&
          defaultLimit === MCP_DEFAULT_PAGE_LIMIT
          ? []
          : [tool.name];
      });
      expect(wrongLimits).toEqual([]);
    });

    it('hides the arguments that need a signed-in user on tools reading @CurrentUser', () => {
      registry.onApplicationBootstrap();

      const userBoundTools = registry
        .listTools()
        .filter((tool) =>
          tool.handlerArgs.some((handlerArg) => handlerArg.kind === 'custom'),
        );

      expect(userBoundTools.map((tool) => tool.name).sort()).toEqual([
        'production_job_operation_list',
        'production_outsourceable_operation_list',
      ]);
      for (const tool of userBoundTools) {
        expect(Object.keys(tool.inputSchema.shape)).not.toContain(
          'operationId',
        );
      }
    });
  });
});
