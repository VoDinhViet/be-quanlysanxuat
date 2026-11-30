import '../items/dto/item-ref.res.dto';

import { Test } from '@nestjs/testing';

import { vnToday } from '../../common/utils/time';
import { DRIZZLE } from '../../database/database.module';
import {
  IqcDisposition,
  IqcResult,
  QualityInspectionOriginType,
  QualityInspectionStatus,
} from '../../database/schemas';
import { chainable } from '../../test-utils/chainable-mock';
import { FilesService } from '../files/files.service';
import { syncReceiptIqcStatus } from '../inventory-receipts/inventory-receipts.write';
import { closeJobIfQcCovered } from '../oqc/oqc.query';
import { recomputeOutsourcingOrderStatus } from '../outsourcing-orders/outsourcing-orders.query';
import { SupplierReturnsService } from '../supplier-returns/supplier-returns.service';
import { IqcService } from './iqc.service';
import { linkQcFiles } from './iqc.write';

jest.mock('../supplier-returns/supplier-returns.service', () => ({
  SupplierReturnsService: class {},
}));
jest.mock('../files/files.service', () => ({ FilesService: class {} }));
jest.mock('../../common/utils/time', () => ({
  ...jest.requireActual<object>('../../common/utils/time'),
  vnToday: jest.fn(),
}));
jest.mock('../inventory-receipts/inventory-receipts.write', () => ({
  syncReceiptIqcStatus: jest.fn(),
}));
jest.mock('../oqc/oqc.query', () => ({ closeJobIfQcCovered: jest.fn() }));
jest.mock('../outsourcing-orders/outsourcing-orders.query', () => ({
  recomputeOutsourcingOrderStatus: jest.fn(),
}));
jest.mock('./iqc.write', () => ({ linkQcFiles: jest.fn() }));

// Hiệu ứng của confirmIqc lên các module khác: phiếu trả NCC, đóng Job, trạng thái OS-OUT, phiếu nhập.
describe('IqcService confirmIqc downstream effects', () => {
  let service: IqcService;
  let mockDb: {
    query: { qualityInspections: { findFirst: jest.Mock } };
    transaction: jest.Mock;
  };
  let tx: {
    select: jest.Mock;
    insert: jest.Mock;
    update: jest.Mock;
    query: { outsourcingReceiptItems: { findFirst: jest.Mock } };
  };
  let supplierReturnsService: { createFromIqcDisposition: jest.Mock };
  let callOrder: string[];

  const iqcId = 'iqc-id';
  const userId = 'caller-user-id';
  const returnDate = new Date('2026-03-20T00:00:00.000Z');

  const receiptInspection = {
    quantity: 10,
    status: QualityInspectionStatus.DRAFT,
    requestedAt: new Date('2026-03-01T03:00:00.000Z'),
    originType: QualityInspectionOriginType.INVENTORY_RECEIPT,
    originId: 'receipt-id' as string | null,
    inventoryReceiptItemId: 'receipt-line-id' as string | null,
    purchaseOrderId: 'purchase-order-id' as string | null,
    supplierId: 'supplier-id',
    itemId: 'item-id' as string | null,
    itemCode: 'ITEM-1',
    itemName: 'Vật tư 1',
    productionJobId: null as string | null,
  };
  const outsourcingInspection = {
    ...receiptInspection,
    originType: QualityInspectionOriginType.OUTSOURCING_RECEIPT_ITEM,
    originId: 'os-line-id',
    inventoryReceiptItemId: null,
    purchaseOrderId: null,
    itemId: null,
    productionJobId: 'job-id',
  };

  const arrange = (inspection: typeof receiptInspection) => {
    mockDb.query.qualityInspections.findFirst.mockResolvedValue(inspection);
    tx.select.mockReturnValueOnce(
      chainable([
        {
          startedAt: null,
          approvedAt: null,
          status: QualityInspectionStatus.DRAFT,
          attemptCount: 0,
        },
      ]),
    );
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    callOrder = [];
    jest.mocked(vnToday).mockReturnValue(returnDate);
    tx = {
      select: jest.fn(),
      insert: jest.fn(() => ({
        values: jest.fn((): unknown => {
          callOrder.push('insert attempt');
          return chainable([{ id: 'attempt-id' }]);
        }),
      })),
      update: jest.fn(() => ({
        set: jest.fn((): unknown => {
          callOrder.push('update case row');
          return chainable(undefined);
        }),
      })),
      query: { outsourcingReceiptItems: { findFirst: jest.fn() } },
    };
    mockDb = {
      query: { qualityInspections: { findFirst: jest.fn() } },
      transaction: jest.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    supplierReturnsService = {
      createFromIqcDisposition: jest.fn((): Promise<void> => {
        callOrder.push('create supplier return');
        return Promise.resolve();
      }),
    };
    jest.mocked(closeJobIfQcCovered).mockImplementation(() => {
      callOrder.push('close job');
      return Promise.resolve();
    });
    jest.mocked(linkQcFiles).mockImplementation(() => {
      callOrder.push('link evidence');
      return Promise.resolve();
    });
    jest.mocked(recomputeOutsourcingOrderStatus).mockImplementation(() => {
      callOrder.push('recompute outsourcing order');
      return Promise.resolve();
    });
    jest.mocked(syncReceiptIqcStatus).mockImplementation(() => {
      callOrder.push('sync receipt');
      return Promise.resolve();
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        IqcService,
        { provide: DRIZZLE, useValue: mockDb },
        {
          provide: FilesService,
          useValue: { linkFiles: jest.fn().mockResolvedValue(undefined) },
        },
        { provide: SupplierReturnsService, useValue: supplierReturnsService },
      ],
    }).compile();
    service = moduleRef.get(IqcService);
  });

  describe('supplier return', () => {
    it('creates a return for the whole lot on FAIL + RETURN from a receipt line', async () => {
      arrange(receiptInspection);

      await service.confirmIqc(
        iqcId,
        { result: IqcResult.FAIL, disposition: IqcDisposition.RETURN },
        userId,
      );

      expect(
        supplierReturnsService.createFromIqcDisposition,
      ).toHaveBeenCalledWith(tx, {
        qualityInspectionId: iqcId,
        qualityInspectionResultId: 'attempt-id',
        supplierId: 'supplier-id',
        itemId: 'item-id',
        itemCode: 'ITEM-1',
        itemName: 'Vật tư 1',
        quantity: 10,
        purchaseOrderId: 'purchase-order-id',
        inventoryReceiptId: 'receipt-id',
        inventoryReceiptItemId: 'receipt-line-id',
        outsourcingReceiptId: null,
        outsourcingReceiptItemId: null,
        returnDate,
        userId,
      });
    });

    it('returns only the NG part on FAIL + SORT', async () => {
      arrange(receiptInspection);

      await service.confirmIqc(
        iqcId,
        {
          result: IqcResult.FAIL,
          disposition: IqcDisposition.SORT,
          sortOkQty: 7,
          sortNgQty: 3,
        },
        userId,
      );

      expect(
        supplierReturnsService.createFromIqcDisposition,
      ).toHaveBeenCalledWith(tx, expect.objectContaining({ quantity: 3 }));
    });

    it('sends no receipt or OS-IN reference for a manual IQC', async () => {
      arrange({
        ...receiptInspection,
        originType: QualityInspectionOriginType.MANUAL,
        originId: null,
        inventoryReceiptItemId: null,
        purchaseOrderId: null,
      });

      await service.confirmIqc(
        iqcId,
        { result: IqcResult.FAIL, disposition: IqcDisposition.RETURN },
        userId,
      );

      expect(
        supplierReturnsService.createFromIqcDisposition,
      ).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          inventoryReceiptId: null,
          inventoryReceiptItemId: null,
          outsourcingReceiptId: null,
          outsourcingReceiptItemId: null,
          purchaseOrderId: null,
        }),
      );
      expect(tx.query.outsourcingReceiptItems.findFirst).not.toHaveBeenCalled();
    });

    it('looks the OS-IN receipt up from the OS-IN line for an OS-IN IQC', async () => {
      arrange(outsourcingInspection);
      tx.query.outsourcingReceiptItems.findFirst.mockResolvedValue({
        outsourcingReceiptId: 'os-receipt-id',
      });
      tx.select.mockReturnValueOnce(chainable([]));

      await service.confirmIqc(
        iqcId,
        { result: IqcResult.FAIL, disposition: IqcDisposition.RETURN },
        userId,
      );

      expect(
        supplierReturnsService.createFromIqcDisposition,
      ).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          inventoryReceiptId: null,
          outsourcingReceiptId: 'os-receipt-id',
          outsourcingReceiptItemId: 'os-line-id',
          itemId: null,
          itemCode: 'ITEM-1',
        }),
      );
    });

    it('sends a null OS-IN receipt when the OS-IN line cannot be found', async () => {
      arrange(outsourcingInspection);
      tx.query.outsourcingReceiptItems.findFirst.mockResolvedValue(undefined);
      tx.select.mockReturnValueOnce(chainable([]));

      await service.confirmIqc(
        iqcId,
        { result: IqcResult.FAIL, disposition: IqcDisposition.RETURN },
        userId,
      );

      expect(
        supplierReturnsService.createFromIqcDisposition,
      ).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          outsourcingReceiptId: null,
          outsourcingReceiptItemId: 'os-line-id',
        }),
      );
    });

    it.each([
      ['PASS', { result: IqcResult.PASS }],
      ['FAIL without a disposition', { result: IqcResult.FAIL }],
      [
        'FAIL + CONCESSION',
        { result: IqcResult.FAIL, disposition: IqcDisposition.CONCESSION },
      ],
    ])('creates no return for %s', async (_label, request) => {
      arrange(receiptInspection);

      await service.confirmIqc(iqcId, request, userId);

      expect(
        supplierReturnsService.createFromIqcDisposition,
      ).not.toHaveBeenCalled();
    });

    it('creates the return after the attempt exists and stops the sync when it fails', async () => {
      arrange(receiptInspection);
      supplierReturnsService.createFromIqcDisposition.mockImplementation(
        (): Promise<void> => {
          callOrder.push('create supplier return');
          return Promise.reject(new Error('return rejected'));
        },
      );

      await expect(
        service.confirmIqc(
          iqcId,
          { result: IqcResult.FAIL, disposition: IqcDisposition.RETURN },
          userId,
        ),
      ).rejects.toThrow('return rejected');

      expect(callOrder).toEqual([
        'insert attempt',
        'update case row',
        'link evidence',
        'link evidence',
        'create supplier return',
      ]);
      expect(syncReceiptIqcStatus).not.toHaveBeenCalled();
    });
  });

  describe('closing the production job', () => {
    it.each([
      ['PASS', { result: IqcResult.PASS }],
      [
        'FAIL + CONCESSION',
        { result: IqcResult.FAIL, disposition: IqcDisposition.CONCESSION },
      ],
    ])(
      'asks to close the job when %s completes an OS-IN IQC',
      async (_label, request) => {
        arrange(outsourcingInspection);
        tx.select.mockReturnValueOnce(chainable([]));

        await service.confirmIqc(iqcId, request, userId);

        expect(closeJobIfQcCovered).toHaveBeenCalledWith(tx, 'job-id', userId);
      },
    );

    it.each([
      ['FAIL without a disposition', { result: IqcResult.FAIL }],
      [
        'FAIL + RETURN',
        { result: IqcResult.FAIL, disposition: IqcDisposition.RETURN },
      ],
    ])(
      'does not touch the job when %s leaves the IQC open',
      async (_label, request) => {
        arrange(outsourcingInspection);
        tx.query.outsourcingReceiptItems.findFirst.mockResolvedValue(undefined);
        tx.select.mockReturnValueOnce(chainable([]));

        await service.confirmIqc(iqcId, request, userId);

        expect(closeJobIfQcCovered).not.toHaveBeenCalled();
      },
    );

    it('does not touch a job when the completed IQC has none', async () => {
      arrange(receiptInspection);

      await service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId);

      expect(closeJobIfQcCovered).not.toHaveBeenCalled();
    });
  });

  describe('outsourcing order status', () => {
    it('recomputes the source OS-OUT status for an OS-IN IQC', async () => {
      arrange(outsourcingInspection);
      tx.select.mockReturnValueOnce(
        chainable([{ outsourcingOrderId: 'os-order-id' }]),
      );

      await service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId);

      expect(recomputeOutsourcingOrderStatus).toHaveBeenCalledWith(
        tx,
        'os-order-id',
      );
    });

    it('recomputes even when the confirm leaves the IQC open', async () => {
      arrange(outsourcingInspection);
      tx.select.mockReturnValueOnce(
        chainable([{ outsourcingOrderId: 'os-order-id' }]),
      );

      await service.confirmIqc(iqcId, { result: IqcResult.FAIL }, userId);

      expect(recomputeOutsourcingOrderStatus).toHaveBeenCalledWith(
        tx,
        'os-order-id',
      );
    });

    it('skips the recompute when the OS-IN line has no order line', async () => {
      arrange(outsourcingInspection);
      tx.select.mockReturnValueOnce(chainable([]));

      await service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId);

      expect(recomputeOutsourcingOrderStatus).not.toHaveBeenCalled();
    });

    it('never recomputes an outsourcing order for a receipt IQC', async () => {
      arrange(receiptInspection);

      await service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId);

      expect(recomputeOutsourcingOrderStatus).not.toHaveBeenCalled();
      expect(tx.select).toHaveBeenCalledTimes(1);
    });
  });

  describe('receipt IQC status sync', () => {
    it('syncs the receipt with the inspection origin as the last step', async () => {
      arrange(receiptInspection);

      await service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId);

      expect(syncReceiptIqcStatus).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          originType: QualityInspectionOriginType.INVENTORY_RECEIPT,
          originId: 'receipt-id',
        }),
      );
      expect(callOrder.at(-1)).toBe('sync receipt');
    });

    it('runs every effect in order for a completed OS-IN IQC', async () => {
      arrange(outsourcingInspection);
      tx.select.mockReturnValueOnce(
        chainable([{ outsourcingOrderId: 'os-order-id' }]),
      );

      await service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId);

      expect(callOrder).toEqual([
        'insert attempt',
        'update case row',
        'close job',
        'link evidence',
        'link evidence',
        'recompute outsourcing order',
        'sync receipt',
      ]);
    });
  });
});
