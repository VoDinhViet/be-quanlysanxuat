import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { addDays } from 'date-fns';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types';
import { vnToday } from '../src/common/utils/time';
import { DRIZZLE } from '../src/database/database.module';
import type { Database } from '../src/database/database.type';
import {
  inventoryReceiptItems,
  inventoryReceipts,
  InventoryReceiptType,
  ItemType,
  items,
} from '../src/database/schemas';
import { AppModule } from './../src/app.module';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

const receiptDateOutOfRange =
  'inventory_receipt.error.receipt_date_out_of_range';

const dayFromToday = (offsetDays: number): string =>
  addDays(vnToday(), offsetDays).toISOString().slice(0, 10);

describe('Receipt date allowed range (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let adminToken: string;
  let itemId: string;
  const createdReceiptIds: string[] = [];

  const asAdmin = (method: 'post' | 'patch', path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${adminToken}`);

  const receiptItems = () => [{ itemId, quantity: 1 }];

  const otherReceiptPayload = (receiptDate: string) => ({
    receiptType: InventoryReceiptType.OTHER,
    receiptDate,
    reason: 'E2E receipt date range',
    items: receiptItems(),
  });

  const createReceipt = (receiptDate: string) =>
    asAdmin('post', '/api/inventory-receipts').send(
      otherReceiptPayload(receiptDate),
    );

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

    const [directItem] = await db
      .select()
      .from(items)
      .where(eq(items.type, ItemType.DIRECT))
      .limit(1);
    const [testItem] = await db
      .insert(items)
      .values({
        code: `E2E-DATE-ITEM-${Date.now()}`,
        name: 'E2E receipt date item',
        type: ItemType.DIRECT,
        unitId: directItem.unitId,
      })
      .returning({ id: items.id });
    itemId = testItem.id;
  });

  afterAll(async () => {
    if (createdReceiptIds.length > 0) {
      await db
        .delete(inventoryReceiptItems)
        .where(inArray(inventoryReceiptItems.receiptId, createdReceiptIds));
      await db
        .delete(inventoryReceipts)
        .where(inArray(inventoryReceipts.id, createdReceiptIds));
    }
    await db.delete(items).where(eq(items.id, itemId));
    await app.close();
  });

  it.each([-7, 0])(
    'accepts a receipt dated %i days from today',
    async (offsetDays) => {
      const response = await createReceipt(dayFromToday(offsetDays)).expect(
        201,
      );
      createdReceiptIds.push((response.body as { id: string }).id);
    },
  );

  it.each([-8, 1])(
    'rejects a receipt dated %i days from today',
    async (offsetDays) => {
      const response = await createReceipt(dayFromToday(offsetDays)).expect(
        422,
      );
      expect((response.body as { errorCode: string }).errorCode).toBe(
        receiptDateOutOfRange,
      );
    },
  );

  it('checks the date on update only when the date changes', async () => {
    const created = await createReceipt(dayFromToday(-3)).expect(201);
    const receiptId = (created.body as { id: string }).id;
    createdReceiptIds.push(receiptId);

    await asAdmin('patch', `/api/inventory-receipts/${receiptId}`)
      .send({ receiptDate: dayFromToday(-8), items: receiptItems() })
      .expect(422)
      .expect((response) =>
        expect((response.body as { errorCode: string }).errorCode).toBe(
          receiptDateOutOfRange,
        ),
      );

    // Phiếu nháp cũ (ngày đã quá hạn) vẫn lưu được thay đổi khác khi giữ nguyên ngày.
    await db
      .update(inventoryReceipts)
      .set({ receiptDate: addDays(vnToday(), -20) })
      .where(eq(inventoryReceipts.id, receiptId));
    await asAdmin('patch', `/api/inventory-receipts/${receiptId}`)
      .send({
        receiptDate: dayFromToday(-20),
        note: 'đổi ghi chú, giữ ngày cũ',
        items: receiptItems(),
      })
      .expect(200);

    await asAdmin('patch', `/api/inventory-receipts/${receiptId}`)
      .send({ receiptDate: dayFromToday(-2), items: receiptItems() })
      .expect(200);
  });
});
