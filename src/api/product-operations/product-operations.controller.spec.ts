import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { ProductOperationsController } from './product-operations.controller.js';
import { ProductOperationsService } from './product-operations.service.js';

describe('ProductOperationsController', () => {
  let controller: ProductOperationsController;
  let productOperationsService: {
    getProductOperations: Mock;
    createProductOperation: Mock;
    updateProductOperation: Mock;
    deleteProductOperation: Mock;
  };
  const caller = { userId: 'caller-user-id' } as never;

  beforeEach(async () => {
    productOperationsService = {
      getProductOperations: vi.fn(),
      createProductOperation: vi.fn(),
      updateProductOperation: vi.fn(),
      deleteProductOperation: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [ProductOperationsController],
      providers: [
        {
          provide: ProductOperationsService,
          useValue: productOperationsService,
        },
      ],
    }).compile();
    controller = moduleRef.get(ProductOperationsController);
  });

  it('passes the product id and the query to the list', async () => {
    const query = { q: 'cat' };

    await controller.getProductOperations('item-id', query as never);

    expect(productOperationsService.getProductOperations).toHaveBeenCalledWith(
      'item-id',
      query,
    );
  });

  it('passes the product id, body and caller user id when creating a step', async () => {
    const body = { operationId: 'operation-id' };

    await controller.createProductOperation('item-id', body, caller);

    expect(
      productOperationsService.createProductOperation,
    ).toHaveBeenCalledWith('item-id', body, 'caller-user-id');
  });

  it('passes the ids, body and caller user id when updating a step', async () => {
    await controller.updateProductOperation(
      'item-id',
      'step-id',
      { note: 'x' },
      caller,
    );

    expect(
      productOperationsService.updateProductOperation,
    ).toHaveBeenCalledWith(
      'item-id',
      'step-id',
      { note: 'x' },
      'caller-user-id',
    );
  });

  it('passes the ids and caller user id when deleting a step', async () => {
    await controller.deleteProductOperation('item-id', 'step-id', caller);

    expect(
      productOperationsService.deleteProductOperation,
    ).toHaveBeenCalledWith('item-id', 'step-id', 'caller-user-id');
  });

  it.each([
    ['getProductOperations', ['items:read']],
    ['createProductOperation', ['items:bom-manage']],
    ['updateProductOperation', ['items:bom-manage']],
    ['deleteProductOperation', ['items:bom-manage']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ProductOperationsController.prototype[handler],
      ),
    ).toEqual(permissions);
  });

  it.each([
    'getProductOperations',
    'createProductOperation',
    'updateProductOperation',
    'deleteProductOperation',
  ] as const)('keeps %s behind login', (handler) => {
    expect(
      Reflect.getMetadata(
        IS_PUBLIC_KEY,
        ProductOperationsController.prototype[handler],
      ),
    ).toBeUndefined();
  });
});
