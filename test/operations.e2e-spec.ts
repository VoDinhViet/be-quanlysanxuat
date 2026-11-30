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
import { ErrorCode } from './../src/constants/error-code.constant';
import { GlobalExceptionFilter } from './../src/filters/global-exception.filter';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

type Operation = {
  id: string;
  code: string;
  name: string;
  type: string;
  status: string;
  note: string | null;
  creatorBy: { id: string; code: string; fullName: string };
};
type Page<TRecord> = {
  data: TRecord[];
  pagination: { limit: number; currentPage: number; totalRecords: number };
};
type AssignedUser = { id: string; fullName: string };

describe('Operations (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let adminUserId: string;
  let departmentId: string;
  let positionId: string;
  let clientId: string;
  let unitId: string;
  const codeSuffix = Date.now().toString(36);
  let counter = 0;

  const authorized = (
    token: string,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);

  const nextName = (prefix: string) => `${prefix}${codeSuffix}${++counter}`;

  const login = (identifier: string) =>
    request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier, password: '123456' });

  const createTokenWithPermissions = async (permissions: string[]) => {
    const roleCode = nextName('OPR').toUpperCase();
    await authorized(adminToken, 'post', '/api/roles')
      .send({ code: roleCode, name: roleCode, permissions })
      .expect(204);
    const roles = await authorized(
      adminToken,
      'get',
      `/api/roles?q=${roleCode}`,
    );
    const [role] = roles.body as { id: string }[];

    const username = nextName('opu');
    await authorized(adminToken, 'post', '/api/users')
      .send({
        fullName: `Nhân viên ${username}`,
        gender: 'MALE',
        departmentId,
        positionId,
        hireDate: '2026-01-01',
        credential: {
          username,
          email: `${username}@example.com`,
          password: '123456',
          roleId: role.id,
        },
      })
      .expect(204);
    const session = await login(username).expect(200);
    return (session.body as { accessToken: string }).accessToken;
  };

  const createOperation = async (
    overrides: Partial<{
      name: string;
      type: string;
      status: string;
      note: string | null;
    }> = {},
  ) => {
    const code = nextName('CD').toUpperCase();
    const body = { code, name: `Công đoạn ${code}`, ...overrides };
    await authorized(adminToken, 'post', '/api/operations')
      .send(body)
      .expect(204);
    const found = await authorized(
      adminToken,
      'get',
      `/api/operations?q=${encodeURIComponent(body.name)}`,
    ).expect(200);
    return (found.body as Page<Operation>).data.find(
      (operation) => operation.code === code,
    ) as Operation;
  };

  const createWorkingUser = async (fullName = nextName('Thợ ')) => {
    await authorized(adminToken, 'post', '/api/users')
      .send({
        fullName,
        gender: 'MALE',
        departmentId,
        positionId,
        hireDate: '2026-01-01',
      })
      .expect(204);
    const found = await authorized(
      adminToken,
      'get',
      `/api/users?q=${encodeURIComponent(fullName)}`,
    ).expect(200);
    return (found.body as Page<AssignedUser>).data[0];
  };

  const assign = (operationId: string, userIds: string[]) =>
    authorized(
      adminToken,
      'put',
      `/api/operations/${operationId}/assignments`,
    ).send({ userIds });

  const assignedIds = async (operationId: string) => {
    const response = await authorized(
      adminToken,
      'get',
      `/api/operations/${operationId}/assignments/ids`,
    ).expect(200);
    return (response.body as string[]).sort();
  };

  const createFinishedItem = async () => {
    const itemCode = nextName('SP').toUpperCase();
    await authorized(adminToken, 'post', '/api/items')
      .send({ name: `Sản phẩm ${itemCode}`, code: itemCode, unitId, clientId })
      .expect(204);
    const items = await authorized(
      adminToken,
      'get',
      `/api/items?q=${itemCode}`,
    ).expect(200);
    return (items.body as Page<{ id: string }>).data[0].id;
  };

  const createRoutingStep = async (operationId: string) => {
    const itemId = await createFinishedItem();
    const step = await authorized(
      adminToken,
      'post',
      `/api/items/${itemId}/operations`,
    )
      .send({ operationId })
      .expect(201);
    return { itemId, stepId: (step.body as { id: string }).id };
  };

  const createBomStep = async (operationId: string) => {
    const itemId = await createFinishedItem();
    await authorized(adminToken, 'post', `/api/items/${itemId}/bom/items`)
      .send({
        type: 'COMPONENT',
        code: nextName('BP').toUpperCase(),
        name: 'Bộ phận thử',
        quantity: 1,
      })
      .expect(204);
    const bom = await authorized(
      adminToken,
      'get',
      `/api/items/${itemId}/bom`,
    ).expect(200);
    const [bomItem] = bom.body as { id: string }[];
    const bomItemPath = `/api/items/${itemId}/bom/items/${bomItem.id}/operations`;
    const step = await authorized(adminToken, 'post', bomItemPath)
      .send({ operationId })
      .expect(201);
    return { stepPath: `${bomItemPath}/${(step.body as { id: string }).id}` };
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

    adminToken = (
      (await login('admin').expect(200)).body as { accessToken: string }
    ).accessToken;
    const profile = await authorized(adminToken, 'get', '/api/users/me');
    ({ userId: adminUserId, departmentId } = profile.body as {
      userId: string;
      departmentId: string;
    });
    const positions = await request(app.getHttpServer()).get(
      `/api/positions?departmentId=${departmentId}&limit=1`,
    );
    positionId = (positions.body as Page<{ id: string }>).data[0].id;
    const clients = await authorized(
      adminToken,
      'get',
      '/api/clients?limit=1',
    ).expect(200);
    clientId = (clients.body as Page<{ id: string }>).data[0].id;
    const units = await authorized(adminToken, 'get', '/api/units').expect(200);
    unitId = (units.body as { id: string }[])[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('access control', () => {
    it('rejects every route without a token', async () => {
      const server = request(app.getHttpServer());
      const path = `/api/operations/${randomUUID()}`;

      await server.get('/api/operations').expect(401);
      await server.get('/api/operations/options').expect(401);
      await server.get(path).expect(401);
      await server.get(`${path}/assignments`).expect(401);
      await server.get(`${path}/assignments/ids`).expect(401);
      await server.post('/api/operations').send({}).expect(401);
      await server.patch(path).send({}).expect(401);
      await server.put(`${path}/assignments`).send({}).expect(401);
      await server.delete(path).expect(401);
    });

    it('lets operations:read read but rejects every write with 403', async () => {
      const operation = await createOperation();
      const readerToken = await createTokenWithPermissions(['operations:read']);
      const path = `/api/operations/${operation.id}`;

      await authorized(readerToken, 'get', '/api/operations').expect(200);
      await authorized(readerToken, 'get', '/api/operations/options').expect(
        200,
      );
      await authorized(readerToken, 'get', path).expect(200);
      await authorized(readerToken, 'get', `${path}/assignments`).expect(200);
      await authorized(readerToken, 'get', `${path}/assignments/ids`).expect(
        200,
      );
      await authorized(readerToken, 'post', '/api/operations')
        .send({ code: nextName('X'), name: 'X' })
        .expect(403);
      await authorized(readerToken, 'patch', path)
        .send({ name: 'Đổi' })
        .expect(403);
      await authorized(readerToken, 'put', `${path}/assignments`)
        .send({ userIds: [] })
        .expect(403);
      await authorized(readerToken, 'delete', path).expect(403);
    });

    it('rejects the read routes with 403 for a user without operations:read', async () => {
      const operation = await createOperation();
      const writerToken = await createTokenWithPermissions([
        'operations:create',
        'operations:update',
        'operations:delete',
      ]);
      const path = `/api/operations/${operation.id}`;

      await authorized(writerToken, 'get', '/api/operations').expect(403);
      await authorized(writerToken, 'get', '/api/operations/options').expect(
        403,
      );
      await authorized(writerToken, 'get', path).expect(403);
      await authorized(writerToken, 'get', `${path}/assignments`).expect(403);
      await authorized(writerToken, 'get', `${path}/assignments/ids`).expect(
        403,
      );
    });

    it('requires a separate permission for create, update and delete', async () => {
      const creatorToken = await createTokenWithPermissions([
        'operations:create',
      ]);
      const updaterToken = await createTokenWithPermissions([
        'operations:update',
      ]);
      const deleterToken = await createTokenWithPermissions([
        'operations:delete',
      ]);
      const operation = await createOperation();
      const path = `/api/operations/${operation.id}`;

      await authorized(creatorToken, 'patch', path)
        .send({ name: 'Đổi' })
        .expect(403);
      await authorized(creatorToken, 'delete', path).expect(403);
      await authorized(updaterToken, 'post', '/api/operations')
        .send({ code: nextName('X'), name: 'X' })
        .expect(403);
      await authorized(updaterToken, 'delete', path).expect(403);
      await authorized(deleterToken, 'patch', path)
        .send({ name: 'Đổi' })
        .expect(403);

      await authorized(creatorToken, 'post', '/api/operations')
        .send({ code: nextName('CD').toUpperCase(), name: 'Do creator' })
        .expect(204);
      await authorized(updaterToken, 'patch', path)
        .send({ name: 'Do updater' })
        .expect(204);
      await authorized(updaterToken, 'put', `${path}/assignments`)
        .send({ userIds: [] })
        .expect(204);
      await authorized(deleterToken, 'delete', path).expect(204);
    });
  });

  describe('create', () => {
    it('defaults the type to INHOUSE and the status to ACTIVE and records the creator', async () => {
      const operation = await createOperation();

      expect(operation).toMatchObject({
        type: 'INHOUSE',
        status: 'ACTIVE',
        note: null,
        creatorBy: { id: adminUserId },
      });
    });

    it('stores the type, status and note that were sent', async () => {
      const operation = await createOperation({
        type: 'OUTSOURCE',
        status: 'INACTIVE',
        note: 'Gia công ngoài',
      });

      expect(operation).toMatchObject({
        type: 'OUTSOURCE',
        status: 'INACTIVE',
        note: 'Gia công ngoài',
      });
    });

    it('rejects a duplicate code with 409 E047', async () => {
      const operation = await createOperation();

      const response = await authorized(adminToken, 'post', '/api/operations')
        .send({ code: operation.code, name: 'Trùng mã' })
        .expect(409);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E047 });
    });

    it('still rejects the code of a soft-deleted operation with 409 E047', async () => {
      const operation = await createOperation();
      await authorized(
        adminToken,
        'delete',
        `/api/operations/${operation.id}`,
      ).expect(204);

      const response = await authorized(adminToken, 'post', '/api/operations')
        .send({ code: operation.code, name: 'Dùng lại mã' })
        .expect(409);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E047 });
    });

    it.each([
      ['a missing code', { name: 'Thiếu mã' }],
      ['a missing name', { code: 'THIEUTEN' }],
      ['a code over 50 characters', { code: 'A'.repeat(51), name: 'Dài' }],
      ['a name over 255 characters', { code: 'DAI', name: 'A'.repeat(256) }],
      [
        'a note over 1000 characters',
        { code: 'DAI2', name: 'Dài', note: 'A'.repeat(1001) },
      ],
      ['an unknown type', { code: 'SAITYPE', name: 'Sai', type: 'MIXED' }],
      ['an unknown status', { code: 'SAIST', name: 'Sai', status: 'GONE' }],
    ])('rejects %s with 422', async (_case, body) => {
      await authorized(adminToken, 'post', '/api/operations')
        .send(body)
        .expect(422);
    });

    it('ignores a createdBy sent by the client', async () => {
      const code = nextName('CD').toUpperCase();

      await authorized(adminToken, 'post', '/api/operations')
        .send({ code, name: `Công đoạn ${code}`, createdBy: randomUUID() })
        .expect(204);

      const found = await authorized(
        adminToken,
        'get',
        `/api/operations?q=${encodeURIComponent(`Công đoạn ${code}`)}`,
      ).expect(200);
      expect((found.body as Page<Operation>).data[0].creatorBy.id).toBe(
        adminUserId,
      );
    });
  });

  describe('list', () => {
    it('filters by name without accents, sorts by name and paginates with the total', async () => {
      const tag = nextName('PT').toUpperCase();
      const names = [`Cắt ${tag}`, `Hàn ${tag}`, `Sơn ${tag}`];
      // Tạo ngược thứ tự để chứng tỏ sắp theo tên chứ không theo thời điểm tạo.
      for (const name of [...names].reverse()) {
        await createOperation({ name });
      }

      const firstPage = await authorized(
        adminToken,
        'get',
        `/api/operations?q=${tag.toLowerCase()}&limit=2&page=1`,
      ).expect(200);
      const secondPage = await authorized(
        adminToken,
        'get',
        `/api/operations?q=${tag.toLowerCase()}&limit=2&page=2`,
      ).expect(200);
      const accentless = await authorized(
        adminToken,
        'get',
        `/api/operations?q=${encodeURIComponent(`son ${tag.toLowerCase()}`)}`,
      ).expect(200);

      const firstBody = firstPage.body as Page<Operation>;
      expect(firstBody.data.map(({ name }) => name)).toEqual([
        names[0],
        names[1],
      ]);
      expect(firstBody.pagination).toMatchObject({
        limit: 2,
        currentPage: 1,
        totalRecords: 3,
      });
      expect(
        (secondPage.body as Page<Operation>).data.map(({ name }) => name),
      ).toEqual([names[2]]);
      expect(
        (accentless.body as Page<Operation>).data.map(({ name }) => name),
      ).toEqual([names[2]]);
    });

    it('filters by type and status', async () => {
      const tag = nextName('LOC').toUpperCase();
      const outsourced = await createOperation({
        name: `Ngoài ${tag}`,
        type: 'OUTSOURCE',
      });
      const inactive = await createOperation({
        name: `Nghỉ ${tag}`,
        status: 'INACTIVE',
      });
      const inhouse = await createOperation({ name: `Trong ${tag}` });
      const idsOf = async (query: string) => {
        const response = await authorized(
          adminToken,
          'get',
          `/api/operations?q=${tag}&${query}`,
        ).expect(200);
        return (response.body as Page<Operation>).data.map(({ id }) => id);
      };

      await expect(idsOf('type=OUTSOURCE')).resolves.toEqual([outsourced.id]);
      await expect(idsOf('status=INACTIVE')).resolves.toEqual([inactive.id]);
      await expect(idsOf('type=INHOUSE&status=ACTIVE')).resolves.toEqual([
        inhouse.id,
      ]);
    });

    it('returns the creator reference of each operation', async () => {
      const operation = await createOperation();

      const found = await authorized(
        adminToken,
        'get',
        `/api/operations?q=${encodeURIComponent(operation.name)}`,
      ).expect(200);

      expect((found.body as Page<Operation>).data[0].creatorBy).toMatchObject({
        id: adminUserId,
        fullName: expect.any(String) as string,
        code: expect.any(String) as string,
      });
    });

    it.each([
      ['an unknown type', 'type=MIXED'],
      ['a limit of zero', 'limit=0'],
      ['a page of zero', 'page=0'],
    ])('rejects %s with 422', async (_case, query) => {
      await authorized(adminToken, 'get', `/api/operations?${query}`).expect(
        422,
      );
    });
  });

  describe('options', () => {
    it('lists only the picker fields, filtered and sorted by name', async () => {
      const tag = nextName('OPT').toUpperCase();
      const zeta = await createOperation({ name: `Zeta ${tag}` });
      const alpha = await createOperation({
        name: `Alpha ${tag}`,
        type: 'OUTSOURCE',
      });
      await createOperation({ name: `Beta ${tag}`, status: 'INACTIVE' });

      const all = await authorized(
        adminToken,
        'get',
        `/api/operations/options?q=${tag}`,
      ).expect(200);
      const outsourced = await authorized(
        adminToken,
        'get',
        `/api/operations/options?q=${tag}&type=OUTSOURCE`,
      ).expect(200);
      const active = await authorized(
        adminToken,
        'get',
        `/api/operations/options?q=${tag}&status=ACTIVE`,
      ).expect(200);

      const options = all.body as Record<string, unknown>[];
      expect(options.map((option) => option.name)).toEqual([
        alpha.name,
        `Beta ${tag}`,
        zeta.name,
      ]);
      expect(Object.keys(options[0]).sort()).toEqual([
        'code',
        'id',
        'name',
        'type',
      ]);
      expect((outsourced.body as { id: string }[]).map(({ id }) => id)).toEqual(
        [alpha.id],
      );
      expect((active.body as { id: string }[]).map(({ id }) => id)).toEqual([
        alpha.id,
        zeta.id,
      ]);
    });

    it('is not mistaken for an operation id', async () => {
      await authorized(adminToken, 'get', '/api/operations/options').expect(
        200,
      );
    });

    it('leaves out a soft-deleted operation', async () => {
      const operation = await createOperation();
      await authorized(
        adminToken,
        'delete',
        `/api/operations/${operation.id}`,
      ).expect(204);

      const response = await authorized(
        adminToken,
        'get',
        `/api/operations/options?q=${encodeURIComponent(operation.name)}`,
      ).expect(200);

      expect(response.body).toEqual([]);
    });
  });

  describe('detail', () => {
    it('returns the operation with its creator', async () => {
      const operation = await createOperation({ note: 'Ghi chú' });

      const response = await authorized(
        adminToken,
        'get',
        `/api/operations/${operation.id}`,
      ).expect(200);

      expect(response.body).toMatchObject({
        id: operation.id,
        code: operation.code,
        note: 'Ghi chú',
        creatorBy: { id: adminUserId },
      });
    });

    it('answers 404 E046 for an unknown id', async () => {
      const response = await authorized(
        adminToken,
        'get',
        `/api/operations/${randomUUID()}`,
      ).expect(404);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E046 });
    });

    it('answers 400 for an id that is not a uuid', async () => {
      await authorized(adminToken, 'get', '/api/operations/not-a-uuid').expect(
        400,
      );
    });
  });

  describe('update', () => {
    it('changes only the fields that were sent', async () => {
      const operation = await createOperation({ type: 'OUTSOURCE' });

      await authorized(adminToken, 'patch', `/api/operations/${operation.id}`)
        .send({ name: 'Tên mới', status: 'INACTIVE', note: 'Đã ghi' })
        .expect(204);

      const detail = await authorized(
        adminToken,
        'get',
        `/api/operations/${operation.id}`,
      ).expect(200);
      expect(detail.body).toMatchObject({
        code: operation.code,
        name: 'Tên mới',
        type: 'OUTSOURCE',
        status: 'INACTIVE',
        note: 'Đã ghi',
      });
    });

    it('can clear the note', async () => {
      const operation = await createOperation({ note: 'Sẽ xoá' });

      await authorized(adminToken, 'patch', `/api/operations/${operation.id}`)
        .send({ note: null })
        .expect(204);

      const detail = await authorized(
        adminToken,
        'get',
        `/api/operations/${operation.id}`,
      ).expect(200);
      expect(detail.body).toMatchObject({ note: null });
    });

    it('accepts the unchanged code of the operation itself', async () => {
      const operation = await createOperation();

      await authorized(adminToken, 'patch', `/api/operations/${operation.id}`)
        .send({ code: operation.code, name: 'Giữ mã' })
        .expect(204);
    });

    it('rejects a code that another operation holds with 409 E047', async () => {
      const operation = await createOperation();
      const other = await createOperation();

      const response = await authorized(
        adminToken,
        'patch',
        `/api/operations/${operation.id}`,
      )
        .send({ code: other.code })
        .expect(409);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E047 });
    });

    it('answers 404 E046 for an unknown or soft-deleted operation', async () => {
      const deleted = await createOperation();
      await authorized(
        adminToken,
        'delete',
        `/api/operations/${deleted.id}`,
      ).expect(204);

      for (const operationId of [randomUUID(), deleted.id]) {
        const response = await authorized(
          adminToken,
          'patch',
          `/api/operations/${operationId}`,
        )
          .send({ name: 'Không có' })
          .expect(404);
        expect(response.body).toMatchObject({ errorCode: ErrorCode.E046 });
      }
    });

    it('rejects an unknown type with 422', async () => {
      const operation = await createOperation();

      await authorized(adminToken, 'patch', `/api/operations/${operation.id}`)
        .send({ type: 'MIXED' })
        .expect(422);
    });

    it('accepts an empty body and changes nothing', async () => {
      const operation = await createOperation();

      await authorized(adminToken, 'patch', `/api/operations/${operation.id}`)
        .send({})
        .expect(204);

      const detail = await authorized(
        adminToken,
        'get',
        `/api/operations/${operation.id}`,
      ).expect(200);
      expect(detail.body).toMatchObject({ name: operation.name });
    });
  });

  describe('assignments', () => {
    it('replaces the whole staffing, ignoring repeated ids', async () => {
      const operation = await createOperation();
      const first = await createWorkingUser();
      const second = await createWorkingUser();
      const third = await createWorkingUser();

      await assign(operation.id, [first.id, second.id, first.id]).expect(204);
      await expect(assignedIds(operation.id)).resolves.toEqual(
        [first.id, second.id].sort(),
      );

      await assign(operation.id, [third.id]).expect(204);
      await expect(assignedIds(operation.id)).resolves.toEqual([third.id]);

      await assign(operation.id, []).expect(204);
      await expect(assignedIds(operation.id)).resolves.toEqual([]);
    });

    it('lets one user belong to several operations', async () => {
      const operation = await createOperation();
      const otherOperation = await createOperation();
      const worker = await createWorkingUser();

      await assign(operation.id, [worker.id]).expect(204);
      await assign(otherOperation.id, [worker.id]).expect(204);

      await expect(assignedIds(operation.id)).resolves.toEqual([worker.id]);
      await expect(assignedIds(otherOperation.id)).resolves.toEqual([
        worker.id,
      ]);
    });

    it('rejects an unknown user with 400 E278 and keeps the current staffing', async () => {
      const operation = await createOperation();
      const worker = await createWorkingUser();
      await assign(operation.id, [worker.id]).expect(204);

      const response = await assign(operation.id, [
        worker.id,
        randomUUID(),
      ]).expect(400);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E278 });
      await expect(assignedIds(operation.id)).resolves.toEqual([worker.id]);
    });

    it('rejects a resigned user with 400 E278 and keeps the current staffing', async () => {
      const operation = await createOperation();
      const worker = await createWorkingUser();
      const resigned = await createWorkingUser();
      await authorized(adminToken, 'patch', `/api/users/${resigned.id}`)
        .send({ status: 'RESIGNED' })
        .expect(204);
      await assign(operation.id, [worker.id]).expect(204);

      const response = await assign(operation.id, [
        worker.id,
        resigned.id,
      ]).expect(400);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E278 });
      await expect(assignedIds(operation.id)).resolves.toEqual([worker.id]);
    });

    it('answers 404 E046 for an unknown operation', async () => {
      const worker = await createWorkingUser();

      const putResponse = await assign(randomUUID(), [worker.id]).expect(404);
      const listResponse = await authorized(
        adminToken,
        'get',
        `/api/operations/${randomUUID()}/assignments`,
      ).expect(404);
      const idsResponse = await authorized(
        adminToken,
        'get',
        `/api/operations/${randomUUID()}/assignments/ids`,
      ).expect(404);

      for (const response of [putResponse, listResponse, idsResponse]) {
        expect(response.body).toMatchObject({ errorCode: ErrorCode.E046 });
      }
    });

    it.each([
      ['a missing userIds', {}],
      ['a userIds that is not an array', { userIds: 'abc' }],
      ['a user id that is not a uuid', { userIds: ['khong-phai-uuid'] }],
    ])('rejects %s with 422', async (_case, body) => {
      const operation = await createOperation();

      await authorized(
        adminToken,
        'put',
        `/api/operations/${operation.id}/assignments`,
      )
        .send(body)
        .expect(422);
    });

    it('pages, searches and filters the assigned staff, sorted by full name', async () => {
      const operation = await createOperation();
      const tag = nextName('Tổ').replace(/\s/g, '');
      const workers = [
        await createWorkingUser(`Cường ${tag}`),
        await createWorkingUser(`Bình ${tag}`),
        await createWorkingUser(`An ${tag}`),
      ];
      await createWorkingUser(`Không phân công ${tag}`);
      await assign(
        operation.id,
        workers.map(({ id }) => id),
      ).expect(204);
      const path = `/api/operations/${operation.id}/assignments`;
      const namesOf = (response: request.Response) =>
        (response.body as Page<AssignedUser>).data.map(
          ({ fullName }) => fullName,
        );

      const firstPage = await authorized(
        adminToken,
        'get',
        `${path}?limit=2&page=1`,
      ).expect(200);
      const secondPage = await authorized(
        adminToken,
        'get',
        `${path}?limit=2&page=2`,
      ).expect(200);
      const searched = await authorized(
        adminToken,
        'get',
        `${path}?q=${encodeURIComponent(`cuong ${tag}`)}`,
      ).expect(200);
      const otherDepartment = await authorized(
        adminToken,
        'get',
        `${path}?departmentId=${randomUUID()}`,
      ).expect(200);
      const otherPosition = await authorized(
        adminToken,
        'get',
        `${path}?positionId=${randomUUID()}`,
      ).expect(200);
      const ownDepartment = await authorized(
        adminToken,
        'get',
        `${path}?departmentId=${departmentId}&positionId=${positionId}`,
      ).expect(200);

      expect(namesOf(firstPage)).toEqual([`An ${tag}`, `Bình ${tag}`]);
      expect((firstPage.body as Page<AssignedUser>).pagination).toMatchObject({
        limit: 2,
        totalRecords: 3,
      });
      expect(namesOf(secondPage)).toEqual([`Cường ${tag}`]);
      expect(namesOf(searched)).toEqual([`Cường ${tag}`]);
      expect(namesOf(otherDepartment)).toEqual([]);
      expect(namesOf(otherPosition)).toEqual([]);
      expect(
        (ownDepartment.body as Page<AssignedUser>).pagination.totalRecords,
      ).toBe(3);
    });

    it('shows the department and position of each assigned user', async () => {
      const operation = await createOperation();
      const worker = await createWorkingUser();
      await assign(operation.id, [worker.id]).expect(204);

      const response = await authorized(
        adminToken,
        'get',
        `/api/operations/${operation.id}/assignments`,
      ).expect(200);

      expect((response.body as Page<AssignedUser>).data[0]).toMatchObject({
        id: worker.id,
        department: { id: departmentId },
        position: { id: positionId },
      });
    });

    it('keeps the ids route unfiltered while the paged list hides protected accounts', async () => {
      const operation = await createOperation();
      const worker = await createWorkingUser();
      await assign(operation.id, [adminUserId, worker.id]).expect(204);

      const ids = await assignedIds(operation.id);
      const listed = await authorized(
        adminToken,
        'get',
        `/api/operations/${operation.id}/assignments`,
      ).expect(200);

      expect(ids).toEqual([adminUserId, worker.id].sort());
      expect(
        (listed.body as Page<AssignedUser>).data.map(({ id }) => id),
      ).toEqual([worker.id]);
    });

    it('keeps the old assignment of a user who resigns but refuses to assign them again', async () => {
      const operation = await createOperation();
      const worker = await createWorkingUser();
      await assign(operation.id, [worker.id]).expect(204);

      await authorized(adminToken, 'patch', `/api/users/${worker.id}`)
        .send({ status: 'RESIGNED' })
        .expect(204);

      // Phân công cũ vẫn nằm trong bảng; chỉ lần gán mới mới kiểm tình trạng làm việc.
      await expect(assignedIds(operation.id)).resolves.toEqual([worker.id]);
      const response = await assign(operation.id, [worker.id]).expect(400);
      expect(response.body).toMatchObject({ errorCode: ErrorCode.E278 });
    });
  });

  describe('delete', () => {
    it('soft deletes an unused operation and hides it everywhere', async () => {
      const operation = await createOperation();

      await authorized(
        adminToken,
        'delete',
        `/api/operations/${operation.id}`,
      ).expect(204);

      await authorized(
        adminToken,
        'get',
        `/api/operations/${operation.id}`,
      ).expect(404);
      const listed = await authorized(
        adminToken,
        'get',
        `/api/operations?q=${encodeURIComponent(operation.name)}`,
      ).expect(200);
      expect((listed.body as Page<Operation>).data).toEqual([]);
    });

    it('answers 404 E046 for an unknown or already deleted operation', async () => {
      const operation = await createOperation();
      await authorized(
        adminToken,
        'delete',
        `/api/operations/${operation.id}`,
      ).expect(204);

      for (const operationId of [randomUUID(), operation.id]) {
        const response = await authorized(
          adminToken,
          'delete',
          `/api/operations/${operationId}`,
        ).expect(404);
        expect(response.body).toMatchObject({ errorCode: ErrorCode.E046 });
      }
    });

    it('blocks the delete with 409 E248 while a routing step uses the operation, and allows it once the step is gone', async () => {
      const operation = await createOperation();
      const { itemId, stepId } = await createRoutingStep(operation.id);
      const path = `/api/operations/${operation.id}`;

      const blocked = await authorized(adminToken, 'delete', path).expect(409);

      expect(blocked.body).toMatchObject({ errorCode: ErrorCode.E248 });
      await authorized(adminToken, 'get', path).expect(200);

      await authorized(
        adminToken,
        'delete',
        `/api/items/${itemId}/operations/${stepId}`,
      ).expect(204);
      await authorized(adminToken, 'delete', path).expect(204);
    });

    it('blocks the delete with 409 E248 while a BOM step uses the operation, and allows it once the step is gone', async () => {
      const operation = await createOperation();
      const { stepPath } = await createBomStep(operation.id);
      const path = `/api/operations/${operation.id}`;

      const blocked = await authorized(adminToken, 'delete', path).expect(409);

      expect(blocked.body).toMatchObject({ errorCode: ErrorCode.E248 });

      await authorized(adminToken, 'delete', stepPath).expect(204);
      await authorized(adminToken, 'delete', path).expect(204);
    });
  });
});
