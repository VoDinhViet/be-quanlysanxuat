import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { InventoryProductsController } from './inventory-products.controller.js';
import { InventoryProductsService } from './inventory-products.service.js';

describe('InventoryProductsController', () => {
  let controller: InventoryProductsController;
  let inventoryProductsService: {
    getInventoryProducts: Mock;
    getProductLedger: Mock;
  };

  beforeEach(async () => {
    inventoryProductsService = {
      getInventoryProducts: vi.fn(),
      getProductLedger: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [InventoryProductsController],
      providers: [
        {
          provide: InventoryProductsService,
          useValue: inventoryProductsService,
        },
      ],
    }).compile();
    controller = moduleRef.get(InventoryProductsController);
  });

  it('passes the query of the list to the service', async () => {
    const query = { q: 'TP-1' } as never;
    inventoryProductsService.getInventoryProducts.mockResolvedValue('page');

    expect(await controller.getInventoryProducts(query)).toBe('page');
    expect(inventoryProductsService.getInventoryProducts).toHaveBeenCalledWith(
      query,
    );
  });

  it('passes the item id of the path and the query to the ledger', async () => {
    const query = { limit: 5 } as never;
    inventoryProductsService.getProductLedger.mockResolvedValue('ledger');

    expect(await controller.getProductLedger('item-id', query)).toBe('ledger');
    expect(inventoryProductsService.getProductLedger).toHaveBeenCalledWith(
      'item-id',
      query,
    );
  });

  it.each([
    ['getInventoryProducts', ['inventory:read']],
    ['getProductLedger', ['inventory:read']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        InventoryProductsController.prototype[handler],
      ),
    ).toEqual(permissions);
  });

  it.each(['getInventoryProducts', 'getProductLedger'] as const)(
    'keeps %s behind a JWT',
    (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          InventoryProductsController.prototype[handler],
        ),
      ).toBeUndefined();
    },
  );
});
