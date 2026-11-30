import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { and, eq, inArray, ne } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types';
import { createProductionReceiptForJob } from '../src/api/inventory-receipts/inventory-receipts.write';
import { vnToday } from '../src/common/utils/time';
import { DRIZZLE } from '../src/database/database.module';
import type { Database } from '../src/database/database.type';
import {
  InventoryDocumentStatus,
  inventoryReceiptItems,
  inventoryReceipts,
  InventoryReceiptType,
  items,
  ncrLogs,
  NcrOriginType,
  ncrs,
  productionJobLogs,
  productionJobs,
  ProductionJobStatus,
  ReceiptStockKind,
  users,
} from '../src/database/schemas';
import {
  getNcrTransferredQtyByJobId,
  getReceiptShortageQtyByJobId,
} from '../src/api/ncrs/ncrs.query';
import { AppModule } from './../src/app.module';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

describe('Finished-goods receipt posted with the counted quantity (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let adminToken: string;
  let productionJobId: string;
  let productionJobQuantity: number;
  let productionJobStatusBefore: ProductionJobStatus;
  let productionJobLogIdsBefore: string[];
  let creatorId: string;
  let productionReceiptId: string;
  let productionReceiptItemId: string;

  const postWithCountedLine = (actualQuantity: number, note?: string) =>
    request(app.getHttpServer())
      .post(`/api/finished-goods-receipts/${productionReceiptId}/post`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        lines: [
          { receiptItemId: productionReceiptItemId, actualQuantity, note },
        ],
      });

  const expectErrorCode = (errorCode: string) => (response: request.Response) =>
    expect((response.body as { errorCode: string }).errorCode).toBe(errorCode);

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

    // Job đang chạy, còn Job anh em chưa xong: đóng Job này không kéo theo việc đóng LSX.
    const runningJobs = await db
      .select()
      .from(productionJobs)
      .where(eq(productionJobs.status, ProductionJobStatus.IN_PROGRESS));
    let productionJob: (typeof runningJobs)[number] | undefined;
    for (const runningJob of runningJobs) {
      const unfinishedSiblingJobs = await db
        .select({ id: productionJobs.id })
        .from(productionJobs)
        .where(
          and(
            eq(productionJobs.productionOrderId, runningJob.productionOrderId),
            ne(productionJobs.id, runningJob.id),
            ne(productionJobs.status, ProductionJobStatus.COMPLETED),
          ),
        );
      if (runningJob.quantity >= 5 && unfinishedSiblingJobs.length > 0) {
        productionJob = runningJob;
        break;
      }
    }
    if (!productionJob) {
      throw new Error(
        'Cần một Job IN_PROGRESS có SL >= 5 và Job anh em chưa xong',
      );
    }
    productionJobStatusBefore = productionJob.status;
    productionJobQuantity = productionJob.quantity;
    productionJobLogIdsBefore = (
      await db
        .select({ id: productionJobLogs.id })
        .from(productionJobLogs)
        .where(eq(productionJobLogs.productionJobId, productionJob.id))
    ).map((productionJobLog) => productionJobLog.id);
    const [finishedGoodsItem] = await db
      .select()
      .from(items)
      .where(eq(items.id, productionJob.itemId));
    const [creator] = await db.select().from(users).limit(1);
    creatorId = creator.id;
    productionJobId = productionJob.id;

    const [productionReceipt] = await db
      .insert(inventoryReceipts)
      .values({
        code: `E2E-PRD-${Date.now()}`,
        receiptType: InventoryReceiptType.PRODUCTION,
        stockKind: ReceiptStockKind.FINISHED_GOODS,
        receiptDate: vnToday(),
        productionJobId,
        productionOrderId: productionJob.productionOrderId,
        status: InventoryDocumentStatus.PENDING_RECEIPT,
        createdBy: creator.id,
        confirmedBy: creator.id,
        confirmedAt: new Date(),
      })
      .returning({ id: inventoryReceipts.id });
    productionReceiptId = productionReceipt.id;

    const [productionReceiptItem] = await db
      .insert(inventoryReceiptItems)
      .values({
        receiptId: productionReceiptId,
        itemId: finishedGoodsItem.id,
        quantity: productionJobQuantity,
        unitId: finishedGoodsItem.unitId,
      })
      .returning({ id: inventoryReceiptItems.id });
    productionReceiptItemId = productionReceiptItem.id;
  });

  afterAll(async () => {
    const shortageNcrs = await db
      .select({ id: ncrs.id })
      .from(ncrs)
      .where(eq(ncrs.inventoryReceiptId, productionReceiptId));
    const shortageNcrIds = shortageNcrs.map((shortageNcr) => shortageNcr.id);
    if (shortageNcrIds.length > 0) {
      await db.delete(ncrLogs).where(inArray(ncrLogs.ncrId, shortageNcrIds));
      await db.delete(ncrs).where(inArray(ncrs.id, shortageNcrIds));
    }
    await db
      .delete(inventoryReceiptItems)
      .where(eq(inventoryReceiptItems.receiptId, productionReceiptId));
    const addedLogs = await db
      .select({ id: productionJobLogs.id })
      .from(productionJobLogs)
      .where(eq(productionJobLogs.productionJobId, productionJobId));
    const addedLogIds = addedLogs
      .map((addedLog) => addedLog.id)
      .filter((logId) => !productionJobLogIdsBefore.includes(logId));
    if (addedLogIds.length > 0) {
      await db
        .delete(productionJobLogs)
        .where(inArray(productionJobLogs.id, addedLogIds));
    }
    await db
      .update(productionJobs)
      .set({
        status: productionJobStatusBefore,
        completedBy: null,
        completedAt: null,
      })
      .where(eq(productionJobs.id, productionJobId));
    await db
      .delete(inventoryReceipts)
      .where(eq(inventoryReceipts.id, productionReceiptId));
    await app.close();
  });

  it('rejects a counted quantity above the receipt quantity', async () => {
    await postWithCountedLine(productionJobQuantity + 1)
      .expect(400)
      .expect(
        expectErrorCode('inventory_receipt.error.actual_quantity_exceeds'),
      );
  });

  it('rejects the same receipt line counted twice', async () => {
    await request(app.getHttpServer())
      .post(`/api/finished-goods-receipts/${productionReceiptId}/post`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        lines: [
          {
            receiptItemId: productionReceiptItemId,
            actualQuantity: productionJobQuantity - 1,
            note: 'Lần 1',
          },
          {
            receiptItemId: productionReceiptItemId,
            actualQuantity: productionJobQuantity - 2,
            note: 'Lần 2',
          },
        ],
      })
      .expect(404);
  });

  it('requires a note when the counted quantity is short', async () => {
    await postWithCountedLine(productionJobQuantity - 3)
      .expect(400)
      .expect(
        expectErrorCode('inventory_receipt.error.shortage_note_required'),
      );
    await postWithCountedLine(productionJobQuantity - 3, '   ')
      .expect(400)
      .expect(
        expectErrorCode('inventory_receipt.error.shortage_note_required'),
      );

    const [receipt] = await db
      .select()
      .from(inventoryReceipts)
      .where(eq(inventoryReceipts.id, productionReceiptId));
    expect(receipt.status).toBe(InventoryDocumentStatus.PENDING_RECEIPT);
  });

  it('posts the counted quantity, opens an NCR and still closes the Job', async () => {
    const shortageNote = 'Đếm thiếu 3 cái so với phiếu OQC';
    await db
      .update(productionJobs)
      .set({ status: ProductionJobStatus.WAITING_DELIVERY })
      .where(eq(productionJobs.id, productionJobId));
    const transferredBefore = await getNcrTransferredQtyByJobId(
      db,
      productionJobId,
    );

    await postWithCountedLine(productionJobQuantity - 3, shortageNote).expect(
      204,
    );

    const [receipt] = await db
      .select()
      .from(inventoryReceipts)
      .where(eq(inventoryReceipts.id, productionReceiptId));
    const [receiptItem] = await db
      .select()
      .from(inventoryReceiptItems)
      .where(eq(inventoryReceiptItems.id, productionReceiptItemId));
    const shortageNcrs = await db
      .select()
      .from(ncrs)
      .where(
        and(
          eq(ncrs.inventoryReceiptId, productionReceiptId),
          eq(ncrs.originType, NcrOriginType.RECEIPT),
        ),
      );
    const [productionJob] = await db
      .select()
      .from(productionJobs)
      .where(eq(productionJobs.id, productionJobId));

    expect(receipt.status).toBe(InventoryDocumentStatus.POSTED);
    expect(receiptItem.quantity).toBe(productionJobQuantity - 3);
    expect(receiptItem.note).toBe(shortageNote);
    expect(shortageNcrs).toHaveLength(1);
    expect(shortageNcrs[0].ngQty).toBe(3);
    expect(shortageNcrs[0].productionJobId).toBe(productionJobId);
    expect(shortageNcrs[0].defectDescription).toBe(shortageNote);
    // Số thiếu do NCR lo nên Job gốc đóng, không kẹt ở `WAITING_DELIVERY`.
    expect(productionJob.status).toBe(ProductionJobStatus.COMPLETED);
    expect(await getNcrTransferredQtyByJobId(db, productionJobId)).toBe(
      transferredBefore + 3,
    );
    expect(await getReceiptShortageQtyByJobId(db, productionJobId)).toBe(3);
  });

  it('does not issue a new receipt for the shortage on the next OQC', async () => {
    const countReceipts = async () =>
      (
        await db
          .select({ id: inventoryReceipts.id })
          .from(inventoryReceipts)
          .where(eq(inventoryReceipts.productionJobId, productionJobId))
      ).length;
    const receiptCountBefore = await countReceipts();

    await db.transaction((tx) =>
      createProductionReceiptForJob(
        tx,
        productionJobId,
        creatorId,
        productionJobQuantity,
      ),
    );

    expect(await countReceipts()).toBe(receiptCountBefore);
  });

  it('keeps the receipt immutable after posting', async () => {
    await postWithCountedLine(productionJobQuantity, 'Đăng lần hai').expect(
      409,
    );
  });
});
