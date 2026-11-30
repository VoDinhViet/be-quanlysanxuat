import { Test } from '@nestjs/testing';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { InventoryDirectImportService } from './inventory-direct-import.service';
import { InventoryDirectsController } from './inventory-directs.controller';
import { InventoryDirectsService } from './inventory-directs.service';

describe('InventoryDirectsController', () => {
  let controller: InventoryDirectsController;
  let inventoryDirectsService: {
    getInventoryDirects: jest.Mock;
    exportInventoryDirects: jest.Mock;
    getHeldRequisitions: jest.Mock;
  };
  let importService: {
    downloadImportTemplate: jest.Mock;
    importStock: jest.Mock;
  };
  const caller = {
    userId: 'caller-user-id',
    sub: 'caller-credential-id',
  } as never;

  beforeEach(async () => {
    inventoryDirectsService = {
      getInventoryDirects: jest.fn(),
      exportInventoryDirects: jest.fn(),
      getHeldRequisitions: jest.fn(),
    };
    importService = {
      downloadImportTemplate: jest.fn(),
      importStock: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [InventoryDirectsController],
      providers: [
        { provide: InventoryDirectsService, useValue: inventoryDirectsService },
        { provide: InventoryDirectImportService, useValue: importService },
      ],
    }).compile();
    controller = moduleRef.get(InventoryDirectsController);
  });

  it('passes the query of the list and of the export to the service', async () => {
    const query = { q: 'VT' } as never;

    await controller.getInventoryDirects(query);
    await controller.exportInventoryDirects(query);

    expect(inventoryDirectsService.getInventoryDirects).toHaveBeenCalledWith(
      query,
    );
    expect(inventoryDirectsService.exportInventoryDirects).toHaveBeenCalledWith(
      query,
    );
  });

  it('passes the item id of the path and the query to the held requisitions', async () => {
    const query = { limit: 5 } as never;

    await controller.getHeldRequisitions('item-id', query);

    expect(inventoryDirectsService.getHeldRequisitions).toHaveBeenCalledWith(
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
    ['getInventoryDirects', ['inventory:read']],
    ['exportInventoryDirects', ['inventory:read']],
    ['getHeldRequisitions', ['inventory:read']],
    ['downloadImportTemplate', ['inventory:import']],
    ['importStock', ['inventory:import']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        InventoryDirectsController.prototype[handler],
      ),
    ).toEqual(permissions);
  });

  it.each([
    'getInventoryDirects',
    'exportInventoryDirects',
    'getHeldRequisitions',
    'downloadImportTemplate',
    'importStock',
  ] as const)('keeps %s behind a JWT', (handler) => {
    expect(
      Reflect.getMetadata(
        IS_PUBLIC_KEY,
        InventoryDirectsController.prototype[handler],
      ),
    ).toBeUndefined();
  });
});
