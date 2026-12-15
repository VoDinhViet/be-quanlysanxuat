// Nạp trước `ItemRefResDto`: `item.res.dto` và `item-ref.res.dto` import vòng nhau, nạp `item.res.dto`
// trước thì `PickType` nhận class chưa khai báo.
import './dto/item-ref.res.dto.js';

import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { ItemsController } from './items.controller.js';
import { ItemsService } from './items.service.js';

describe('ItemsController', () => {
  let controller: ItemsController;
  let itemsService: Record<keyof ItemsService, Mock>;
  const caller = { sub: 'credential-id', userId: 'caller-user-id' } as never;

  beforeEach(async () => {
    itemsService = {
      getItems: vi.fn(),
      exportItems: vi.fn(),
      getItemOptions: vi.fn(),
      getItem: vi.fn(),
      createItem: vi.fn(),
      downloadImportTemplate: vi.fn(),
      importItems: vi.fn(),
      updateItem: vi.fn(),
      deleteItem: vi.fn(),
      getItemIssues: vi.fn(),
      copyItem: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [ItemsController],
      providers: [{ provide: ItemsService, useValue: itemsService }],
    }).compile();
    controller = moduleRef.get(ItemsController);
  });

  it('passes the query of the read routes to the service unchanged', async () => {
    const listQuery = { q: 'SP', limit: 10, page: 1 } as never;
    const optionsQuery = { q: 'SP' } as never;
    const exportQuery = { q: 'SP' } as never;
    const issuesQuery = { limit: 5, page: 2 } as never;

    await controller.getItems(listQuery);
    await controller.getItemOptions(optionsQuery);
    await controller.exportItems(exportQuery);
    await controller.getItem('item-id');
    await controller.getItemIssues('item-id', issuesQuery);
    await controller.downloadImportTemplate();

    expect(itemsService.getItems).toHaveBeenCalledWith(listQuery);
    expect(itemsService.getItemOptions).toHaveBeenCalledWith(optionsQuery);
    expect(itemsService.exportItems).toHaveBeenCalledWith(exportQuery);
    expect(itemsService.getItem).toHaveBeenCalledWith('item-id');
    expect(itemsService.getItemIssues).toHaveBeenCalledWith(
      'item-id',
      issuesQuery,
    );
    expect(itemsService.downloadImportTemplate).toHaveBeenCalledWith();
  });

  it('passes the user id of the caller, not the credential id, when creating, importing and copying', async () => {
    const body = { name: 'Khung', unitId: 'unit-id' } as never;
    const file = { originalname: 'vat-tu.xlsx' } as Express.Multer.File;

    await controller.createItem(body, caller);
    await controller.importItems(file, caller);
    await controller.copyItem('item-id', { revision: 'R02' }, caller);

    expect(itemsService.createItem).toHaveBeenCalledWith(
      body,
      'caller-user-id',
    );
    expect(itemsService.importItems).toHaveBeenCalledWith(
      file,
      'caller-user-id',
    );
    expect(itemsService.copyItem).toHaveBeenCalledWith(
      'item-id',
      { revision: 'R02' },
      'caller-user-id',
    );
  });

  it('passes the id and body to update and the id to delete', async () => {
    await controller.updateItem('item-id', { name: 'Mới' });
    await controller.deleteItem('item-id');

    expect(itemsService.updateItem).toHaveBeenCalledWith('item-id', {
      name: 'Mới',
    });
    expect(itemsService.deleteItem).toHaveBeenCalledWith('item-id');
  });

  it.each([
    ['getItems', ['items:read']],
    ['getItemOptions', ['items:read']],
    ['exportItems', ['items:read']],
    ['downloadImportTemplate', ['items:create']],
    ['importItems', ['items:create']],
    ['getItem', ['items:read']],
    ['createItem', ['items:create']],
    ['updateItem', ['items:update']],
    ['getItemIssues', ['items:read']],
    ['deleteItem', ['items:delete']],
    ['copyItem', ['items:copy']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, ItemsController.prototype[handler]),
    ).toEqual(permissions);
  });

  it.each([
    'getItems',
    'getItemOptions',
    'exportItems',
    'downloadImportTemplate',
    'importItems',
    'getItem',
    'createItem',
    'updateItem',
    'getItemIssues',
    'deleteItem',
    'copyItem',
  ] as const)('keeps %s behind the JWT guard', (handler) => {
    expect(
      Reflect.getMetadata(IS_PUBLIC_KEY, ItemsController.prototype[handler]),
    ).toBeUndefined();
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, ItemsController)).toBeUndefined();
  });
});
