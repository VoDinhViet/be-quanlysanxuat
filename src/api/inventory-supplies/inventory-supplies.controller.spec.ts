import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { InventorySupplyImportService } from './inventory-supply-import.service.js';
import { InventorySuppliesController } from './inventory-supplies.controller.js';
import { InventorySuppliesService } from './inventory-supplies.service.js';

describe('InventorySuppliesController', () => {
  let controller: InventorySuppliesController;
  let inventorySuppliesService: {
    getInventorySupplies: Mock;
    exportInventorySupplies: Mock;
    getHeldRequisitions: Mock;
  };
  let importService: {
    downloadImportTemplate: Mock;
    importStock: Mock;
  };
  const caller = {
    userId: 'caller-user-id',
    sub: 'caller-credential-id',
  } as never;

  beforeEach(async () => {
    inventorySuppliesService = {
      getInventorySupplies: vi.fn(),
      exportInventorySupplies: vi.fn(),
      getHeldRequisitions: vi.fn(),
    };
    importService = {
      downloadImportTemplate: vi.fn(),
      importStock: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [InventorySuppliesController],
      providers: [
        {
          provide: InventorySuppliesService,
          useValue: inventorySuppliesService,
        },
        { provide: InventorySupplyImportService, useValue: importService },
      ],
    }).compile();
    controller = moduleRef.get(InventorySuppliesController);
  });

  it('passes the query of the list and of the export to the service', async () => {
    const query = { q: 'VT' } as never;

    await controller.getInventorySupplies(query);
    await controller.exportInventorySupplies(query);

    expect(inventorySuppliesService.getInventorySupplies).toHaveBeenCalledWith(
      query,
    );
    expect(
      inventorySuppliesService.exportInventorySupplies,
    ).toHaveBeenCalledWith(query);
  });

  it('passes the item id of the path and the query to the held requisitions', async () => {
    const query = { limit: 5 } as never;

    await controller.getHeldRequisitions('item-id', query);

    expect(inventorySuppliesService.getHeldRequisitions).toHaveBeenCalledWith(
      'item-id',
      query,
    );
  });

  it('downloads the import template without arguments', async () => {
    await controller.downloadImportTemplate();

    expect(importService.downloadImportTemplate).toHaveBeenCalledWith();
  });

  it('imports the stock with the user id of the caller', async () => {
    const body = { rows: [], adjustmentDate: new Date() } as never;
    importService.importStock.mockResolvedValue('imported');

    expect(await controller.importStock(body, caller)).toBe('imported');
    expect(importService.importStock).toHaveBeenCalledWith(
      body,
      'caller-user-id',
    );
  });

  it.each([
    ['getInventorySupplies', ['inventory:read']],
    ['exportInventorySupplies', ['inventory:read']],
    ['getHeldRequisitions', ['inventory:read']],
    ['downloadImportTemplate', ['inventory:import']],
    ['importStock', ['inventory:import']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        InventorySuppliesController.prototype[handler],
      ),
    ).toEqual(permissions);
  });

  it.each([
    'getInventorySupplies',
    'exportInventorySupplies',
    'getHeldRequisitions',
    'downloadImportTemplate',
    'importStock',
  ] as const)('keeps %s behind a JWT', (handler) => {
    expect(
      Reflect.getMetadata(
        IS_PUBLIC_KEY,
        InventorySuppliesController.prototype[handler],
      ),
    ).toBeUndefined();
  });
});
