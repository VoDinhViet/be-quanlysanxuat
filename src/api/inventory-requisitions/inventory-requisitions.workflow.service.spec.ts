import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  InventoryDocumentStatus,
  InventoryIssueType,
  inventoryIssueItems,
  inventoryIssues,
  inventoryRequisitions,
  InventoryRequisitionStatus,
  InventoryRequisitionType,
  ProductionJobStatus,
} from '../../database/schemas/index.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { getInventoryBalancesForUpdate } from '../inventory/item-stock.query.js';
import { InventoryRequisitionLinesService } from './inventory-requisition-lines.service.js';
import {
  getIssuedQuantities,
  getReservedQuantities,
} from './inventory-requisitions.query.js';
import { InventoryRequisitionsService } from './inventory-requisitions.service.js';

vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));
vi.mock('../inventory/item-stock.query.js', async () => ({
  ...(await vi.importActual<object>('../inventory/item-stock.query.js')),
  getInventoryBalancesForUpdate: vi.fn(),
}));
vi.mock('./inventory-requisitions.query.js', async () => ({
  ...(await vi.importActual<object>('./inventory-requisitions.query.js')),
  getReservedQuantities: vi.fn(),
  getIssuedQuantities: vi.fn(),
}));

const requisitionId = 'requisition-id';
const issueId = 'issue-id';
const jobId = 'job-id';
const productionOrderId = 'production-order-id';
const departmentId = 'department-id';
const requesterId = 'requester-user-id';
const approverId = 'approver-user-id';
const steelId = 'item-steel';
const boltId = 'item-bolt';

const storedRequisition = (overrides: Record<string, unknown> = {}) => ({
  id: requisitionId,
  code: 'MR-2026-0001',
  status: InventoryRequisitionStatus.PENDING_APPROVAL,
  type: InventoryRequisitionType.PRODUCTION,
  requisitionDate: new Date('2026-12-05T03:00:00Z'),
  productionOrderId,
  productionJobId: jobId,
  departmentId,
  createdBy: requesterId,
  inventoryIssueId: null as string | null,
  ...overrides,
});

const requisitionLines = [
  { itemId: steelId, quantity: 5, unitId: 'unit-kg', note: 'Cắt ngắn' },
  { itemId: boltId, quantity: 2, unitId: 'unit-piece', note: null },
];

describe('InventoryRequisitionsService approve, reject, cancel', () => {
  let service: InventoryRequisitionsService;
  let tx: {
    query: Record<string, Record<string, Mock>>;
    select: Mock;
    insert: Mock;
    update: Mock;
    delete: Mock;
  };
  let mockDb: { transaction: Mock; update: Mock };
  let setValues: Mock;
  let insertValues: Mock;
  const generateCode = vi.mocked(generateDocumentCode);
  const lockBalances = vi.mocked(getInventoryBalancesForUpdate);
  const reservedQuantities = vi.mocked(getReservedQuantities);
  const issuedQuantities = vi.mocked(getIssuedQuantities);

  const errorOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      const exception = error as {
        getStatus: () => number;
        getResponse: () => { errorCode?: string };
      };
      return {
        status: exception.getStatus(),
        errorCode: exception.getResponse().errorCode,
      };
    }
    throw new Error('expected the call to throw');
  };
  const updatesOf = (table: unknown) =>
    (tx.update.mock.calls as unknown[][]).flatMap((call, position) =>
      call[0] === table
        ? [(setValues.mock.calls[position] as unknown[])[0]]
        : [],
    );
  const insertsOf = (table: unknown) =>
    (tx.insert.mock.calls as unknown[][]).flatMap((call, position) =>
      call[0] === table
        ? [(insertValues.mock.calls[position] as unknown[])[0]]
        : [],
    );
  const givenLockedRequisition = (overrides: Record<string, unknown> = {}) =>
    (tx.select = chainableMock([storedRequisition(overrides)]));
  const expectNothingWritten = () => {
    expect(tx.insert).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.delete).not.toHaveBeenCalled();
  };

  beforeEach(async () => {
    setValues = chainableMock(undefined);
    insertValues = chainableMock([{ id: issueId }]);
    tx = {
      query: {
        inventoryRequisitionItems: {
          findMany: vi.fn().mockResolvedValue(requisitionLines),
        },
        items: {
          findMany: vi.fn().mockResolvedValue([
            { id: steelId, type: 'SUPPLY', unitId: 'unit-kg' },
            { id: boltId, type: 'SUPPLY', unitId: 'unit-piece' },
          ]),
        },
        productionJobs: {
          findFirst: vi
            .fn()
            .mockResolvedValue({ status: ProductionJobStatus.IN_PROGRESS }),
        },
        productionJobIssues: {
          findMany: vi.fn().mockResolvedValue([
            { itemId: steelId, requiredQty: 50 },
            { itemId: boltId, requiredQty: 50 },
          ]),
        },
        inventoryBalances: {
          findMany: vi.fn().mockResolvedValue([
            { itemId: steelId, quantity: 100 },
            { itemId: boltId, quantity: 100 },
          ]),
        },
      },
      select: vi.fn(),
      insert: vi.fn(() => ({ values: insertValues })),
      update: vi.fn(() => ({ set: setValues })),
      delete: chainableMock(undefined),
    };
    givenLockedRequisition();
    mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
      update: vi.fn(),
    };
    generateCode.mockReset().mockResolvedValue('PXK-2026-0007');
    lockBalances.mockReset().mockResolvedValue([]);
    reservedQuantities.mockReset().mockResolvedValue(new Map());
    issuedQuantities.mockReset().mockResolvedValue(new Map());

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryRequisitionsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: InventoryRequisitionLinesService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(InventoryRequisitionsService);
  });

  describe('approveInventoryRequisition', () => {
    const approveFails = async (expected: {
      status: number;
      errorCode: string;
    }) => {
      expect(
        await errorOf(
          service.approveInventoryRequisition(requisitionId, approverId),
        ),
      ).toEqual(expected);
      expectNothingWritten();
    };

    it('rejects an unknown requisition with 404 E223', async () => {
      tx.select = chainableMock([]);

      await approveFails({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E223,
      });
      expect(lockBalances).not.toHaveBeenCalled();
    });

    it.each([
      InventoryRequisitionStatus.DRAFT,
      InventoryRequisitionStatus.APPROVED,
      InventoryRequisitionStatus.REJECTED,
      InventoryRequisitionStatus.ISSUED,
      InventoryRequisitionStatus.CANCELLED,
    ])(
      'rejects approving a %s requisition with 409 E225 before reading lines',
      async (status) => {
        givenLockedRequisition({ status });

        await approveFails({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E225,
        });
        expect(
          tx.query.inventoryRequisitionItems.findMany,
        ).not.toHaveBeenCalled();
        expect(lockBalances).not.toHaveBeenCalled();
      },
    );

    it('rejects a requisition without lines with 400 E227 before locking stock', async () => {
      tx.query.inventoryRequisitionItems.findMany.mockResolvedValue([]);

      await approveFails({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E227,
      });
      expect(lockBalances).not.toHaveBeenCalled();
    });

    it('locks the balances of the line items before checking the quantities', async () => {
      await service.approveInventoryRequisition(requisitionId, approverId);

      expect(lockBalances).toHaveBeenCalledWith(tx, [steelId, boltId]);
      expect(lockBalances.mock.invocationCallOrder[0]).toBeLessThan(
        reservedQuantities.mock.invocationCallOrder[0],
      );
    });

    it('checks the stored lines again and fails with 409 E231 when stock was taken meanwhile', async () => {
      reservedQuantities.mockResolvedValue(new Map([[steelId, 98]]));

      await approveFails({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E231,
      });
      expect(generateCode).not.toHaveBeenCalled();
    });

    it('fails with 409 E232 when the job BOM is already used up', async () => {
      issuedQuantities.mockResolvedValue(new Map([[steelId, 48]]));

      await approveFails({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E232,
      });
    });

    it('fails with 409 E087 when the job went back to PENDING', async () => {
      tx.query.productionJobs.findFirst.mockResolvedValue({
        status: ProductionJobStatus.PENDING,
      });

      await approveFails({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E087,
      });
    });

    it('fails with 400 E229 when a line item is no longer SUPPLY', async () => {
      tx.query.items.findMany.mockResolvedValue([
        { id: steelId, type: 'SUPPLY', unitId: 'unit-kg' },
        { id: boltId, type: 'INDIRECT', unitId: 'unit-piece' },
      ]);

      await approveFails({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E229,
      });
    });

    it('fails with 404 E007 when a line item was deleted', async () => {
      tx.query.items.findMany.mockResolvedValue([
        { id: steelId, type: 'SUPPLY', unitId: 'unit-kg' },
      ]);

      await approveFails({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E007,
      });
    });

    it('fails with 400 E230 when a line item left the job BOM', async () => {
      tx.query.productionJobIssues.findMany.mockResolvedValue([
        { itemId: steelId, requiredQty: 50 },
      ]);

      await approveFails({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E230,
      });
    });

    it('approves the requisition and links the generated issue', async () => {
      await service.approveInventoryRequisition(requisitionId, approverId);

      expect(updatesOf(inventoryRequisitions)).toEqual([
        {
          status: InventoryRequisitionStatus.APPROVED,
          approvedBy: approverId,
          approvedAt: expect.any(Date) as Date,
          inventoryIssueId: issueId,
        },
      ]);
    });

    it('creates a DRAFT production issue that copies the requisition header', async () => {
      await service.approveInventoryRequisition(requisitionId, approverId);

      expect(generateCode).toHaveBeenCalledWith(
        tx,
        DocumentType.INVENTORY_ISSUE,
        2026,
      );
      expect(insertsOf(inventoryIssues)).toEqual([
        {
          code: 'PXK-2026-0007',
          issueType: InventoryIssueType.PRODUCTION,
          status: InventoryDocumentStatus.DRAFT,
          issueDate: new Date('2026-12-05T00:00:00Z'),
          productionOrderId,
          productionJobId: jobId,
          departmentId,
          requestedBy: requesterId,
          createdBy: approverId,
        },
      ]);
    });

    it('copies every line of the requisition to the issue', async () => {
      await service.approveInventoryRequisition(requisitionId, approverId);

      expect(insertsOf(inventoryIssueItems)).toEqual([
        [
          {
            issueId,
            itemId: steelId,
            unitId: 'unit-kg',
            quantity: 5,
            note: 'Cắt ngắn',
          },
          {
            issueId,
            itemId: boltId,
            unitId: 'unit-piece',
            quantity: 2,
            note: null,
          },
        ],
      ]);
    });

    it('dates the issue and numbers its code by the Vietnam day of the requisition', async () => {
      givenLockedRequisition({
        requisitionDate: new Date('2026-12-31T20:00:00Z'),
      });

      await service.approveInventoryRequisition(requisitionId, approverId);

      expect(generateCode).toHaveBeenCalledWith(
        tx,
        DocumentType.INVENTORY_ISSUE,
        2027,
      );
      expect(insertsOf(inventoryIssues)[0]).toMatchObject({
        issueDate: new Date('2027-01-01T00:00:00Z'),
      });
    });

    it('writes only the issue and the requisition, never stock', async () => {
      await service.approveInventoryRequisition(requisitionId, approverId);

      expect(
        (tx.insert.mock.calls as unknown[][]).map((call) => call[0]),
      ).toEqual([inventoryIssues, inventoryIssueItems]);
      expect(
        (tx.update.mock.calls as unknown[][]).map((call) => call[0]),
      ).toEqual([inventoryRequisitions]);
      expect(tx.delete).not.toHaveBeenCalled();
    });

    it('skips the BOM checks for an OTHER requisition', async () => {
      givenLockedRequisition({
        type: InventoryRequisitionType.OTHER,
        productionJobId: null,
        productionOrderId: null,
      });

      await service.approveInventoryRequisition(requisitionId, approverId);

      expect(tx.query.productionJobIssues.findMany).not.toHaveBeenCalled();
      expect(issuedQuantities).not.toHaveBeenCalled();
      expect(insertsOf(inventoryIssues)[0]).toMatchObject({
        productionJobId: null,
        productionOrderId: null,
      });
    });

    it('checks the issued quantities of the job of the requisition', async () => {
      await service.approveInventoryRequisition(requisitionId, approverId);

      expect(issuedQuantities).toHaveBeenCalledWith(tx, {
        productionJobId: jobId,
        itemIds: [steelId, boltId],
      });
    });
  });

  describe('rejectInventoryRequisition', () => {
    it('rejects an unknown requisition with 404 E223', async () => {
      tx.select = chainableMock([]);

      expect(
        await errorOf(
          service.rejectInventoryRequisition(
            requisitionId,
            { reason: 'Thiếu thông tin' },
            approverId,
          ),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E223 });
      expectNothingWritten();
    });

    it.each([
      InventoryRequisitionStatus.DRAFT,
      InventoryRequisitionStatus.APPROVED,
      InventoryRequisitionStatus.REJECTED,
      InventoryRequisitionStatus.ISSUED,
      InventoryRequisitionStatus.CANCELLED,
    ])('rejects refusing a %s requisition with 409 E225', async (status) => {
      givenLockedRequisition({ status });

      expect(
        await errorOf(
          service.rejectInventoryRequisition(
            requisitionId,
            { reason: 'Thiếu thông tin' },
            approverId,
          ),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E225 });
      expectNothingWritten();
    });

    it('marks a PENDING_APPROVAL requisition REJECTED with who, when and why', async () => {
      await service.rejectInventoryRequisition(
        requisitionId,
        { reason: 'Thiếu thông tin' },
        approverId,
      );

      expect(updatesOf(inventoryRequisitions)).toEqual([
        {
          status: InventoryRequisitionStatus.REJECTED,
          rejectedBy: approverId,
          rejectedAt: expect.any(Date) as Date,
          rejectionReason: 'Thiếu thông tin',
        },
      ]);
    });

    it('creates no issue and releases nothing', async () => {
      await service.rejectInventoryRequisition(
        requisitionId,
        { reason: 'Thiếu thông tin' },
        approverId,
      );

      expect(tx.insert).not.toHaveBeenCalled();
      expect(updatesOf(inventoryIssues)).toEqual([]);
      expect(lockBalances).not.toHaveBeenCalled();
    });
  });

  describe('cancelInventoryRequisition', () => {
    const givenCancellableRequisition = (
      overrides: Record<string, unknown> = {},
    ) => {
      const { inventoryIssueId } = storedRequisition(overrides);
      tx.select = vi
        .fn()
        .mockReturnValueOnce(
          chainable(inventoryIssueId ? [{ id: inventoryIssueId }] : []),
        )
        .mockReturnValue(chainable([storedRequisition(overrides)]));
    };

    it('rejects an unknown requisition with 404 E223', async () => {
      tx.select = chainableMock([]);

      expect(
        await errorOf(service.cancelInventoryRequisition(requisitionId)),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E223 });
      expectNothingWritten();
    });

    it.each([
      InventoryRequisitionStatus.ISSUED,
      InventoryRequisitionStatus.CANCELLED,
    ])('rejects cancelling a %s requisition with 409 E224', async (status) => {
      givenCancellableRequisition({ status, inventoryIssueId: issueId });

      expect(
        await errorOf(service.cancelInventoryRequisition(requisitionId)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E224 });
      expectNothingWritten();
    });

    it.each([
      InventoryRequisitionStatus.DRAFT,
      InventoryRequisitionStatus.PENDING_APPROVAL,
      InventoryRequisitionStatus.REJECTED,
    ])(
      'cancels a %s requisition without touching any issue',
      async (status) => {
        givenCancellableRequisition({ status });

        await service.cancelInventoryRequisition(requisitionId);

        expect(updatesOf(inventoryRequisitions)).toEqual([
          { status: InventoryRequisitionStatus.CANCELLED },
        ]);
        expect(updatesOf(inventoryIssues)).toEqual([]);
      },
    );

    it('cancels the DRAFT issue generated at approval before the requisition', async () => {
      givenCancellableRequisition({
        status: InventoryRequisitionStatus.APPROVED,
        inventoryIssueId: issueId,
      });

      await service.cancelInventoryRequisition(requisitionId);

      expect(updatesOf(inventoryIssues)).toEqual([
        { status: InventoryDocumentStatus.CANCELLED },
      ]);
      expect(updatesOf(inventoryRequisitions)).toEqual([
        { status: InventoryRequisitionStatus.CANCELLED },
      ]);
      expect(
        (tx.update.mock.calls as unknown[][]).map((call) => call[0]),
      ).toEqual([inventoryIssues, inventoryRequisitions]);
    });

    it('writes nothing on the plain connection, only inside the transaction', async () => {
      givenCancellableRequisition({
        status: InventoryRequisitionStatus.APPROVED,
        inventoryIssueId: issueId,
      });

      await service.cancelInventoryRequisition(requisitionId);

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      expect(mockDb.update).not.toHaveBeenCalled();
    });
  });
});
