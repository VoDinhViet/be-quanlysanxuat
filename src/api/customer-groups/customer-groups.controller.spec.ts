import { Test } from '@nestjs/testing';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { CustomerGroupsController } from './customer-groups.controller';
import { CustomerGroupsService } from './customer-groups.service';

describe('CustomerGroupsController', () => {
  let controller: CustomerGroupsController;
  let customerGroupsService: Record<keyof CustomerGroupsService, jest.Mock>;

  beforeEach(async () => {
    customerGroupsService = { getCustomerGroups: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      controllers: [CustomerGroupsController],
      providers: [
        { provide: CustomerGroupsService, useValue: customerGroupsService },
      ],
    }).compile();
    controller = moduleRef.get(CustomerGroupsController);
  });

  it('passes the query to the service', async () => {
    const query = { limit: 5, page: 1, q: 'vip' } as never;

    await controller.getCustomerGroups(query);

    expect(customerGroupsService.getCustomerGroups).toHaveBeenCalledWith(query);
  });

  it.each([['getCustomerGroups']] as const)(
    '%s needs a login, not a permission',
    (handler) => {
      const route = CustomerGroupsController.prototype[handler];

      expect(Reflect.getMetadata(IS_PUBLIC_KEY, route)).toBeUndefined();
      expect(Reflect.getMetadata(PERMISSIONS_KEY, route)).toBeUndefined();
    },
  );
});
