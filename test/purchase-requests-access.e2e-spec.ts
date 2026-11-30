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

type Method = 'get' | 'post' | 'patch' | 'delete';
type Permission =
  | 'purchase-requests:read'
  | 'purchase-requests:create'
  | 'purchase-requests:update'
  | 'purchase-requests:delete'
  | 'purchase-requests:approve';
type Route = { method: Method; path: string; permission: Permission };

describe('Purchase requests access control (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  const tokenByPermission = new Map<Permission, string>();
  const codeSuffix = Date.now().toString(36);
  let counter = 0;

  const unknownId = randomUUID();
  const unknownLineId = randomUUID();
  const base = `/api/purchase-requests`;
  // Id lạ: guard chạy trước service nên route có quyền trả 404/422 chứ không phải 403.
  const routes: Route[] = [
    { method: 'get', path: base, permission: 'purchase-requests:read' },
    {
      method: 'get',
      path: `${base}/stuck`,
      permission: 'purchase-requests:read',
    },
    {
      method: 'get',
      path: `${base}/${unknownId}`,
      permission: 'purchase-requests:read',
    },
    {
      method: 'get',
      path: `${base}/${unknownId}/export-pdf`,
      permission: 'purchase-requests:read',
    },
    {
      method: 'get',
      path: `${base}/${unknownId}/related-notes`,
      permission: 'purchase-requests:read',
    },
    { method: 'post', path: base, permission: 'purchase-requests:create' },
    {
      method: 'delete',
      path: `${base}/${unknownId}`,
      permission: 'purchase-requests:delete',
    },
    {
      method: 'post',
      path: `${base}/${unknownId}/send`,
      permission: 'purchase-requests:update',
    },
    {
      method: 'post',
      path: `${base}/${unknownId}/approve`,
      permission: 'purchase-requests:approve',
    },
    {
      method: 'post',
      path: `${base}/${unknownId}/reject`,
      permission: 'purchase-requests:approve',
    },
    {
      method: 'post',
      path: `${base}/${unknownId}/items`,
      permission: 'purchase-requests:update',
    },
    {
      method: 'patch',
      path: `${base}/${unknownId}/items/${unknownLineId}`,
      permission: 'purchase-requests:update',
    },
    {
      method: 'delete',
      path: `${base}/${unknownId}/items/${unknownLineId}`,
      permission: 'purchase-requests:update',
    },
    {
      method: 'patch',
      path: `${base}/${unknownId}/items/${unknownLineId}/purchasable`,
      permission: 'purchase-requests:update',
    },
    {
      method: 'patch',
      path: `${base}/${unknownId}/note`,
      permission: 'purchase-requests:update',
    },
    {
      method: 'patch',
      path: `${base}/${unknownId}/needed-date`,
      permission: 'purchase-requests:update',
    },
  ];
  const permissions: Permission[] = [
    'purchase-requests:read',
    'purchase-requests:create',
    'purchase-requests:update',
    'purchase-requests:delete',
    'purchase-requests:approve',
  ];

  const authorized = (token: string, method: Method, path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
  const admin = (method: Method, path: string) =>
    authorized(adminToken, method, path);
  const nextName = (prefix: string) => `${prefix}${codeSuffix}${++counter}`;

  // Role và user chỉ có đúng một quyền, tạo inline như `users.e2e-spec.ts`.
  const createTokenWithPermission = async (permission: Permission) => {
    const roleCode = nextName('PRA').toUpperCase();
    await admin('post', '/api/roles')
      .send({ code: roleCode, name: roleCode, permissions: [permission] })
      .expect(204);
    const roles = await admin('get', `/api/roles?q=${roleCode}`).expect(200);
    const [role] = roles.body as { id: string }[];
    const profile = await admin('get', '/api/users/me').expect(200);
    const { departmentId } = profile.body as { departmentId: string };
    const positions = await request(app.getHttpServer())
      .get(`/api/positions?departmentId=${departmentId}&limit=1`)
      .expect(200);
    const [position] = (positions.body as { data: { id: string }[] }).data;
    const username = roleCode.toLowerCase();
    await admin('post', '/api/users')
      .send({
        fullName: `Đề xuất ${username}`,
        gender: 'OTHER',
        departmentId,
        positionId: position.id,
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
    adminToken = (login.body as { accessToken: string }).accessToken;
    for (const permission of permissions) {
      tokenByPermission.set(
        permission,
        await createTokenWithPermission(permission),
      );
    }
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects every route without a token with 401', async () => {
    for (const { method, path } of routes) {
      await request(app.getHttpServer())[method](path).expect(401);
    }
  });

  it('rejects every route with a malformed token with 401', async () => {
    for (const { method, path } of routes) {
      await authorized('not.a.token', method, path).expect(401);
    }
  });

  it.each(permissions)(
    'lets a user with only %s through exactly the routes that need it',
    async (permission) => {
      const token = tokenByPermission.get(permission)!;

      for (const route of routes) {
        const response = await authorized(token, route.method, route.path).send(
          {},
        );
        if (route.permission === permission) {
          expect([401, 403]).not.toContain(response.status);
        } else {
          expect(response.status).toBe(403);
        }
      }
    },
  );

  it('lets the admin through every route', async () => {
    for (const { method, path } of routes) {
      const response = await admin(method, path).send({});
      expect([401, 403]).not.toContain(response.status);
    }
  });
});
