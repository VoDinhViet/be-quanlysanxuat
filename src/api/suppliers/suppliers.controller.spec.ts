import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { SuppliersController } from './suppliers.controller.js';
import { SuppliersService } from './suppliers.service.js';

describe('SuppliersController', () => {
  let controller: SuppliersController;
  let suppliersService: Record<
    | 'getSuppliers'
    | 'exportSuppliers'
    | 'getSupplierOptions'
    | 'getSupplierStats'
    | 'getSupplier'
    | 'createSupplier'
    | 'updateSupplier'
    | 'deleteSupplier',
    Mock
  >;
  const caller = { sub: 'credential-id', userId: 'user-id' } as never;

  beforeEach(async () => {
    suppliersService = {
      getSuppliers: vi.fn(),
      exportSuppliers: vi.fn(),
      getSupplierOptions: vi.fn(),
      getSupplierStats: vi.fn(),
      getSupplier: vi.fn(),
      createSupplier: vi.fn(),
      updateSupplier: vi.fn(),
      deleteSupplier: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [SuppliersController],
      providers: [{ provide: SuppliersService, useValue: suppliersService }],
    }).compile();
    controller = moduleRef.get(SuppliersController);
  });

  it('passes the query to the list, the export, the options and the stats', async () => {
    const listQuery = { q: 'ncc', limit: 5, page: 1 } as never;
    const exportQuery = { q: 'ncc' } as never;
    const optionsQuery = { q: 'ncc' } as never;

    await controller.getSuppliers(listQuery);
    await controller.exportSuppliers(exportQuery);
    await controller.getSupplierOptions(optionsQuery);
    await controller.getSupplierStats();

    expect(suppliersService.getSuppliers).toHaveBeenCalledWith(listQuery);
    expect(suppliersService.exportSuppliers).toHaveBeenCalledWith(exportQuery);
    expect(suppliersService.getSupplierOptions).toHaveBeenCalledWith(
      optionsQuery,
    );
    expect(suppliersService.getSupplierStats).toHaveBeenCalledWith();
  });

  it('passes the supplier id to detail, update and delete', async () => {
    await controller.getSupplier('supplier-id');
    await controller.updateSupplier('supplier-id', { name: 'Mới' });
    await controller.deleteSupplier('supplier-id');

    expect(suppliersService.getSupplier).toHaveBeenCalledWith('supplier-id');
    expect(suppliersService.updateSupplier).toHaveBeenCalledWith(
      'supplier-id',
      { name: 'Mới' },
    );
    expect(suppliersService.deleteSupplier).toHaveBeenCalledWith('supplier-id');
  });

  it('records the users.id of the caller as creator, not the credential id', async () => {
    const body = {
      code: 'NCC-01',
      name: 'Công ty A',
      type: 'COMPANY',
      address: 'Hà Nội',
    } as never;

    await controller.createSupplier(body, caller);

    expect(suppliersService.createSupplier).toHaveBeenCalledWith(
      body,
      'user-id',
    );
  });

  it.each([
    ['getSuppliers', ['suppliers:read']],
    ['exportSuppliers', ['suppliers:read']],
    ['getSupplierOptions', ['suppliers:read']],
    ['getSupplierStats', ['suppliers:read']],
    ['getSupplier', ['suppliers:read']],
    ['createSupplier', ['suppliers:create']],
    ['updateSupplier', ['suppliers:update']],
    ['deleteSupplier', ['suppliers:delete']],
  ] as const)(
    'guards %s with %j and keeps it private',
    (handler, permissions) => {
      const method = SuppliersController.prototype[handler];

      expect(Reflect.getMetadata(PERMISSIONS_KEY, method)).toEqual(permissions);
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, method)).toBeUndefined();
    },
  );
});
