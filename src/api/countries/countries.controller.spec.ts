import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { CountriesController } from './countries.controller.js';
import { CountriesService } from './countries.service.js';

describe('CountriesController', () => {
  let controller: CountriesController;
  let countriesService: Record<keyof CountriesService, Mock>;

  beforeEach(async () => {
    countriesService = { getCountries: vi.fn() };
    const moduleRef = await Test.createTestingModule({
      controllers: [CountriesController],
      providers: [{ provide: CountriesService, useValue: countriesService }],
    }).compile();
    controller = moduleRef.get(CountriesController);
  });

  it('passes the query to the service', async () => {
    countriesService.getCountries.mockResolvedValue([]);

    await controller.getCountries({ q: 'vn' });

    expect(countriesService.getCountries).toHaveBeenCalledWith({ q: 'vn' });
  });

  it.each([['getCountries']] as const)(
    '%s needs a login, not a permission',
    (handler) => {
      const route = CountriesController.prototype[handler];

      expect(Reflect.getMetadata(IS_PUBLIC_KEY, route)).toBeUndefined();
      expect(Reflect.getMetadata(PERMISSIONS_KEY, route)).toBeUndefined();
    },
  );
});
