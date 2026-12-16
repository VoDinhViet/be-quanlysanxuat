import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PartnerGroupsController } from './partner-groups.controller.js';
import { PartnerGroupsService } from './partner-groups.service.js';

describe('PartnerGroupsController', () => {
  let controller: PartnerGroupsController;
  let partnerGroupsService: Record<keyof PartnerGroupsService, Mock>;

  beforeEach(async () => {
    partnerGroupsService = { getPartnerGroups: vi.fn() };
    const moduleRef = await Test.createTestingModule({
      controllers: [PartnerGroupsController],
      providers: [
        { provide: PartnerGroupsService, useValue: partnerGroupsService },
      ],
    }).compile();
    controller = moduleRef.get(PartnerGroupsController);
  });

  it('passes the query to the service', async () => {
    const query = { limit: 5, page: 1, q: 'vip' } as never;

    await controller.getPartnerGroups(query);

    expect(partnerGroupsService.getPartnerGroups).toHaveBeenCalledWith(query);
  });

  it.each([['getPartnerGroups']] as const)(
    '%s needs a login, not a permission',
    (handler) => {
      const route = PartnerGroupsController.prototype[handler];

      expect(Reflect.getMetadata(IS_PUBLIC_KEY, route)).toBeUndefined();
      expect(Reflect.getMetadata(PERMISSIONS_KEY, route)).toBeUndefined();
    },
  );
});
