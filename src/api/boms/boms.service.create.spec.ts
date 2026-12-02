import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import { bomItems, boms, BomType, ItemType } from '../../database/schemas';
import { chainable } from '../../test-utils/chainable-mock';
import { FilesService } from '../files/files.service';
import { UnitsService } from '../units/units.service';
import { AppException } from '../../exceptions/app.exception';
import { BomsService } from './boms.service';
import type { CreateBomItemReqDto } from './dto/create-bom-item.req.dto';

// `chainable` trả `any` vì chuỗi Drizzle không có kiểu tĩnh; ép về `unknown` để không rò `any` vào mock.
const chained = (resolvedValue: unknown): unknown => chainable(resolvedValue);

const fgItemId = 'fg-item-id';
const directItemId = 'direct-item-id';
const parentId = 'parent-node-id';
const bomId = 'bom-id';
const userId = 'user-id';

type RecordedWrite = { table: unknown; values: unknown };

describe('BomsService.createBomItem', () => {
  let service: BomsService;
  let inserted: RecordedWrite[];
  let updated: RecordedWrite[];
  let createdBoms: { id: string }[];
  let mockDb: {
    query: {
      items: { findFirst: jest.Mock };
      bomItems: { findFirst: jest.Mock };
    };
    select: jest.Mock;
    transaction: jest.Mock;
  };
  let tx: { select: jest.Mock; insert: jest.Mock; update: jest.Mock };
  let filesService: { linkFiles: jest.Mock };
  let unitsService: { ensureUnitExists: jest.Mock };

  const queueSelects = (select: jest.Mock, ...resultsInOrder: unknown[]) => {
    resultsInOrder.forEach((selectResult) =>
      select.mockReturnValueOnce(chainable(selectResult)),
    );
  };

  const insertedInto = (table: unknown) =>
    inserted.filter((write) => write.table === table);

  const createComponent = (
    overrides: Partial<CreateBomItemReqDto> = {},
  ): CreateBomItemReqDto => ({
    type: BomType.COMPONENT,
    code: 'KHUNG',
    name: 'Khung',
    quantity: 2,
    ...overrides,
  });

  const createDirect = (
    overrides: Partial<CreateBomItemReqDto> = {},
  ): CreateBomItemReqDto => ({
    type: BomType.DIRECT,
    itemId: directItemId,
    quantity: 1.5,
    ...overrides,
  });

  beforeEach(async () => {
    inserted = [];
    updated = [];
    createdBoms = [{ id: bomId }];
    mockDb = {
      query: {
        items: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ id: fgItemId, type: ItemType.FG }),
        },
        bomItems: { findFirst: jest.fn() },
      },
      select: jest.fn(),
      transaction: jest.fn(),
    };
    tx = {
      select: jest.fn(),
      insert: jest.fn((table: unknown) => ({
        values: jest.fn((values: unknown) => {
          inserted.push({ table, values });
          return chained(table === boms ? createdBoms : undefined);
        }),
      })),
      update: jest.fn((table: unknown) => ({
        set: jest.fn((values: unknown) => {
          updated.push({ table, values });
          return chained(undefined);
        }),
      })),
    };
    mockDb.transaction.mockImplementation((work: (tx: unknown) => unknown) =>
      work(tx),
    );
    filesService = { linkFiles: jest.fn() };
    unitsService = { ensureUnitExists: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      providers: [
        BomsService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: FilesService, useValue: filesService },
        { provide: UnitsService, useValue: unitsService },
      ],
    }).compile();
    service = moduleRef.get(BomsService);
  });

  describe('checks before the transaction', () => {
    it('answers 404 E007 when the product does not exist and touches nothing else', async () => {
      mockDb.query.items.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createBomItem(fgItemId, createComponent(), userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E007 },
      });
      expect(mockDb.select).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a BOM on a DIRECT item with 400 E111', async () => {
      mockDb.query.items.findFirst.mockResolvedValue({
        id: fgItemId,
        type: ItemType.DIRECT,
      });

      await expect(
        service.createBomItem(fgItemId, createComponent(), userId),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E111 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it.each([
      ['a DIRECT node without itemId', { type: BomType.DIRECT, quantity: 1 }],
      [
        'a DIRECT node that also carries code and name',
        createDirect({ code: 'X', name: 'X' }),
      ],
      [
        'a COMPONENT node without code',
        { type: BomType.COMPONENT, name: 'Khung', quantity: 1 },
      ],
      [
        'a COMPONENT node without name',
        { type: BomType.COMPONENT, code: 'KHUNG', quantity: 1 },
      ],
      [
        'a COMPONENT node that points at an item',
        createComponent({ itemId: directItemId }),
      ],
      [
        'a COMPONENT node marked off-structure',
        createComponent({ isOffStructure: true }),
      ],
    ] as const)(
      'rejects %s with 400 E271 before reading any other table',
      async (_label, payload) => {
        await expect(
          service.createBomItem(
            fgItemId,
            payload as CreateBomItemReqDto,
            userId,
          ),
        ).rejects.toMatchObject({
          status: HttpStatus.BAD_REQUEST,
          response: { errorCode: ErrorCode.E271 },
        });
        expect(mockDb.select).not.toHaveBeenCalled();
        expect(mockDb.transaction).not.toHaveBeenCalled();
      },
    );

    it('answers 404 E007 when the DIRECT item behind the node does not exist', async () => {
      queueSelects(mockDb.select, []);

      await expect(
        service.createBomItem(fgItemId, createDirect(), userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E007 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a DIRECT node whose item is a finished good with 400 E270', async () => {
      queueSelects(mockDb.select, [{ id: directItemId, type: ItemType.FG }]);

      await expect(
        service.createBomItem(fgItemId, createDirect(), userId),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E270 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it.each([
      ['unitId', { unitId: 'unit-id' }],
      ['imageFileId', { imageFileId: 'file-id' }],
      ['an explicit null imageFileId', { imageFileId: null }],
    ] as const)(
      'rejects %s on a DIRECT node with 400 E271',
      async (_label, extra) => {
        queueSelects(mockDb.select, [
          { id: directItemId, type: ItemType.DIRECT },
        ]);

        await expect(
          service.createBomItem(fgItemId, createDirect(extra), userId),
        ).rejects.toMatchObject({
          status: HttpStatus.BAD_REQUEST,
          response: { errorCode: ErrorCode.E271 },
        });
        expect(unitsService.ensureUnitExists).not.toHaveBeenCalled();
        expect(filesService.linkFiles).not.toHaveBeenCalled();
      },
    );

    it('stops on the unit lookup error and links no file', async () => {
      unitsService.ensureUnitExists.mockRejectedValue(
        new AppException(ErrorCode.E011, HttpStatus.NOT_FOUND),
      );

      await expect(
        service.createBomItem(
          fgItemId,
          createComponent({ unitId: 'missing-unit', imageFileId: 'file-id' }),
          userId,
        ),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E011 } });
      expect(filesService.linkFiles).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a fractional COMPONENT quantity with 400 E055', async () => {
      await expect(
        service.createBomItem(
          fgItemId,
          createComponent({ quantity: 1.5 }),
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E055 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('checks the node shape before the quantity', async () => {
      await expect(
        service.createBomItem(
          fgItemId,
          createComponent({ itemId: directItemId, quantity: 1.5 }),
          userId,
        ),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E271 } });
    });

    it('answers 404 E051 when the parent node is not in this product BOM', async () => {
      queueSelects(mockDb.select, []);
      mockDb.query.bomItems.findFirst.mockResolvedValue({
        id: parentId,
        bomId,
        bom: { itemId: 'another-item-id' },
      });

      await expect(
        service.createBomItem(fgItemId, createComponent({ parentId }), userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E051 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('answers 404 E051 when the parent node does not exist or is deleted', async () => {
      queueSelects(mockDb.select, []);
      mockDb.query.bomItems.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createBomItem(fgItemId, createComponent({ parentId }), userId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E051 } });
    });

    it('rejects a child under a DIRECT parent with 400 E052', async () => {
      queueSelects(
        mockDb.select,
        [], // header BOM
        [{ type: BomType.DIRECT }], // loại của node cha
      );
      mockDb.query.bomItems.findFirst.mockResolvedValue({
        id: parentId,
        bomId,
        bom: { itemId: fgItemId },
      });

      await expect(
        service.createBomItem(fgItemId, createComponent({ parentId }), userId),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E052 },
      });
      expect(filesService.linkFiles).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('links the image only after every check passed', async () => {
      queueSelects(mockDb.select, [{ id: bomId }]);
      queueSelects(tx.select, [{ id: bomId }], []);

      await service.createBomItem(
        fgItemId,
        createComponent({ imageFileId: 'file-id' }),
        userId,
      );

      expect(filesService.linkFiles).toHaveBeenCalledWith(['file-id']);
      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
    });

    it('does not link a null image', async () => {
      queueSelects(mockDb.select, [{ id: bomId }]);
      queueSelects(tx.select, [{ id: bomId }], []);

      await service.createBomItem(
        fgItemId,
        createComponent({ imageFileId: null }),
        userId,
      );

      expect(filesService.linkFiles).not.toHaveBeenCalled();
    });
  });

  describe('writing a COMPONENT node', () => {
    it('creates the BOM header with the first node and inserts at level 1 under Level 0', async () => {
      queueSelects(mockDb.select, []);
      queueSelects(tx.select, [{ id: bomId }], []);

      await service.createBomItem(fgItemId, createComponent(), userId);

      expect(insertedInto(boms)).toEqual([
        { table: boms, values: { itemId: fgItemId, createdBy: userId } },
      ]);
      expect(insertedInto(bomItems)).toHaveLength(1);
      expect(insertedInto(bomItems)[0].values).toMatchObject({
        bomId,
        parentId: null,
        type: BomType.COMPONENT,
        itemId: null,
        code: 'KHUNG',
        name: 'Khung',
        quantity: 2,
        level: 1,
        sortOrder: 0,
        createdBy: userId,
      });
    });

    it('reuses an existing header without inserting a new one', async () => {
      queueSelects(mockDb.select, [{ id: bomId }]);
      queueSelects(tx.select, [{ id: bomId }], []);

      await service.createBomItem(fgItemId, createComponent(), userId);

      expect(insertedInto(boms)).toHaveLength(0);
      expect(insertedInto(bomItems)).toHaveLength(1);
    });

    it('re-reads the header when a concurrent request created it first', async () => {
      createdBoms = [];
      queueSelects(mockDb.select, []);
      queueSelects(
        tx.select,
        [{ id: 'winner-bom-id' }], // đọc lại header
        [{ id: 'winner-bom-id' }], // khoá cấu trúc
        [], // không còn vật tư DIRECT trên node cha
      );

      await service.createBomItem(fgItemId, createComponent(), userId);

      expect(insertedInto(bomItems)[0].values).toMatchObject({
        bomId: 'winner-bom-id',
      });
    });

    it('puts a child one level below its locked parent', async () => {
      queueSelects(
        mockDb.select,
        [{ id: bomId }],
        [{ type: BomType.COMPONENT }],
      );
      mockDb.query.bomItems.findFirst.mockResolvedValue({
        id: parentId,
        bomId,
        bom: { itemId: fgItemId },
      });
      queueSelects(
        tx.select,
        [{ id: bomId }], // khoá cấu trúc
        [], // không còn vật tư DIRECT trên node cha
        [{ level: 3, code: 'CHA' }], // khoá node cha
      );

      await service.createBomItem(
        fgItemId,
        createComponent({ parentId, sortOrder: 4, note: 'ghi chú' }),
        userId,
      );

      expect(insertedInto(bomItems)[0].values).toMatchObject({
        parentId,
        level: 4,
        sortOrder: 4,
        note: 'ghi chú',
      });
    });

    it('answers 404 E051 when the parent is deleted between the check and the lock', async () => {
      queueSelects(
        mockDb.select,
        [{ id: bomId }],
        [{ type: BomType.COMPONENT }],
      );
      mockDb.query.bomItems.findFirst.mockResolvedValue({
        id: parentId,
        bomId,
        bom: { itemId: fgItemId },
      });
      queueSelects(tx.select, [{ id: bomId }], [], []);

      await expect(
        service.createBomItem(fgItemId, createComponent({ parentId }), userId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E051 } });
      expect(insertedInto(bomItems)).toHaveLength(0);
    });

    it('rejects a COMPONENT under a node that still holds a DIRECT material with 409 E340 and writes nothing', async () => {
      queueSelects(mockDb.select, [{ id: bomId }]);
      queueSelects(tx.select, [{ id: bomId }], [{ id: 'direct-sibling' }]);

      await expect(
        service.createBomItem(fgItemId, createComponent(), userId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E340 },
      });
      expect(insertedInto(bomItems)).toHaveLength(0);
      expect(updated).toHaveLength(0);
    });
  });

  describe('writing a DIRECT node', () => {
    beforeEach(() => {
      queueSelects(mockDb.select, [
        { id: directItemId, type: ItemType.DIRECT },
      ]);
    });

    it('inserts a fractional quantity and soft-deletes nothing', async () => {
      queueSelects(mockDb.select, [{ id: bomId }]);
      queueSelects(
        tx.select,
        [{ id: bomId }], // khoá cấu trúc
        [], // không có con COMPONENT
        [], // không trùng vật tư
      );

      await service.createBomItem(fgItemId, createDirect(), userId);

      expect(updated).toHaveLength(0);
      expect(insertedInto(bomItems)[0].values).toMatchObject({
        type: BomType.DIRECT,
        itemId: directItemId,
        code: null,
        name: null,
        quantity: 1.5,
        level: 1,
      });
    });

    it('rejects a DIRECT beside a COMPONENT sibling with 400 E273', async () => {
      queueSelects(mockDb.select, [{ id: bomId }]);
      queueSelects(tx.select, [{ id: bomId }], [{ id: 'component-sibling' }]);

      await expect(
        service.createBomItem(fgItemId, createDirect(), userId),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E273 },
      });
      expect(insertedInto(bomItems)).toHaveLength(0);
    });

    it('skips the COMPONENT sibling check for an off-structure DIRECT', async () => {
      queueSelects(mockDb.select, [{ id: bomId }]);
      queueSelects(
        tx.select,
        [{ id: bomId }], // khoá cấu trúc
        [], // không trùng vật tư
      );

      await service.createBomItem(
        fgItemId,
        createDirect({ isOffStructure: true }),
        userId,
      );

      expect(insertedInto(bomItems)[0].values).toMatchObject({
        isOffStructure: true,
      });
    });

    it('rejects the same DIRECT item twice under one parent with 409 E245', async () => {
      queueSelects(mockDb.select, [{ id: bomId }]);
      queueSelects(
        tx.select,
        [{ id: bomId }],
        [], // không có con COMPONENT
        [{ id: 'existing-direct-node' }], // đã có cùng vật tư
      );

      await expect(
        service.createBomItem(fgItemId, createDirect(), userId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E245 },
      });
      expect(insertedInto(bomItems)).toHaveLength(0);
    });

    it('still rejects a duplicate when the DIRECT is off-structure', async () => {
      queueSelects(mockDb.select, [{ id: bomId }]);
      queueSelects(
        tx.select,
        [{ id: bomId }],
        [{ id: 'existing-direct-node' }],
      );

      await expect(
        service.createBomItem(
          fgItemId,
          createDirect({ isOffStructure: true }),
          userId,
        ),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E245 } });
    });
  });
});
