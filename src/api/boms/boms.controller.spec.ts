import { Test } from '@nestjs/testing';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { BomsController } from './boms.controller';
import { BomsService } from './boms.service';

describe('BomsController', () => {
  let controller: BomsController;
  let bomsService: {
    getBomItems: jest.Mock;
    createBomItem: jest.Mock;
    updateBomItem: jest.Mock;
    deleteBomItem: jest.Mock;
  };
  const caller = { userId: 'caller-user-id' } as never;

  beforeEach(async () => {
    bomsService = {
      getBomItems: jest.fn(),
      createBomItem: jest.fn(),
      updateBomItem: jest.fn(),
      deleteBomItem: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [BomsController],
      providers: [{ provide: BomsService, useValue: bomsService }],
    }).compile();
    controller = moduleRef.get(BomsController);
  });

  it('passes the product id to the tree read', async () => {
    bomsService.getBomItems.mockResolvedValue([]);

    await expect(controller.getBomItems('item-id')).resolves.toEqual([]);

    expect(bomsService.getBomItems).toHaveBeenCalledWith('item-id');
  });

  it('passes the body and the caller user id when creating a node', async () => {
    const body = { type: 'COMPONENT', code: 'A', name: 'A', quantity: 1 };

    await controller.createBomItem('item-id', body as never, caller);

    expect(bomsService.createBomItem).toHaveBeenCalledWith(
      'item-id',
      body,
      'caller-user-id',
    );
  });

  it('passes the ids and body when updating a node, without the caller', async () => {
    await controller.updateBomItem('item-id', 'node-id', { quantity: 3 });

    expect(bomsService.updateBomItem).toHaveBeenCalledWith(
      'item-id',
      'node-id',
      { quantity: 3 },
    );
  });

  it('passes the ids and the caller user id when deleting a node', async () => {
    await controller.deleteBomItem('item-id', 'node-id', caller);

    expect(bomsService.deleteBomItem).toHaveBeenCalledWith(
      'item-id',
      'node-id',
      'caller-user-id',
    );
  });

  it.each([
    ['getBomItems', ['items:read']],
    ['createBomItem', ['items:bom-manage']],
    ['updateBomItem', ['items:bom-manage']],
    ['deleteBomItem', ['items:bom-manage']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, BomsController.prototype[handler]),
    ).toEqual(permissions);
  });

  it.each([
    'getBomItems',
    'createBomItem',
    'updateBomItem',
    'deleteBomItem',
  ] as const)('keeps %s behind login', (handler) => {
    expect(
      Reflect.getMetadata(IS_PUBLIC_KEY, BomsController.prototype[handler]),
    ).toBeUndefined();
  });
});
