import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { BomSuppliesController } from './bom-supplies.controller.js';
import { BomSuppliesService } from './bom-supplies.service.js';

describe('BomSuppliesController', () => {
  let controller: BomSuppliesController;
  let bomSuppliesService: { getBomSupplies: Mock };

  beforeEach(async () => {
    bomSuppliesService = { getBomSupplies: vi.fn() };
    const moduleRef = await Test.createTestingModule({
      controllers: [BomSuppliesController],
      providers: [
        { provide: BomSuppliesService, useValue: bomSuppliesService },
      ],
    }).compile();
    controller = moduleRef.get(BomSuppliesController);
  });

  it('passes both ids and the query to the service', async () => {
    const query = { q: 'vis', limit: 5, page: 2 };

    await controller.getBomSupplies('item-id', 'node-id', query as never);

    expect(bomSuppliesService.getBomSupplies).toHaveBeenCalledWith(
      'item-id',
      'node-id',
      query,
    );
  });

  it.each([['getBomSupplies', ['items:read']]] as const)(
    'guards %s with %j',
    (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          BomSuppliesController.prototype[handler],
        ),
      ).toEqual(permissions);
    },
  );

  it.each(['getBomSupplies'] as const)('keeps %s behind login', (handler) => {
    expect(
      Reflect.getMetadata(
        IS_PUBLIC_KEY,
        BomSuppliesController.prototype[handler],
      ),
    ).toBeUndefined();
  });
});
