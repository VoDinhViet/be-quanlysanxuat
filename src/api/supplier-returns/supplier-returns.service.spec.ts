import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { generateDocumentCode } from '../../common/utils/document-sequence.js';
import { OrderBy } from '../../constants/app.constant.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  FileKind,
  InventoryDocumentStatus,
  QualityInspectionType,
  qualityInspectionResults,
  qualityInspections,
  supplierReturns,
  UploadType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import { PaymentRequestItemsService } from '../payment-requests/payment-request-items.service.js';
import { SupplierReturnsService } from './supplier-returns.service.js';

vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));

const supplierReturnId = 'supplier-return-id';
const resultId = 'inspection-result-id';
const inspectionId = 'inspection-id';

const fileRow = (id: string) => ({
  id,
  storageKey: `supplier-returns/${id}.pdf`,
  thumbnailStorageKey: null,
  originalName: 'bien-ban.pdf',
  mimetype: 'application/pdf',
  size: 1024,
  type: UploadType.SUPPLIER_RETURN_EVIDENCE,
  kind: FileKind.DOCUMENT,
  createdAt: new Date('2026-01-01T00:00:00Z'),
});

// Dòng đủ field: schema response bắt buộc đủ, thiếu field là lỗi 500.
const storedReturn = (overrides: Record<string, unknown> = {}) => ({
  id: supplierReturnId,
  code: 'PTNCC-2026-0001',
  status: InventoryDocumentStatus.DRAFT,
  quantity: 8,
  note: null as string | null,
  itemCode: null as string | null,
  itemName: null as string | null,
  item: {
    id: 'item-id',
    code: 'VT-1',
    revision: 'A',
    name: 'Thép tấm',
    imageFile: null,
    unit: { id: 'unit-id', code: 'KG', name: 'Kg' },
  } as {
    id: string;
    code: string;
    revision: string;
    name: string;
    imageFile: null;
    unit: { id: string; code: string; name: string };
  } | null,
  supplier: { id: 'supplier-id', code: 'NCC-1', name: 'Công ty Thép' },
  purchaseOrder: null,
  inventoryReceipt: null,
  outsourcingReceipt: null,
  returnDate: new Date('2026-01-01T00:00:00Z'),
  creatorBy: null,
  posterBy: null,
  postedAt: null,
  postNote: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  qualityInspection: { id: inspectionId, inspectionNo: 'IQC-2026-0007' } as {
    id: string;
    inspectionNo: string;
  } | null,
  qualityInspectionId: inspectionId as string | null,
  qualityInspectionResultId: resultId as string | null,
  qualityInspectionResult: { dispositionNote: 'Lỗi kích thước' } as {
    dispositionNote: string | null;
  } | null,
  files: [] as { file: ReturnType<typeof fileRow> }[],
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

describe('SupplierReturnsService', () => {
  let service: SupplierReturnsService;
  let findSupplierReturn: Mock;
  let findSupplierReturns: Mock;
  let selectTotal: Mock;
  let setValues: Mock;
  let insertValues: Mock;
  let tx: { update: Mock; insert: Mock };
  let mockDb: {
    query: Record<string, Record<string, Mock>>;
    select: Mock;
    transaction: Mock;
  };

  const updatedValuesOf = (table: unknown) =>
    (tx.update.mock.calls as unknown[][]).flatMap((call, position) =>
      call[0] === table
        ? [(setValues.mock.calls[position] as unknown[])[0]]
        : [],
    );

  beforeEach(async () => {
    findSupplierReturn = vi.fn();
    findSupplierReturns = vi.fn().mockResolvedValue([]);
    selectTotal = chainableMock([{ total: 0 }]);
    setValues = chainableMock(undefined);
    insertValues = chainableMock(undefined);
    tx = {
      update: vi.fn(() => ({ set: setValues })),
      insert: vi.fn(() => ({ values: insertValues })),
    };
    mockDb = {
      query: {
        supplierReturns: {
          findFirst: findSupplierReturn,
          findMany: findSupplierReturns,
        },
      },
      select: selectTotal,
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    (generateDocumentCode as Mock).mockReset();
    (generateDocumentCode as Mock).mockResolvedValue('PTNCC-2026-0001');

    const moduleRef = await Test.createTestingModule({
      providers: [
        SupplierReturnsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: InventoryPostingService, useValue: {} },
        { provide: FilesService, useValue: {} },
        { provide: PaymentRequestItemsService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(SupplierReturnsService);
  });

  describe('getSupplierReturns', () => {
    it('passes the page window to the query and reports the counted total', async () => {
      selectTotal.mockReturnValue(chainable([{ total: 25 }]));

      const page = await service.getSupplierReturns({
        limit: 10,
        order: OrderBy.ASC,
        page: 3,
      });

      const [options] = findSupplierReturns.mock.calls[0] as [
        { limit: number; offset: number },
      ];
      expect(options).toMatchObject({ limit: 10, offset: 20 });
      expect(page.pagination).toMatchObject({
        totalRecords: 25,
        totalPages: 3,
        currentPage: 3,
        previousPage: 2,
      });
    });

    it('reads item code and name from the live item and the IQC ref from the inspection', async () => {
      findSupplierReturns.mockResolvedValue([storedReturn()]);

      const page = await service.getSupplierReturns({
        limit: 10,
        order: OrderBy.ASC,
        page: 1,
      });

      expect(page.data[0]).toMatchObject({
        id: supplierReturnId,
        itemCode: 'VT-1',
        itemName: 'Thép tấm',
        iqc: { id: inspectionId, code: 'IQC-2026-0007' },
      });
    });

    it('falls back to the snapshot columns of an OS-IN return and has no IQC ref without inspection', async () => {
      findSupplierReturns.mockResolvedValue([
        storedReturn({
          item: null,
          itemCode: 'BTP-9',
          itemName: 'Bán thành phẩm',
          qualityInspection: null,
        }),
      ]);

      const page = await service.getSupplierReturns({
        limit: 10,
        order: OrderBy.ASC,
        page: 1,
      });

      expect(page.data[0]).toMatchObject({
        itemCode: 'BTP-9',
        itemName: 'Bán thành phẩm',
        iqc: null,
      });
    });

    it('returns empty strings when neither the item nor the snapshot has a code', async () => {
      findSupplierReturns.mockResolvedValue([storedReturn({ item: null })]);

      const page = await service.getSupplierReturns({
        limit: 10,
        order: OrderBy.ASC,
        page: 1,
      });

      expect(page.data[0]).toMatchObject({ itemCode: '', itemName: '' });
    });
  });

  describe('getSupplierReturn', () => {
    it('rejects an unknown supplier return with 404 E137', async () => {
      findSupplierReturn.mockResolvedValue(undefined);

      expect(await errorOf(service.getSupplierReturn('x'))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E137,
      });
    });

    it('uses the return note as the return reason when it is set', async () => {
      findSupplierReturn.mockResolvedValue(
        storedReturn({ note: 'Giao sai quy cách' }),
      );

      expect(await service.getSupplierReturn(supplierReturnId)).toMatchObject({
        returnReason: 'Giao sai quy cách',
      });
    });

    it('falls back to the IQC disposition note when the return has no note', async () => {
      findSupplierReturn.mockResolvedValue(storedReturn());

      expect(await service.getSupplierReturn(supplierReturnId)).toMatchObject({
        returnReason: 'Lỗi kích thước',
      });
    });

    it('has a null return reason when there is neither a note nor an IQC result', async () => {
      findSupplierReturn.mockResolvedValue(
        storedReturn({ qualityInspectionResult: null }),
      );

      expect(await service.getSupplierReturn(supplierReturnId)).toMatchObject({
        returnReason: null,
      });
    });

    it('unwraps the evidence files and exposes the IQC ref and item snapshot', async () => {
      findSupplierReturn.mockResolvedValue(
        storedReturn({
          files: [{ file: fileRow('file-1') }],
        }),
      );

      const detail = await service.getSupplierReturn(supplierReturnId);

      expect(detail.files).toHaveLength(1);
      expect(detail.files[0]).toMatchObject({ id: 'file-1' });
      expect(detail).toMatchObject({
        itemCode: 'VT-1',
        iqc: { id: inspectionId, code: 'IQC-2026-0007' },
      });
    });
  });

  describe('updateSupplierReturn', () => {
    beforeEach(() => {
      findSupplierReturn.mockResolvedValue(storedReturn({ note: 'cũ' }));
    });

    it('rejects an unknown supplier return with 404 E137 and opens no transaction', async () => {
      findSupplierReturn.mockReset().mockResolvedValue(undefined);

      expect(
        await errorOf(
          service.updateSupplierReturn(supplierReturnId, {
            returnReason: 'x',
          }),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E137 });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it.each([
      InventoryDocumentStatus.POSTED,
      InventoryDocumentStatus.CANCELLED,
    ])('rejects editing a %s return with 409 E098', async (status) => {
      findSupplierReturn
        .mockReset()
        .mockResolvedValue(storedReturn({ status }));

      expect(
        await errorOf(
          service.updateSupplierReturn(supplierReturnId, {
            returnReason: 'x',
          }),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E098 });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('trims the reason and writes it to the return, its IQC result and its IQC', async () => {
      await service.updateSupplierReturn(supplierReturnId, {
        returnReason: '  Sai màu  ',
      });

      expect(updatedValuesOf(supplierReturns)).toEqual([{ note: 'Sai màu' }]);
      expect(updatedValuesOf(qualityInspectionResults)).toEqual([
        { dispositionNote: 'Sai màu' },
      ]);
      expect(updatedValuesOf(qualityInspections)).toEqual([
        { dispositionNote: 'Sai màu' },
      ]);
    });

    it.each([[null], ['   '], ['']])(
      'clears the note to null when returnReason is %j',
      async (returnReason) => {
        await service.updateSupplierReturn(supplierReturnId, { returnReason });

        expect(updatedValuesOf(supplierReturns)).toEqual([{ note: null }]);
        expect(updatedValuesOf(qualityInspections)).toEqual([
          { dispositionNote: null },
        ]);
      },
    );

    it('keeps the stored note when returnReason is not sent', async () => {
      await service.updateSupplierReturn(supplierReturnId, {});

      expect(updatedValuesOf(supplierReturns)).toEqual([{ note: 'cũ' }]);
    });

    it('does not touch IQC tables for a return without an inspection', async () => {
      findSupplierReturn.mockReset().mockResolvedValue(
        storedReturn({
          qualityInspectionId: null,
          qualityInspectionResultId: null,
        }),
      );

      await service.updateSupplierReturn(supplierReturnId, {
        returnReason: 'x',
      });

      expect(tx.update).toHaveBeenCalledTimes(1);
      expect(tx.update).toHaveBeenCalledWith(supplierReturns);
    });

    it('returns the reloaded detail after the write', async () => {
      const detail = await service.updateSupplierReturn(supplierReturnId, {
        returnReason: 'x',
      });

      expect(findSupplierReturn).toHaveBeenCalledTimes(2);
      expect(detail).toMatchObject({ id: supplierReturnId });
    });
  });

  describe('createFromIqcDisposition', () => {
    const params = {
      qualityInspectionId: inspectionId,
      qualityInspectionResultId: resultId,
      supplierId: 'supplier-id',
      itemId: 'item-id' as string | null,
      itemCode: null as string | null,
      itemName: null as string | null,
      quantity: 6,
      purchaseOrderId: 'po-id' as string | null,
      inventoryReceiptId: 'receipt-id' as string | null,
      inventoryReceiptItemId: 'receipt-item-id' as string | null,
      outsourcingReceiptId: null as string | null,
      outsourcingReceiptItemId: null as string | null,
      returnDate: new Date('2026-12-31T20:00:00Z'),
      userId: 'user-id',
    };

    it('inserts a DRAFT IQC return with the source links and the creator', async () => {
      await service.createFromIqcDisposition(tx as never, params);

      expect(tx.insert).toHaveBeenCalledWith(supplierReturns);
      expect(insertValues.mock.calls).toEqual([
        [
          {
            code: 'PTNCC-2026-0001',
            supplierId: 'supplier-id',
            itemId: 'item-id',
            itemCode: null,
            itemName: null,
            quantity: 6,
            purchaseOrderId: 'po-id',
            inventoryReceiptId: 'receipt-id',
            inventoryReceiptItemId: 'receipt-item-id',
            outsourcingReceiptId: null,
            outsourcingReceiptItemId: null,
            qualityInspectionId: inspectionId,
            qualityInspectionResultId: resultId,
            qcInspectionType: QualityInspectionType.IQC,
            returnDate: params.returnDate,
            status: InventoryDocumentStatus.DRAFT,
            createdBy: 'user-id',
          },
        ],
      ]);
    });

    it('numbers the document by the Vietnam year of the return date, in the caller transaction', async () => {
      await service.createFromIqcDisposition(tx as never, params);

      expect((generateDocumentCode as Mock).mock.calls[0]).toEqual([
        tx,
        'SUPPLIER_RETURN',
        2027,
      ]);
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('stores the item snapshot of an OS-IN return that has no item', async () => {
      await service.createFromIqcDisposition(tx as never, {
        ...params,
        itemId: null,
        itemCode: 'BTP-9',
        itemName: 'Bán thành phẩm',
        outsourcingReceiptId: 'os-receipt-id',
        outsourcingReceiptItemId: 'os-receipt-item-id',
      });

      expect(insertValues.mock.calls[0]).toEqual([
        expect.objectContaining({
          itemId: null,
          itemCode: 'BTP-9',
          itemName: 'Bán thành phẩm',
          outsourcingReceiptItemId: 'os-receipt-item-id',
        }),
      ]);
    });
  });
});
