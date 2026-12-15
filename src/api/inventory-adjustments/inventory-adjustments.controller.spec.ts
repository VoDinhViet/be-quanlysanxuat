import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { InventoryAdjustmentsController } from './inventory-adjustments.controller.js';
import { InventoryAdjustmentsService } from './inventory-adjustments.service.js';

describe('InventoryAdjustmentsController', () => {
  let controller: InventoryAdjustmentsController;
  let service: Record<string, Mock>;
  const caller = { userId: 'caller-user-id' } as never;
  const adjustmentId = 'adjustment-id';

  beforeEach(async () => {
    service = {
      getInventoryAdjustments: vi.fn(),
      getInventoryAdjustment: vi.fn(),
      createInventoryAdjustment: vi.fn(),
      updateInventoryAdjustment: vi.fn(),
      deleteInventoryAdjustment: vi.fn(),
      postInventoryAdjustment: vi.fn(),
      cancelInventoryAdjustment: vi.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [InventoryAdjustmentsController],
      providers: [{ provide: InventoryAdjustmentsService, useValue: service }],
    }).compile();
    controller = moduleRef.get(InventoryAdjustmentsController);
  });

  describe('forwarding to the service', () => {
    it('passes the list query and the id to the read handlers', async () => {
      const query = { limit: 10 } as never;

      await controller.getInventoryAdjustments(query);
      await controller.getInventoryAdjustment(adjustmentId);

      expect(service.getInventoryAdjustments).toHaveBeenCalledWith(query);
      expect(service.getInventoryAdjustment).toHaveBeenCalledWith(adjustmentId);
    });

    it('passes the body and the caller userId to create', async () => {
      const body = { items: [] } as never;

      await controller.createInventoryAdjustment(body, caller);

      expect(service.createInventoryAdjustment).toHaveBeenCalledWith(
        body,
        'caller-user-id',
      );
    });

    it('passes the id and body to update, and only the id to delete', async () => {
      const body = { note: 'x' } as never;

      await controller.updateInventoryAdjustment(adjustmentId, body);
      await controller.deleteInventoryAdjustment(adjustmentId);

      expect(service.updateInventoryAdjustment).toHaveBeenCalledWith(
        adjustmentId,
        body,
      );
      expect(service.deleteInventoryAdjustment).toHaveBeenCalledWith(
        adjustmentId,
      );
    });

    it('passes the id and the caller userId to post and cancel', async () => {
      await controller.postInventoryAdjustment(adjustmentId, caller);
      await controller.cancelInventoryAdjustment(adjustmentId, caller);

      expect(service.postInventoryAdjustment).toHaveBeenCalledWith(
        adjustmentId,
        'caller-user-id',
      );
      expect(service.cancelInventoryAdjustment).toHaveBeenCalledWith(
        adjustmentId,
        'caller-user-id',
      );
    });
  });

  describe('route guards', () => {
    it.each([
      ['getInventoryAdjustments', ['inventory:read']],
      ['getInventoryAdjustment', ['inventory:read']],
      ['createInventoryAdjustment', ['inventory:create']],
      ['updateInventoryAdjustment', ['inventory:update']],
      ['deleteInventoryAdjustment', ['inventory:delete']],
      ['postInventoryAdjustment', ['inventory:update']],
      ['cancelInventoryAdjustment', ['inventory:update']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          InventoryAdjustmentsController.prototype[handler],
        ),
      ).toEqual(permissions);
    });

    it.each([
      'getInventoryAdjustments',
      'getInventoryAdjustment',
      'createInventoryAdjustment',
      'updateInventoryAdjustment',
      'deleteInventoryAdjustment',
      'postInventoryAdjustment',
      'cancelInventoryAdjustment',
    ] as const)('keeps %s behind login', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          InventoryAdjustmentsController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
