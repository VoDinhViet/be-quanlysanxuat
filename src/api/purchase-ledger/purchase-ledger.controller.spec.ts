import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { PurchaseLedgerController } from './purchase-ledger.controller.js';
import { PurchaseLedgerService } from './purchase-ledger.service.js';

describe('PurchaseLedgerController', () => {
  let controller: PurchaseLedgerController;
  let purchaseLedgerService: Record<keyof PurchaseLedgerService, Mock>;

  beforeEach(async () => {
    purchaseLedgerService = {
      getPurchaseLedgers: vi.fn(),
      exportPurchaseLedgers: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [PurchaseLedgerController],
      providers: [
        { provide: PurchaseLedgerService, useValue: purchaseLedgerService },
      ],
    }).compile();
    controller = moduleRef.get(PurchaseLedgerController);
  });

  it('passes the whole query of the list to the service and returns its page', async () => {
    const query = { limit: 10, page: 2, q: 'PR-1' } as never;
    const ledgerPage = { data: [], pagination: {} };
    purchaseLedgerService.getPurchaseLedgers.mockResolvedValue(ledgerPage);

    const returned = await controller.getPurchaseLedgers(query);

    expect(purchaseLedgerService.getPurchaseLedgers).toHaveBeenCalledWith(
      query,
    );
    expect(returned).toBe(ledgerPage);
  });

  it('passes the whole query of the export to the service and returns its file', async () => {
    const query = { q: 'PR-1' } as never;
    const exportedFile = { file: true };
    purchaseLedgerService.exportPurchaseLedgers.mockResolvedValue(exportedFile);

    const returned = await controller.exportPurchaseLedgers(query);

    expect(purchaseLedgerService.exportPurchaseLedgers).toHaveBeenCalledWith(
      query,
    );
    expect(returned).toBe(exportedFile);
  });

  it.each([
    ['getPurchaseLedgers', ['purchasing:read']],
    ['exportPurchaseLedgers', ['purchasing:read']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        PurchaseLedgerController.prototype[handler],
      ),
    ).toEqual(permissions);
  });

  it.each(['getPurchaseLedgers', 'exportPurchaseLedgers'] as const)(
    'keeps %s behind the JWT guard',
    (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          PurchaseLedgerController.prototype[handler],
        ),
      ).toBeUndefined();
    },
  );
});
