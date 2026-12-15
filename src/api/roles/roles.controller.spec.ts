import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { RolesController } from './roles.controller.js';
import { RolesService } from './roles.service.js';

describe('RolesController', () => {
  let controller: RolesController;
  let rolesService: Record<keyof RolesService, Mock>;
  const actor = { sub: 'actor-credential-id' } as never;

  beforeEach(async () => {
    rolesService = {
      getRoles: vi.fn(),
      getRole: vi.fn(),
      createRole: vi.fn(),
      updateRole: vi.fn(),
      deleteRole: vi.fn(),
      getPermissionCatalogue: vi.fn(),
      onModuleInit: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [RolesController],
      providers: [{ provide: RolesService, useValue: rolesService }],
    }).compile();
    controller = moduleRef.get(RolesController);
  });

  it('passes the query to the list and the id to detail, update and delete', async () => {
    rolesService.getRoles.mockResolvedValue([]);

    await controller.getRoles({ q: 'qc' });
    await controller.getRole('role-id');
    await controller.updateRole('role-id', { name: 'Mới' }, actor);
    await controller.deleteRole('role-id');

    expect(rolesService.getRoles).toHaveBeenCalledWith({ q: 'qc' });
    expect(rolesService.getRole).toHaveBeenCalledWith('role-id');
    expect(rolesService.updateRole).toHaveBeenCalledWith(
      'role-id',
      { name: 'Mới' },
      'actor-credential-id',
    );
    expect(rolesService.deleteRole).toHaveBeenCalledWith('role-id');
  });

  it('passes the credential id of the caller when creating a role', async () => {
    const body = { code: 'QC', name: 'QC', permissions: [] };

    await controller.createRole(body, actor);

    expect(rolesService.createRole).toHaveBeenCalledWith(
      body,
      'actor-credential-id',
    );
  });

  it.each([
    ['getRoles', ['roles:read']],
    ['getPermissionCatalogue', ['roles:read']],
    ['getRole', ['roles:read']],
    ['createRole', ['roles:create']],
    ['updateRole', ['roles:update']],
    ['deleteRole', ['roles:delete']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, RolesController.prototype[handler]),
    ).toEqual(permissions);
  });
});
