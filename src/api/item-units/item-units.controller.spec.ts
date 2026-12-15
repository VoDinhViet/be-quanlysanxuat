import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { ItemUnitsController } from './item-units.controller.js';
import { ItemUnitsService } from './item-units.service.js';

describe('ItemUnitsController', () => {
  let controller: ItemUnitsController;
  let itemUnitsService: Record<keyof ItemUnitsService, Mock>;

  beforeEach(async () => {
    itemUnitsService = {
      getItemUnits: vi.fn(),
      createItemUnit: vi.fn(),
      updateItemUnit: vi.fn(),
      deleteItemUnit: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [ItemUnitsController],
      providers: [{ provide: ItemUnitsService, useValue: itemUnitsService }],
    }).compile();
    controller = moduleRef.get(ItemUnitsController);
  });

  it('passes the item id to the list and to create with the body', async () => {
    const body = { unitId: 'unit-id', conversionFactor: 12 };

    await controller.getItemUnits('item-id');
    await controller.createItemUnit('item-id', body);

    expect(itemUnitsService.getItemUnits).toHaveBeenCalledWith('item-id');
    expect(itemUnitsService.createItemUnit).toHaveBeenCalledWith(
      'item-id',
      body,
    );
  });

  it('passes the item id and unit id to update and delete', async () => {
    await controller.updateItemUnit('item-id', 'unit-id', {
      conversionFactor: 24,
    });
    await controller.deleteItemUnit('item-id', 'unit-id');

    expect(itemUnitsService.updateItemUnit).toHaveBeenCalledWith(
      'item-id',
      'unit-id',
      { conversionFactor: 24 },
    );
    expect(itemUnitsService.deleteItemUnit).toHaveBeenCalledWith(
      'item-id',
      'unit-id',
    );
  });

  it.each([
    ['getItemUnits', ['items:read']],
    ['createItemUnit', ['items:update']],
    ['updateItemUnit', ['items:update']],
    ['deleteItemUnit', ['items:update']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ItemUnitsController.prototype[handler],
      ),
    ).toEqual(permissions);
  });

  it.each([
    'getItemUnits',
    'createItemUnit',
    'updateItemUnit',
    'deleteItemUnit',
  ] as const)('does not make %s public', (handler) => {
    expect(
      Reflect.getMetadata(
        IS_PUBLIC_KEY,
        ItemUnitsController.prototype[handler],
      ),
    ).toBeUndefined();
  });
});
