import { Test } from '@nestjs/testing';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { PositionsController } from './positions.controller';
import { PositionsService } from './positions.service';

describe('PositionsController', () => {
  let controller: PositionsController;
  let positionsService: Record<
    'getPositions' | 'createPosition' | 'updatePosition' | 'deletePosition',
    jest.Mock
  >;

  beforeEach(async () => {
    positionsService = {
      getPositions: jest.fn(),
      createPosition: jest.fn(),
      updatePosition: jest.fn(),
      deletePosition: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [PositionsController],
      providers: [{ provide: PositionsService, useValue: positionsService }],
    }).compile();
    controller = moduleRef.get(PositionsController);
  });

  it('hands each request to the matching service method with its arguments', async () => {
    const query = { limit: 10, page: 1 } as never;
    const createBody = {
      departmentId: 'department-id',
      code: 'TP',
      name: 'Trưởng phòng',
    };

    await controller.getPositions(query);
    await controller.createPosition(createBody);
    await controller.updatePosition('position-id', { name: 'Mới' });
    await controller.deletePosition('position-id');

    expect(positionsService.getPositions).toHaveBeenCalledWith(query);
    expect(positionsService.createPosition).toHaveBeenCalledWith(createBody);
    expect(positionsService.updatePosition).toHaveBeenCalledWith(
      'position-id',
      { name: 'Mới' },
    );
    expect(positionsService.deletePosition).toHaveBeenCalledWith('position-id');
  });

  it.each(['getPositions'] as const)(
    'requires a login but no permission for %s',
    (handler) => {
      const route = PositionsController.prototype[handler];

      expect(Reflect.getMetadata(IS_PUBLIC_KEY, route)).toBeUndefined();
      expect(Reflect.getMetadata(PERMISSIONS_KEY, route)).toBeUndefined();
    },
  );

  it.each([
    ['createPosition', ['positions:create']],
    ['updatePosition', ['positions:update']],
    ['deletePosition', ['positions:delete']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        PositionsController.prototype[handler],
      ),
    ).toEqual(permissions);
  });
});
