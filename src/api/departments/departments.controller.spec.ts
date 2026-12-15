import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { DepartmentsController } from './departments.controller.js';
import { DepartmentsService } from './departments.service.js';

describe('DepartmentsController', () => {
  let controller: DepartmentsController;
  let departmentsService: Record<
    | 'getDepartments'
    | 'getDepartment'
    | 'createDepartment'
    | 'updateDepartment'
    | 'deleteDepartment',
    Mock
  >;

  beforeEach(async () => {
    departmentsService = {
      getDepartments: vi.fn(),
      getDepartment: vi.fn(),
      createDepartment: vi.fn(),
      updateDepartment: vi.fn(),
      deleteDepartment: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [DepartmentsController],
      providers: [
        { provide: DepartmentsService, useValue: departmentsService },
      ],
    }).compile();
    controller = moduleRef.get(DepartmentsController);
  });

  it('hands each request to the matching service method with its arguments', async () => {
    const query = { limit: 10, page: 1 } as never;
    const createBody = { code: 'KT', name: 'Kỹ thuật' };

    await controller.getDepartments(query);
    await controller.getDepartment('department-id');
    await controller.createDepartment(createBody);
    await controller.updateDepartment('department-id', { name: 'Mới' });
    await controller.deleteDepartment('department-id');

    expect(departmentsService.getDepartments).toHaveBeenCalledWith(query);
    expect(departmentsService.getDepartment).toHaveBeenCalledWith(
      'department-id',
    );
    expect(departmentsService.createDepartment).toHaveBeenCalledWith(
      createBody,
    );
    expect(departmentsService.updateDepartment).toHaveBeenCalledWith(
      'department-id',
      { name: 'Mới' },
    );
    expect(departmentsService.deleteDepartment).toHaveBeenCalledWith(
      'department-id',
    );
  });

  it.each(['getDepartments', 'getDepartment'] as const)(
    'requires a login but no permission for %s',
    (handler) => {
      const route = DepartmentsController.prototype[handler];

      expect(Reflect.getMetadata(IS_PUBLIC_KEY, route)).toBeUndefined();
      expect(Reflect.getMetadata(PERMISSIONS_KEY, route)).toBeUndefined();
    },
  );

  it.each([
    ['createDepartment', ['departments:create']],
    ['updateDepartment', ['departments:update']],
    ['deleteDepartment', ['departments:delete']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        DepartmentsController.prototype[handler],
      ),
    ).toEqual(permissions);
  });
});
