import { OrderBy } from '../../constants/app.constant.js';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OperationsController } from './operations.controller.js';
import { OperationsService } from './operations.service.js';

describe('OperationsController', () => {
  let controller: OperationsController;
  let operationsService: Record<keyof OperationsService, Mock>;

  beforeEach(async () => {
    operationsService = {
      getOperations: vi.fn(),
      getOperationOptions: vi.fn(),
      getOperation: vi.fn(),
      getOperationAssignments: vi.fn(),
      getOperationAssignmentIds: vi.fn(),
      createOperation: vi.fn(),
      updateOperation: vi.fn(),
      setOperationAssignments: vi.fn(),
      deleteOperation: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [OperationsController],
      providers: [{ provide: OperationsService, useValue: operationsService }],
    }).compile();
    controller = moduleRef.get(OperationsController);
  });

  it('passes the query or the id to the read handlers', async () => {
    const pageQuery = { limit: 10, page: 1, order: OrderBy.ASC };

    await controller.getOperations(pageQuery);
    await controller.getOperationOptions({ q: 'han' });
    await controller.getOperation('operation-id');
    await controller.getOperationAssignments('operation-id', pageQuery);
    await controller.getOperationAssignmentIds('operation-id');

    expect(operationsService.getOperations).toHaveBeenCalledWith(pageQuery);
    expect(operationsService.getOperationOptions).toHaveBeenCalledWith({
      q: 'han',
    });
    expect(operationsService.getOperation).toHaveBeenCalledWith('operation-id');
    expect(operationsService.getOperationAssignments).toHaveBeenCalledWith(
      'operation-id',
      pageQuery,
    );
    expect(operationsService.getOperationAssignmentIds).toHaveBeenCalledWith(
      'operation-id',
    );
  });

  it('stamps a new operation with the userId of the caller, not the sub', async () => {
    const body = { code: 'HAN', name: 'Hàn' };
    const caller = {
      sub: 'credential-id',
      userId: 'user-id',
    } as JwtPayloadType;

    await controller.createOperation(body, caller);

    expect(operationsService.createOperation).toHaveBeenCalledWith(
      body,
      'user-id',
    );
  });

  it('passes the id and body to update, assignments and delete', async () => {
    await controller.updateOperation('operation-id', { name: 'Mới' });
    await controller.setOperationAssignments('operation-id', {
      userIds: ['u1'],
    });
    await controller.deleteOperation('operation-id');

    expect(operationsService.updateOperation).toHaveBeenCalledWith(
      'operation-id',
      { name: 'Mới' },
    );
    expect(operationsService.setOperationAssignments).toHaveBeenCalledWith(
      'operation-id',
      { userIds: ['u1'] },
    );
    expect(operationsService.deleteOperation).toHaveBeenCalledWith(
      'operation-id',
    );
  });

  it.each([
    ['getOperations', ['operations:read']],
    ['getOperationOptions', ['operations:read']],
    ['getOperation', ['operations:read']],
    ['getOperationAssignments', ['operations:read']],
    ['getOperationAssignmentIds', ['operations:read']],
    ['createOperation', ['operations:create']],
    ['updateOperation', ['operations:update']],
    ['setOperationAssignments', ['operations:update']],
    ['deleteOperation', ['operations:delete']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        OperationsController.prototype[handler],
      ),
    ).toEqual(permissions);
  });

  it.each([
    'getOperations',
    'getOperationOptions',
    'getOperation',
    'getOperationAssignments',
    'getOperationAssignmentIds',
    'createOperation',
    'updateOperation',
    'setOperationAssignments',
    'deleteOperation',
  ] as const)('does not make %s public', (handler) => {
    expect(
      Reflect.getMetadata(
        IS_PUBLIC_KEY,
        OperationsController.prototype[handler],
      ),
    ).toBeUndefined();
  });
});
