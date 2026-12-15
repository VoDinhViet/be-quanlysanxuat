import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { InventoryController } from './inventory.controller.js';
import { InventorySummaryService } from './inventory-summary.service.js';
import { InventoryService } from './inventory.service.js';

describe('InventoryController', () => {
  let controller: InventoryController;
  let inventoryService: {
    getInventoryBalances: Mock;
    getInventoryTransactions: Mock;
  };
  let inventorySummaryService: { getStockRanking: Mock };

  beforeEach(async () => {
    inventoryService = {
      getInventoryBalances: vi.fn(),
      getInventoryTransactions: vi.fn(),
    };
    inventorySummaryService = { getStockRanking: vi.fn() };
    const moduleRef = await Test.createTestingModule({
      controllers: [InventoryController],
      providers: [
        { provide: InventoryService, useValue: inventoryService },
        { provide: InventorySummaryService, useValue: inventorySummaryService },
      ],
    }).compile();
    controller = moduleRef.get(InventoryController);
  });

  it('passes the query of each route to its service and returns the result', async () => {
    const query = { limit: 5 } as never;
    inventoryService.getInventoryBalances.mockResolvedValue('balances');
    inventoryService.getInventoryTransactions.mockResolvedValue('transactions');
    inventorySummaryService.getStockRanking.mockResolvedValue('ranking');

    expect(await controller.getInventoryBalances(query)).toBe('balances');
    expect(await controller.getInventoryTransactions(query)).toBe(
      'transactions',
    );
    expect(await controller.getStockRanking(query)).toBe('ranking');

    expect(inventoryService.getInventoryBalances).toHaveBeenCalledWith(query);
    expect(inventoryService.getInventoryTransactions).toHaveBeenCalledWith(
      query,
    );
    expect(inventorySummaryService.getStockRanking).toHaveBeenCalledWith(query);
  });

  it.each([
    ['getInventoryBalances', ['inventory:read']],
    ['getInventoryTransactions', ['inventory:read']],
    ['getStockRanking', ['inventory:read']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        InventoryController.prototype[handler],
      ),
    ).toEqual(permissions);
  });

  it.each([
    'getInventoryBalances',
    'getInventoryTransactions',
    'getStockRanking',
  ] as const)('keeps %s behind a JWT', (handler) => {
    expect(
      Reflect.getMetadata(
        IS_PUBLIC_KEY,
        InventoryController.prototype[handler],
      ),
    ).toBeUndefined();
  });
});
