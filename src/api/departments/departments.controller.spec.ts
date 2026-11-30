import { Test } from '@nestjs/testing';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { DepartmentsController } from './departments.controller';
import { DepartmentsService } from './departments.service';

describe('DepartmentsController', () => {
  let controller: DepartmentsController;
  let departmentsService: Record<
    | 'getDepartments'
    | 'getDepartment'
    | 'createDepartment'
    | 'updateDepartment'
    | 'deleteDepartment',
    jest.Mock
  >;

  beforeEach(async () => {
    departmentsService = {
      getDepartments: jest.fn(),
      getDepartment: jest.fn(),
      createDepartment: jest.fn(),
      updateDepartment: jest.fn(),
      deleteDepartment: jest.fn(),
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
    'leaves %s open to anyone',
    (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          DepartmentsController.prototype[handler],
        ),
      ).toBe(true);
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
