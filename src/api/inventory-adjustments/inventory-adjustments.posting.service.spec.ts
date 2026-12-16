import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { generateDocumentCode } from '../../common/utils/document-sequence.js';
import { vnToday } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  InventoryAdjustmentReason,
  InventoryAdjustmentType,
  InventoryDocumentStatus,
  InventoryReferenceType,
  InventoryTransactionType,
  inventoryAdjustmentItems,
  inventoryAdjustments,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import { InventoryAdjustmentsService } from './inventory-adjustments.service.js';

vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));

const adjustmentId = 'adjustment-id';
const userId = 'user-id';
const steelId = 'item-steel';
const boltId = 'item-bolt';
const adjustmentDate = new Date('2026-11-20T00:00:00Z');

const storedAdjustment = (overrides: Record<string, unknown> = {}) => ({
  id: adjustmentId,
  status: InventoryDocumentStatus.DRAFT,
  adjustmentType: InventoryAdjustmentType.INCREASE,
  adjustmentDate,
  ...overrides,
});

const errorOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    const exception = error as AppException;
    return {
      status: exception.getStatus(),
      errorCode: (exception.getResponse() as { errorCode?: string }).errorCode,
    };
  }
  throw new Error('expected the call to throw');
};

describe('InventoryAdjustmentsService posting', () => {
  let service: InventoryAdjustmentsService;
  let postDocument: Mock;
  let reverseDocument: Mock;
  let findLines: Mock;
  let setValues: Mock;
  let insertValues: Mock;
  let tx: {
    select: Mock;
    update: Mock;
    insert: Mock;
    query: { inventoryAdjustmentItems: { findMany: Mock } };
  };
  let mockDb: { transaction: Mock };

  const lockAdjustment = (adjustment: unknown) =>
    tx.select.mockReturnValue(chainable(adjustment ? [adjustment] : []));

  beforeEach(async () => {
    postDocument = vi.fn().mockResolvedValue(undefined);
    reverseDocument = vi.fn().mockResolvedValue(undefined);
    findLines = vi.fn().mockResolvedValue([]);
    setValues = chainableMock(undefined);
    insertValues = chainableMock([{ id: adjustmentId, code: 'PDC-2026-0001' }]);
    tx = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
      insert: vi.fn(() => ({ values: insertValues })),
      query: { inventoryAdjustmentItems: { findMany: findLines } },
    };
    lockAdjustment(storedAdjustment());
    mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    (generateDocumentCode as Mock).mockReset();
    (generateDocumentCode as Mock).mockResolvedValue('PDC-2026-0001');

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryAdjustmentsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        {
          provide: InventoryPostingService,
          useValue: { postDocument, reverseDocument },
        },
      ],
    }).compile();
    service = moduleRef.get(InventoryAdjustmentsService);
  });

  describe('postInventoryAdjustment', () => {
    it('rejects an unknown adjustment with 404 E096 and posts nothing', async () => {
      lockAdjustment(undefined);

      expect(
        await errorOf(service.postInventoryAdjustment(adjustmentId, userId)),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E096 });
      expect(postDocument).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it.each([
      InventoryDocumentStatus.POSTED,
      InventoryDocumentStatus.CANCELLED,
    ])('rejects posting a %s adjustment with 409 E098', async (status) => {
      lockAdjustment(storedAdjustment({ status }));

      expect(
        await errorOf(service.postInventoryAdjustment(adjustmentId, userId)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E098 });
      expect(findLines).not.toHaveBeenCalled();
      expect(postDocument).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('rejects an adjustment without lines with 400 E151 and posts nothing', async () => {
      findLines.mockResolvedValue([]);

      expect(
        await errorOf(service.postInventoryAdjustment(adjustmentId, userId)),
      ).toEqual({ status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E151 });
      expect(postDocument).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('posts an INCREASE adjustment as positive ADJUSTMENT_IN lines on its document date', async () => {
      findLines.mockResolvedValue([
        { itemId: steelId, quantity: 5 },
        { itemId: boltId, quantity: 2.5 },
      ]);

      await service.postInventoryAdjustment(adjustmentId, userId);

      expect(postDocument).toHaveBeenCalledWith(tx, {
        referenceType: InventoryReferenceType.INVENTORY_ADJUSTMENT,
        referenceId: adjustmentId,
        transactionDate: adjustmentDate,
        createdBy: userId,
        lines: [
          {
            itemId: steelId,
            signedQuantity: 5,
            type: InventoryTransactionType.ADJUSTMENT_IN,
          },
          {
            itemId: boltId,
            signedQuantity: 2.5,
            type: InventoryTransactionType.ADJUSTMENT_IN,
          },
        ],
      });
    });

    it('posts a DECREASE adjustment as negative ADJUSTMENT_OUT lines', async () => {
      lockAdjustment(
        storedAdjustment({ adjustmentType: InventoryAdjustmentType.DECREASE }),
      );
      findLines.mockResolvedValue([{ itemId: steelId, quantity: 4 }]);

      await service.postInventoryAdjustment(adjustmentId, userId);

      const [, document] = postDocument.mock.calls[0] as [
        unknown,
        { lines: unknown[] },
      ];
      expect(document.lines).toEqual([
        {
          itemId: steelId,
          signedQuantity: -4,
          type: InventoryTransactionType.ADJUSTMENT_OUT,
        },
      ]);
    });

    it('marks the adjustment POSTED with the poster only after the ledger accepted the lines', async () => {
      findLines.mockResolvedValue([{ itemId: steelId, quantity: 4 }]);

      await service.postInventoryAdjustment(adjustmentId, userId);

      expect(tx.update).toHaveBeenCalledWith(inventoryAdjustments);
      expect(setValues.mock.calls[0]).toEqual([
        {
          status: InventoryDocumentStatus.POSTED,
          postedBy: userId,
          postedAt: expect.any(Date) as unknown,
        },
      ]);
      expect(postDocument.mock.invocationCallOrder[0]).toBeLessThan(
        setValues.mock.invocationCallOrder[0],
      );
    });

    it('lets the stock error of the ledger through and leaves the status DRAFT', async () => {
      findLines.mockResolvedValue([{ itemId: steelId, quantity: 4 }]);
      lockAdjustment(
        storedAdjustment({ adjustmentType: InventoryAdjustmentType.DECREASE }),
      );
      postDocument.mockRejectedValue(
        new AppException(ErrorCode.E106, HttpStatus.CONFLICT),
      );

      expect(
        await errorOf(service.postInventoryAdjustment(adjustmentId, userId)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E106 });
      expect(tx.update).not.toHaveBeenCalled();
    });
  });

  describe('cancelInventoryAdjustment', () => {
    it('rejects an unknown adjustment with 404 E096', async () => {
      lockAdjustment(undefined);

      expect(
        await errorOf(service.cancelInventoryAdjustment(adjustmentId, userId)),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E096 });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('rejects cancelling twice with 409 E098 and reverses nothing', async () => {
      lockAdjustment(
        storedAdjustment({ status: InventoryDocumentStatus.CANCELLED }),
      );

      expect(
        await errorOf(service.cancelInventoryAdjustment(adjustmentId, userId)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E098 });
      expect(reverseDocument).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('voids a DRAFT adjustment without touching the ledger', async () => {
      await service.cancelInventoryAdjustment(adjustmentId, userId);

      expect(reverseDocument).not.toHaveBeenCalled();
      expect(setValues.mock.calls).toEqual([
        [{ status: InventoryDocumentStatus.CANCELLED }],
      ]);
    });

    it('reverses the ledger entries of a POSTED adjustment today, then marks it CANCELLED', async () => {
      lockAdjustment(
        storedAdjustment({ status: InventoryDocumentStatus.POSTED }),
      );

      await service.cancelInventoryAdjustment(adjustmentId, userId);

      expect(reverseDocument).toHaveBeenCalledWith(tx, {
        referenceType: InventoryReferenceType.INVENTORY_ADJUSTMENT,
        referenceId: adjustmentId,
        transactionDate: vnToday(),
        createdBy: userId,
      });
      expect(setValues.mock.calls).toEqual([
        [{ status: InventoryDocumentStatus.CANCELLED }],
      ]);
      expect(reverseDocument.mock.invocationCallOrder[0]).toBeLessThan(
        setValues.mock.invocationCallOrder[0],
      );
    });

    it('keeps a POSTED adjustment POSTED when the reversal would drive stock negative', async () => {
      lockAdjustment(
        storedAdjustment({ status: InventoryDocumentStatus.POSTED }),
      );
      reverseDocument.mockRejectedValue(
        new AppException(ErrorCode.E106, HttpStatus.CONFLICT),
      );

      expect(
        await errorOf(service.cancelInventoryAdjustment(adjustmentId, userId)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E106 });
      expect(tx.update).not.toHaveBeenCalled();
    });
  });

  describe('createPostedAdjustment', () => {
    const input = {
      adjustmentType: InventoryAdjustmentType.DECREASE,
      reason: InventoryAdjustmentReason.STOCKTAKE,
      adjustmentDate: new Date('2026-12-31T20:00:00Z'),
      note: null,
      lines: [
        { itemId: steelId, unitId: 'unit-kg', quantity: 3 },
        { itemId: boltId, unitId: 'unit-piece', quantity: 1, note: 'hỏng' },
      ],
    };

    it('creates the document already POSTED, with its lines, and returns id and code', async () => {
      const created = await service.createPostedAdjustment(
        tx as never,
        input,
        userId,
      );

      expect(created).toEqual({ id: adjustmentId, code: 'PDC-2026-0001' });
      expect(tx.insert).toHaveBeenNthCalledWith(1, inventoryAdjustments);
      expect(insertValues.mock.calls[0]).toEqual([
        {
          adjustmentType: InventoryAdjustmentType.DECREASE,
          reason: InventoryAdjustmentReason.STOCKTAKE,
          adjustmentDate: input.adjustmentDate,
          note: null,
          code: 'PDC-2026-0001',
          status: InventoryDocumentStatus.POSTED,
          createdBy: userId,
          postedBy: userId,
          postedAt: expect.any(Date) as unknown,
        },
      ]);
      expect(tx.insert).toHaveBeenNthCalledWith(2, inventoryAdjustmentItems);
      expect(insertValues.mock.calls[1]).toEqual([
        input.lines.map((line) => ({ ...line, adjustmentId })),
      ]);
    });

    it('numbers the document by the Vietnam year of its date', async () => {
      await service.createPostedAdjustment(tx as never, input, userId);

      expect((generateDocumentCode as Mock).mock.calls[0]).toEqual([
        tx,
        'INVENTORY_ADJUSTMENT',
        2027,
      ]);
    });

    it('writes the ledger with negative ADJUSTMENT_OUT lines for a DECREASE', async () => {
      await service.createPostedAdjustment(tx as never, input, userId);

      expect(postDocument).toHaveBeenCalledWith(tx, {
        referenceType: InventoryReferenceType.INVENTORY_ADJUSTMENT,
        referenceId: adjustmentId,
        transactionDate: input.adjustmentDate,
        createdBy: userId,
        lines: [
          {
            itemId: steelId,
            signedQuantity: -3,
            type: InventoryTransactionType.ADJUSTMENT_OUT,
          },
          {
            itemId: boltId,
            signedQuantity: -1,
            type: InventoryTransactionType.ADJUSTMENT_OUT,
          },
        ],
      });
    });

    it('writes positive ADJUSTMENT_IN lines for an INCREASE', async () => {
      await service.createPostedAdjustment(
        tx as never,
        { ...input, adjustmentType: InventoryAdjustmentType.INCREASE },
        userId,
      );

      const [, document] = postDocument.mock.calls[0] as [
        unknown,
        { lines: { signedQuantity: number; type: string }[] },
      ];
      expect(document.lines.map((line) => line.signedQuantity)).toEqual([3, 1]);
      expect(document.lines.map((line) => line.type)).toEqual([
        InventoryTransactionType.ADJUSTMENT_IN,
        InventoryTransactionType.ADJUSTMENT_IN,
      ]);
    });

    it('does not open its own transaction', async () => {
      await service.createPostedAdjustment(tx as never, input, userId);

      expect(mockDb.transaction).not.toHaveBeenCalled();
    });
  });
});
