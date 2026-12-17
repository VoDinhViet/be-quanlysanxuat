import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { bomLines, ItemType } from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { BomsService } from './boms.service.js';

// `chainable` trả `any` vì chuỗi Drizzle không có kiểu tĩnh; ép về `unknown` để không rò `any` vào mock.
const chained = (resolvedValue: unknown): unknown => chainable(resolvedValue);

const productId = 'product-id';
const bomLineId = 'line-id';
const productOperationId = 'product-operation-id';
const userId = 'user-id';

type RecordedWrite = { table: unknown; values: unknown };

describe('BomsService update and delete', () => {
  let service: BomsService;
  let updated: RecordedWrite[];
  let deletedLines: { id: string }[];
  let mockDb: { update: Mock; transaction: Mock };
  let tx: {
    select: Mock;
    update: Mock;
    query: { bomLines: { findFirst: Mock } };
  };

  const recordingUpdate = (result: () => unknown) =>
    vi.fn((table: unknown) => ({
      set: vi.fn((values: unknown) => {
        updated.push({ table, values });
        return chained(result());
      }),
    }));

  // Lần `select` đầu khoá dòng BOM, lần sau khoá công đoạn được gửi lên.
  const stubLockedLine = (itemType: ItemType) =>
    tx.select.mockReturnValueOnce(chained([{ itemId: 'item-id', itemType }]));

  beforeEach(async () => {
    updated = [];
    deletedLines = [{ id: bomLineId }];
    mockDb = {
      update: recordingUpdate(() => deletedLines),
      transaction: vi.fn(),
    };
    tx = {
      select: vi.fn(() => chained([{ id: productOperationId }])),
      update: recordingUpdate(() => undefined),
      query: { bomLines: { findFirst: vi.fn().mockResolvedValue(undefined) } },
    };
    mockDb.transaction.mockImplementation((work: (tx: unknown) => unknown) =>
      work(tx),
    );

    const moduleRef = await Test.createTestingModule({
      providers: [
        BomsService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(BomsService);
  });

  describe('updateBomLine', () => {
    it('answers 404 E050 and writes nothing when the line is not an active line of the product', async () => {
      tx.select.mockReturnValueOnce(chained([]));

      await expect(
        service.updateBomLine(productId, bomLineId, { quantity: 2 }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E050 },
      });
      expect(updated).toHaveLength(0);
    });

    it('answers 400 E055 for a fractional quantity on a sub-product line', async () => {
      stubLockedLine(ItemType.FG);

      await expect(
        service.updateBomLine(productId, bomLineId, { quantity: 0.5 }),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E055 },
      });
      expect(updated).toHaveLength(0);
    });

    it('answers 404 E109 when the new operation is not one of the product', async () => {
      stubLockedLine(ItemType.SUPPLY);
      tx.select.mockReturnValueOnce(chained([]));

      await expect(
        service.updateBomLine(productId, bomLineId, { productOperationId }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E109 },
      });
      expect(updated).toHaveLength(0);
    });

    it('answers 409 E245 when the item already has a line on the new operation', async () => {
      stubLockedLine(ItemType.SUPPLY);
      tx.query.bomLines.findFirst.mockResolvedValue({ id: 'other-line-id' });

      await expect(
        service.updateBomLine(productId, bomLineId, { productOperationId }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E245 },
      });
      expect(updated).toHaveLength(0);
    });

    it('writes the sent fields without a uniqueness check when the operation is unchanged', async () => {
      stubLockedLine(ItemType.SUPPLY);

      await service.updateBomLine(productId, bomLineId, {
        quantity: 0.25,
        note: 'ghi chú',
      });

      expect(tx.query.bomLines.findFirst).not.toHaveBeenCalled();
      expect(updated).toEqual([
        { table: bomLines, values: { quantity: 0.25, note: 'ghi chú' } },
      ]);
    });
  });

  describe('deleteBomLine', () => {
    it('soft-deletes the line with the caller and a timestamp', async () => {
      await service.deleteBomLine(productId, bomLineId, userId);

      const softDelete = updated[0].values as {
        deletedAt: Date;
        deletedBy: string;
      };
      expect(updated[0].table).toBe(bomLines);
      expect(softDelete.deletedBy).toBe(userId);
      expect(softDelete.deletedAt).toBeInstanceOf(Date);
    });

    it('answers 404 E050 when no active line of the product matches', async () => {
      deletedLines = [];

      await expect(
        service.deleteBomLine(productId, bomLineId, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E050 },
      });
    });
  });
});
