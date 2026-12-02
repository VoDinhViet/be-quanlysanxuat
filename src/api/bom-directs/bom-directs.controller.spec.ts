import { Test } from '@nestjs/testing';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { BomDirectsController } from './bom-directs.controller';
import { BomDirectsService } from './bom-directs.service';

describe('BomDirectsController', () => {
  let controller: BomDirectsController;
  let bomDirectsService: { getBomDirects: jest.Mock };

  beforeEach(async () => {
    bomDirectsService = { getBomDirects: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      controllers: [BomDirectsController],
      providers: [{ provide: BomDirectsService, useValue: bomDirectsService }],
    }).compile();
    controller = moduleRef.get(BomDirectsController);
  });

  it('passes both ids and the query to the service', async () => {
    const query = { q: 'vis', limit: 5, page: 2 };

    await controller.getBomDirects('item-id', 'node-id', query as never);

    expect(bomDirectsService.getBomDirects).toHaveBeenCalledWith(
      'item-id',
      'node-id',
      query,
    );
  });

  it.each([['getBomDirects', ['items:read']]] as const)(
    'guards %s with %j',
    (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          BomDirectsController.prototype[handler],
        ),
      ).toEqual(permissions);
    },
  );

  it.each(['getBomDirects'] as const)('keeps %s behind login', (handler) => {
    expect(
      Reflect.getMetadata(
        IS_PUBLIC_KEY,
        BomDirectsController.prototype[handler],
      ),
    ).toBeUndefined();
  });
});
