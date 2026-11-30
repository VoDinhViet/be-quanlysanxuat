import { Test } from '@nestjs/testing';

import { DRIZZLE } from '../../database/database.module';
import { ReceiptStockKind } from '../../database/schemas';
import { chainableMock } from '../../test-utils/chainable-mock';
import { InventoryReceiptsSummaryService } from './inventory-receipts-summary.service';

describe('InventoryReceiptsSummaryService', () => {
  let service: InventoryReceiptsSummaryService;
  let mockDb: { select: jest.Mock };

  beforeEach(async () => {
    mockDb = { select: chainableMock([]) };
    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryReceiptsSummaryService,
        { provide: DRIZZLE, useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(InventoryReceiptsSummaryService);
  });

  it('returns the counts as response DTOs with only the exposed fields', async () => {
    mockDb.select = chainableMock([
      {
        receiptType: 'PURCHASE',
        status: 'POSTED',
        receiptCount: 3,
        internal: 'x',
      },
      { receiptType: 'PURCHASE', status: 'DRAFT', receiptCount: 1 },
    ]);

    const receiptCounts = await service.getReceiptStatusStats(
      {},
      ReceiptStockKind.MATERIAL,
    );

    expect(receiptCounts).toEqual([
      { receiptType: 'PURCHASE', status: 'POSTED', receiptCount: 3 },
      { receiptType: 'PURCHASE', status: 'DRAFT', receiptCount: 1 },
    ]);
  });

  it('returns an empty array when no receipt matches', async () => {
    expect(
      await service.getReceiptStatusStats({}, ReceiptStockKind.FINISHED_GOODS),
    ).toEqual([]);
    expect(mockDb.select).toHaveBeenCalledTimes(1);
  });
});
