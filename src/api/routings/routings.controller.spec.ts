import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { RoutingsController } from './routings.controller.js';
import { RoutingsService } from './routings.service.js';

describe('RoutingsController', () => {
  let controller: RoutingsController;
  let routingsService: {
    getRoutingOperations: Mock;
    createRoutingOperation: Mock;
    updateRoutingOperation: Mock;
    deleteRoutingOperation: Mock;
  };
  const caller = { userId: 'caller-user-id' } as never;

  beforeEach(async () => {
    routingsService = {
      getRoutingOperations: vi.fn(),
      createRoutingOperation: vi.fn(),
      updateRoutingOperation: vi.fn(),
      deleteRoutingOperation: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [RoutingsController],
      providers: [{ provide: RoutingsService, useValue: routingsService }],
    }).compile();
    controller = moduleRef.get(RoutingsController);
  });

  it('passes the product id and the query to the list', async () => {
    const query = { q: 'cat' };

    await controller.getRoutingOperations('item-id', query as never);

    expect(routingsService.getRoutingOperations).toHaveBeenCalledWith(
      'item-id',
      query,
    );
  });

  it('passes the product id, body and caller user id when creating a step', async () => {
    const body = { operationId: 'operation-id' };

    await controller.createRoutingOperation('item-id', body, caller);

    expect(routingsService.createRoutingOperation).toHaveBeenCalledWith(
      'item-id',
      body,
      'caller-user-id',
    );
  });

  it('passes the ids, body and caller user id when updating a step', async () => {
    await controller.updateRoutingOperation(
      'item-id',
      'step-id',
      { note: 'x' },
      caller,
    );

    expect(routingsService.updateRoutingOperation).toHaveBeenCalledWith(
      'item-id',
      'step-id',
      { note: 'x' },
      'caller-user-id',
    );
  });

  it('passes the ids and caller user id when deleting a step', async () => {
    await controller.deleteRoutingOperation('item-id', 'step-id', caller);

    expect(routingsService.deleteRoutingOperation).toHaveBeenCalledWith(
      'item-id',
      'step-id',
      'caller-user-id',
    );
  });

  it.each([
    ['getRoutingOperations', ['items:read']],
    ['createRoutingOperation', ['items:bom-manage']],
    ['updateRoutingOperation', ['items:bom-manage']],
    ['deleteRoutingOperation', ['items:bom-manage']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        RoutingsController.prototype[handler],
      ),
    ).toEqual(permissions);
  });

  it.each([
    'getRoutingOperations',
    'createRoutingOperation',
    'updateRoutingOperation',
    'deleteRoutingOperation',
  ] as const)('keeps %s behind login', (handler) => {
    expect(
      Reflect.getMetadata(IS_PUBLIC_KEY, RoutingsController.prototype[handler]),
    ).toBeUndefined();
  });
});
