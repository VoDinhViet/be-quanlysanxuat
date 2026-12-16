import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { BusinessPartnersSummaryService } from './business-partners-summary.service.js';
import { BusinessPartnersController } from './business-partners.controller.js';
import { BusinessPartnersService } from './business-partners.service.js';

describe('BusinessPartnersController', () => {
  let controller: BusinessPartnersController;
  let businessPartnersService: Record<keyof BusinessPartnersService, Mock>;
  let businessPartnersSummaryService: Record<
    keyof BusinessPartnersSummaryService,
    Mock
  >;
  const caller = {
    userId: 'caller-user-id',
    sub: 'caller-credential-id',
  } as never;

  beforeEach(async () => {
    businessPartnersService = {
      getBusinessPartners: vi.fn(),
      getBusinessPartnerOptions: vi.fn(),
      getBusinessPartner: vi.fn(),
      getPartnerPeople: vi.fn(),
      createBusinessPartner: vi.fn(),
      updateBusinessPartner: vi.fn(),
      deleteBusinessPartner: vi.fn(),
    };
    businessPartnersSummaryService = { getBusinessPartnerStatusStats: vi.fn() };
    const moduleRef = await Test.createTestingModule({
      controllers: [BusinessPartnersController],
      providers: [
        { provide: BusinessPartnersService, useValue: businessPartnersService },
        {
          provide: BusinessPartnersSummaryService,
          useValue: businessPartnersSummaryService,
        },
      ],
    }).compile();
    controller = moduleRef.get(BusinessPartnersController);
  });

  it('passes the query to the list, options and status stats', async () => {
    const listQuery = { limit: 5, page: 2, q: 'kh' } as never;

    await controller.getBusinessPartners(listQuery);
    await controller.getBusinessPartnerOptions({ q: 'kh' });
    await controller.getBusinessPartnerStatusStats({});

    expect(businessPartnersService.getBusinessPartners).toHaveBeenCalledWith(
      listQuery,
    );
    expect(
      businessPartnersService.getBusinessPartnerOptions,
    ).toHaveBeenCalledWith({
      q: 'kh',
    });
    expect(
      businessPartnersSummaryService.getBusinessPartnerStatusStats,
    ).toHaveBeenCalledWith({});
  });

  it('passes the partner id to detail, people, update and delete', async () => {
    await controller.getBusinessPartner('partner-id');
    await controller.getPartnerPeople('partner-id');
    await controller.updateBusinessPartner('partner-id', { name: 'Mới' });
    await controller.deleteBusinessPartner('partner-id');

    expect(businessPartnersService.getBusinessPartner).toHaveBeenCalledWith(
      'partner-id',
    );
    expect(businessPartnersService.getPartnerPeople).toHaveBeenCalledWith(
      'partner-id',
    );
    expect(businessPartnersService.updateBusinessPartner).toHaveBeenCalledWith(
      'partner-id',
      {
        name: 'Mới',
      },
    );
    expect(businessPartnersService.deleteBusinessPartner).toHaveBeenCalledWith(
      'partner-id',
    );
  });

  it('passes the user id of the caller, not the credential id, when creating a partner', async () => {
    const body = { code: 'KH', name: 'Khách', partnerGroupId: 'group-id' };

    await controller.createBusinessPartner(body, caller);

    expect(businessPartnersService.createBusinessPartner).toHaveBeenCalledWith(
      body,
      'caller-user-id',
    );
  });

  it.each([
    ['getBusinessPartners', ['business-partners:read']],
    ['getBusinessPartnerOptions', ['business-partners:read']],
    ['getBusinessPartnerStatusStats', ['business-partners:read']],
    ['getBusinessPartner', ['business-partners:read']],
    ['getPartnerPeople', ['business-partners:read']],
    ['createBusinessPartner', ['business-partners:create']],
    ['updateBusinessPartner', ['business-partners:update']],
    ['deleteBusinessPartner', ['business-partners:delete']],
  ] as const)(
    'guards %s with %j and requires a token',
    (handler, permissions) => {
      const route = BusinessPartnersController.prototype[handler];

      expect(Reflect.getMetadata(PERMISSIONS_KEY, route)).toEqual(permissions);
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, route)).toBeUndefined();
    },
  );
});
