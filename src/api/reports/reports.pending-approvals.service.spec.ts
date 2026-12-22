import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { getTableName } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { PgTable } from 'drizzle-orm/pg-core';
import { vi } from 'vitest';

import { SUPER_PERMISSION } from '../../constants/permission.constant.js';
import type { PermissionCode } from '../../constants/permission.constant.js';
import {
  InventoryDocumentStatus,
  InventoryRequisitionStatus,
  NcrStatus,
  OrderStatus,
  OutboundOrderStatus,
  OutsourcingOrderStatus,
  PaymentRequestStatus,
  ProductionOrderStatus,
  PurchaseOrderStatus,
  PurchaseQuotationStatus,
  PurchaseRequestStatus,
  QualityInspectionStatus,
  ReceiptStockKind,
} from '../../database/schemas/index.js';
import { PermissionsService } from '../auth/permissions.service.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OperationAccessService } from '../operations/operation-access.service.js';
import { ProductionExecutionService } from '../production-execution/production-execution.service.js';
import { ReportsService } from './reports.service.js';

// `ProductionExecutionService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../production-execution/production-execution.service.js', () => ({
  ProductionExecutionService: class {},
}));

type CountQuery = { table: string; params: unknown[]; isNegated: boolean };

// Khoá một câu đếm: bảng + tham số của where (+ `<>` để tách phiếu xuất SALES với không-SALES).
// `purchase_request_items` có subquery không render được nên chỉ khoá theo bảng.
// Câu đếm đơn trễ hạn có tham số là cột của subquery giả nên cũng chỉ khoá theo trạng thái.
const queryKey = ({ table, params, isNegated }: CountQuery) => {
  if (table === 'purchase_request_items') return table;
  if (
    table === 'purchase_orders' &&
    params[0] === PurchaseOrderStatus.ORDERED
  ) {
    return 'purchase_orders|overdue';
  }
  return `${table}|${params.join(',')}${isNegated ? '|not' : ''}`;
};

// Mọi câu đếm là `select ... from <bảng> where ...`: ghi lại bảng + where rồi trả `[{ count }]`.
function countingDb(countOf: (query: CountQuery) => number) {
  const queries: CountQuery[] = [];
  const select = vi.fn(() => {
    let fromTable: unknown;
    let whereCondition: unknown;
    const chain: unknown = new Proxy(
      {},
      {
        get(_target, property) {
          if (property === 'then') {
            return (resolve: (value: unknown) => void) => {
              const table = getTableName(fromTable as PgTable);
              const rendered =
                table === 'purchase_request_items'
                  ? { sql: '', params: [] }
                  : new PgDialect().sqlToQuery(whereCondition as SQL);
              const query = {
                table,
                params: rendered.params,
                isNegated: rendered.sql.includes('<>'),
              };
              queries.push(query);
              resolve([{ count: countOf(query) }]);
            };
          }
          return (...args: unknown[]) => {
            if (property === 'from') fromTable = args[0];
            if (property === 'where') whereCondition = args[0];
            return chain;
          };
        },
      },
    );
    return chain;
  });
  return { select, queries };
}

const GATED_FIELDS = [
  ['purchase-requests:approve', 'purchaseRequests'],
  ['purchase-requests:create', 'purchaseRequestsToSubmit'],
  ['purchasing:approve', 'purchaseQuotations'],
  ['purchasing:create', 'purchaseQuotationsToQuote'],
  ['purchasing:update', 'purchaseOrders'],
  ['orders:approve', 'orders'],
  ['production:approve', 'productionOrders'],
  ['inventory-requisitions:approve', 'inventoryRequisitions'],
  ['outbound:approve', 'outboundOrders'],
  ['ncr:approve', 'ncrsPending'],
  ['ncr:update', 'ncrsToProcess'],
  ['outsourcing:approve', 'outsourcingOrdersPending'],
  ['outsourcing:update', 'outsourcingOrdersToProcess'],
  ['purchasing:update', 'purchaseOrdersOverdue'],
] as const satisfies readonly (readonly [PermissionCode, string])[];

const OPEN_FIELDS = [
  'inventoryReceiptsToPost',
  'finishedGoodsReceiptsToPost',
  'paymentRequestsToSubmit',
  'paymentRequestsPending',
  'supplierReturnsToPost',
  'inventoryIssuesToPost',
  'salesIssuesToPost',
  'iqcToInspect',
  'oqcToInspect',
] as const;

describe('ReportsService.getPendingApprovals', () => {
  let service: ReportsService;
  const mockDb = { select: vi.fn() };
  const permissionsService = { getPermissionCodes: vi.fn() };
  const operationAccess = { getAllowedOperationIds: vi.fn() };
  const productionExecutionService = {
    getWaitingPartCountByOperationId: vi.fn(),
  };
  const caller = {
    sub: 'credential-id',
    userId: 'caller-user-id',
  } as JwtPayloadType;

  const grant = (...permissions: string[]) =>
    permissionsService.getPermissionCodes.mockResolvedValue(permissions);

  beforeEach(async () => {
    vi.resetAllMocks();
    operationAccess.getAllowedOperationIds.mockResolvedValue(null);
    productionExecutionService.getWaitingPartCountByOperationId.mockResolvedValue(
      new Map(),
    );
    const module = await Test.createTestingModule({
      providers: [
        ReportsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PermissionsService, useValue: permissionsService },
        { provide: OperationAccessService, useValue: operationAccess },
        {
          provide: ProductionExecutionService,
          useValue: productionExecutionService,
        },
      ],
    }).compile();
    service = module.get(ReportsService);
  });

  it('looks permissions up by the credential id (jwt sub), not the user id', async () => {
    grant();
    mockDb.select = countingDb(() => 0).select;

    await service.getPendingApprovals(caller);

    expect(permissionsService.getPermissionCodes).toHaveBeenCalledWith(
      'credential-id',
    );
  });

  describe('permission gates', () => {
    it.each(GATED_FIELDS)(
      'counts the %s field only for a user holding that permission',
      async (permission, field) => {
        grant(permission);
        mockDb.select = countingDb(() => 7).select;

        const pendingApprovals = await service.getPendingApprovals(caller);

        expect(pendingApprovals[field]).toBe(7);
        for (const [otherPermission, otherField] of GATED_FIELDS) {
          // Một quyền có thể mở nhiều số (`purchasing:update`).
          if (otherPermission !== permission) {
            expect(pendingApprovals[otherField]).toBe(0);
          }
        }
      },
    );

    it('returns 0 for every gated field and runs no query for it without any permission', async () => {
      grant();
      const { select, queries } = countingDb(() => 7);
      mockDb.select = select;

      const pendingApprovals = await service.getPendingApprovals(caller);

      for (const [, field] of GATED_FIELDS) {
        expect(pendingApprovals[field]).toBe(0);
      }
      expect(queries.map((query) => query.table).sort()).toEqual([
        'inventory_issues',
        'inventory_issues',
        'inventory_receipts',
        'inventory_receipts',
        'payment_requests',
        'payment_requests',
        'quality_inspections',
        'quality_inspections',
        'supplier_returns',
      ]);
    });

    it('shows the warehouse, payment and QC counts to every user without a permission', async () => {
      grant();
      mockDb.select = countingDb(() => 5).select;

      const pendingApprovals = await service.getPendingApprovals(caller);

      for (const field of OPEN_FIELDS) {
        expect(pendingApprovals[field]).toBe(5);
      }
    });

    it('gives a super admin every count', async () => {
      grant(SUPER_PERMISSION);
      const { select, queries } = countingDb(() => 3);
      mockDb.select = select;

      const pendingApprovals = await service.getPendingApprovals(caller);

      for (const [, field] of GATED_FIELDS) {
        expect(pendingApprovals[field]).toBe(3);
      }
      expect(queries).toHaveLength(23);
    });

    it('ignores a permission that is close but not the one required', async () => {
      grant('orders:read', 'ncr:read', 'purchase-requests:read');
      mockDb.select = countingDb(() => 7).select;

      const pendingApprovals = await service.getPendingApprovals(caller);

      expect(pendingApprovals.orders).toBe(0);
      expect(pendingApprovals.ncrsPending).toBe(0);
      expect(pendingApprovals.purchaseRequests).toBe(0);
    });
  });

  describe('what each count reads', () => {
    // Mỗi câu đếm trả một số riêng theo khoá để thấy field nào lấy từ câu nào.
    const countByKey: Record<string, number> = {
      [`purchase_requests|${PurchaseRequestStatus.PENDING_APPROVAL}`]: 1,
      [`purchase_requests|${PurchaseRequestStatus.DRAFT},${PurchaseRequestStatus.REJECTED},caller-user-id`]: 2,
      [`purchase_quotations|${PurchaseQuotationStatus.PENDING_APPROVAL}`]: 3,
      purchase_request_items: 4,
      [`purchase_orders|${PurchaseOrderStatus.PENDING_CONFIRMATION}`]: 5,
      [`orders|${OrderStatus.PENDING_CONFIRMATION}`]: 6,
      [`production_orders|${ProductionOrderStatus.PENDING}`]: 7,
      [`inventory_requisitions|${InventoryRequisitionStatus.PENDING_APPROVAL}`]: 8,
      [`outbound_orders|${OutboundOrderStatus.PENDING_APPROVAL}`]: 9,
      [`inventory_receipts|${ReceiptStockKind.MATERIAL},${InventoryDocumentStatus.IQC_COMPLETED},${InventoryDocumentStatus.PENDING_RECEIPT}`]: 10,
      [`inventory_receipts|${ReceiptStockKind.FINISHED_GOODS},${InventoryDocumentStatus.IQC_COMPLETED},${InventoryDocumentStatus.PENDING_RECEIPT}`]: 11,
      [`payment_requests|${PaymentRequestStatus.DRAFT},${PaymentRequestStatus.REJECTED}`]: 12,
      [`payment_requests|${PaymentRequestStatus.PENDING}`]: 13,
      [`ncrs|${NcrStatus.PENDING_APPROVAL}`]: 14,
      [`ncrs|${NcrStatus.OPEN},${NcrStatus.REJECTED},${NcrStatus.APPROVED}`]: 15,
      [`outsourcing_orders|${OutsourcingOrderStatus.PENDING_APPROVAL}`]: 16,
      [`outsourcing_orders|${OutsourcingOrderStatus.DRAFT},${OutsourcingOrderStatus.REJECTED},${OutsourcingOrderStatus.APPROVED}`]: 17,
      [`supplier_returns|${InventoryDocumentStatus.DRAFT}`]: 18,
      [`inventory_issues|${InventoryDocumentStatus.DRAFT},SALES|not`]: 19,
      [`inventory_issues|${InventoryDocumentStatus.DRAFT},SALES`]: 20,
      [`quality_inspections|IQC,${QualityInspectionStatus.DRAFT},${QualityInspectionStatus.PENDING}`]: 21,
      [`quality_inspections|OQC,${QualityInspectionStatus.DRAFT},${QualityInspectionStatus.PENDING}`]: 22,
      'purchase_orders|overdue': 24,
    };

    it('maps all 24 fields from their own table and status set', async () => {
      grant(SUPER_PERMISSION);
      const { select, queries } = countingDb((query) => {
        const count = countByKey[queryKey(query)];
        if (count === undefined) {
          throw new Error(`unexpected count query ${queryKey(query)}`);
        }
        return count;
      });
      mockDb.select = select;
      productionExecutionService.getWaitingPartCountByOperationId.mockResolvedValue(
        new Map([
          ['operation-a', 20],
          ['operation-b', 3],
        ]),
      );

      const pendingApprovals = await service.getPendingApprovals(caller);

      expect(queries).toHaveLength(23);
      expect(pendingApprovals).toEqual({
        purchaseRequests: 1,
        purchaseRequestsToSubmit: 2,
        purchaseQuotations: 3,
        purchaseQuotationsToQuote: 4,
        purchaseOrders: 5,
        orders: 6,
        productionOrders: 7,
        inventoryRequisitions: 8,
        outboundOrders: 9,
        inventoryReceiptsToPost: 10,
        finishedGoodsReceiptsToPost: 11,
        paymentRequestsToSubmit: 12,
        paymentRequestsPending: 13,
        ncrsPending: 14,
        ncrsToProcess: 15,
        outsourcingOrdersPending: 16,
        outsourcingOrdersToProcess: 17,
        supplierReturnsToPost: 18,
        inventoryIssuesToPost: 19,
        salesIssuesToPost: 20,
        iqcToInspect: 21,
        oqcToInspect: 22,
        productionOperationsWaiting: 23,
        purchaseOrdersOverdue: 24,
      });
    });

    it('filters purchase requests to submit by users.id of the caller, not the credential id', async () => {
      grant('purchase-requests:create');
      const { select, queries } = countingDb(() => 1);
      mockDb.select = select;

      await service.getPendingApprovals(caller);

      const toSubmitQuery = queries.find(
        (query) => query.table === 'purchase_requests',
      );
      expect(toSubmitQuery?.params).toContain('caller-user-id');
      expect(toSubmitQuery?.params).not.toContain('credential-id');
    });
  });

  describe('productionOperationsWaiting', () => {
    beforeEach(() => {
      grant();
      mockDb.select = countingDb(() => 0).select;
    });

    it('sums the waiting part counts of the allowed operations', async () => {
      operationAccess.getAllowedOperationIds.mockResolvedValue([
        'operation-a',
        'operation-b',
      ]);
      productionExecutionService.getWaitingPartCountByOperationId.mockResolvedValue(
        new Map([
          ['operation-a', 4],
          ['operation-b', 6],
        ]),
      );

      const pendingApprovals = await service.getPendingApprovals(caller);

      expect(pendingApprovals.productionOperationsWaiting).toBe(10);
      expect(operationAccess.getAllowedOperationIds).toHaveBeenCalledWith(
        caller,
      );
      expect(
        productionExecutionService.getWaitingPartCountByOperationId,
      ).toHaveBeenCalledWith(['operation-a', 'operation-b']);
    });

    it('passes null through for a user who may see every operation', async () => {
      operationAccess.getAllowedOperationIds.mockResolvedValue(null);
      productionExecutionService.getWaitingPartCountByOperationId.mockResolvedValue(
        new Map([['operation-a', 2]]),
      );

      const pendingApprovals = await service.getPendingApprovals(caller);

      expect(pendingApprovals.productionOperationsWaiting).toBe(2);
      expect(
        productionExecutionService.getWaitingPartCountByOperationId,
      ).toHaveBeenCalledWith(null);
    });

    it('is 0 for a user who has no assigned operation', async () => {
      operationAccess.getAllowedOperationIds.mockResolvedValue([]);

      const pendingApprovals = await service.getPendingApprovals(caller);

      expect(pendingApprovals.productionOperationsWaiting).toBe(0);
    });
  });
});
