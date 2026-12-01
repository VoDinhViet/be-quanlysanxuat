import { Test } from '@nestjs/testing';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { ClientGroupsController } from './client-groups.controller';
import { ClientGroupsService } from './client-groups.service';

describe('ClientGroupsController', () => {
  let controller: ClientGroupsController;
  let clientGroupsService: Record<keyof ClientGroupsService, jest.Mock>;

  beforeEach(async () => {
    clientGroupsService = { getClientGroups: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      controllers: [ClientGroupsController],
      providers: [
        { provide: ClientGroupsService, useValue: clientGroupsService },
      ],
    }).compile();
    controller = moduleRef.get(ClientGroupsController);
  });

  it('passes the query to the service', async () => {
    const query = { limit: 5, page: 1, q: 'vip' } as never;

    await controller.getClientGroups(query);

    expect(clientGroupsService.getClientGroups).toHaveBeenCalledWith(query);
  });

  it.each([['getClientGroups']] as const)(
    '%s needs a login, not a permission',
    (handler) => {
      const route = ClientGroupsController.prototype[handler];

      expect(Reflect.getMetadata(IS_PUBLIC_KEY, route)).toBeUndefined();
      expect(Reflect.getMetadata(PERMISSIONS_KEY, route)).toBeUndefined();
    },
  );
});
