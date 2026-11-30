import { Test } from '@nestjs/testing';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { SupplierGroupsController } from './supplier-groups.controller';
import { SupplierGroupsService } from './supplier-groups.service';

describe('SupplierGroupsController', () => {
  let controller: SupplierGroupsController;
  let supplierGroupsService: { getSupplierGroups: jest.Mock };

  beforeEach(async () => {
    supplierGroupsService = { getSupplierGroups: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      controllers: [SupplierGroupsController],
      providers: [
        { provide: SupplierGroupsService, useValue: supplierGroupsService },
      ],
    }).compile();
    controller = moduleRef.get(SupplierGroupsController);
  });

  it('passes the query to the list', async () => {
    const query = { q: 'nvl', limit: 5, page: 1 } as never;

    await controller.getSupplierGroups(query);

    expect(supplierGroupsService.getSupplierGroups).toHaveBeenCalledWith(query);
  });

  it('keeps the list public and with no permission code', () => {
    const handler = SupplierGroupsController.prototype['getSupplierGroups'];

    expect(Reflect.getMetadata(IS_PUBLIC_KEY, handler)).toBe(true);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toBeUndefined();
  });
});
