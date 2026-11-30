import { Test } from '@nestjs/testing';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

describe('UsersController', () => {
  let controller: UsersController;
  let usersService: Record<
    | 'getCurrentUser'
    | 'getCurrentPermissions'
    | 'getUsers'
    | 'getUserOptions'
    | 'exportUsers'
    | 'getUser'
    | 'createUser'
    | 'updateUser'
    | 'assignRole',
    jest.Mock
  >;
  const caller = { sub: 'credential-id', userId: 'user-id' } as never;

  beforeEach(async () => {
    usersService = {
      getCurrentUser: jest.fn(),
      getCurrentPermissions: jest.fn(),
      getUsers: jest.fn(),
      getUserOptions: jest.fn(),
      exportUsers: jest.fn(),
      getUser: jest.fn(),
      createUser: jest.fn(),
      updateUser: jest.fn(),
      assignRole: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [{ provide: UsersService, useValue: usersService }],
    }).compile();
    controller = moduleRef.get(UsersController);
  });

  it('reads the profile and permissions of the credential in the token', async () => {
    await controller.getCurrentUser(caller);
    await controller.getCurrentPermissions(caller);

    expect(usersService.getCurrentUser).toHaveBeenCalledWith('credential-id');
    expect(usersService.getCurrentPermissions).toHaveBeenCalledWith(
      'credential-id',
    );
  });

  it('passes the credential id and the user id of the caller when creating a user', async () => {
    const body = { fullName: 'A' } as never;

    await controller.createUser(body, caller);

    expect(usersService.createUser).toHaveBeenCalledWith(
      body,
      'credential-id',
      'user-id',
    );
  });

  it('passes the credential id of the caller when updating a user or assigning a role', async () => {
    await controller.updateUser('target-user', { note: 'x' }, caller);
    await controller.assignRole('target-user', { roleId: 'role-id' }, caller);

    expect(usersService.updateUser).toHaveBeenCalledWith(
      'target-user',
      { note: 'x' },
      'credential-id',
    );
    expect(usersService.assignRole).toHaveBeenCalledWith(
      'target-user',
      { roleId: 'role-id' },
      'credential-id',
    );
  });

  it('hands list, options, export and detail queries to the service', async () => {
    const query = { limit: 10, page: 1 } as never;

    await controller.getUsers(query);
    await controller.getUserOptions({ q: 'a' });
    await controller.exportUsers({ q: 'a' });
    await controller.getUser('target-user');

    expect(usersService.getUsers).toHaveBeenCalledWith(query);
    expect(usersService.getUserOptions).toHaveBeenCalledWith({ q: 'a' });
    expect(usersService.exportUsers).toHaveBeenCalledWith({ q: 'a' });
    expect(usersService.getUser).toHaveBeenCalledWith('target-user');
  });

  it.each([
    ['getUsers', ['users:update']],
    ['exportUsers', ['users:update']],
    ['getUser', ['users:update']],
    ['createUser', ['users:create']],
    ['updateUser', ['users:update']],
    ['assignRole', ['roles:update']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, UsersController.prototype[handler]),
    ).toEqual(permissions);
  });

  it.each([
    'getCurrentUser',
    'getCurrentPermissions',
    'getUserOptions',
  ] as const)('needs only a token for %s, no permission code', (handler) => {
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, UsersController.prototype[handler]),
    ).toBeUndefined();
  });
});
