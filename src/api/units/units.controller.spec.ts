import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { UnitsController } from './units.controller.js';
import { UnitsService } from './units.service.js';

describe('UnitsController', () => {
  let controller: UnitsController;
  let unitsService: Record<keyof UnitsService, Mock>;

  beforeEach(async () => {
    unitsService = {
      getUnits: vi.fn(),
      getUnit: vi.fn(),
      createUnit: vi.fn(),
      updateUnit: vi.fn(),
      deleteUnit: vi.fn(),
      ensureUnitExists: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [UnitsController],
      providers: [{ provide: UnitsService, useValue: unitsService }],
    }).compile();
    controller = moduleRef.get(UnitsController);
  });

  it('passes the query to the list and the id to detail, update and delete', async () => {
    await controller.getUnits({ q: 'cai' });
    await controller.getUnit('unit-id');
    await controller.updateUnit('unit-id', { name: 'Chiếc' });
    await controller.deleteUnit('unit-id');

    expect(unitsService.getUnits).toHaveBeenCalledWith({ q: 'cai' });
    expect(unitsService.getUnit).toHaveBeenCalledWith('unit-id');
    expect(unitsService.updateUnit).toHaveBeenCalledWith('unit-id', {
      name: 'Chiếc',
    });
    expect(unitsService.deleteUnit).toHaveBeenCalledWith('unit-id');
  });

  it('passes the body to the service when creating a unit', async () => {
    const body = { code: 'CAI', name: 'Cái' };

    await controller.createUnit(body);

    expect(unitsService.createUnit).toHaveBeenCalledWith(body);
  });

  it.each([
    ['createUnit', ['items:create']],
    ['updateUnit', ['items:update']],
    ['deleteUnit', ['items:update']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, UnitsController.prototype[handler]),
    ).toEqual(permissions);
  });

  it.each(['getUnits', 'getUnit'] as const)(
    'needs a login for %s, not a permission',
    (handler) => {
      const method = UnitsController.prototype[handler];

      expect(Reflect.getMetadata(IS_PUBLIC_KEY, method)).toBeUndefined();
      expect(Reflect.getMetadata(PERMISSIONS_KEY, method)).toBeUndefined();
    },
  );

  it.each(['createUnit', 'updateUnit', 'deleteUnit'] as const)(
    'does not make %s public',
    (handler) => {
      expect(
        Reflect.getMetadata(IS_PUBLIC_KEY, UnitsController.prototype[handler]),
      ).toBeUndefined();
    },
  );
});
