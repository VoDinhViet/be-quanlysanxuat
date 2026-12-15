import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { ItemCategoriesController } from './item-categories.controller.js';
import { ItemCategoriesService } from './item-categories.service.js';

describe('ItemCategoriesController', () => {
  let controller: ItemCategoriesController;
  let itemCategoriesService: Record<keyof ItemCategoriesService, Mock>;

  beforeEach(async () => {
    itemCategoriesService = {
      getItemCategories: vi.fn(),
      getItemCategory: vi.fn(),
      createItemCategory: vi.fn(),
      updateItemCategory: vi.fn(),
      deleteItemCategory: vi.fn(),
      ensureItemCategoryExists: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [ItemCategoriesController],
      providers: [
        { provide: ItemCategoriesService, useValue: itemCategoriesService },
      ],
    }).compile();
    controller = moduleRef.get(ItemCategoriesController);
  });

  it('passes the query to the list and the id to detail, update and delete', async () => {
    await controller.getItemCategories({ q: 'bu' });
    await controller.getItemCategory('category-id');
    await controller.updateItemCategory('category-id', { name: 'Mới' });
    await controller.deleteItemCategory('category-id');

    expect(itemCategoriesService.getItemCategories).toHaveBeenCalledWith({
      q: 'bu',
    });
    expect(itemCategoriesService.getItemCategory).toHaveBeenCalledWith(
      'category-id',
    );
    expect(itemCategoriesService.updateItemCategory).toHaveBeenCalledWith(
      'category-id',
      { name: 'Mới' },
    );
    expect(itemCategoriesService.deleteItemCategory).toHaveBeenCalledWith(
      'category-id',
    );
  });

  it('passes the body to the service when creating a category', async () => {
    const body = { code: 'BULONG', name: 'Bulong' };

    await controller.createItemCategory(body);

    expect(itemCategoriesService.createItemCategory).toHaveBeenCalledWith(body);
  });

  it.each([
    ['createItemCategory', ['items:create']],
    ['updateItemCategory', ['items:update']],
    ['deleteItemCategory', ['items:update']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ItemCategoriesController.prototype[handler],
      ),
    ).toEqual(permissions);
  });

  it.each(['getItemCategories', 'getItemCategory'] as const)(
    'needs a login for %s, not a permission',
    (handler) => {
      const method = ItemCategoriesController.prototype[handler];

      expect(Reflect.getMetadata(IS_PUBLIC_KEY, method)).toBeUndefined();
      expect(Reflect.getMetadata(PERMISSIONS_KEY, method)).toBeUndefined();
    },
  );

  it.each([
    'createItemCategory',
    'updateItemCategory',
    'deleteItemCategory',
  ] as const)('does not make %s public', (handler) => {
    expect(
      Reflect.getMetadata(
        IS_PUBLIC_KEY,
        ItemCategoriesController.prototype[handler],
      ),
    ).toBeUndefined();
  });
});
