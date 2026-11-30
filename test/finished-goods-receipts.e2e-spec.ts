import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types';
import { DRIZZLE } from '../src/database/database.module';
import type { Database } from '../src/database/database.type';
import {
  credentials,
  InventoryReceiptType,
  ItemType,
  items,
  positions,
  ReceiptStockKind,
  roles,
  users,
} from '../src/database/schemas';
import { AppModule } from './../src/app.module';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

type ReceiptSummary = { id: string; stockKind: ReceiptStockKind };
type ReceiptPage = {
  data: ReceiptSummary[];
  pagination: { totalRecords: number };
};
type ReceiptStatusStat = { receiptCount: number };

const testPassword = 'Aa123456!';

describe('Finished-goods receipts split from material receipts (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let adminToken: string;
  let materialReceiptId: string;
  let finishedGoodsReceiptId: string;
  const fixtureSuffix = Date.now();
  const fixtureRoleCodes = [
    `FGR-ONLY-${fixtureSuffix}`,
    `MAT-ONLY-${fixtureSuffix}`,
  ];

  const asToken = (
    token: string,
    method: 'get' | 'post' | 'delete',
    path: string,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);

  const asAdmin = (method: 'get' | 'post' | 'delete', path: string) =>
    asToken(adminToken, method, path);

  const loginAs = async (username: string) => {
    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: username, password: testPassword })
      .expect(200);
    return (login.body as { accessToken: string }).accessToken;
  };

  const createUserWithPermissions = async (
    roleCode: string,
    permissions: string[],
  ) => {
    await asAdmin('post', '/api/roles')
      .send({ code: roleCode, name: roleCode, permissions })
      .expect(204);
    const [role] = await db
      .select()
      .from(roles)
      .where(eq(roles.code, roleCode));
    const [position] = await db.select().from(positions).limit(1);
    const username = roleCode.toLowerCase();

    await asAdmin('post', '/api/users')
      .send({
        fullName: roleCode,
        gender: 'MALE',
        departmentId: position.departmentId,
        positionId: position.id,
        hireDate: '2026-01-01',
        credential: {
          username,
          email: `${username}@example.test`,
          password: testPassword,
          roleId: role.id,
        },
      })
      .expect(204);

    return loginAs(username);
  };

  const createReceipt = async (itemId: string) => {
    const response = await asAdmin('post', '/api/inventory-receipts')
      .send({
        receiptType: InventoryReceiptType.OTHER,
        receiptDate: '2026-11-30',
        reason: 'Kiểm thử tách phiếu nhập thành phẩm',
        items: [{ itemId, quantity: 1 }],
      })
      .expect(201);
    return response.body as ReceiptSummary;
  };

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

    adminToken = await (async () => {
      const login = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ identifier: 'admin', password: '123456' })
        .expect(200);
      return (login.body as { accessToken: string }).accessToken;
    })();

    const [directItem] = await db
      .select()
      .from(items)
      .where(eq(items.type, ItemType.DIRECT))
      .limit(1);
    const [finishedGoodsItem] = await db
      .select()
      .from(items)
      .where(eq(items.type, ItemType.FG))
      .limit(1);

    const materialReceipt = await createReceipt(directItem.id);
    const finishedGoodsReceipt = await createReceipt(finishedGoodsItem.id);
    materialReceiptId = materialReceipt.id;
    finishedGoodsReceiptId = finishedGoodsReceipt.id;
    expect(materialReceipt.stockKind).toBe(ReceiptStockKind.MATERIAL);
    expect(finishedGoodsReceipt.stockKind).toBe(
      ReceiptStockKind.FINISHED_GOODS,
    );
  });

  afterAll(async () => {
    await asAdmin(
      'delete',
      `/api/inventory-receipts/${materialReceiptId}`,
    ).expect(204);
    await asAdmin(
      'delete',
      `/api/finished-goods-receipts/${finishedGoodsReceiptId}`,
    ).expect(204);

    const fixtureUsernames = fixtureRoleCodes.map((roleCode) =>
      roleCode.toLowerCase(),
    );
    const fixtureCredentials = await db
      .select({ userId: credentials.userId })
      .from(credentials)
      .where(inArray(credentials.username, fixtureUsernames));
    await db
      .delete(credentials)
      .where(inArray(credentials.username, fixtureUsernames));
    await db.delete(users).where(
      inArray(
        users.id,
        fixtureCredentials.map((credential) => credential.userId),
      ),
    );
    await db.delete(roles).where(inArray(roles.code, fixtureRoleCodes));
    await app.close();
  });

  it('lists each stock kind only on its own endpoint', async () => {
    const materialPage = (
      await asAdmin('get', '/api/inventory-receipts?limit=100').expect(200)
    ).body as ReceiptPage;
    const finishedGoodsPage = (
      await asAdmin('get', '/api/finished-goods-receipts?limit=100').expect(200)
    ).body as ReceiptPage;

    expect(materialPage.data.map((receipt) => receipt.id)).toContain(
      materialReceiptId,
    );
    expect(materialPage.data.map((receipt) => receipt.id)).not.toContain(
      finishedGoodsReceiptId,
    );
    expect(
      materialPage.data.every(
        (receipt) => receipt.stockKind === ReceiptStockKind.MATERIAL,
      ),
    ).toBe(true);
    expect(finishedGoodsPage.data.map((receipt) => receipt.id)).toContain(
      finishedGoodsReceiptId,
    );
    expect(
      finishedGoodsPage.data.every(
        (receipt) => receipt.stockKind === ReceiptStockKind.FINISHED_GOODS,
      ),
    ).toBe(true);
  });

  it('counts status stats per stock kind', async () => {
    const countStats = async (path: string) => {
      const stats = (await asAdmin('get', path).expect(200))
        .body as ReceiptStatusStat[];
      return stats.reduce((sum, stat) => sum + stat.receiptCount, 0);
    };
    const totalRecords = async (path: string) =>
      ((await asAdmin('get', path).expect(200)).body as ReceiptPage).pagination
        .totalRecords;

    expect(await countStats('/api/inventory-receipts/status-stats')).toBe(
      await totalRecords('/api/inventory-receipts?limit=1'),
    );
    expect(await countStats('/api/finished-goods-receipts/status-stats')).toBe(
      await totalRecords('/api/finished-goods-receipts?limit=1'),
    );
  });

  it('hides a receipt of the other kind on every receipt-id route', async () => {
    await asAdmin('get', `/api/inventory-receipts/${finishedGoodsReceiptId}`)
      .expect(404)
      .expect((response) =>
        expect((response.body as { errorCode: string }).errorCode).toBe(
          'inventory_document.error.not_found',
        ),
      );
    await asAdmin(
      'post',
      `/api/inventory-receipts/${finishedGoodsReceiptId}/confirm`,
    ).expect(404);
    await asAdmin(
      'delete',
      `/api/inventory-receipts/${finishedGoodsReceiptId}`,
    ).expect(404);
    await asAdmin(
      'get',
      `/api/finished-goods-receipts/${materialReceiptId}`,
    ).expect(404);
    await asAdmin(
      'post',
      `/api/finished-goods-receipts/${materialReceiptId}/cancel`,
    ).expect(404);
    await asAdmin(
      'get',
      `/api/finished-goods-receipts/${finishedGoodsReceiptId}`,
    ).expect(200);
  });

  it('gates each endpoint with its own permission', async () => {
    const finishedGoodsOnlyToken = await createUserWithPermissions(
      fixtureRoleCodes[0],
      ['finished-goods-receipts:read'],
    );
    const materialOnlyToken = await createUserWithPermissions(
      fixtureRoleCodes[1],
      ['inventory:read'],
    );

    await asToken(
      finishedGoodsOnlyToken,
      'get',
      '/api/finished-goods-receipts',
    ).expect(200);
    await asToken(
      finishedGoodsOnlyToken,
      'get',
      `/api/finished-goods-receipts/${finishedGoodsReceiptId}`,
    ).expect(200);
    await asToken(
      finishedGoodsOnlyToken,
      'get',
      '/api/inventory-receipts',
    ).expect(403);
    await asToken(
      finishedGoodsOnlyToken,
      'delete',
      `/api/finished-goods-receipts/${finishedGoodsReceiptId}`,
    ).expect(403);

    await asToken(materialOnlyToken, 'get', '/api/inventory-receipts').expect(
      200,
    );
    await asToken(
      materialOnlyToken,
      'get',
      '/api/finished-goods-receipts',
    ).expect(403);
  });

  it('reports separate pending counts for each stock kind', async () => {
    const pending = (
      await asAdmin('get', '/api/reports/pending-approvals').expect(200)
    ).body as {
      inventoryReceiptsToPost: number;
      finishedGoodsReceiptsToPost: number;
    };

    expect(typeof pending.inventoryReceiptsToPost).toBe('number');
    expect(typeof pending.finishedGoodsReceiptsToPost).toBe('number');
  });

  it('excludes one issue type from the issue list', async () => {
    const issuePage = (
      await asAdmin(
        'get',
        '/api/inventory-issues?excludeIssueType=SALES&limit=100',
      ).expect(200)
    ).body as { data: { issueType: string }[] };

    expect(issuePage.data.some((issue) => issue.issueType === 'SALES')).toBe(
      false,
    );
  });
});
