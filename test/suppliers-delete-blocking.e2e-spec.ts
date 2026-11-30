import {
  HttpStatus,
  INestApplication,
  UnprocessableEntityException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { ErrorCode } from './../src/constants/error-code.constant';
import { GlobalExceptionFilter } from './../src/filters/global-exception.filter';
import { AppModule } from './../src/app.module';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

type Method = 'get' | 'post' | 'patch' | 'delete';

interface ErrorBody {
  errorCode: string;
}

describe('Delete supplier blocked only by live documents (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;
  let departmentId: string;
  let unitId: string;
  const codeSuffix = Date.now().toString(36).toUpperCase();
  let counter = 0;

  const authorized = (method: Method, path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${accessToken}`);

  const createSupplier = async () => {
    const response = await authorized('post', '/api/suppliers')
      .send({
        code: `E2E-DEL-${codeSuffix}-${++counter}`,
        name: `Nhà cung cấp xoá thử ${codeSuffix}`,
        type: 'COMPANY',
        address: 'Địa chỉ thử',
      })
      .expect(201);
    return (response.body as { id: string }).id;
  };

  const expectDeleteBlocked = async (supplierId: string) => {
    const response = await authorized(
      'delete',
      `/api/suppliers/${supplierId}`,
    ).expect(409);

    expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E247);
    // Bị chặn thì nhà cung cấp vẫn còn nguyên, đọc và liệt kê được.
    await authorized('get', `/api/suppliers/${supplierId}`).expect(200);
    const listed = await authorized(
      'get',
      `/api/suppliers?q=${codeSuffix}`,
    ).expect(200);
    expect(
      (listed.body as { data: { id: string }[] }).data.map(
        (supplier) => supplier.id,
      ),
    ).toContain(supplierId);
  };

  const createDirectItem = async () => {
    const itemCode = `E2E-DEL-ITEM-${codeSuffix}`;
    await authorized('post', '/api/items')
      .send({
        name: 'Vật tư thử xoá nhà cung cấp',
        code: itemCode,
        unitId,
        type: 'DIRECT',
      })
      .expect(204);
    const items = await authorized('get', `/api/items?q=${itemCode}`).expect(
      200,
    );
    return {
      itemCode,
      itemId: (items.body as { data: { id: string }[] }).data[0].id,
    };
  };

  // Đề xuất mua hàng đã duyệt chứa một vật tư riêng của file này. Báo giá tìm theo mã đề xuất vì
  // `GET /purchase-quotations?supplierId=` đang trả 500.
  const createApprovedPurchaseRequestLine = async (
    itemId: string,
    itemCode: string,
  ) => {
    await authorized('post', '/api/purchase-requests')
      .send({
        neededDate: '2026-12-31',
        departmentId,
        note: `Đề xuất thử xoá nhà cung cấp ${codeSuffix}`,
        items: [{ itemId, quantity: 5 }],
      })
      .expect(204);
    const purchaseRequests = await authorized(
      'get',
      `/api/purchase-requests?q=${itemCode}`,
    ).expect(200);
    const [purchaseRequest] = (
      purchaseRequests.body as { data: { id: string }[] }
    ).data;
    await authorized(
      'post',
      `/api/purchase-requests/${purchaseRequest.id}/send`,
    ).expect(204);
    await authorized(
      'post',
      `/api/purchase-requests/${purchaseRequest.id}/approve`,
    ).expect(204);
    const detail = await authorized(
      'get',
      `/api/purchase-requests/${purchaseRequest.id}`,
    ).expect(200);
    const { code, items: requestItems } = detail.body as {
      code: string;
      items: { id: string }[];
    };
    return {
      purchaseRequestCode: code,
      purchaseRequestItemId: requestItems[0].id,
    };
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new GlobalExceptionFilter(app.get(ConfigService)));
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        exceptionFactory: (errors) => new UnprocessableEntityException(errors),
      }),
    );
    await app.init();

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: '123456' })
      .expect(200);
    accessToken = (login.body as { accessToken: string }).accessToken;

    const profile = await authorized('get', '/api/users/me').expect(200);
    departmentId = (profile.body as { departmentId: string }).departmentId;
    const units = await authorized('get', '/api/units').expect(200);
    unitId = (units.body as { id: string }[])[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('blocks the delete while a quotation still asks the supplier for a price, and allows it after the quotation is deleted', async () => {
    const supplierId = await createSupplier();
    const { itemId, itemCode } = await createDirectItem();
    const { purchaseRequestCode, purchaseRequestItemId } =
      await createApprovedPurchaseRequestLine(itemId, itemCode);
    await authorized('post', '/api/purchase-quotations')
      .send({
        items: [
          {
            itemId,
            allocations: [{ purchaseRequestItemId, quantity: 5 }],
            suppliers: [{ supplierId }],
          },
        ],
      })
      .expect(204);
    const quotations = await authorized(
      'get',
      `/api/purchase-quotations?q=${purchaseRequestCode}`,
    ).expect(200);
    const [quotation] = (quotations.body as { data: { id: string }[] }).data;
    expect(quotation).toBeDefined();

    await expectDeleteBlocked(supplierId);

    await authorized(
      'delete',
      `/api/purchase-quotations/${quotation.id}`,
    ).expect(204);
    await authorized('delete', `/api/suppliers/${supplierId}`).expect(204);
    await authorized('get', `/api/suppliers/${supplierId}`).expect(404);
  });

  it('blocks the delete while an outsourcing order uses the supplier', async () => {
    const supplierId = await createSupplier();
    const operations = await authorized(
      'get',
      '/api/operations?type=OUTSOURCE&status=ACTIVE&limit=1',
    ).expect(200);
    const [operation] = (operations.body as { data: { id: string }[] }).data;
    expect(operation).toBeDefined();
    await authorized('post', '/api/outsourcing-orders/standalone')
      .send({
        supplierId,
        operationId: operation.id,
        sendDate: '2026-12-01',
        items: [
          {
            itemCode: `E2E-DEL-PART-${codeSuffix}`,
            itemName: 'Chi tiết gửi gia công thử',
            unitId,
            quantity: 3,
          },
        ],
      })
      .expect(204);

    await expectDeleteBlocked(supplierId);
  });
});
