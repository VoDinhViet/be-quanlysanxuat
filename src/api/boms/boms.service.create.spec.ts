import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  bomLines,
  ItemType,
  SuppliedByParty,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { BomsService } from './boms.service.js';

// `chainable` trả `any` vì chuỗi Drizzle không có kiểu tĩnh; ép về `unknown` để không rò `any` vào mock.
const chained = (resolvedValue: unknown): unknown => chainable(resolvedValue);

const productId = 'product-id';
const supplyId = 'supply-id';
const subProductId = 'sub-product-id';
const productOperationId = 'product-operation-id';
const userId = 'user-id';

type RecordedWrite = { table: unknown; values: unknown };

describe('BomsService.createBomLine', () => {
  let service: BomsService;
  let inserted: RecordedWrite[];
  let createdLines: { id: string }[];
  let mockDb: { query: { items: { findFirst: Mock } }; transaction: Mock };
  let tx: { select: Mock; execute: Mock; insert: Mock };

  // Lần đọc `items` đầu là sản phẩm của URL, lần hai là item của dòng.
  const stubItems = (product: unknown, lineItem: unknown) =>
    mockDb.query.items.findFirst
      .mockResolvedValueOnce(product)
      .mockResolvedValueOnce(lineItem);
  const stubSupplyLine = () =>
    stubItems(
      { id: productId, type: ItemType.FG },
      { id: supplyId, type: ItemType.SUPPLY },
    );
  const stubSubProductLine = () =>
    stubItems(
      { id: productId, type: ItemType.FG },
      { id: subProductId, type: ItemType.FG },
    );

  beforeEach(async () => {
    inserted = [];
    createdLines = [{ id: 'line-id' }];
    mockDb = {
      query: { items: { findFirst: vi.fn() } },
      transaction: vi.fn(),
    };
    tx = {
      select: vi.fn(() => chained([{ id: productOperationId }])),
      execute: vi.fn().mockResolvedValue([{ found: false }]),
      insert: vi.fn((table: unknown) => ({
        values: vi.fn((values: unknown) => {
          inserted.push({ table, values });
          return chained(createdLines);
        }),
      })),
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

  describe('checks before the transaction', () => {
    it('answers 404 E007 when the product does not exist', async () => {
      mockDb.query.items.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createBomLine(
          productId,
          { itemId: supplyId, quantity: 1, productOperationId },
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E007 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('answers 400 E111 when the owner is a supply, which has no BOM', async () => {
      mockDb.query.items.findFirst.mockResolvedValue({
        id: productId,
        type: ItemType.SUPPLY,
      });

      await expect(
        service.createBomLine(
          productId,
          { itemId: supplyId, quantity: 1, productOperationId },
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E111 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('answers 404 E007 when the line item does not exist', async () => {
      stubItems({ id: productId, type: ItemType.FG }, undefined);

      await expect(
        service.createBomLine(
          productId,
          { itemId: supplyId, quantity: 1, productOperationId },
          userId,
        ),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E007 } });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('answers 400 E055 for a fractional sub-product quantity', async () => {
      stubSubProductLine();

      await expect(
        service.createBomLine(
          productId,
          { itemId: subProductId, quantity: 1.5, productOperationId },
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E055 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });
  });

  describe('supply lines', () => {
    it('accepts a fractional norm and skips the cycle check', async () => {
      stubSupplyLine();

      await service.createBomLine(
        productId,
        { itemId: supplyId, quantity: 1.5, productOperationId },
        userId,
      );

      expect(tx.execute).not.toHaveBeenCalled();
      expect(inserted).toEqual([
        {
          table: bomLines,
          values: {
            itemId: supplyId,
            quantity: 1.5,
            productOperationId,
            productId,
            suppliedBy: SuppliedByParty.PURCHASED,
            createdBy: userId,
          },
        },
      ]);
    });

    it('answers 404 E109 and inserts nothing when the operation is not one of the product', async () => {
      stubSupplyLine();
      tx.select.mockReturnValueOnce(chained([]));

      await expect(
        service.createBomLine(
          productId,
          { itemId: supplyId, quantity: 1, productOperationId },
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E109 },
      });
      expect(inserted).toHaveLength(0);
    });

    it('answers 409 E245 when the same item is already on the same operation', async () => {
      stubSupplyLine();
      createdLines = [];

      await expect(
        service.createBomLine(
          productId,
          { itemId: supplyId, quantity: 1, productOperationId },
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E245 },
      });
    });
  });

  describe('sub-product lines', () => {
    it('answers 400 E371 and inserts nothing when the sub-product already contains the product', async () => {
      stubSubProductLine();
      tx.execute
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ found: true }]);

      await expect(
        service.createBomLine(
          productId,
          { itemId: subProductId, quantity: 2, productOperationId },
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E371 },
      });
      expect(inserted).toHaveLength(0);
    });

    it('takes the advisory lock, checks the cycle, then inserts the line', async () => {
      stubSubProductLine();
      tx.execute
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ found: false }]);

      await service.createBomLine(
        productId,
        { itemId: subProductId, quantity: 2, productOperationId },
        userId,
      );

      expect(tx.execute).toHaveBeenCalledTimes(2);
      expect(inserted[0].values).toMatchObject({
        itemId: subProductId,
        quantity: 2,
        productOperationId,
        productId,
      });
    });
  });
});
