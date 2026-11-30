import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { and, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types';
import { vnToday } from '../src/common/utils/time';
import { getReceivedQuantityByPurchaseOrderItemId } from '../src/api/purchase-orders/purchase-orders.query';
import { DRIZZLE } from '../src/database/database.module';
import type { Database } from '../src/database/database.type';
import {
  InventoryDocumentStatus,
  inventoryBalances,
  inventoryReceiptItems,
  inventoryReceipts,
  InventoryReceiptType,
  inventoryTransactions,
  ItemType,
  items,
  paymentRequests,
  PaymentTerm,
  purchaseOrderItems,
  purchaseOrders,
  PurchaseOrderStatus,
  qualityInspections,
  supplierReturns,
} from '../src/database/schemas';
import { AppModule } from './../src/app.module';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

type FixturePurchaseOrder = {
  id: string;
  code: string;
  purchaseOrderItemId: string;
};
type ReceiptDetail = {
  id: string;
  status: InventoryDocumentStatus;
  purchaseOrders: { id: string; code: string }[];
  items: {
    id: string;
    purchaseOrderItem: { id: string } | null;
    purchaseOrder: { id: string; code: string } | null;
    returnedQuantity: number;
    actualQuantity: number;
  }[];
};
type ReceiptPage = { data: { id: string }[] };

const lineQuantity = 10;

describe('One receipt with lines of several purchase orders (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let adminToken: string;
  let supplierId: string;
  let otherSupplierId: string;
  let itemId: string;
  let purchaseRequestItemIds: string[];
  const fixtureSuffix = Date.now();
  const fixturePurchaseOrders: FixturePurchaseOrder[] = [];
  let sameSupplierFirst: FixturePurchaseOrder;
  let sameSupplierSecond: FixturePurchaseOrder;
  let otherSupplierOrder: FixturePurchaseOrder;
  let cancelFirst: FixturePurchaseOrder;
  let cancelSecond: FixturePurchaseOrder;
  let completedFirst: FixturePurchaseOrder;
  let completedSecond: FixturePurchaseOrder;
  let manualIqcOrder: FixturePurchaseOrder;
  let mergedReceiptId: string;
  const createdReceiptIds: string[] = [];

  const asAdmin = (method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${adminToken}`);

  const createPurchaseOrderFixture = async (
    label: string,
    orderSupplierId: string,
    purchaseRequestItemId: string,
  ): Promise<FixturePurchaseOrder> => {
    const [purchaseOrder] = await db
      .insert(purchaseOrders)
      .values({
        code: `E2E-MPO-${label}-${fixtureSuffix}`,
        supplierId: orderSupplierId,
        status: PurchaseOrderStatus.ORDERED,
        paymentTerm: PaymentTerm.NET_30,
        orderDate: new Date('2026-11-30'),
      })
      .returning({ id: purchaseOrders.id, code: purchaseOrders.code });
    const [purchaseOrderItem] = await db
      .insert(purchaseOrderItems)
      .values({
        purchaseOrderId: purchaseOrder.id,
        purchaseRequestItemId,
        quantity: lineQuantity,
        unitPrice: 1000,
      })
      .returning({ id: purchaseOrderItems.id });
    const fixturePurchaseOrder = {
      ...purchaseOrder,
      purchaseOrderItemId: purchaseOrderItem.id,
    };
    fixturePurchaseOrders.push(fixturePurchaseOrder);
    return fixturePurchaseOrder;
  };

  const receiptPayload = (
    lines: FixturePurchaseOrder[],
    extra: Record<string, unknown> = {},
  ) => ({
    receiptType: InventoryReceiptType.PURCHASE,
    receiptDate: vnToday().toISOString().slice(0, 10),
    supplierId,
    ...extra,
    items: lines.map((line) => ({
      itemId,
      quantity: lineQuantity,
      purchaseOrderItemId: line.purchaseOrderItemId,
    })),
  });

  const createReceipt = async (
    lines: FixturePurchaseOrder[],
    extra: Record<string, unknown> = {},
  ) => {
    const response = await asAdmin('post', '/api/inventory-receipts')
      .send(receiptPayload(lines, extra))
      .expect(201);
    const receipt = response.body as ReceiptDetail;
    createdReceiptIds.push(receipt.id);
    return receipt;
  };

  const getReceipt = async (receiptId: string) =>
    (await asAdmin('get', `/api/inventory-receipts/${receiptId}`).expect(200))
      .body as ReceiptDetail;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
      }),
    );
    await app.init();
    db = app.get<Database>(DRIZZLE);

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: '123456' })
      .expect(200);
    adminToken = (login.body as { accessToken: string }).accessToken;

    const orderedSuppliers = await db
      .selectDistinct({ supplierId: purchaseOrders.supplierId })
      .from(purchaseOrders)
      .limit(2);
    supplierId = orderedSuppliers[0].supplierId;
    otherSupplierId = orderedSuppliers[1].supplierId;
    const existingPurchaseOrderItems = await db
      .select({
        purchaseRequestItemId: purchaseOrderItems.purchaseRequestItemId,
      })
      .from(purchaseOrderItems)
      .limit(5);
    purchaseRequestItemIds = existingPurchaseOrderItems.map(
      (purchaseOrderItem) => purchaseOrderItem.purchaseRequestItemId,
    );

    const [directItem] = await db
      .select()
      .from(items)
      .where(eq(items.type, ItemType.DIRECT))
      .limit(1);
    const [testItem] = await db
      .insert(items)
      .values({
        code: `E2E-MPO-ITEM-${fixtureSuffix}`,
        name: 'E2E multi PO item',
        type: ItemType.DIRECT,
        unitId: directItem.unitId,
      })
      .returning({ id: items.id });
    itemId = testItem.id;

    sameSupplierFirst = await createPurchaseOrderFixture(
      'A1',
      supplierId,
      purchaseRequestItemIds[0],
    );
    sameSupplierSecond = await createPurchaseOrderFixture(
      'A2',
      supplierId,
      purchaseRequestItemIds[1],
    );
    otherSupplierOrder = await createPurchaseOrderFixture(
      'B1',
      otherSupplierId,
      purchaseRequestItemIds[2],
    );
    cancelFirst = await createPurchaseOrderFixture(
      'C1',
      supplierId,
      purchaseRequestItemIds[3],
    );
    cancelSecond = await createPurchaseOrderFixture(
      'C2',
      supplierId,
      purchaseRequestItemIds[4],
    );
    manualIqcOrder = await createPurchaseOrderFixture(
      'E1',
      supplierId,
      purchaseRequestItemIds[2],
    );
    completedFirst = await createPurchaseOrderFixture(
      'D1',
      supplierId,
      purchaseRequestItemIds[0],
    );
    completedSecond = await createPurchaseOrderFixture(
      'D2',
      supplierId,
      purchaseRequestItemIds[1],
    );
  });

  afterAll(async () => {
    const purchaseOrderIds = fixturePurchaseOrders.map(
      (fixturePurchaseOrder) => fixturePurchaseOrder.id,
    );
    await db
      .delete(supplierReturns)
      .where(inArray(supplierReturns.purchaseOrderId, purchaseOrderIds));
    if (createdReceiptIds.length > 0) {
      await db
        .delete(qualityInspections)
        .where(inArray(qualityInspections.originId, createdReceiptIds));
    }
    await db
      .delete(inventoryTransactions)
      .where(eq(inventoryTransactions.itemId, itemId));
    await db
      .delete(inventoryBalances)
      .where(eq(inventoryBalances.itemId, itemId));
    if (createdReceiptIds.length > 0) {
      await db
        .delete(inventoryReceiptItems)
        .where(inArray(inventoryReceiptItems.receiptId, createdReceiptIds));
      await db
        .delete(inventoryReceipts)
        .where(inArray(inventoryReceipts.id, createdReceiptIds));
    }
    await db
      .delete(paymentRequests)
      .where(inArray(paymentRequests.purchaseOrderId, purchaseOrderIds));
    await db
      .delete(purchaseOrders)
      .where(inArray(purchaseOrders.id, purchaseOrderIds));
    await db.delete(items).where(eq(items.id, itemId));
    await app.close();
  });

  it('merges lines of two purchase orders of one supplier into a single receipt', async () => {
    // `purchaseOrderId` ở đầu phiếu của client cũ bị bỏ qua: PO chỉ lấy từ dòng phiếu.
    const receipt = await createReceipt(
      [sameSupplierFirst, sameSupplierSecond],
      { requiresIqc: true, purchaseOrderId: otherSupplierOrder.id },
    );
    mergedReceiptId = receipt.id;

    expect(receipt.items).toHaveLength(2);
    expect(
      receipt.purchaseOrders.map((purchaseOrder) => purchaseOrder.id).sort(),
    ).toEqual([sameSupplierFirst.id, sameSupplierSecond.id].sort());
    expect(receipt.items.map((line) => line.purchaseOrder?.id).sort()).toEqual(
      [sameSupplierFirst.id, sameSupplierSecond.id].sort(),
    );
  });

  it('rejects lines of purchase orders from different suppliers', async () => {
    await asAdmin('post', '/api/inventory-receipts')
      .send(receiptPayload([sameSupplierFirst, otherSupplierOrder]))
      .expect(400)
      .expect((response) =>
        expect((response.body as { errorCode: string }).errorCode).toBe(
          'inventory_receipt.error.purchase_orders_supplier_mismatch',
        ),
      );
  });

  it('lists the receipt under each of its purchase orders', async () => {
    const listReceiptIds = async (purchaseOrderId: string) =>
      (
        (
          await asAdmin(
            'get',
            `/api/inventory-receipts?purchaseOrderId=${purchaseOrderId}`,
          ).expect(200)
        ).body as ReceiptPage
      ).data.map((receipt) => receipt.id);

    expect(await listReceiptIds(sameSupplierFirst.id)).toContain(
      mergedReceiptId,
    );
    expect(await listReceiptIds(sameSupplierSecond.id)).toContain(
      mergedReceiptId,
    );
    expect(await listReceiptIds(otherSupplierOrder.id)).not.toContain(
      mergedReceiptId,
    );
  });

  it('gives every IQC the purchase order and the receipt line of its own line', async () => {
    await asAdmin(
      'post',
      `/api/inventory-receipts/${mergedReceiptId}/confirm`,
    ).expect(204);

    const receipt = await getReceipt(mergedReceiptId);
    const inspections = await db
      .select()
      .from(qualityInspections)
      .where(eq(qualityInspections.originId, mergedReceiptId));
    const purchaseOrderIdByReceiptItemId = new Map(
      receipt.items.map((receiptItem) => [
        receiptItem.id,
        receiptItem.purchaseOrderItem?.id,
      ]),
    );

    expect(receipt.status).toBe(InventoryDocumentStatus.PENDING_IQC);
    expect(inspections).toHaveLength(2);
    const inspectionPurchaseOrderIds = inspections.map(
      (inspection) => inspection.purchaseOrderId,
    );
    expect(inspectionPurchaseOrderIds.sort()).toEqual(
      [sameSupplierFirst.id, sameSupplierSecond.id].sort(),
    );
    for (const inspection of inspections) {
      const lineOrder = fixturePurchaseOrders.find(
        (fixturePurchaseOrder) =>
          fixturePurchaseOrder.purchaseOrderItemId ===
          purchaseOrderIdByReceiptItemId.get(
            inspection.inventoryReceiptItemId ?? '',
          ),
      );
      expect(lineOrder?.id).toBe(inspection.purchaseOrderId);
    }
  });

  it('returns one line by its own receipt line and posts the rest per purchase order', async () => {
    const inspections = await db
      .select()
      .from(qualityInspections)
      .where(eq(qualityInspections.originId, mergedReceiptId));
    const passedInspection = inspections.find(
      (inspection) => inspection.purchaseOrderId === sameSupplierFirst.id,
    )!;
    const returnedInspection = inspections.find(
      (inspection) => inspection.purchaseOrderId === sameSupplierSecond.id,
    )!;

    await asAdmin('post', `/api/iqc/${passedInspection.id}/confirm`)
      .send({ result: 'PASS' })
      .expect(204);
    await asAdmin('post', `/api/iqc/${returnedInspection.id}/confirm`)
      .send({ result: 'FAIL', disposition: 'RETURN' })
      .expect(204);

    const [supplierReturn] = await db
      .select()
      .from(supplierReturns)
      .where(eq(supplierReturns.qualityInspectionId, returnedInspection.id));
    expect(supplierReturn.inventoryReceiptItemId).toBe(
      returnedInspection.inventoryReceiptItemId,
    );
    expect(supplierReturn.purchaseOrderId).toBe(sameSupplierSecond.id);

    await asAdmin('post', `/api/supplier-returns/${supplierReturn.id}/post`)
      .send({})
      .expect(204);
    await asAdmin(
      'post',
      `/api/inventory-receipts/${mergedReceiptId}/post`,
    ).expect(204);

    const receipt = await getReceipt(mergedReceiptId);
    const returnedLine = receipt.items.find(
      (receiptItem) =>
        receiptItem.id === returnedInspection.inventoryReceiptItemId,
    )!;
    const passedLine = receipt.items.find(
      (receiptItem) =>
        receiptItem.id === passedInspection.inventoryReceiptItemId,
    )!;
    expect(receipt.status).toBe(InventoryDocumentStatus.POSTED);
    expect(returnedLine.returnedQuantity).toBe(lineQuantity);
    expect(returnedLine.actualQuantity).toBe(0);
    expect(passedLine.returnedQuantity).toBe(0);
    expect(passedLine.actualQuantity).toBe(lineQuantity);

    const receivedByPurchaseOrderItemId =
      await getReceivedQuantityByPurchaseOrderItemId(db, {
        purchaseOrderItemIds: [
          sameSupplierFirst.purchaseOrderItemId,
          sameSupplierSecond.purchaseOrderItemId,
        ],
        statuses: [InventoryDocumentStatus.POSTED],
      });
    expect(
      receivedByPurchaseOrderItemId.get(sameSupplierFirst.purchaseOrderItemId),
    ).toBe(lineQuantity);
    expect(
      receivedByPurchaseOrderItemId.get(sameSupplierSecond.purchaseOrderItemId),
    ).toBe(0);

    // Chỉ PO nhận đủ hàng mới có yêu cầu thanh toán; PO bị trả hết thì chưa.
    const paymentRequestsOfReceipt = await db
      .select({ purchaseOrderId: paymentRequests.purchaseOrderId })
      .from(paymentRequests)
      .where(
        inArray(paymentRequests.purchaseOrderId, [
          sameSupplierFirst.id,
          sameSupplierSecond.id,
        ]),
      );
    expect(
      paymentRequestsOfReceipt.map(
        (paymentRequest) => paymentRequest.purchaseOrderId,
      ),
    ).toEqual([sameSupplierFirst.id]);
  });

  it('opens a payment request for every purchase order completed by one receipt', async () => {
    const receipt = await createReceipt([completedFirst, completedSecond]);

    await asAdmin(
      'post',
      `/api/inventory-receipts/${receipt.id}/confirm`,
    ).expect(204);
    await asAdmin('post', `/api/inventory-receipts/${receipt.id}/post`).expect(
      204,
    );

    const completedPaymentRequests = await db
      .select({ purchaseOrderId: paymentRequests.purchaseOrderId })
      .from(paymentRequests)
      .where(
        inArray(paymentRequests.purchaseOrderId, [
          completedFirst.id,
          completedSecond.id,
        ]),
      );
    expect(
      completedPaymentRequests
        .map((paymentRequest) => paymentRequest.purchaseOrderId)
        .sort(),
    ).toEqual([completedFirst.id, completedSecond.id].sort());
  });

  it('links a manual IQC to the only receipt line of its item', async () => {
    const receipt = await createReceipt([manualIqcOrder]);

    await asAdmin('post', '/api/iqc')
      .send({
        inventoryReceiptId: receipt.id,
        supplierId,
        itemId,
        quantity: 4,
        inspectionDate: '2026-11-30',
      })
      .expect(204);

    const [manualInspection] = await db
      .select({
        inventoryReceiptItemId: qualityInspections.inventoryReceiptItemId,
      })
      .from(qualityInspections)
      .where(eq(qualityInspections.originId, receipt.id));
    expect(manualInspection.inventoryReceiptItemId).toBe(receipt.items[0].id);
  });

  it('cancelling one purchase order only drops its lines from a shared draft receipt', async () => {
    const receipt = await createReceipt([cancelFirst, cancelSecond]);

    await asAdmin('post', `/api/purchase-orders/${cancelFirst.id}/cancel`)
      .send({ reason: 'E2E huỷ PO thứ nhất' })
      .expect(204);
    const receiptAfterFirstCancel = await getReceipt(receipt.id);
    expect(receiptAfterFirstCancel.status).toBe(InventoryDocumentStatus.DRAFT);
    expect(receiptAfterFirstCancel.items).toHaveLength(1);
    expect(
      receiptAfterFirstCancel.purchaseOrders.map(
        (purchaseOrder) => purchaseOrder.id,
      ),
    ).toEqual([cancelSecond.id]);

    await asAdmin('post', `/api/purchase-orders/${cancelSecond.id}/cancel`)
      .send({ reason: 'E2E huỷ PO thứ hai' })
      .expect(204);
    const [cancelledReceipt] = await db
      .select({ status: inventoryReceipts.status })
      .from(inventoryReceipts)
      .where(
        and(
          eq(inventoryReceipts.id, receipt.id),
          eq(inventoryReceipts.status, InventoryDocumentStatus.CANCELLED),
        ),
      );
    expect(cancelledReceipt).toBeDefined();
  });
});
