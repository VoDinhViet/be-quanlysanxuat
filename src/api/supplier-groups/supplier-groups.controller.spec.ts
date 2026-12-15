import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { SupplierGroupsController } from './supplier-groups.controller.js';
import { SupplierGroupsService } from './supplier-groups.service.js';

describe('SupplierGroupsController', () => {
  let controller: SupplierGroupsController;
  let supplierGroupsService: { getSupplierGroups: Mock };

  beforeEach(async () => {
    supplierGroupsService = { getSupplierGroups: vi.fn() };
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

  it('needs a login but no permission code for the list', () => {
    const handler = SupplierGroupsController.prototype['getSupplierGroups'];

    expect(Reflect.getMetadata(IS_PUBLIC_KEY, handler)).toBeUndefined();
    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toBeUndefined();
  });
});
