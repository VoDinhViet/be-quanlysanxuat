import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { EXPORT_ROW_LIMIT } from '../../common/utils/excel.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  outsourcingOrders,
  outsourcingReceipts,
  purchaseOrders,
  purchaseQuotationItemSuppliers,
  supplierFiles,
  supplierPaymentInfo,
  supplierRepresentatives,
  supplierReturns,
  suppliers,
  SupplierStatus,
  SupplierType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import {
  chainableMock,
  QueryMockArgs,
} from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import type { CreateSupplierReq } from './schemas/create-supplier.req.schema.js';
import { OrderBy } from '../../constants/app.constant.js';
import { SuppliersService } from './suppliers.service.js';

const supplierId = 'supplier-id';
const userId = 'user-id';

const storedSupplier = {
  id: supplierId,
  code: 'NCC-01',
  name: 'Công ty A',
  type: SupplierType.COMPANY,
  taxCode: '0100',
  phoneNumber: null,
  email: null,
  address: 'Hà Nội',
  note: null,
  rating: null,
  status: SupplierStatus.ACTIVE,
  internalNote: null,
  group: null,
  country: null,
  logoFile: null,
  creatorBy: null,
  files: [],
  representatives: [],
  payment: {
    bankName: 'VCB',
    bankAccountNumber: null,
    bankAccountHolder: null,
    bankBranch: null,
    defaultPaymentMethod: null,
    defaultPaymentTerm: null,
    creditLimit: null,
    creditLimitStartDate: null,
  },
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
};

const newSupplier: CreateSupplierReq = {
  code: 'NCC-01',
  name: 'Công ty A',
  type: SupplierType.COMPANY,
  address: 'Hà Nội',
};

const documentTables = [
  ['purchase orders', purchaseOrders],
  ['quotation item suppliers', purchaseQuotationItemSuppliers],
  ['outsourcing orders', outsourcingOrders],
  ['outsourcing receipts', outsourcingReceipts],
  ['supplier returns', supplierReturns],
] as const;

const expectAppException = async (
  action: Promise<unknown>,
  errorCode: ErrorCode,
  status: HttpStatus,
) => {
  const error = await action.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(AppException);
  const exception = error as AppException;
  expect(exception.getStatus()).toBe(status);
  expect(exception.getResponse()).toMatchObject({ errorCode });
};

describe('SuppliersService', () => {
  let service: SuppliersService;
  let linkFiles: Mock;
  let txInsertedTables: unknown[];
  let txInsertedValues: unknown[];
  let txDeletedTables: unknown[];
  let txUpdates: { table: unknown; values: unknown }[];
  let softDeleteValues: Mock;
  let mockDb: {
    query: {
      suppliers: { findFirst: Mock; findMany: Mock };
      supplierGroups: { findFirst: Mock };
      countries: { findFirst: Mock };
    };
    select: Mock;
    update: Mock;
    transaction: Mock;
  };

  beforeEach(async () => {
    txInsertedTables = [];
    txInsertedValues = [];
    txDeletedTables = [];
    txUpdates = [];
    linkFiles = vi.fn().mockResolvedValue(undefined);
    softDeleteValues = vi.fn(() => ({ where: vi.fn() }));

    const tx = {
      insert: vi.fn((table: unknown) => {
        txInsertedTables.push(table);
        return {
          values: vi.fn((values: unknown) => {
            txInsertedValues.push(values);
            return Object.assign(Promise.resolve(), {
              returning: vi.fn().mockResolvedValue([storedSupplier]),
            });
          }),
        };
      }),
      update: vi.fn((table: unknown) => ({
        set: vi.fn((values: unknown) => {
          txUpdates.push({ table, values });
          return { where: vi.fn().mockResolvedValue(undefined) };
        }),
      })),
      delete: vi.fn((table: unknown) => {
        txDeletedTables.push(table);
        return { where: vi.fn().mockResolvedValue(undefined) };
      }),
    };

    mockDb = {
      query: {
        suppliers: { findFirst: vi.fn(), findMany: vi.fn() },
        supplierGroups: { findFirst: vi.fn() },
        countries: { findFirst: vi.fn() },
      },
      select: chainableMock([]),
      update: vi.fn(() => ({ set: softDeleteValues })),
      transaction: vi.fn((callback: (tx: unknown) => Promise<unknown>) =>
        callback(tx),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        SuppliersService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles } },
      ],
    }).compile();
    service = moduleRef.get(SuppliersService);
  });

  describe('getSuppliers', () => {
    it('turns page and limit into an offset and returns the total count', async () => {
      mockDb.query.suppliers.findMany.mockResolvedValue([storedSupplier]);
      mockDb.select = chainableMock([{ total: 41 }]);
      const query = { page: 3, limit: 20, order: OrderBy.ASC };

      const page = await service.getSuppliers(query);

      const queryArgs = (
        mockDb.query.suppliers.findMany.mock.calls[0] as unknown[]
      )[0] as QueryMockArgs;
      expect(queryArgs.limit).toBe(20);
      expect(queryArgs.offset).toBe(40);
      expect(page.data).toHaveLength(1);
      expect(page.pagination.totalRecords).toBe(41);
    });

    it('loads group, country, payment and representatives with each supplier', async () => {
      mockDb.query.suppliers.findMany.mockResolvedValue([]);
      mockDb.select = chainableMock([{ total: 0 }]);

      await service.getSuppliers({ page: 1, limit: 10, order: OrderBy.ASC });

      const queryArgs = (
        mockDb.query.suppliers.findMany.mock.calls[0] as unknown[]
      )[0] as QueryMockArgs;
      expect(Object.keys(queryArgs.with as object)).toEqual(
        expect.arrayContaining([
          'group',
          'country',
          'payment',
          'representatives',
        ]),
      );
    });
  });

  describe('getSupplierOptions', () => {
    it('caps the dropdown list at 100 suppliers and exposes only id, code and name', async () => {
      mockDb.query.suppliers.findMany.mockResolvedValue([
        { ...storedSupplier, taxCode: '0101' },
      ]);

      const options = await service.getSupplierOptions({});

      const [queryArgs] = mockDb.query.suppliers.findMany.mock
        .calls[0] as QueryMockArgs[];
      expect(queryArgs.limit).toBe(100);
      expect(options).toEqual([
        {
          id: storedSupplier.id,
          code: storedSupplier.code,
          name: storedSupplier.name,
        },
      ]);
    });
  });

  describe('getSupplierStats', () => {
    it('counts each status and sums them into the total', async () => {
      mockDb.select = chainableMock([
        { status: SupplierStatus.ACTIVE, total: 5 },
        { status: SupplierStatus.STOPPED, total: 2 },
      ]);

      const stats = await service.getSupplierStats();

      expect(stats).toEqual({ total: 7, active: 5, paused: 0, stopped: 2 });
    });

    it('returns zeros when there is no supplier', async () => {
      const stats = await service.getSupplierStats();

      expect(stats).toEqual({ total: 0, active: 0, paused: 0, stopped: 0 });
    });
  });

  describe('exportSuppliers', () => {
    it('rejects with E336 over the row limit before reading representatives', async () => {
      mockDb.select = chainableMock(
        Array.from({ length: EXPORT_ROW_LIMIT + 1 }, (_, index) => ({
          id: `supplier-${index}`,
        })),
      );
      const selectDistinctOn = vi.fn();
      (mockDb as Record<string, unknown>).selectDistinctOn = selectDistinctOn;

      await expectAppException(
        service.exportSuppliers({}),
        ErrorCode.E336,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );

      expect(selectDistinctOn).not.toHaveBeenCalled();
    });

    it('lets an export of exactly the row limit through', async () => {
      mockDb.select = chainableMock(
        Array.from({ length: EXPORT_ROW_LIMIT }, (_, index) => ({
          id: `supplier-${index}`,
          code: `NCC-${index}`,
          name: 'Nhà cung cấp',
          groupName: null,
          taxCode: null,
          phoneNumber: null,
          status: SupplierStatus.ACTIVE,
        })),
      );
      (mockDb as Record<string, unknown>).selectDistinctOn = chainableMock([]);

      const file = await service.exportSuppliers({});

      expect(file.getHeaders().type).toContain('spreadsheetml');
    });
  });

  describe('getSupplier', () => {
    it('rejects an unknown or deleted supplier with E019', async () => {
      mockDb.query.suppliers.findFirst.mockResolvedValue(undefined);

      await expectAppException(
        service.getSupplier(supplierId),
        ErrorCode.E019,
        HttpStatus.NOT_FOUND,
      );
    });

    it('returns the supplier with its payment info', async () => {
      mockDb.query.suppliers.findFirst.mockResolvedValue(storedSupplier);

      const supplier = await service.getSupplier(supplierId);

      expect(supplier).toMatchObject({
        id: supplierId,
        code: 'NCC-01',
        payment: { bankName: 'VCB' },
      });
    });
  });

  describe('createSupplier', () => {
    const withNoDuplicate = () =>
      mockDb.query.suppliers.findFirst
        .mockResolvedValueOnce(undefined)
        .mockResolvedValue(storedSupplier);

    it('rejects a duplicate code with E020 before any other check or write', async () => {
      mockDb.query.suppliers.findFirst.mockResolvedValueOnce({ id: 'other' });

      await expectAppException(
        service.createSupplier(
          { ...newSupplier, taxCode: '0100', supplierGroupId: 'group-id' },
          userId,
        ),
        ErrorCode.E020,
        HttpStatus.CONFLICT,
      );

      expect(mockDb.query.suppliers.findFirst).toHaveBeenCalledTimes(1);
      expect(mockDb.query.supplierGroups.findFirst).not.toHaveBeenCalled();
      expect(linkFiles).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a duplicate tax code with E022 before the group check', async () => {
      mockDb.query.suppliers.findFirst
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ id: 'other' });

      await expectAppException(
        service.createSupplier(
          { ...newSupplier, taxCode: '0100', supplierGroupId: 'group-id' },
          userId,
        ),
        ErrorCode.E022,
        HttpStatus.CONFLICT,
      );

      expect(mockDb.query.supplierGroups.findFirst).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('skips the tax code check when no tax code is sent', async () => {
      withNoDuplicate();

      await service.createSupplier(newSupplier, userId);

      // Chỉ kiểm mã; không đọc lại chi tiết sau khi tạo.
      expect(mockDb.query.suppliers.findFirst).toHaveBeenCalledTimes(1);
    });

    it('rejects an unknown supplier group with E021 and writes nothing', async () => {
      withNoDuplicate();
      mockDb.query.supplierGroups.findFirst.mockResolvedValue(undefined);

      await expectAppException(
        service.createSupplier(
          { ...newSupplier, supplierGroupId: 'missing-group' },
          userId,
        ),
        ErrorCode.E021,
        HttpStatus.NOT_FOUND,
      );

      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects an unknown country with E023 and writes nothing', async () => {
      withNoDuplicate();
      mockDb.query.countries.findFirst.mockResolvedValue(undefined);

      await expectAppException(
        service.createSupplier(
          { ...newSupplier, countryId: 'missing-country' },
          userId,
        ),
        ErrorCode.E023,
        HttpStatus.NOT_FOUND,
      );

      expect(linkFiles).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('links the logo and document files before the transaction opens', async () => {
      withNoDuplicate();
      linkFiles.mockRejectedValue(
        new AppException(ErrorCode.E042, HttpStatus.NOT_FOUND),
      );

      await expectAppException(
        service.createSupplier(
          { ...newSupplier, logoFileId: 'logo-id', fileIds: ['file-id'] },
          userId,
        ),
        ErrorCode.E042,
        HttpStatus.NOT_FOUND,
      );

      expect(linkFiles).toHaveBeenCalledWith(['logo-id', 'file-id']);
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('creates the supplier with its payment row and no children by default', async () => {
      withNoDuplicate();

      await service.createSupplier(newSupplier, userId);

      expect(txInsertedTables).toEqual([suppliers, supplierPaymentInfo]);
      expect(txInsertedValues[0]).toEqual({
        ...newSupplier,
        createdBy: userId,
      });
      expect(txInsertedValues[1]).toEqual({ supplierId });
      expect(txDeletedTables).toEqual([]);
    });

    it('keeps the status the caller sends', async () => {
      withNoDuplicate();

      await service.createSupplier(
        { ...newSupplier, status: SupplierStatus.PAUSED },
        userId,
      );

      expect(txInsertedValues[0]).toMatchObject({
        status: SupplierStatus.PAUSED,
      });
    });

    it('keeps payment, representatives and file ids off the supplier row', async () => {
      withNoDuplicate();

      await service.createSupplier(
        {
          ...newSupplier,
          payment: { bankName: 'VCB', creditLimit: 5000 },
          representatives: [{ name: 'An' }],
          fileIds: ['file-id'],
        },
        userId,
      );

      const supplierRow = txInsertedValues[0] as Record<string, unknown>;
      expect(supplierRow).not.toHaveProperty('payment');
      expect(supplierRow).not.toHaveProperty('representatives');
      expect(supplierRow).not.toHaveProperty('fileIds');
      expect(txInsertedValues[1]).toEqual({
        supplierId,
        bankName: 'VCB',
        creditLimit: 5000,
      });
    });

    it('stores representatives with isPrimary false unless sent', async () => {
      withNoDuplicate();

      await service.createSupplier(
        {
          ...newSupplier,
          representatives: [
            { name: 'An' },
            { name: 'Bình', phoneNumber: '0900', isPrimary: true },
          ],
        },
        userId,
      );

      expect(txInsertedTables).toContain(supplierRepresentatives);
      const representativeValues = txInsertedValues[
        txInsertedTables.indexOf(supplierRepresentatives)
      ] as { name: string; isPrimary: boolean }[];
      expect(representativeValues).toEqual([
        { supplierId, name: 'An', phoneNumber: undefined, isPrimary: false },
        { supplierId, name: 'Bình', phoneNumber: '0900', isPrimary: true },
      ]);
    });

    it('stores the document files of the supplier', async () => {
      withNoDuplicate();

      await service.createSupplier(
        { ...newSupplier, fileIds: ['file-1', 'file-2'] },
        userId,
      );

      const fileValues = txInsertedValues[
        txInsertedTables.indexOf(supplierFiles)
      ] as unknown[];
      expect(fileValues).toEqual([
        { supplierId, fileId: 'file-1' },
        { supplierId, fileId: 'file-2' },
      ]);
    });
  });

  describe('updateSupplier', () => {
    beforeEach(() => {
      mockDb.query.suppliers.findFirst.mockResolvedValue(storedSupplier);
    });

    it('rejects an unknown supplier with E019 before every other check', async () => {
      mockDb.query.suppliers.findFirst.mockReset();
      mockDb.query.suppliers.findFirst.mockResolvedValue(undefined);

      await expectAppException(
        service.updateSupplier(supplierId, {
          code: 'NEW',
          taxCode: '1',
          supplierGroupId: 'group-id',
        }),
        ErrorCode.E019,
        HttpStatus.NOT_FOUND,
      );

      expect(mockDb.query.suppliers.findFirst).toHaveBeenCalledTimes(1);
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a code taken by another supplier with E020', async () => {
      mockDb.query.suppliers.findFirst
        .mockResolvedValueOnce(storedSupplier)
        .mockResolvedValueOnce({ id: 'other' });

      await expectAppException(
        service.updateSupplier(supplierId, { code: 'TAKEN' }),
        ErrorCode.E020,
        HttpStatus.CONFLICT,
      );

      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a tax code taken by another supplier with E022', async () => {
      mockDb.query.suppliers.findFirst
        .mockResolvedValueOnce(storedSupplier)
        .mockResolvedValueOnce({ id: 'other' });

      await expectAppException(
        service.updateSupplier(supplierId, { taxCode: 'TAKEN' }),
        ErrorCode.E022,
        HttpStatus.CONFLICT,
      );

      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects an unknown supplier group with E021', async () => {
      mockDb.query.supplierGroups.findFirst.mockResolvedValue(undefined);

      await expectAppException(
        service.updateSupplier(supplierId, { supplierGroupId: 'missing' }),
        ErrorCode.E021,
        HttpStatus.NOT_FOUND,
      );

      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects an unknown country with E023', async () => {
      mockDb.query.countries.findFirst.mockResolvedValue(undefined);

      await expectAppException(
        service.updateSupplier(supplierId, { countryId: 'missing' }),
        ErrorCode.E023,
        HttpStatus.NOT_FOUND,
      );

      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('clears the group and tax code without checking them when null is sent', async () => {
      await service.updateSupplier(supplierId, {
        supplierGroupId: null,
        taxCode: null,
      });

      expect(mockDb.query.supplierGroups.findFirst).not.toHaveBeenCalled();
      expect(txUpdates[0]).toEqual({
        table: suppliers,
        values: { supplierGroupId: null, taxCode: null },
      });
    });

    it('overwrites only the payment fields that were sent', async () => {
      await service.updateSupplier(supplierId, {
        name: 'Tên mới',
        payment: { bankName: 'ACB' },
      });

      expect(txUpdates).toEqual([
        { table: suppliers, values: { name: 'Tên mới' } },
        { table: supplierPaymentInfo, values: { bankName: 'ACB' } },
      ]);
    });

    it.each([
      ['payment', { payment: { bankName: 'ACB' } }, [supplierPaymentInfo]],
      ['representatives', { representatives: [{ name: 'An' }] }, []],
      ['file list', { fileIds: [] }, []],
    ])(
      'does not update the supplier row when the body only has %s',
      async (_, body, expectedTables) => {
        await service.updateSupplier(supplierId, body);

        expect(txUpdates.map((update) => update.table)).toEqual(expectedTables);
      },
    );

    it('does not update the payment info when the payment object has no value', async () => {
      await service.updateSupplier(supplierId, {
        name: 'Tên mới',
        payment: { bankName: undefined },
      });

      expect(txUpdates.map((update) => update.table)).toEqual([suppliers]);
    });

    it('leaves files and representatives alone when they are not sent', async () => {
      await service.updateSupplier(supplierId, { name: 'Tên mới' });

      expect(txDeletedTables).toEqual([]);
      expect(txInsertedTables).toEqual([]);
    });

    it('replaces all representatives and files, and empty lists remove them', async () => {
      await service.updateSupplier(supplierId, {
        name: 'Tên mới',
        fileIds: [],
        representatives: [{ name: 'An', isPrimary: true }],
      });

      expect(txDeletedTables).toEqual([supplierFiles, supplierRepresentatives]);
      expect(txInsertedTables).toEqual([supplierRepresentatives]);
    });

    it('links new files before the transaction', async () => {
      await service.updateSupplier(supplierId, {
        logoFileId: 'logo-id',
        fileIds: ['file-id'],
      });

      expect(linkFiles).toHaveBeenCalledWith(['logo-id', 'file-id']);
    });
  });

  describe('deleteSupplier', () => {
    it('rejects an unknown supplier with E019 before checking documents', async () => {
      mockDb.query.suppliers.findFirst.mockResolvedValue(undefined);

      await expectAppException(
        service.deleteSupplier(supplierId),
        ErrorCode.E019,
        HttpStatus.NOT_FOUND,
      );

      expect(mockDb.select).not.toHaveBeenCalled();
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('soft-deletes a supplier that no document references', async () => {
      mockDb.query.suppliers.findFirst.mockResolvedValue(storedSupplier);

      await service.deleteSupplier(supplierId);

      expect(mockDb.select).toHaveBeenCalledTimes(documentTables.length);
      expect(mockDb.update).toHaveBeenCalledWith(suppliers);
      const setArgs = (softDeleteValues.mock.calls[0] as unknown[])[0] as {
        deletedAt: unknown;
      };
      expect(setArgs.deletedAt).toBeInstanceOf(Date);
    });

    it.each(documentTables)(
      'rejects with E247 when %s still reference the supplier',
      async (_name, referencingTable) => {
        mockDb.query.suppliers.findFirst.mockResolvedValue(storedSupplier);
        const fromTables: unknown[] = [];
        mockDb.select = vi.fn(() => ({
          from: vi.fn((table: unknown) => {
            fromTables.push(table);
            const referenced = table === referencingTable;
            return {
              where: vi.fn(() => ({
                limit: vi
                  .fn()
                  .mockResolvedValue(referenced ? [{ id: 'x' }] : []),
              })),
            };
          }),
        }));

        await expectAppException(
          service.deleteSupplier(supplierId),
          ErrorCode.E247,
          HttpStatus.CONFLICT,
        );

        expect(fromTables).toContain(referencingTable);
        expect(mockDb.update).not.toHaveBeenCalled();
      },
    );
  });
});
