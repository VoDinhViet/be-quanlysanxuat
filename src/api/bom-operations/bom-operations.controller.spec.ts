import { Test } from '@nestjs/testing';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { BomOperationsController } from './bom-operations.controller';
import { BomOperationsService } from './bom-operations.service';

describe('BomOperationsController', () => {
  let controller: BomOperationsController;
  let bomOperationsService: {
    getBomOperations: jest.Mock;
    createBomOperation: jest.Mock;
    updateBomOperation: jest.Mock;
    deleteBomOperation: jest.Mock;
  };
  const caller = { userId: 'caller-user-id' } as never;

  beforeEach(async () => {
    bomOperationsService = {
      getBomOperations: jest.fn(),
      createBomOperation: jest.fn(),
      updateBomOperation: jest.fn(),
      deleteBomOperation: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [BomOperationsController],
      providers: [
        { provide: BomOperationsService, useValue: bomOperationsService },
      ],
    }).compile();
    controller = moduleRef.get(BomOperationsController);
  });

  it('passes both ids and the query to the list', async () => {
    const query = { q: 'cat' };

    await controller.getBomOperations('item-id', 'node-id', query as never);

    expect(bomOperationsService.getBomOperations).toHaveBeenCalledWith(
      'item-id',
      'node-id',
      query,
    );
  });

  it('passes the ids, body and caller user id when creating a step', async () => {
    const body = { operationId: 'operation-id', sortOrder: 1 };

    await controller.createBomOperation('item-id', 'node-id', body, caller);

    expect(bomOperationsService.createBomOperation).toHaveBeenCalledWith(
      'item-id',
      'node-id',
      body,
      'caller-user-id',
    );
  });

  it('passes the ids, body and caller user id when updating a step', async () => {
    await controller.updateBomOperation(
      'item-id',
      'node-id',
      'step-id',
      { sortOrder: 3 },
      caller,
    );

    expect(bomOperationsService.updateBomOperation).toHaveBeenCalledWith(
      'item-id',
      'node-id',
      'step-id',
      { sortOrder: 3 },
      'caller-user-id',
    );
  });

  it('passes the ids and caller user id when deleting a step', async () => {
    await controller.deleteBomOperation(
      'item-id',
      'node-id',
      'step-id',
      caller,
    );

    expect(bomOperationsService.deleteBomOperation).toHaveBeenCalledWith(
      'item-id',
      'node-id',
      'step-id',
      'caller-user-id',
    );
  });

  it.each([
    ['getBomOperations', ['items:read']],
    ['createBomOperation', ['items:bom-manage']],
    ['updateBomOperation', ['items:bom-manage']],
    ['deleteBomOperation', ['items:bom-manage']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        BomOperationsController.prototype[handler],
      ),
    ).toEqual(permissions);
  });

  it.each([
    'getBomOperations',
    'createBomOperation',
    'updateBomOperation',
    'deleteBomOperation',
  ] as const)('keeps %s behind login', (handler) => {
    expect(
      Reflect.getMetadata(
        IS_PUBLIC_KEY,
        BomOperationsController.prototype[handler],
      ),
    ).toBeUndefined();
  });
});
