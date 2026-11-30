import {
  HttpStatus,
  INestApplication,
  UnprocessableEntityException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { GlobalExceptionFilter } from './../src/filters/global-exception.filter';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

type Page<TRecord> = { data: TRecord[] };

describe('Payment requests access control (e2e)', () => {
  let app: INestApplication<App>;
  let token: string;
  let departmentId: string;
  let readerToken: string;
  let updaterToken: string;
  let approverToken: string;
  const codeSuffix = Date.now().toString(36).toUpperCase();
  let counter = 0;

  const api = (
    method: 'get' | 'post' | 'patch',
    path: string,
    bearer = token,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${bearer}`);

  const nextCode = (prefix: string) => `${prefix}${codeSuffix}${++counter}`;

  const createUserToken = async (permission: string) => {
    const code = nextCode('PRR');
    await api('post', '/api/roles')
      .send({ code, name: code, permissions: [permission] })
      .expect(204);
    const [role] = (await api('get', `/api/roles?q=${code}`).expect(200))
      .body as { id: string }[];
    const positions = (
      await api('get', `/api/positions?departmentId=${departmentId}&limit=1`)
    ).body as Page<{ id: string }>;
    const username = code.toLowerCase();
    await api('post', '/api/users')
      .send({
        fullName: `Người dùng ${code}`,
        gender: 'OTHER',
        departmentId,
        positionId: positions.data[0].id,
        hireDate: '2026-01-01',
        credential: {
          username,
          email: `${username}@example.com`,
          password: '123456',
          roleId: role.id,
        },
      })
      .expect(204);
    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: username, password: '123456' })
      .expect(200);
    return (login.body as { accessToken: string }).accessToken;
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
    token = (login.body as { accessToken: string }).accessToken;
    const profile = (await api('get', '/api/users/me').expect(200)).body as {
      departmentId: string;
    };
    departmentId = profile.departmentId;

    readerToken = await createUserToken('purchasing:read');
    updaterToken = await createUserToken('purchasing:update');
    approverToken = await createUserToken('purchasing:approve');
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  describe('access control', () => {
    const someId = randomUUID();
    const routes = [
      ['get', '', undefined, 'purchasing:read'],
      ['get', '/export', undefined, 'purchasing:read'],
      ['get', '/overdue', undefined, 'purchasing:read'],
      ['get', '/value-summary', undefined, 'purchasing:read'],
      ['get', `/${someId}`, undefined, 'purchasing:read'],
      ['get', `/${someId}/logs`, undefined, 'purchasing:read'],
      ['post', `/${someId}/mark-paid`, undefined, 'purchasing:approve'],
      ['post', `/${someId}/reject`, { reason: 'x' }, 'purchasing:approve'],
      ['post', `/${someId}/cancel`, { reason: 'x' }, 'purchasing:approve'],
      ['post', `/${someId}/recreate`, undefined, 'purchasing:approve'],
      ['post', `/${someId}/send`, undefined, 'purchasing:update'],
      [
        'patch',
        `/${someId}/invoice`,
        { supplierInvoiceNo: 'x' },
        'purchasing:update',
      ],
      ['patch', `/${someId}/note`, { note: 'x' }, 'purchasing:update'],
      ['patch', `/${someId}/urgency`, { isUrgent: true }, 'purchasing:update'],
      ['patch', `/${someId}/extra-cost`, { extraCost: 1 }, 'purchasing:update'],
      ['patch', `/${someId}/files`, { fileIds: [] }, 'purchasing:update'],
    ] as const;
    const tokenOf = (permission: string) =>
      ({
        'purchasing:read': readerToken,
        'purchasing:update': updaterToken,
        'purchasing:approve': approverToken,
      })[permission]!;

    it.each(routes)(
      'answers %s /payment-requests%s without a token with 401',
      async (method, path, body) => {
        await request(app.getHttpServer())
          [method](`/api/payment-requests${path}`)
          .send(body)
          .expect(401);
      },
    );

    it('answers a malformed token with 401', async () => {
      await api('get', '/api/payment-requests', 'not.a.jwt').expect(401);
    });

    it.each(routes)(
      '%s /payment-requests%s needs only its own permission',
      async (method, path, body, permission) => {
        const allowedToken = tokenOf(permission);
        const otherTokens = [readerToken, updaterToken, approverToken].filter(
          (candidate) => candidate !== allowedToken,
        );

        for (const otherToken of otherTokens) {
          await api(method, `/api/payment-requests${path}`, otherToken)
            .send(body)
            .expect(403);
        }
        // Có quyền thì qua guard: id ngẫu nhiên nên route trả 404 chứ không còn 401/403.
        const response = await api(
          method,
          `/api/payment-requests${path}`,
          allowedToken,
        ).send(body);
        expect([401, 403]).not.toContain(response.status);
      },
    );

    it('lets a reader open a real request and its logs', async () => {
      const listed = await api(
        'get',
        '/api/payment-requests?limit=1',
        readerToken,
      ).expect(200);
      const [paymentRequest] = (listed.body as { data: { id: string }[] }).data;

      await api(
        'get',
        `/api/payment-requests/${paymentRequest.id}`,
        readerToken,
      ).expect(200);
      await api(
        'get',
        `/api/payment-requests/${paymentRequest.id}/logs`,
        readerToken,
      ).expect(200);
    });
  });
});
