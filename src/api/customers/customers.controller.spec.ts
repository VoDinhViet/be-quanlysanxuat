import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { CustomersSummaryService } from './customers-summary.service.js';
import { CustomersController } from './customers.controller.js';
import { CustomersService } from './customers.service.js';

describe('CustomersController', () => {
  let controller: CustomersController;
  let customersService: Record<keyof CustomersService, Mock>;
  let customersSummaryService: Record<keyof CustomersSummaryService, Mock>;
  const caller = {
    userId: 'caller-user-id',
    sub: 'caller-credential-id',
  } as never;

  beforeEach(async () => {
    customersService = {
      getCustomers: vi.fn(),
      getCustomerOptions: vi.fn(),
      getCustomer: vi.fn(),
      getCustomerContacts: vi.fn(),
      createCustomer: vi.fn(),
      updateCustomer: vi.fn(),
      deleteCustomer: vi.fn(),
    };
    customersSummaryService = { getCustomerStatusStats: vi.fn() };
    const moduleRef = await Test.createTestingModule({
      controllers: [CustomersController],
      providers: [
        { provide: CustomersService, useValue: customersService },
        { provide: CustomersSummaryService, useValue: customersSummaryService },
      ],
    }).compile();
    controller = moduleRef.get(CustomersController);
  });

  it('passes the query to the list, options and status stats', async () => {
    const listQuery = { limit: 5, page: 2, q: 'kh' } as never;

    await controller.getCustomers(listQuery);
    await controller.getCustomerOptions({ q: 'kh' });
    await controller.getCustomerStatusStats({});

    expect(customersService.getCustomers).toHaveBeenCalledWith(listQuery);
    expect(customersService.getCustomerOptions).toHaveBeenCalledWith({
      q: 'kh',
    });
    expect(customersSummaryService.getCustomerStatusStats).toHaveBeenCalledWith(
      {},
    );
  });

  it('passes the customer id to detail, contacts, update and delete', async () => {
    await controller.getCustomer('customer-id');
    await controller.getCustomerContacts('customer-id');
    await controller.updateCustomer('customer-id', { name: 'Mới' });
    await controller.deleteCustomer('customer-id');

    expect(customersService.getCustomer).toHaveBeenCalledWith('customer-id');
    expect(customersService.getCustomerContacts).toHaveBeenCalledWith(
      'customer-id',
    );
    expect(customersService.updateCustomer).toHaveBeenCalledWith(
      'customer-id',
      {
        name: 'Mới',
      },
    );
    expect(customersService.deleteCustomer).toHaveBeenCalledWith('customer-id');
  });

  it('passes the user id of the caller, not the credential id, when creating a customer', async () => {
    const body = { code: 'KH', name: 'Khách', customerGroupId: 'group-id' };

    await controller.createCustomer(body, caller);

    expect(customersService.createCustomer).toHaveBeenCalledWith(
      body,
      'caller-user-id',
    );
  });

  it.each([
    ['getCustomers', ['customers:read']],
    ['getCustomerOptions', ['customers:read']],
    ['getCustomerStatusStats', ['customers:read']],
    ['getCustomer', ['customers:read']],
    ['getCustomerContacts', ['customers:read']],
    ['createCustomer', ['customers:create']],
    ['updateCustomer', ['customers:update']],
    ['deleteCustomer', ['customers:delete']],
  ] as const)(
    'guards %s with %j and requires a token',
    (handler, permissions) => {
      const route = CustomersController.prototype[handler];

      expect(Reflect.getMetadata(PERMISSIONS_KEY, route)).toEqual(permissions);
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, route)).toBeUndefined();
    },
  );
});
