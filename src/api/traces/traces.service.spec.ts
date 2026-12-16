import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { vi } from 'vitest';

import { TraceStep } from './traces.constant.js';
import * as itemQuery from './traces.item.query.js';
import * as orderQuery from './traces.order.query.js';
import * as purchaseQuery from './traces.purchase.query.js';
import type { TraceStepRow } from './traces.shared.query.js';
import * as supplierQuery from './traces.supplier.query.js';
import { TracesService } from './traces.service.js';

vi.mock('./traces.item.query.js');
vi.mock('./traces.order.query.js');
vi.mock('./traces.purchase.query.js');
vi.mock('./traces.supplier.query.js');

// Chỉ kiểm cách service nối các truy vấn (thứ tự, tham số truyền tiếp, thoát sớm, gộp kết quả).
// Nội dung từng câu SQL (join, lọc, giới hạn) cần DB nên không nằm trong spec này.

const itemMock = vi.mocked(itemQuery);
const orderMock = vi.mocked(orderQuery);
const purchaseMock = vi.mocked(purchaseQuery);
const supplierMock = vi.mocked(supplierQuery);

const renderSql = (query: SQL | undefined) =>
  new PgDialect().sqlToQuery(query as SQL);

const stepRow = (
  step: TraceStep,
  id: string,
  code: string,
  parentCode: string | null = null,
): TraceStepRow => ({
  id,
  step,
  code,
  status: null,
  dueDate: null,
  quantity: null,
  parentCode,
  note: null,
});

const stepCodes = (stepNodes: { code: string | null }[]) =>
  stepNodes.map((stepNode) => stepNode.code);

describe('TracesService', () => {
  let service: TracesService;
  const tx = { name: 'read-only-transaction' };
  const mockDb = { transaction: vi.fn() };

  beforeEach(async () => {
    vi.resetAllMocks();
    mockDb.transaction.mockImplementation(
      (collect: (transaction: unknown) => Promise<unknown>) => collect(tx),
    );
    // Mọi truy vấn mặc định không có kết quả; từng ca tự đặt phần cần dùng
    for (const queryModule of [
      itemMock,
      orderMock,
      purchaseMock,
      supplierMock,
    ]) {
      for (const queryName of Object.keys(queryModule)) {
        const query = (queryModule as Record<string, unknown>)[queryName];
        if (vi.isMockFunction(query)) {
          query.mockResolvedValue([]);
        }
      }
    }
    // Hai hàm này trả một truy vấn con (không phải Promise) làm điều kiện cho findPurchase*
    itemMock.openPurchaseRequestIdsOfItems.mockReturnValue(
      sql`open-requests-subquery` as never,
    );
    itemMock.openPurchaseOrderIdsOfItems.mockReturnValue(
      sql`open-orders-subquery` as never,
    );
    supplierMock.openPurchaseOrdersOf.mockReturnValue(
      sql`open-orders-of-suppliers`,
    );

    const moduleRef = await Test.createTestingModule({
      providers: [
        TracesService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(TracesService);
  });

  describe('read snapshot', () => {
    it.each([
      ['traceOrder', 'SO-1'],
      ['tracePurchase', 'DMH-1'],
      ['traceSupplier', 'Nhà A'],
      ['traceItemSupply', 'VT-1'],
      ['traceItemStructure', 'SP-1'],
    ] as const)(
      '%s runs in one repeatable read, read only transaction',
      async (method, argument) => {
        await service[method](argument);

        expect(mockDb.transaction).toHaveBeenCalledTimes(1);
        expect((mockDb.transaction.mock.calls[0] as unknown[])[1]).toEqual({
          isolationLevel: 'repeatable read',
          accessMode: 'read only',
        });
      },
    );

    it('hands the same transaction object to every chained query', async () => {
      orderMock.findOrderByCode.mockResolvedValue([
        stepRow(TraceStep.ORDER, 'so-id', 'SO-1'),
      ]);

      await service.traceOrder('SO-1');

      for (const query of [
        orderMock.findOrderByCode,
        orderMock.findProductionOrders,
        orderMock.findJobs,
        orderMock.findUnfinishedOperations,
        orderMock.findJobInspections,
        orderMock.findOutsourcingOrdersOfJobs,
        purchaseMock.findPurchaseRequestsOfJobs,
        purchaseMock.findPurchaseOrdersOfRequests,
        purchaseMock.findPurchaseDownstream,
      ]) {
        expect((query.mock.calls[0] as unknown[])[0]).toBe(tx);
      }
    });

    it('propagates a failing query instead of returning a partial trace', async () => {
      orderMock.findOrderByCode.mockResolvedValue([
        stepRow(TraceStep.ORDER, 'so-id', 'SO-1'),
      ]);
      orderMock.findJobs.mockRejectedValue(new Error('query failed'));

      await expect(service.traceOrder('SO-1')).rejects.toThrow('query failed');
    });
  });

  describe('traceOrder', () => {
    it('threads ids from each level into the next one', async () => {
      orderMock.findOrderByCode.mockResolvedValue([
        stepRow(TraceStep.ORDER, 'so-id', 'SO-1'),
      ]);
      orderMock.findProductionOrders.mockResolvedValue([
        stepRow(TraceStep.PRODUCTION_ORDER, 'lsx-1', 'LSX-1', 'SO-1'),
        stepRow(TraceStep.PRODUCTION_ORDER, 'lsx-2', 'LSX-2', 'SO-1'),
      ]);
      orderMock.findJobs.mockResolvedValue([
        stepRow(TraceStep.JOB, 'job-1', 'JOB-1', 'LSX-1'),
      ]);
      purchaseMock.findPurchaseRequestsOfJobs.mockResolvedValue([
        stepRow(TraceStep.PURCHASE_REQUEST, 'dn-1', 'DN-1', 'JOB-1'),
      ]);
      purchaseMock.findPurchaseOrdersOfRequests.mockResolvedValue([
        stepRow(TraceStep.PURCHASE_ORDER, 'po-1', 'PO-1', 'DN-1'),
      ]);

      await service.traceOrder('SO-1');

      expect(orderMock.findOrderByCode).toHaveBeenCalledWith(tx, 'SO-1');
      expect(orderMock.findProductionOrders).toHaveBeenCalledWith(tx, [
        'so-id',
      ]);
      expect(orderMock.findJobs).toHaveBeenCalledWith(tx, ['lsx-1', 'lsx-2']);
      expect(orderMock.findUnfinishedOperations).toHaveBeenCalledWith(tx, [
        'job-1',
      ]);
      expect(orderMock.findJobInspections).toHaveBeenCalledWith(tx, ['job-1']);
      expect(orderMock.findOutsourcingOrdersOfJobs).toHaveBeenCalledWith(tx, [
        'job-1',
      ]);
      expect(purchaseMock.findPurchaseRequestsOfJobs).toHaveBeenCalledWith(
        tx,
        ['job-1'],
        ['lsx-1', 'lsx-2'],
      );
      expect(purchaseMock.findPurchaseOrdersOfRequests).toHaveBeenCalledWith(
        tx,
        ['dn-1'],
      );
      expect(purchaseMock.findPurchaseDownstream).toHaveBeenCalledWith(tx, [
        'po-1',
      ]);
    });

    it('merges the levels top-down in a fixed order and strips the ids', async () => {
      orderMock.findOrderByCode.mockResolvedValue([
        stepRow(TraceStep.ORDER, 'so-id', 'SO-1'),
      ]);
      orderMock.findProductionOrders.mockResolvedValue([
        stepRow(TraceStep.PRODUCTION_ORDER, 'lsx-id', 'LSX-1', 'SO-1'),
      ]);
      orderMock.findJobs.mockResolvedValue([
        stepRow(TraceStep.JOB, 'job-id', 'JOB-1', 'LSX-1'),
      ]);
      orderMock.findUnfinishedOperations.mockResolvedValue([
        stepRow(TraceStep.OPERATION, 'op-id', 'OP-1', 'JOB-1'),
      ]);
      orderMock.findJobInspections.mockResolvedValue([
        stepRow(TraceStep.OQC, 'oqc-id', 'OQC-1', 'JOB-1'),
      ]);
      orderMock.findOutsourcingOrdersOfJobs.mockResolvedValue([
        stepRow(TraceStep.OUTSOURCING_ORDER, 'os-id', 'OS-1', 'JOB-1'),
      ]);
      purchaseMock.findPurchaseRequestsOfJobs.mockResolvedValue([
        stepRow(TraceStep.PURCHASE_REQUEST, 'dn-id', 'DN-1', 'JOB-1'),
      ]);
      purchaseMock.findPurchaseOrdersOfRequests.mockResolvedValue([
        stepRow(TraceStep.PURCHASE_ORDER, 'po-id', 'PO-1', 'DN-1'),
      ]);
      purchaseMock.findPurchaseDownstream.mockResolvedValue([
        stepRow(TraceStep.RECEIPT, 'rc-id', 'RC-1', 'PO-1'),
      ]);

      const stepNodes = await service.traceOrder('SO-1');

      expect(stepCodes(stepNodes)).toEqual([
        'SO-1',
        'LSX-1',
        'JOB-1',
        'OP-1',
        'OQC-1',
        'OS-1',
        'DN-1',
        'PO-1',
        'RC-1',
      ]);
      expect(stepNodes.map((stepNode) => stepNode.parentCode)).toEqual([
        null,
        'SO-1',
        'LSX-1',
        'JOB-1',
        'JOB-1',
        'JOB-1',
        'JOB-1',
        'DN-1',
        'PO-1',
      ]);
      for (const stepNode of stepNodes) {
        expect(stepNode).not.toHaveProperty('id');
      }
    });

    it('returns an empty trace and feeds empty id lists downstream when the order is unknown', async () => {
      const stepNodes = await service.traceOrder('SO-MISSING');

      expect(stepNodes).toEqual([]);
      expect(orderMock.findOrderByCode).toHaveBeenCalledWith(tx, 'SO-MISSING');
      expect(orderMock.findProductionOrders).toHaveBeenCalledWith(tx, []);
      expect(orderMock.findJobs).toHaveBeenCalledWith(tx, []);
      expect(purchaseMock.findPurchaseRequestsOfJobs).toHaveBeenCalledWith(
        tx,
        [],
        [],
      );
      expect(purchaseMock.findPurchaseOrdersOfRequests).toHaveBeenCalledWith(
        tx,
        [],
      );
      expect(purchaseMock.findPurchaseDownstream).toHaveBeenCalledWith(tx, []);
    });

    it('still traces purchase requests of the production order when the order has no job', async () => {
      orderMock.findOrderByCode.mockResolvedValue([
        stepRow(TraceStep.ORDER, 'so-id', 'SO-1'),
      ]);
      orderMock.findProductionOrders.mockResolvedValue([
        stepRow(TraceStep.PRODUCTION_ORDER, 'lsx-id', 'LSX-1', 'SO-1'),
      ]);

      await service.traceOrder('SO-1');

      expect(purchaseMock.findPurchaseRequestsOfJobs).toHaveBeenCalledWith(
        tx,
        [],
        ['lsx-id'],
      );
    });
  });

  describe('tracePurchase', () => {
    it('follows the request path when the code is a purchase request and skips the order lookup', async () => {
      purchaseMock.findPurchaseRequestIdsByCode.mockResolvedValue([
        'dn-id-1',
        'dn-id-2',
      ]);
      purchaseMock.findPurchaseRequests.mockResolvedValue([
        stepRow(TraceStep.PURCHASE_REQUEST, 'dn-id-1', 'DN-1'),
      ]);
      purchaseMock.findPurchaseOrdersOfRequests.mockResolvedValue([
        stepRow(TraceStep.PURCHASE_ORDER, 'po-id', 'PO-1', 'DN-1'),
      ]);
      purchaseMock.findPurchaseDownstream.mockResolvedValue([
        stepRow(TraceStep.PAYMENT_REQUEST, 'pay-id', 'PAY-1', 'PO-1'),
      ]);

      const stepNodes = await service.tracePurchase('DN-1');

      expect(purchaseMock.findPurchaseRequestIdsByCode).toHaveBeenCalledWith(
        tx,
        'DN-1',
      );
      expect(purchaseMock.findPurchaseOrderIdsByCode).not.toHaveBeenCalled();
      expect(purchaseMock.findPurchaseRequestsOfOrders).not.toHaveBeenCalled();
      expect(purchaseMock.findPurchaseOrdersOfRequests).toHaveBeenCalledWith(
        tx,
        ['dn-id-1', 'dn-id-2'],
      );
      expect(purchaseMock.findPurchaseDownstream).toHaveBeenCalledWith(tx, [
        'po-id',
      ]);
      expect(stepCodes(stepNodes)).toEqual(['DN-1', 'PO-1', 'PAY-1']);

      const where = purchaseMock.findPurchaseRequests.mock.calls[0][1];
      const rendered = renderSql(where);
      expect(rendered.sql).toContain('"purchase_requests"."id" in ($1, $2)');
      expect(rendered.params).toEqual(['dn-id-1', 'dn-id-2']);
    });

    it('goes up and down from the purchase orders when the code is not a purchase request', async () => {
      purchaseMock.findPurchaseRequestIdsByCode.mockResolvedValue([]);
      purchaseMock.findPurchaseOrderIdsByCode.mockResolvedValue(['po-id']);
      purchaseMock.findPurchaseRequestsOfOrders.mockResolvedValue([
        stepRow(TraceStep.PURCHASE_REQUEST, 'dn-id', 'DN-1'),
      ]);
      purchaseMock.findPurchaseOrders.mockResolvedValue([
        stepRow(TraceStep.PURCHASE_ORDER, 'po-id', 'PO-1', 'DN-1'),
      ]);
      purchaseMock.findPurchaseDownstream.mockResolvedValue([
        stepRow(TraceStep.RECEIPT, 'rc-id', 'RC-1', 'PO-1'),
        stepRow(TraceStep.IQC, 'iqc-id', 'IQC-1', 'PO-1'),
      ]);

      const stepNodes = await service.tracePurchase('RC-1');

      expect(purchaseMock.findPurchaseOrderIdsByCode).toHaveBeenCalledWith(
        tx,
        'RC-1',
      );
      expect(purchaseMock.findPurchaseRequestsOfOrders).toHaveBeenCalledWith(
        tx,
        ['po-id'],
      );
      expect(purchaseMock.findPurchaseDownstream).toHaveBeenCalledWith(tx, [
        'po-id',
      ]);
      // Chiều ngược (đề nghị) đứng trước đơn mua, rồi tới chứng từ phía sau
      expect(stepCodes(stepNodes)).toEqual(['DN-1', 'PO-1', 'RC-1', 'IQC-1']);

      const rendered = renderSql(
        purchaseMock.findPurchaseOrders.mock.calls[0][1],
      );
      expect(rendered.sql).toContain('"purchase_orders"."id" in ($1)');
      expect(rendered.params).toEqual(['po-id']);
    });

    it('returns an empty trace and never loads purchase orders when the code matches nothing', async () => {
      purchaseMock.findPurchaseRequestIdsByCode.mockResolvedValue([]);
      purchaseMock.findPurchaseOrderIdsByCode.mockResolvedValue([]);

      const stepNodes = await service.tracePurchase('KHONG-CO');

      expect(stepNodes).toEqual([]);
      expect(purchaseMock.findPurchaseOrders).not.toHaveBeenCalled();
      expect(purchaseMock.findPurchaseRequests).not.toHaveBeenCalled();
    });

    it('does not fall back to the order path when the request path found requests without orders', async () => {
      purchaseMock.findPurchaseRequestIdsByCode.mockResolvedValue(['dn-id']);
      purchaseMock.findPurchaseRequests.mockResolvedValue([
        stepRow(TraceStep.PURCHASE_REQUEST, 'dn-id', 'DN-1'),
      ]);

      const stepNodes = await service.tracePurchase('DN-1');

      expect(stepCodes(stepNodes)).toEqual(['DN-1']);
      expect(purchaseMock.findPurchaseOrderIdsByCode).not.toHaveBeenCalled();
      expect(purchaseMock.findPurchaseDownstream).toHaveBeenCalledWith(tx, []);
    });
  });

  describe('traceSupplier', () => {
    it('returns an empty trace and runs no further query when no supplier matches', async () => {
      const stepNodes = await service.traceSupplier('khong-co');

      expect(stepNodes).toEqual([]);
      expect(supplierMock.findSuppliersByKeyword).toHaveBeenCalledWith(
        tx,
        'khong-co',
      );
      expect(purchaseMock.findPurchaseOrders).not.toHaveBeenCalled();
      expect(supplierMock.findRecentFailedInspections).not.toHaveBeenCalled();
      expect(supplierMock.findPendingSupplierReturns).not.toHaveBeenCalled();
      expect(supplierMock.findOpenOutsourcingOrders).not.toHaveBeenCalled();
      expect(
        supplierMock.findOrdersWaitingOnPurchaseOrders,
      ).not.toHaveBeenCalled();
    });

    it('scopes every query to the matched suppliers and passes the purchase orders to the affected sales orders', async () => {
      supplierMock.findSuppliersByKeyword.mockResolvedValue([
        stepRow(TraceStep.SUPPLIER, 'sup-1', 'NCC-1'),
        stepRow(TraceStep.SUPPLIER, 'sup-2', 'NCC-2'),
      ]);
      purchaseMock.findPurchaseOrders.mockResolvedValue([
        stepRow(TraceStep.PURCHASE_ORDER, 'po-1', 'PO-1'),
        stepRow(TraceStep.PURCHASE_ORDER, 'po-2', 'PO-2'),
      ]);

      await service.traceSupplier('ncc');

      expect(supplierMock.openPurchaseOrdersOf).toHaveBeenCalledWith([
        'sup-1',
        'sup-2',
      ]);
      expect(purchaseMock.findPurchaseOrders).toHaveBeenCalledWith(
        tx,
        supplierMock.openPurchaseOrdersOf.mock.results[0].value,
      );
      for (const query of [
        supplierMock.findRecentFailedInspections,
        supplierMock.findPendingSupplierReturns,
        supplierMock.findOpenOutsourcingOrders,
      ]) {
        expect(query).toHaveBeenCalledWith(tx, ['sup-1', 'sup-2']);
      }
      expect(
        supplierMock.findOrdersWaitingOnPurchaseOrders,
      ).toHaveBeenCalledWith(tx, ['po-1', 'po-2']);
    });

    it('merges supplier, purchase orders, IQC failures, returns, outsourcing and affected orders in that order', async () => {
      supplierMock.findSuppliersByKeyword.mockResolvedValue([
        stepRow(TraceStep.SUPPLIER, 'sup-1', 'NCC-1'),
      ]);
      purchaseMock.findPurchaseOrders.mockResolvedValue([
        stepRow(TraceStep.PURCHASE_ORDER, 'po-1', 'PO-1'),
      ]);
      supplierMock.findRecentFailedInspections.mockResolvedValue([
        stepRow(TraceStep.IQC, 'iqc-1', 'IQC-1', 'PO-1'),
      ]);
      supplierMock.findPendingSupplierReturns.mockResolvedValue([
        stepRow(TraceStep.SUPPLIER_RETURN, 'ret-1', 'RET-1', 'PO-1'),
      ]);
      supplierMock.findOpenOutsourcingOrders.mockResolvedValue([
        stepRow(TraceStep.OUTSOURCING_ORDER, 'os-1', 'OS-1'),
      ]);
      supplierMock.findOrdersWaitingOnPurchaseOrders.mockResolvedValue([
        stepRow(TraceStep.ORDER, 'so-1', 'SO-1', 'PO-1'),
      ]);

      const stepNodes = await service.traceSupplier('ncc');

      expect(stepCodes(stepNodes)).toEqual([
        'NCC-1',
        'PO-1',
        'IQC-1',
        'RET-1',
        'OS-1',
        'SO-1',
      ]);
    });

    it('still lists the supplier alone when it has no open documents', async () => {
      supplierMock.findSuppliersByKeyword.mockResolvedValue([
        stepRow(TraceStep.SUPPLIER, 'sup-1', 'NCC-1'),
      ]);

      const stepNodes = await service.traceSupplier('ncc');

      expect(stepCodes(stepNodes)).toEqual(['NCC-1']);
      expect(
        supplierMock.findOrdersWaitingOnPurchaseOrders,
      ).toHaveBeenCalledWith(tx, []);
    });
  });

  describe('traceItemSupply', () => {
    it('returns an empty trace and runs no further query when the item does not exist', async () => {
      const stepNodes = await service.traceItemSupply('VT-MISSING');

      expect(stepNodes).toEqual([]);
      expect(itemMock.findItemsByCode).toHaveBeenCalledWith(tx, 'VT-MISSING');
      expect(itemMock.findProductsUsingItems).not.toHaveBeenCalled();
      expect(purchaseMock.findPurchaseRequests).not.toHaveBeenCalled();
      expect(purchaseMock.findPurchaseOrders).not.toHaveBeenCalled();
    });

    it('scopes products, open requests and open orders to every matched revision of the item', async () => {
      itemMock.findItemsByCode.mockResolvedValue([
        stepRow(TraceStep.ITEM, 'item-rev2', 'VT-1'),
        stepRow(TraceStep.ITEM, 'item-rev1', 'VT-1'),
      ]);

      await service.traceItemSupply('VT-1');

      expect(itemMock.findProductsUsingItems).toHaveBeenCalledWith(tx, [
        'item-rev2',
        'item-rev1',
      ]);
      expect(itemMock.openPurchaseRequestIdsOfItems).toHaveBeenCalledWith(tx, [
        'item-rev2',
        'item-rev1',
      ]);
      expect(itemMock.openPurchaseOrderIdsOfItems).toHaveBeenCalledWith(tx, [
        'item-rev2',
        'item-rev1',
      ]);
      expect(
        renderSql(purchaseMock.findPurchaseRequests.mock.calls[0][1]).sql,
      ).toContain('"purchase_requests"."id" in open-requests-subquery');
      expect(
        renderSql(purchaseMock.findPurchaseOrders.mock.calls[0][1]).sql,
      ).toContain('"purchase_orders"."id" in open-orders-subquery');
    });

    it('merges item, products, requests and orders in that order', async () => {
      itemMock.findItemsByCode.mockResolvedValue([
        stepRow(TraceStep.ITEM, 'item-id', 'VT-1'),
      ]);
      itemMock.findProductsUsingItems.mockResolvedValue([
        stepRow(TraceStep.BOM, 'sp-id', 'SP-1', 'VT-1'),
      ]);
      purchaseMock.findPurchaseRequests.mockResolvedValue([
        stepRow(TraceStep.PURCHASE_REQUEST, 'dn-id', 'DN-1'),
      ]);
      purchaseMock.findPurchaseOrders.mockResolvedValue([
        stepRow(TraceStep.PURCHASE_ORDER, 'po-id', 'PO-1', 'DN-1'),
      ]);

      const stepNodes = await service.traceItemSupply('VT-1');

      expect(stepCodes(stepNodes)).toEqual(['VT-1', 'SP-1', 'DN-1', 'PO-1']);
      for (const stepNode of stepNodes) {
        expect(stepNode).not.toHaveProperty('id');
      }
    });
  });

  describe('traceItemStructure', () => {
    it('returns an empty trace and runs no further query when the product does not exist', async () => {
      const stepNodes = await service.traceItemStructure('SP-MISSING');

      expect(stepNodes).toEqual([]);
      expect(itemMock.findBomTree).not.toHaveBeenCalled();
      expect(itemMock.findBomOperations).not.toHaveBeenCalled();
    });

    it('loads the BOM tree and operations of the matched products and merges them after the product', async () => {
      itemMock.findItemsByCode.mockResolvedValue([
        stepRow(TraceStep.ITEM, 'sp-id', 'SP-1'),
      ]);
      itemMock.findBomTree.mockResolvedValue([
        stepRow(TraceStep.BOM, 'bom-1', 'CT-1', 'SP-1'),
        stepRow(TraceStep.BOM, 'bom-2', 'VT-1', 'CT-1'),
      ]);
      itemMock.findBomOperations.mockResolvedValue([
        stepRow(TraceStep.OPERATION, 'op-1', 'CAT', 'CT-1'),
      ]);

      const stepNodes = await service.traceItemStructure('SP-1');

      expect(itemMock.findBomTree).toHaveBeenCalledWith(tx, ['sp-id']);
      expect(itemMock.findBomOperations).toHaveBeenCalledWith(tx, ['sp-id']);
      expect(stepCodes(stepNodes)).toEqual(['SP-1', 'CT-1', 'VT-1', 'CAT']);
    });
  });
});
