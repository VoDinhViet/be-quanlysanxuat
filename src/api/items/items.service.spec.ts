import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import postgres from 'postgres';
import { vi, type Mock } from 'vitest';

import { generateDocumentCode } from '../../common/utils/document-sequence.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  itemFiles,
  items,
  ItemStatus,
  ItemType,
} from '../../database/schemas/index.js';
import { OrderBy } from '../../constants/app.constant.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { getOnHandQuantityByItemId } from '../inventory/item-stock.query.js';
import { ItemsService } from './items.service.js';

vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));
vi.mock('../inventory/item-stock.query.js', async () => ({
  ...(await vi.importActual<object>('../inventory/item-stock.query.js')),
  getOnHandQuantityByItemId: vi.fn(),
}));

const userId = 'user-id';
const itemId = 'item-id';
const newItemId = 'new-item-id';
const unitId = 'unit-id';
const partnerId = 'partner-id';
const supplierId = 'supplier-id';
const itemCategoryId = 'item-category-id';
const imageFileId = 'image-file-id';
const documentFileId = 'document-file-id';

const storedItem = {
  id: itemId,
  code: 'SP0001',
  revision: 'R01',
  name: 'Khung máy',
  type: ItemType.FG,
  status: ItemStatus.ACTIVE,
  note: null,
  imageFile: null,
  partner: { id: partnerId, code: 'KH01', revision: 'R01', name: 'Khách' },
  unit: { id: unitId, code: 'CAI', name: 'Cái', type: 'QUANTITY' },
  supplier: null,
  itemCategory: null,
  minStock: 0,
  vatPercent: 0,
  supplyGrade: null,
  technicalStandard: null,
  dimensions: null,
  specificWeight: null,
  colorSurface: null,
  description: null,
  origin: null,
  leadTime: null,
  isBomConfirmed: true,
  creatorBy: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-02'),
  clonedFrom: null,
  files: [],
  // Cột thô của bảng, không có trong DTO trả về.
  partnerId,
  unitId,
  createdBy: 'secret-creator-id',
  deletedAt: null,
};

// Kiểu khai báo của `postgres` chỉ nhận chuỗi, còn lúc chạy constructor nhận cả object trường lỗi.
const PostgresErrorFromFields =
  postgres.PostgresError as unknown as new (fields: {
    message: string;
    code: string;
  }) => Error;

const uniqueViolation = () =>
  new PostgresErrorFromFields({ message: 'duplicate key', code: '23505' });

describe('ItemsService', () => {
  let service: ItemsService;
  let itemInsertValues: Mock;
  let itemFileInsertValues: Mock;
  let itemFileDeleteWhere: Mock;
  let itemUpdateSet: Mock;
  let softDeleteSet: Mock;
  let mockTx: { insert: Mock; delete: Mock; update: Mock };
  let mockDb: {
    select: Mock;
    selectDistinct: Mock;
    update: Mock;
    transaction: Mock;
    query: {
      items: { findFirst: Mock; findMany: Mock };
      units: { findFirst: Mock };
      businessPartners: { findFirst: Mock };
      suppliers: { findFirst: Mock };
    };
  };
  let filesService: { linkFiles: Mock };

  beforeEach(async () => {
    itemInsertValues = vi.fn(() => ({
      returning: vi.fn().mockResolvedValue([{ id: newItemId }]),
    }));
    itemFileInsertValues = vi.fn().mockResolvedValue(undefined);
    itemFileDeleteWhere = vi.fn().mockResolvedValue(undefined);
    itemUpdateSet = vi.fn(() => ({ where: vi.fn() }));
    softDeleteSet = vi.fn(() => ({ where: vi.fn() }));
    mockTx = {
      insert: vi.fn((table: unknown) => ({
        values: table === items ? itemInsertValues : itemFileInsertValues,
      })),
      delete: vi.fn(() => ({ where: itemFileDeleteWhere })),
      update: vi.fn(() => ({ set: itemUpdateSet })),
    };
    mockDb = {
      // Mặc định: nhóm vật tư tồn tại, không có chứng từ nào chặn xoá.
      select: chainableMock([{ id: itemCategoryId }]),
      selectDistinct: chainableMock([]),
      update: vi.fn(() => ({ set: softDeleteSet })),
      transaction: vi.fn((callback: (tx: unknown) => Promise<unknown>) =>
        callback(mockTx),
      ),
      query: {
        items: { findFirst: vi.fn(), findMany: vi.fn() },
        units: { findFirst: vi.fn().mockResolvedValue({ id: unitId }) },
        businessPartners: {
          findFirst: vi.fn().mockResolvedValue({ id: partnerId }),
        },
        suppliers: {
          findFirst: vi.fn().mockResolvedValue({ id: supplierId }),
        },
      },
    };
    filesService = { linkFiles: vi.fn().mockResolvedValue(undefined) };
    (generateDocumentCode as Mock).mockReset();

    const moduleRef = await Test.createTestingModule({
      providers: [
        ItemsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: filesService },
      ],
    }).compile();
    service = moduleRef.get(ItemsService);
  });

  const itemMissing = () =>
    mockDb.query.items.findFirst.mockResolvedValue(undefined);

  describe('getItems', () => {
    beforeEach(() => {
      mockDb.query.items.findMany.mockResolvedValue([storedItem]);
      mockDb.select = chainableMock([{ total: 41 }]);
      (getOnHandQuantityByItemId as Mock).mockReset();
    });

    it('returns only the response fields and the page numbers of the request', async () => {
      const page = await service.getItems({
        limit: 20,
        page: 2,
        order: OrderBy.ASC,
      });

      expect(page.pagination).toMatchObject({
        limit: 20,
        currentPage: 2,
        totalRecords: 41,
        totalPages: 3,
        nextPage: 3,
        previousPage: 1,
      });
      expect(page.data).toHaveLength(1);
      expect(page.data[0]).toMatchObject({
        id: itemId,
        code: 'SP0001',
        unit: { id: unitId, code: 'CAI', name: 'Cái' },
      });
      expect(page.data[0]).not.toHaveProperty('createdBy');
      expect(page.data[0]).not.toHaveProperty('deletedAt');
      expect(page.data[0].onHand).toBeUndefined();
      expect(getOnHandQuantityByItemId).not.toHaveBeenCalled();
    });

    it('passes the page window to the query', async () => {
      await service.getItems({
        limit: 20,
        page: 2,
        order: OrderBy.ASC,
      });

      expect(mockDb.query.items.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 20, offset: 20 }),
      );
    });

    it('adds onHand per item only when withOnHand is requested, zero when there is no balance row', async () => {
      mockDb.query.items.findMany.mockResolvedValue([
        storedItem,
        { ...storedItem, id: 'other-item-id', code: 'SP0002' },
      ]);
      (getOnHandQuantityByItemId as Mock).mockResolvedValue(
        new Map([[itemId, 7.5]]),
      );

      const page = await service.getItems({
        limit: 20,
        page: 1,
        order: OrderBy.ASC,
        withOnHand: true,
      });

      expect(getOnHandQuantityByItemId).toHaveBeenCalledWith(mockDb, [
        itemId,
        'other-item-id',
      ]);
      expect(page.data.map((item) => item.onHand)).toEqual([7.5, 0]);
    });
  });

  describe('getItemOptions', () => {
    it('returns only id, code, revision and name, capped at 100 and sorted for the dropdown', async () => {
      mockDb.query.items.findMany.mockResolvedValue([storedItem]);

      const options = await service.getItemOptions({});

      expect(options).toEqual([
        { id: itemId, code: 'SP0001', revision: 'R01', name: 'Khung máy' },
      ]);
      const queryArgs = mockDb.query.items.findMany.mock.calls[0] as unknown[];
      expect(queryArgs[0]).toMatchObject({ limit: 100 });
      expect(queryArgs[0]).toHaveProperty('orderBy');
    });
  });

  describe('getItem', () => {
    it('answers 404 E007 when the item does not exist or is soft-deleted', async () => {
      itemMissing();

      await expect(service.getItem(itemId)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E007 },
      });
    });

    it('returns the detail fields and hides the raw columns', async () => {
      mockDb.query.items.findFirst.mockResolvedValue(storedItem);

      const item = await service.getItem(itemId);

      expect(item).toMatchObject({
        id: itemId,
        code: 'SP0001',
        revision: 'R01',
        type: ItemType.FG,
        files: [],
        clonedFrom: null,
        image: null,
      });
      expect(item).not.toHaveProperty('createdBy');
      expect(item).not.toHaveProperty('partnerId');
    });
  });

  describe('createItem', () => {
    const fgBody = { name: 'Khung máy', unitId, partnerId };
    const supplyBody = {
      name: 'Bu lông',
      unitId,
      type: ItemType.SUPPLY,
      code: 'BL-01',
    };

    it('generates the SP code for a finished good without a code and skips the uniqueness check', async () => {
      (generateDocumentCode as Mock).mockResolvedValue('SP0042');

      await service.createItem(fgBody, userId);

      expect(generateDocumentCode).toHaveBeenCalledWith(mockTx, 'ITEM_FG');
      expect(mockDb.query.items.findFirst).not.toHaveBeenCalled();
      expect(itemInsertValues).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'SP0042',
          name: 'Khung máy',
          unitId,
          partnerId,
          createdBy: userId,
        }),
      );
    });

    it('keeps the code a user typed and does not generate one', async () => {
      mockDb.query.items.findFirst.mockResolvedValue(undefined);

      await service.createItem(
        { ...fgBody, code: 'KM-01', revision: 'R02' },
        userId,
      );

      expect(generateDocumentCode).not.toHaveBeenCalled();
      expect(itemInsertValues).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'KM-01', revision: 'R02' }),
      );
    });

    it('creates a SUPPLY item with its own code and without a partner', async () => {
      mockDb.query.items.findFirst.mockResolvedValue(undefined);

      await service.createItem(supplyBody, userId);

      expect(generateDocumentCode).not.toHaveBeenCalled();
      expect(mockDb.query.businessPartners.findFirst).not.toHaveBeenCalled();
      expect(itemInsertValues).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'BL-01', type: ItemType.SUPPLY }),
      );
    });

    it('rejects a SUPPLY item without a code with 400 E276 before any lookup', async () => {
      await expect(
        service.createItem(
          { name: 'Bu lông', unitId, type: ItemType.SUPPLY },
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E276 },
      });
      expect(mockDb.query.items.findFirst).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a taken code and revision with 409 E008 and writes nothing', async () => {
      mockDb.query.items.findFirst.mockResolvedValue({ id: 'other-item' });

      await expect(
        service.createItem({ ...fgBody, code: 'KM-01' }, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E008 },
      });
      expect(mockDb.query.units.findFirst).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('checks the code before the partner, so a taken code wins over a missing partner', async () => {
      mockDb.query.items.findFirst.mockResolvedValue({ id: 'other-item' });

      await expect(
        service.createItem({ name: 'Khung', unitId, code: 'KM-01' }, userId),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E008 } });
    });

    it('rejects a finished good without a partner with 422 E295 before looking up the unit', async () => {
      await expect(
        service.createItem({ name: 'Khung', unitId }, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        response: { errorCode: ErrorCode.E295 },
      });
      expect(mockDb.query.units.findFirst).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects an explicit FG type without a partner the same way', async () => {
      await expect(
        service.createItem(
          { name: 'Khung', unitId, type: ItemType.FG },
          userId,
        ),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E295 } });
    });

    it.each([
      [
        'unit',
        ErrorCode.E011,
        (db: typeof mockDb) => db.query.units.findFirst,
        {},
      ],
      [
        'partner',
        ErrorCode.E009,
        (db: typeof mockDb) => db.query.businessPartners.findFirst,
        {},
      ],
      [
        'supplier',
        ErrorCode.E019,
        (db: typeof mockDb) => db.query.suppliers.findFirst,
        { supplierId },
      ],
    ] as const)(
      'answers 404 %s when the referenced record is missing and writes nothing',
      async (_label, errorCode, lookupOf, extraBody) => {
        lookupOf(mockDb).mockResolvedValue(undefined);
        (generateDocumentCode as Mock).mockResolvedValue('SP0042');

        await expect(
          service.createItem({ ...fgBody, ...extraBody }, userId),
        ).rejects.toMatchObject({
          status: HttpStatus.NOT_FOUND,
          response: { errorCode },
        });
        expect(filesService.linkFiles).not.toHaveBeenCalled();
        expect(mockDb.transaction).not.toHaveBeenCalled();
      },
    );

    it('answers 404 E323 when the item category does not exist', async () => {
      mockDb.select = chainableMock([]);

      await expect(
        service.createItem({ ...fgBody, itemCategoryId }, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E323 },
      });
      expect(filesService.linkFiles).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('does not look up the supplier or category the request leaves out', async () => {
      (generateDocumentCode as Mock).mockResolvedValue('SP0042');
      mockDb.select = vi.fn();

      await service.createItem(fgBody, userId);

      expect(mockDb.query.suppliers.findFirst).not.toHaveBeenCalled();
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('links the image and attachment files before opening the transaction', async () => {
      (generateDocumentCode as Mock).mockResolvedValue('SP0042');
      const callOrder: string[] = [];
      filesService.linkFiles.mockImplementation(() => {
        callOrder.push('linkFiles');
        return Promise.resolve();
      });
      mockDb.transaction.mockImplementation(
        (callback: (tx: unknown) => Promise<unknown>) => {
          callOrder.push('transaction');
          return callback(mockTx);
        },
      );

      await service.createItem(
        { ...fgBody, imageFileId, fileIds: [documentFileId] },
        userId,
      );

      expect(filesService.linkFiles).toHaveBeenCalledWith([
        imageFileId,
        documentFileId,
      ]);
      expect(callOrder).toEqual(['linkFiles', 'transaction']);
    });

    it('rejects an unknown file id with 404 E042 and writes nothing', async () => {
      filesService.linkFiles.mockRejectedValue(
        new AppException(ErrorCode.E042, HttpStatus.NOT_FOUND),
      );

      await expect(
        service.createItem({ ...fgBody, fileIds: [documentFileId] }, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E042 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('writes the attachments to item_files and keeps fileIds out of the item row', async () => {
      (generateDocumentCode as Mock).mockResolvedValue('SP0042');

      await service.createItem(
        { ...fgBody, fileIds: [documentFileId, 'second-file-id'] },
        userId,
      );

      const itemValues = (itemInsertValues.mock.calls[0] as unknown[])[0];
      expect(itemValues).not.toHaveProperty('fileIds');
      expect(mockTx.delete).toHaveBeenCalledWith(itemFiles);
      expect(itemFileInsertValues).toHaveBeenCalledWith([
        { itemId: newItemId, fileId: documentFileId },
        { itemId: newItemId, fileId: 'second-file-id' },
      ]);
    });

    it('does not touch item_files when the request carries no attachment', async () => {
      (generateDocumentCode as Mock).mockResolvedValue('SP0042');

      await service.createItem({ ...fgBody, fileIds: [] }, userId);

      expect(mockTx.delete).not.toHaveBeenCalled();
      expect(itemFileInsertValues).not.toHaveBeenCalled();
    });

    it('turns a unique violation lost in a race into 409 E008', async () => {
      (generateDocumentCode as Mock).mockResolvedValue('SP0042');
      itemInsertValues.mockImplementation(() => {
        throw uniqueViolation();
      });

      await expect(
        service.createItem(fgBody as never, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E008 },
      });
    });

    it('rethrows any other database error untouched', async () => {
      (generateDocumentCode as Mock).mockResolvedValue('SP0042');
      const failure = new Error('connection lost');
      itemInsertValues.mockImplementation(() => {
        throw failure;
      });

      await expect(service.createItem(fgBody as never, userId)).rejects.toBe(
        failure,
      );
    });
  });

  describe('updateItem', () => {
    beforeEach(() => {
      mockDb.query.items.findFirst.mockResolvedValue(storedItem);
    });

    it('answers 404 E007 when the item does not exist', async () => {
      itemMissing();

      await expect(
        service.updateItem(itemId, { name: 'Mới' }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E007 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('updates the sent fields in one transaction', async () => {
      await service.updateItem(itemId, { name: 'Tên mới', note: 'ghi chú' });

      expect(itemUpdateSet).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Tên mới', note: 'ghi chú' }),
      );
    });

    it('skips the uniqueness check when neither code nor revision is sent', async () => {
      await service.updateItem(itemId, { name: 'Tên mới' });

      expect(mockDb.query.items.findFirst).toHaveBeenCalledTimes(1);
    });

    it('checks uniqueness against the other items when only the revision changes', async () => {
      mockDb.query.items.findFirst
        .mockResolvedValueOnce(storedItem)
        .mockResolvedValueOnce({ id: 'other-item' });

      await expect(
        service.updateItem(itemId, { revision: 'R02' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E008 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it.each([
      [
        ErrorCode.E011,
        { unitId: 'missing-unit' },
        (db: typeof mockDb) => db.query.units.findFirst,
      ],
      [
        ErrorCode.E009,
        { partnerId: 'missing-partner' },
        (db: typeof mockDb) => db.query.businessPartners.findFirst,
      ],
      [
        ErrorCode.E019,
        { supplierId: 'missing-supplier' },
        (db: typeof mockDb) => db.query.suppliers.findFirst,
      ],
    ] as const)(
      'answers 404 %s for a missing reference and writes nothing',
      async (errorCode, body, lookupOf) => {
        lookupOf(mockDb).mockResolvedValue(undefined);

        await expect(service.updateItem(itemId, body)).rejects.toMatchObject({
          status: HttpStatus.NOT_FOUND,
          response: { errorCode },
        });
        expect(filesService.linkFiles).not.toHaveBeenCalled();
        expect(mockDb.transaction).not.toHaveBeenCalled();
      },
    );

    describe('changing the code or the unit of an item that is already used', () => {
      it('answers 409 E255 when an order, production order or job holds the item', async () => {
        mockDb.select = chainableMock([{ code: 'SO0001' }]);

        await expect(
          service.updateItem(itemId, { unitId: 'other-unit-id' }),
        ).rejects.toMatchObject({
          status: HttpStatus.CONFLICT,
          response: { errorCode: ErrorCode.E255 },
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      });

      it('answers 409 E255 when a receipt, issue or purchase request line holds the item', async () => {
        mockDb.query.units.findFirst.mockResolvedValue({ id: 'other-unit-id' });
        mockDb.select = vi
          .fn()
          .mockReturnValueOnce(chainableMock([])())
          .mockReturnValueOnce(chainableMock([])())
          .mockReturnValueOnce(chainableMock([])())
          .mockReturnValueOnce(chainableMock([{ id: 'receipt-line-id' }])())
          .mockReturnValue(chainableMock([])());

        await expect(
          service.updateItem(itemId, { unitId: 'other-unit-id' }),
        ).rejects.toMatchObject({
          status: HttpStatus.CONFLICT,
          response: { errorCode: ErrorCode.E255 },
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      });

      it('lets an unused item change its code', async () => {
        mockDb.select = chainableMock([]);
        mockDb.query.items.findFirst
          .mockResolvedValueOnce(storedItem)
          .mockResolvedValueOnce(undefined);

        await service.updateItem(itemId, { code: 'MA-MOI' });

        expect(itemUpdateSet).toHaveBeenCalledWith(
          expect.objectContaining({ code: 'MA-MOI' }),
        );
      });

      it('does not look for documents when the code and the unit stay the same', async () => {
        mockDb.select = chainableMock([{ code: 'SO0001' }]);
        mockDb.query.items.findFirst
          .mockResolvedValueOnce(storedItem)
          .mockResolvedValueOnce(undefined);

        await service.updateItem(itemId, {
          code: storedItem.code,
          name: 'Tên mới',
        });

        expect(mockDb.select).not.toHaveBeenCalled();
      });
    });

    it('answers 404 E323 for a missing item category', async () => {
      mockDb.select = chainableMock([]);

      await expect(
        service.updateItem(itemId, { itemCategoryId }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E323 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('lets a request clear the supplier and category with null without a lookup', async () => {
      await service.updateItem(itemId, {
        supplierId: null,
        itemCategoryId: null,
      });

      expect(mockDb.query.suppliers.findFirst).not.toHaveBeenCalled();
      expect(mockDb.select).not.toHaveBeenCalled();
      expect(itemUpdateSet).toHaveBeenCalledWith({
        supplierId: null,
        itemCategoryId: null,
      });
    });

    it('replaces the attachments and skips the UPDATE when only fileIds is sent', async () => {
      await service.updateItem(itemId, { fileIds: [documentFileId] });

      expect(filesService.linkFiles).toHaveBeenCalledWith([documentFileId]);
      expect(mockTx.update).not.toHaveBeenCalled();
      expect(itemUpdateSet).not.toHaveBeenCalled();
      expect(mockTx.delete).toHaveBeenCalledWith(itemFiles);
      expect(itemFileInsertValues).toHaveBeenCalledWith([
        { itemId, fileId: documentFileId },
      ]);
    });

    it('removes every attachment when fileIds is an empty array', async () => {
      await service.updateItem(itemId, { fileIds: [] });

      expect(mockTx.delete).toHaveBeenCalledWith(itemFiles);
      expect(itemFileInsertValues).not.toHaveBeenCalled();
    });

    it('leaves the attachments alone when fileIds is not sent', async () => {
      await service.updateItem(itemId, { name: 'Tên mới' });

      expect(mockTx.delete).not.toHaveBeenCalled();
    });

    it('turns a unique violation lost in a race into 409 E008', async () => {
      itemUpdateSet.mockImplementation(() => {
        throw uniqueViolation();
      });

      await expect(
        service.updateItem(itemId, { name: 'Mới' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E008 },
      });
    });
  });

  describe('deleteItem', () => {
    beforeEach(() => {
      mockDb.query.items.findFirst.mockResolvedValue(storedItem);
      mockDb.select = chainableMock([]);
    });

    it('answers 404 E007 for a missing item and checks no document', async () => {
      itemMissing();

      await expect(service.deleteItem(itemId)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E007 },
      });
      expect(mockDb.selectDistinct).not.toHaveBeenCalled();
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('soft-deletes the item by stamping deletedAt when no document uses it', async () => {
      await service.deleteItem(itemId);

      expect(mockDb.update).toHaveBeenCalledWith(items);
      const [setValues] = softDeleteSet.mock.calls[0] as [{ deletedAt: Date }];
      expect(setValues.deletedAt).toBeInstanceOf(Date);
    });

    it('names the blocking orders, production orders and jobs in the 409 E255 details', async () => {
      mockDb.selectDistinct = vi
        .fn()
        .mockReturnValueOnce(
          chainable([{ code: 'SO0001' }, { code: 'SO0002' }]),
        )
        .mockReturnValueOnce(chainable([{ code: 'LSX0001' }]));
      mockDb.select = chainableMock([{ code: 'JOB-1' }, { code: 'JOB-2' }]);

      await expect(service.deleteItem(itemId)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: {
          errorCode: ErrorCode.E255,
          details: [
            {
              property: 'orders',
              code: ErrorCode.E255,
              message: 'SO0001, SO0002',
            },
            {
              property: 'productionOrders',
              code: ErrorCode.E255,
              message: 'LSX0001',
            },
            {
              property: 'productionJobs',
              code: ErrorCode.E255,
              message: 'JOB-1, JOB-2',
            },
          ],
        },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('lists only the kinds that block', async () => {
      mockDb.selectDistinct = vi
        .fn()
        .mockReturnValueOnce(chainable([]))
        .mockReturnValueOnce(chainable([{ code: 'LSX0001' }]));
      mockDb.select = chainableMock([]);

      await expect(service.deleteItem(itemId)).rejects.toMatchObject({
        response: {
          details: [{ property: 'productionOrders', message: 'LSX0001' }],
        },
      });
    });

    it('checks the orders, production orders, production jobs, then the BOM of other products', async () => {
      await service.deleteItem(itemId);

      expect(mockDb.selectDistinct).toHaveBeenCalledTimes(3);
      expect(mockDb.select).toHaveBeenCalledTimes(1);
    });

    it('names the parent products in the 409 E255 details when only a BOM uses the item', async () => {
      mockDb.selectDistinct = vi
        .fn()
        .mockReturnValueOnce(chainable([]))
        .mockReturnValueOnce(chainable([]))
        .mockReturnValueOnce(
          chainable([
            { code: 'SP0009', revision: 'R01' },
            { code: 'SP0009', revision: 'R02' },
          ]),
        );

      await expect(service.deleteItem(itemId)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: {
          errorCode: ErrorCode.E255,
          details: [
            {
              property: 'products',
              code: ErrorCode.E255,
              message: 'SP0009 R01, SP0009 R02',
            },
          ],
        },
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });
  });
});
