import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { TracesController } from './traces.controller.js';
import { TracesService } from './traces.service.js';

describe('TracesController', () => {
  let controller: TracesController;
  let tracesService: Record<keyof TracesService, Mock>;
  const stepNodes = [{ step: 'order', code: 'SO-1' }];

  beforeEach(async () => {
    tracesService = {
      traceOrder: vi.fn().mockResolvedValue(stepNodes),
      tracePurchase: vi.fn().mockResolvedValue(stepNodes),
      traceSupplier: vi.fn().mockResolvedValue(stepNodes),
      traceItemSupply: vi.fn().mockResolvedValue(stepNodes),
      traceItemStructure: vi.fn().mockResolvedValue(stepNodes),
    } as Record<keyof TracesService, Mock>;
    const moduleRef = await Test.createTestingModule({
      controllers: [TracesController],
      providers: [{ provide: TracesService, useValue: tracesService }],
    }).compile();
    controller = moduleRef.get(TracesController);
  });

  it('passes the order code to traceOrder and returns the trace as is', async () => {
    const result = await controller.getOrderTrace({ orderCode: 'SO-1' });

    expect(tracesService.traceOrder).toHaveBeenCalledWith('SO-1');
    expect(result).toBe(stepNodes);
  });

  it('passes the document code to tracePurchase', async () => {
    const result = await controller.getPurchaseTrace({ code: 'DMH-1' });

    expect(tracesService.tracePurchase).toHaveBeenCalledWith('DMH-1');
    expect(result).toBe(stepNodes);
  });

  it('passes the supplier keyword to traceSupplier', async () => {
    const result = await controller.getSupplierTrace({ supplier: 'Nhà A' });

    expect(tracesService.traceSupplier).toHaveBeenCalledWith('Nhà A');
    expect(result).toBe(stepNodes);
  });

  it('passes the item code to traceItemSupply and traceItemStructure respectively', async () => {
    await controller.getItemSupplyTrace({ itemCode: 'VT-1' });
    await controller.getItemStructureTrace({ itemCode: 'SP-1' });

    expect(tracesService.traceItemSupply).toHaveBeenCalledWith('VT-1');
    expect(tracesService.traceItemStructure).toHaveBeenCalledWith('SP-1');
  });

  it('does not call a trace of another kind', async () => {
    await controller.getOrderTrace({ orderCode: 'SO-1' });

    expect(tracesService.tracePurchase).not.toHaveBeenCalled();
    expect(tracesService.traceSupplier).not.toHaveBeenCalled();
    expect(tracesService.traceItemSupply).not.toHaveBeenCalled();
    expect(tracesService.traceItemStructure).not.toHaveBeenCalled();
  });

  it('returns an empty list as is when nothing matches', async () => {
    tracesService.traceOrder.mockResolvedValue([]);

    expect(await controller.getOrderTrace({ orderCode: 'SO-X' })).toEqual([]);
  });

  // Mỗi route đòi quyền đọc của mọi miền nó chạm tới: thiếu một quyền là 403, không trả cây thiếu
  it.each([
    [
      'getOrderTrace',
      [
        'orders:read',
        'production:read',
        'purchasing:read',
        'purchase-requests:read',
        'iqc:read',
        'oqc:read',
        'outsourcing:read',
        'inventory:read',
      ],
    ],
    [
      'getPurchaseTrace',
      [
        'purchasing:read',
        'purchase-requests:read',
        'iqc:read',
        'inventory:read',
      ],
    ],
    [
      'getSupplierTrace',
      [
        'suppliers:read',
        'purchasing:read',
        'purchase-requests:read',
        'iqc:read',
        'orders:read',
        'business-partners:read',
        'outsourcing:read',
        'inventory:read',
      ],
    ],
    [
      'getItemSupplyTrace',
      [
        'items:read',
        'inventory:read',
        'purchase-requests:read',
        'purchasing:read',
        'suppliers:read',
      ],
    ],
    [
      'getItemStructureTrace',
      ['items:read', 'inventory:read', 'operations:read'],
    ],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, TracesController.prototype[handler]),
    ).toEqual(permissions);
  });

  it.each([
    'getOrderTrace',
    'getPurchaseTrace',
    'getSupplierTrace',
    'getItemSupplyTrace',
    'getItemStructureTrace',
  ] as const)('%s is not public', (handler) => {
    expect(
      Reflect.getMetadata(IS_PUBLIC_KEY, TracesController.prototype[handler]),
    ).toBeUndefined();
    expect(
      Reflect.getMetadata(IS_PUBLIC_KEY, TracesController),
    ).toBeUndefined();
  });

  it('exposes exactly the five trace routes', () => {
    const handlers = Object.getOwnPropertyNames(
      TracesController.prototype,
    ).filter((name) => name !== 'constructor');

    expect(handlers.sort()).toEqual([
      'getItemStructureTrace',
      'getItemSupplyTrace',
      'getOrderTrace',
      'getPurchaseTrace',
      'getSupplierTrace',
    ]);
  });
});
