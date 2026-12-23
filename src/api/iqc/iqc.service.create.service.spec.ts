import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import {
  DocumentType,
  generateDocumentCode,
  generateDocumentCodes,
} from '../../common/utils/document-sequence.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  IqcDisposition,
  IqcResult,
  QualityInspectionDecision,
  QualityInspectionOriginType,
  QualityInspectionStatus,
  QualityInspectionType,
  qualityInspectionResults,
  qualityInspections,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { syncReceiptIqcStatus } from '../inventory-receipts/inventory-receipts.write.js';
import { SupplierReturnsService } from '../supplier-returns/supplier-returns.service.js';
import { IqcService } from './iqc.service.js';

vi.mock('../supplier-returns/supplier-returns.service.js', () => ({
  SupplierReturnsService: class {},
}));
vi.mock('../files/files.service.js', () => ({ FilesService: class {} }));
vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
  generateDocumentCodes: vi.fn(),
}));
vi.mock('../inventory-receipts/inventory-receipts.write.js', () => ({
  syncReceiptIqcStatus: vi.fn(),
}));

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

describe('IqcService create', () => {
  let service: IqcService;
  let tx: { insert: Mock };
  let mockDb: {
    query: Record<string, { findFirst: Mock }>;
    select: Mock;
    transaction: Mock;
  };
  let inserted: { table: unknown; values: unknown }[];

  const userId = 'caller-user-id';
  const supplierId = 'supplier-id';
  const itemId = 'item-id';
  const inventoryReceiptId = 'receipt-id';
  const purchaseOrderId = 'purchase-order-id';
  const inspectionDate = new Date('2026-03-15T03:00:00.000Z');

  const insertedInto = (table: unknown) =>
    inserted.filter((write) => write.table === table);

  beforeEach(async () => {
    vi.clearAllMocks();
    inserted = [];
    tx = {
      insert: vi.fn((table: unknown) => ({
        values: vi.fn((values: unknown): unknown => {
          inserted.push({ table, values });
          return chainable([{ id: 'inspection-id' }]);
        }),
      })),
    };
    mockDb = {
      query: {
        suppliers: {
          findFirst: vi.fn().mockResolvedValue({ id: supplierId }),
        },
        items: { findFirst: vi.fn().mockResolvedValue({ id: itemId }) },
        inventoryReceipts: {
          findFirst: vi.fn().mockResolvedValue({ id: inventoryReceiptId }),
        },
        purchaseOrders: {
          findFirst: vi.fn().mockResolvedValue({ id: purchaseOrderId }),
        },
      },
      select: chainableMock([]),
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    vi.mocked(generateDocumentCode).mockResolvedValue('IQC-2026-00001');
    vi.mocked(generateDocumentCodes).mockImplementation(
      (_tx, _type, _year, quantity) =>
        Promise.resolve(
          Array.from(
            { length: quantity },
            (_, index) => `IQC-2026-0000${index + 1}`,
          ),
        ),
    );

    const moduleRef = await Test.createTestingModule({
      providers: [
        IqcService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: {} },
        { provide: SupplierReturnsService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(IqcService);
  });

  describe('createIqc', () => {
    const baseRequest = {
      supplierId,
      itemId,
      quantity: 10,
      inspectionDate,
    };

    describe('rejected requests write nothing', () => {
      it.each([
        ['supplier', 'suppliers', HttpStatus.NOT_FOUND, ErrorCode.E019],
        ['item', 'items', HttpStatus.NOT_FOUND, ErrorCode.E007],
      ] as const)(
        'rejects an unknown %s with 404',
        async (_label, table, status, errorCode) => {
          mockDb.query[table].findFirst.mockResolvedValue(undefined);

          expect(
            await errorOf(service.createIqc({ ...baseRequest }, userId)),
          ).toEqual({ status, errorCode });
          expect(mockDb.transaction).not.toHaveBeenCalled();
        },
      );

      it('rejects an unknown inventory receipt with 404 E096', async () => {
        mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(undefined);

        expect(
          await errorOf(
            service.createIqc({ ...baseRequest, inventoryReceiptId }, userId),
          ),
        ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E096 });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      });

      it('rejects an unknown purchase order with 404 E121', async () => {
        mockDb.query.purchaseOrders.findFirst.mockResolvedValue(undefined);

        expect(
          await errorOf(
            service.createIqc({ ...baseRequest, purchaseOrderId }, userId),
          ),
        ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E121 });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      });

      it('checks the supplier first and stops there when it is missing', async () => {
        mockDb.query.suppliers.findFirst.mockResolvedValue(undefined);
        mockDb.query.items.findFirst.mockResolvedValue(undefined);

        await errorOf(
          service.createIqc(
            { ...baseRequest, inventoryReceiptId, purchaseOrderId },
            userId,
          ),
        );

        expect(mockDb.query.items.findFirst).not.toHaveBeenCalled();
        expect(mockDb.query.inventoryReceipts.findFirst).not.toHaveBeenCalled();
        expect(mockDb.query.purchaseOrders.findFirst).not.toHaveBeenCalled();
      });

      it('does not look up a receipt or a purchase order that was not sent', async () => {
        await service.createIqc({ ...baseRequest }, userId);

        expect(mockDb.query.inventoryReceipts.findFirst).not.toHaveBeenCalled();
        expect(mockDb.query.purchaseOrders.findFirst).not.toHaveBeenCalled();
      });

      it.each([
        ['PASS', IqcResult.PASS],
        ['no result', undefined],
      ] as const)(
        'rejects a disposition sent with %s with 400 E139',
        async (_label, result) => {
          expect(
            await errorOf(
              service.createIqc(
                {
                  ...baseRequest,
                  result,
                  disposition: IqcDisposition.RETURN,
                },
                userId,
              ),
            ),
          ).toEqual({
            status: HttpStatus.BAD_REQUEST,
            errorCode: ErrorCode.E139,
          });
          expect(mockDb.transaction).not.toHaveBeenCalled();
          expect(syncReceiptIqcStatus).not.toHaveBeenCalled();
        },
      );
    });

    describe('status and attempt rows', () => {
      it('creates a not-inspected DRAFT case row with no attempt when no result is sent', async () => {
        await service.createIqc({ ...baseRequest }, userId);

        const [inspectionWrite] = insertedInto(qualityInspections);
        expect(inspectionWrite.values).toEqual({
          inspectionNo: 'IQC-2026-00001',
          inspectionType: QualityInspectionType.IQC,
          inventoryReceiptItemId: null,
          originType: QualityInspectionOriginType.MANUAL,
          originId: null,
          purchaseOrderId: undefined,
          supplierId,
          itemId,
          quantity: 10,
          requestedAt: inspectionDate,
          decision: undefined,
          disposition: undefined,
          status: QualityInspectionStatus.DRAFT,
          reason: undefined,
          note: undefined,
          attemptCount: 0,
          createdBy: userId,
        });
        expect(insertedInto(qualityInspectionResults)).toHaveLength(0);
      });

      it('creates a COMPLETED case row and attempt #1 for PASS', async () => {
        await service.createIqc(
          { ...baseRequest, result: IqcResult.PASS },
          userId,
        );

        const [inspectionWrite] = insertedInto(qualityInspections);
        expect(inspectionWrite.values).toMatchObject({
          decision: QualityInspectionDecision.PASS,
          status: QualityInspectionStatus.COMPLETED,
          attemptCount: 1,
        });
        const [attemptWrite] = insertedInto(qualityInspectionResults);
        expect(attemptWrite.values).toEqual({
          qualityInspectionId: 'inspection-id',
          inspectionType: QualityInspectionType.IQC,
          quantity: 10,
          attemptNo: 1,
          inspectedAt: inspectionDate,
          decision: QualityInspectionDecision.PASS,
          disposition: undefined,
          resultingStatus: QualityInspectionStatus.COMPLETED,
          inspectedBy: userId,
        });
      });

      it.each([IqcDisposition.SORT, IqcDisposition.RETURN])(
        'rejects FAIL with %s with 400 E397 and writes nothing',
        async (disposition) => {
          expect(
            await errorOf(
              service.createIqc(
                { ...baseRequest, result: IqcResult.FAIL, disposition },
                userId,
              ),
            ),
          ).toEqual({
            status: HttpStatus.BAD_REQUEST,
            errorCode: ErrorCode.E397,
          });
          expect(mockDb.transaction).not.toHaveBeenCalled();
        },
      );

      it.each([
        ['no disposition', undefined, QualityInspectionStatus.PENDING],
        [
          'CONCESSION',
          IqcDisposition.CONCESSION,
          QualityInspectionStatus.COMPLETED,
        ],
      ] as const)(
        'maps FAIL with %s to the %s status on both the case row and the attempt',
        async (_label, disposition, expectedStatus) => {
          await service.createIqc(
            { ...baseRequest, result: IqcResult.FAIL, disposition },
            userId,
          );

          const [inspectionWrite] = insertedInto(qualityInspections);
          expect(inspectionWrite.values).toMatchObject({
            decision: QualityInspectionDecision.FAIL,
            disposition,
            status: expectedStatus,
            attemptCount: 1,
          });
          const [attemptWrite] = insertedInto(qualityInspectionResults);
          expect(attemptWrite.values).toMatchObject({
            disposition,
            resultingStatus: expectedStatus,
          });
        },
      );

      it('numbers the code by the Vietnam year of the inspection date', async () => {
        await service.createIqc(
          {
            ...baseRequest,
            inspectionDate: new Date('2025-12-31T18:00:00.000Z'),
          },
          userId,
        );

        expect(generateDocumentCode).toHaveBeenCalledWith(
          tx,
          DocumentType.IQC,
          2026,
        );
      });

      it('passes reason, note and purchase order through to the case row', async () => {
        await service.createIqc(
          {
            ...baseRequest,
            purchaseOrderId,
            reason: 'Kiểm lô mới',
            note: 'Ghi chú',
          },
          userId,
        );

        expect(insertedInto(qualityInspections)[0].values).toMatchObject({
          purchaseOrderId,
          reason: 'Kiểm lô mới',
          note: 'Ghi chú',
        });
      });

      it.todo(
        'createIqc FAIL + SORT/RETURN kỳ vọng tạo phiếu trả NCC và chạy E254/kiểm SL phân loại như confirmIqc, thực tế chỉ ghi IN_PROGRESS rồi không confirm lại được (E159)',
      );
    });

    describe('receipt origin', () => {
      it('locks the case row to the receipt line when the item is on exactly one line', async () => {
        mockDb.select = chainableMock([{ id: 'receipt-line-id' }]);

        await service.createIqc({ ...baseRequest, inventoryReceiptId }, userId);

        const expectedOrigin = {
          inventoryReceiptItemId: 'receipt-line-id',
          originType: QualityInspectionOriginType.INVENTORY_RECEIPT,
          originId: inventoryReceiptId,
        };
        expect(insertedInto(qualityInspections)[0].values).toMatchObject(
          expectedOrigin,
        );
        expect(syncReceiptIqcStatus).toHaveBeenCalledWith(tx, expectedOrigin);
      });

      it.each([
        ['on several lines', [{ id: 'line-1' }, { id: 'line-2' }]],
        ['on no line', []],
      ])(
        'rejects with 400 E398 when the item is %s of the receipt',
        async (_label, receiptItems) => {
          mockDb.select = chainableMock(receiptItems);

          expect(
            await errorOf(
              service.createIqc({ ...baseRequest, inventoryReceiptId }, userId),
            ),
          ).toEqual({
            status: HttpStatus.BAD_REQUEST,
            errorCode: ErrorCode.E398,
          });
          expect(mockDb.transaction).not.toHaveBeenCalled();
        },
      );

      it('does not read receipt lines for a manual case and still syncs a MANUAL origin', async () => {
        await service.createIqc({ ...baseRequest }, userId);

        expect(mockDb.select).not.toHaveBeenCalled();
        expect(syncReceiptIqcStatus).toHaveBeenCalledWith(tx, {
          inventoryReceiptItemId: null,
          originType: QualityInspectionOriginType.MANUAL,
          originId: null,
        });
      });
    });
  });

  describe('createInspectionsFromReceipt', () => {
    const receiptParams = {
      inventoryReceiptId,
      supplierId,
      partnerId: null,
      reason: 'Nhập lô mới',
      inspectionDate,
      userId,
    };

    it('does nothing for a receipt with no lines', async () => {
      await service.createInspectionsFromReceipt(tx as never, {
        ...receiptParams,
        lines: [],
      });

      expect(generateDocumentCodes).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('creates one DRAFT inspection per line, each with its own code, purchase order and receipt line', async () => {
      await service.createInspectionsFromReceipt(tx as never, {
        ...receiptParams,
        lines: [
          {
            inventoryReceiptItemId: 'line-1',
            purchaseOrderId: 'purchase-order-1',
            itemId: 'item-1',
            quantity: 5,
            note: 'dòng 1',
          },
          {
            inventoryReceiptItemId: 'line-2',
            purchaseOrderId: null,
            itemId: 'item-2',
            quantity: 7,
            note: null,
          },
        ],
      });

      expect(generateDocumentCodes).toHaveBeenCalledWith(
        tx,
        DocumentType.IQC,
        2026,
        2,
      );
      const [{ values }] = insertedInto(qualityInspections);
      const sharedFields = {
        inspectionType: QualityInspectionType.IQC,
        originType: QualityInspectionOriginType.INVENTORY_RECEIPT,
        originId: inventoryReceiptId,
        supplierId,
        partnerId: null,
        reason: 'Nhập lô mới',
        requestedAt: inspectionDate,
        status: QualityInspectionStatus.DRAFT,
        createdBy: userId,
      };
      expect(values).toEqual([
        {
          ...sharedFields,
          inspectionNo: 'IQC-2026-00001',
          inventoryReceiptItemId: 'line-1',
          purchaseOrderId: 'purchase-order-1',
          itemId: 'item-1',
          quantity: 5,
          note: 'dòng 1',
        },
        {
          ...sharedFields,
          inspectionNo: 'IQC-2026-00002',
          inventoryReceiptItemId: 'line-2',
          purchaseOrderId: null,
          itemId: 'item-2',
          quantity: 7,
          note: null,
        },
      ]);
      expect(insertedInto(qualityInspectionResults)).toHaveLength(0);
    });

    it('carries the partner of a partner RETURN receipt and no supplier', async () => {
      await service.createInspectionsFromReceipt(tx as never, {
        ...receiptParams,
        supplierId: null,
        partnerId: 'partner-id',
        lines: [
          {
            inventoryReceiptItemId: 'line-1',
            purchaseOrderId: null,
            itemId: 'item-1',
            quantity: 1,
            note: null,
          },
        ],
      });

      const [{ values }] = insertedInto(qualityInspections);
      expect(values).toMatchObject([
        { supplierId: null, partnerId: 'partner-id' },
      ]);
    });
  });

  describe('createInspectionsFromOutsourcingReceipt', () => {
    const outsourcingParams = {
      outsourcingReceiptId: 'outsourcing-receipt-id',
      supplierId,
      inspectionDate,
      userId,
    };

    it('does nothing when no line requires IQC', async () => {
      await service.createInspectionsFromOutsourcingReceipt(tx as never, {
        ...outsourcingParams,
        lines: [],
      });

      expect(generateDocumentCodes).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('anchors each DRAFT inspection to its OS-IN line and the OUTSOURCE operation with an item snapshot', async () => {
      await service.createInspectionsFromOutsourcingReceipt(tx as never, {
        ...outsourcingParams,
        lines: [
          {
            outsourcingReceiptItemId: 'os-line-1',
            itemId: null,
            itemCode: 'PART-1',
            itemName: 'Chi tiết 1',
            quantity: 4,
            productionJobId: 'job-1',
            productionJobOperationId: 'operation-1',
          },
          {
            outsourcingReceiptItemId: 'os-line-2',
            itemId: 'item-2',
            itemCode: 'PART-2',
            itemName: 'Chi tiết 2',
            quantity: 6,
            productionJobId: null,
            productionJobOperationId: null,
          },
        ],
      });

      expect(generateDocumentCodes).toHaveBeenCalledWith(
        tx,
        DocumentType.IQC,
        2026,
        2,
      );
      const [{ values }] = insertedInto(qualityInspections);
      const sharedFields = {
        inspectionType: QualityInspectionType.IQC,
        originType: QualityInspectionOriginType.OUTSOURCING_RECEIPT_ITEM,
        supplierId,
        requestedAt: inspectionDate,
        status: QualityInspectionStatus.DRAFT,
        createdBy: userId,
      };
      expect(values).toEqual([
        {
          ...sharedFields,
          inspectionNo: 'IQC-2026-00001',
          originId: 'os-line-1',
          productionJobId: 'job-1',
          productionJobOperationId: 'operation-1',
          itemId: null,
          itemCode: 'PART-1',
          itemName: 'Chi tiết 1',
          quantity: 4,
        },
        {
          ...sharedFields,
          inspectionNo: 'IQC-2026-00002',
          originId: 'os-line-2',
          productionJobId: null,
          productionJobOperationId: null,
          itemId: 'item-2',
          itemCode: 'PART-2',
          itemName: 'Chi tiết 2',
          quantity: 6,
        },
      ]);
    });
  });
});
