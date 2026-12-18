import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { BomsController } from './boms.controller.js';
import { BomsService } from './boms.service.js';

describe('BomsController', () => {
  let controller: BomsController;
  let bomsService: {
    getBomLines: Mock;
    getProductsUsingItem: Mock;
    createBomLine: Mock;
    updateBomLine: Mock;
    deleteBomLine: Mock;
  };
  const caller = { userId: 'caller-user-id' } as never;

  beforeEach(async () => {
    bomsService = {
      getBomLines: vi.fn(),
      getProductsUsingItem: vi.fn(),
      createBomLine: vi.fn(),
      updateBomLine: vi.fn(),
      deleteBomLine: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [BomsController],
      providers: [{ provide: BomsService, useValue: bomsService }],
    }).compile();
    controller = moduleRef.get(BomsController);
  });

  it('passes the product id to the line list', async () => {
    bomsService.getBomLines.mockResolvedValue([]);

    await expect(controller.getBomLines('item-id')).resolves.toEqual([]);

    expect(bomsService.getBomLines).toHaveBeenCalledWith('item-id');
  });

  it('passes the item id to the used-in list', async () => {
    await controller.getProductsUsingItem('item-id');

    expect(bomsService.getProductsUsingItem).toHaveBeenCalledWith('item-id');
  });

  it('passes the body and the caller user id when creating a line', async () => {
    const body = {
      itemId: 'supply-id',
      quantity: 1,
      productOperationId: 'product-operation-id',
    };

    await controller.createBomLine('item-id', body, caller);

    expect(bomsService.createBomLine).toHaveBeenCalledWith(
      'item-id',
      body,
      'caller-user-id',
    );
  });

  it('passes the ids and body when updating a line, without the caller', async () => {
    await controller.updateBomLine('item-id', 'line-id', { quantity: 3 });

    expect(bomsService.updateBomLine).toHaveBeenCalledWith(
      'item-id',
      'line-id',
      { quantity: 3 },
    );
  });

  it('passes the ids and the caller user id when deleting a line', async () => {
    await controller.deleteBomLine('item-id', 'line-id', caller);

    expect(bomsService.deleteBomLine).toHaveBeenCalledWith(
      'item-id',
      'line-id',
      'caller-user-id',
    );
  });

  it.each([
    ['getBomLines', ['items:read']],
    ['getProductsUsingItem', ['items:read']],
    ['createBomLine', ['items:bom-manage']],
    ['updateBomLine', ['items:bom-manage']],
    ['deleteBomLine', ['items:bom-manage']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, BomsController.prototype[handler]),
    ).toEqual(permissions);
  });

  it.each([
    'getBomLines',
    'getProductsUsingItem',
    'createBomLine',
    'updateBomLine',
    'deleteBomLine',
  ] as const)('keeps %s behind login', (handler) => {
    expect(
      Reflect.getMetadata(IS_PUBLIC_KEY, BomsController.prototype[handler]),
    ).toBeUndefined();
  });
});
