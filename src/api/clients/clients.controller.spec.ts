import { Test } from '@nestjs/testing';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { ClientsSummaryService } from './clients-summary.service';
import { ClientsController } from './clients.controller';
import { ClientsService } from './clients.service';

describe('ClientsController', () => {
  let controller: ClientsController;
  let clientsService: Record<keyof ClientsService, jest.Mock>;
  let clientsSummaryService: Record<keyof ClientsSummaryService, jest.Mock>;
  const caller = {
    userId: 'caller-user-id',
    sub: 'caller-credential-id',
  } as never;

  beforeEach(async () => {
    clientsService = {
      getClients: jest.fn(),
      getClientOptions: jest.fn(),
      getClient: jest.fn(),
      getClientContacts: jest.fn(),
      createClient: jest.fn(),
      updateClient: jest.fn(),
      deleteClient: jest.fn(),
    };
    clientsSummaryService = { getClientStatusStats: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      controllers: [ClientsController],
      providers: [
        { provide: ClientsService, useValue: clientsService },
        { provide: ClientsSummaryService, useValue: clientsSummaryService },
      ],
    }).compile();
    controller = moduleRef.get(ClientsController);
  });

  it('passes the query to the list, options and status stats', async () => {
    const listQuery = { limit: 5, page: 2, q: 'kh' } as never;

    await controller.getClients(listQuery);
    await controller.getClientOptions({ q: 'kh' });
    await controller.getClientStatusStats({});

    expect(clientsService.getClients).toHaveBeenCalledWith(listQuery);
    expect(clientsService.getClientOptions).toHaveBeenCalledWith({ q: 'kh' });
    expect(clientsSummaryService.getClientStatusStats).toHaveBeenCalledWith({});
  });

  it('passes the client id to detail, contacts, update and delete', async () => {
    await controller.getClient('client-id');
    await controller.getClientContacts('client-id');
    await controller.updateClient('client-id', { name: 'Mới' });
    await controller.deleteClient('client-id');

    expect(clientsService.getClient).toHaveBeenCalledWith('client-id');
    expect(clientsService.getClientContacts).toHaveBeenCalledWith('client-id');
    expect(clientsService.updateClient).toHaveBeenCalledWith('client-id', {
      name: 'Mới',
    });
    expect(clientsService.deleteClient).toHaveBeenCalledWith('client-id');
  });

  it('passes the user id of the caller, not the credential id, when creating a client', async () => {
    const body = { code: 'KH', name: 'Khách', clientGroupId: 'group-id' };

    await controller.createClient(body, caller);

    expect(clientsService.createClient).toHaveBeenCalledWith(
      body,
      'caller-user-id',
    );
  });

  it.each([
    ['getClients', ['clients:read']],
    ['getClientOptions', ['clients:read']],
    ['getClientStatusStats', ['clients:read']],
    ['getClient', ['clients:read']],
    ['getClientContacts', ['clients:read']],
    ['createClient', ['clients:create']],
    ['updateClient', ['clients:update']],
    ['deleteClient', ['clients:delete']],
  ] as const)(
    'guards %s with %j and requires a token',
    (handler, permissions) => {
      const route = ClientsController.prototype[handler];

      expect(Reflect.getMetadata(PERMISSIONS_KEY, route)).toEqual(permissions);
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, route)).toBeUndefined();
    },
  );
});
