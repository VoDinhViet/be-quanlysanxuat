import { Test } from '@nestjs/testing';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { RoutingsController } from './routings.controller';
import { RoutingsService } from './routings.service';

describe('RoutingsController', () => {
  let controller: RoutingsController;
  let routingsService: {
    getOperations: jest.Mock;
    createOperation: jest.Mock;
    updateOperation: jest.Mock;
    deleteOperation: jest.Mock;
  };
  const caller = { userId: 'caller-user-id' } as never;

  beforeEach(async () => {
    routingsService = {
      getOperations: jest.fn(),
      createOperation: jest.fn(),
      updateOperation: jest.fn(),
      deleteOperation: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [RoutingsController],
      providers: [{ provide: RoutingsService, useValue: routingsService }],
    }).compile();
    controller = moduleRef.get(RoutingsController);
  });

  it('passes the product id and the query to the list', async () => {
    const query = { q: 'cat' };

    await controller.getOperations('item-id', query as never);

    expect(routingsService.getOperations).toHaveBeenCalledWith(
      'item-id',
      query,
    );
  });

  it('passes the product id, body and caller user id when creating a step', async () => {
    const body = { operationId: 'operation-id' };

    await controller.createOperation('item-id', body, caller);

    expect(routingsService.createOperation).toHaveBeenCalledWith(
      'item-id',
      body,
      'caller-user-id',
    );
  });

  it('passes the ids, body and caller user id when updating a step', async () => {
    await controller.updateOperation(
      'item-id',
      'step-id',
      { note: 'x' },
      caller,
    );

    expect(routingsService.updateOperation).toHaveBeenCalledWith(
      'item-id',
      'step-id',
      { note: 'x' },
      'caller-user-id',
    );
  });

  it('passes the ids and caller user id when deleting a step', async () => {
    await controller.deleteOperation('item-id', 'step-id', caller);

    expect(routingsService.deleteOperation).toHaveBeenCalledWith(
      'item-id',
      'step-id',
      'caller-user-id',
    );
  });

  it.each([
    ['getOperations', ['items:read']],
    ['createOperation', ['items:bom-manage']],
    ['updateOperation', ['items:bom-manage']],
    ['deleteOperation', ['items:bom-manage']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        RoutingsController.prototype[handler],
      ),
    ).toEqual(permissions);
  });

  it.each([
    'getOperations',
    'createOperation',
    'updateOperation',
    'deleteOperation',
  ] as const)('keeps %s behind login', (handler) => {
    expect(
      Reflect.getMetadata(IS_PUBLIC_KEY, RoutingsController.prototype[handler]),
    ).toBeUndefined();
  });
});
