import { Test } from '@nestjs/testing';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { CountriesController } from './countries.controller';
import { CountriesService } from './countries.service';

describe('CountriesController', () => {
  let controller: CountriesController;
  let countriesService: Record<keyof CountriesService, jest.Mock>;

  beforeEach(async () => {
    countriesService = { getCountries: jest.fn() };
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
