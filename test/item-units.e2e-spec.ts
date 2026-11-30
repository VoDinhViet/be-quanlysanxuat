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

type ItemUnit = {
  id: string;
  unit: { id: string; code: string; name: string };
  conversionFactor: number;
};
type Page<TRecord> = { data: TRecord[] };

describe('Item units (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let departmentId: string;
  let positionId: string;
  let baseUnit: { id: string; code: string };
  let clientId: string;
  const codeSuffix = Date.now().toString(36);
  let counter = 0;

  const authorized = (
    token: string,
    method: 'get' | 'post' | 'patch' | 'delete',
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
    const roleCode = nextName('IUR').toUpperCase();
    await authorized(adminToken, 'post', '/api/roles')
      .send({ code: roleCode, name: roleCode, permissions })
      .expect(204);
    const roles = await authorized(
      adminToken,
      'get',
      `/api/roles?q=${roleCode}`,
    );
    const [role] = roles.body as { id: string }[];

    const username = nextName('iuu');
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

  const createUnit = async () => {
    const code = nextName('DV').toUpperCase();
    await authorized(adminToken, 'post', '/api/units')
      .send({ code, name: `Đơn vị ${code}` })
      .expect(204);
    const found = await authorized(
      adminToken,
      'get',
      `/api/units?q=${code}`,
    ).expect(200);
    return (found.body as { id: string; code: string }[])[0];
  };

  const createItem = async () => {
    const code = nextName('SP').toUpperCase();
    await authorized(adminToken, 'post', '/api/items')
      .send({ name: `Sản phẩm ${code}`, code, unitId: baseUnit.id, clientId })
      .expect(204);
    const found = await authorized(
      adminToken,
      'get',
      `/api/items?q=${code}`,
    ).expect(200);
    return (found.body as Page<{ id: string }>).data[0].id;
  };

  const listItemUnits = async (itemId: string) => {
    const response = await authorized(
      adminToken,
      'get',
      `/api/items/${itemId}/units`,
    ).expect(200);
    return response.body as ItemUnit[];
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
    departmentId = (profile.body as { departmentId: string }).departmentId;
    const positions = await request(app.getHttpServer()).get(
      `/api/positions?departmentId=${departmentId}&limit=1`,
    );
    positionId = (positions.body as Page<{ id: string }>).data[0].id;
    baseUnit = await createUnit();
    const clients = await authorized(
      adminToken,
      'get',
      '/api/clients?limit=1',
    ).expect(200);
    clientId = (clients.body as Page<{ id: string }>).data[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('access control', () => {
    it('rejects every route without a token', async () => {
      const server = request(app.getHttpServer());
      const path = `/api/items/${randomUUID()}/units`;

      await server.get(path).expect(401);
      await server.post(path).send({}).expect(401);
      await server.patch(`${path}/${randomUUID()}`).send({}).expect(401);
      await server.delete(`${path}/${randomUUID()}`).expect(401);
    });

    it('lets items:read list but not write, and items:update write but not list', async () => {
      const itemId = await createItem();
      const secondaryUnit = await createUnit();
      const readerToken = await createTokenWithPermissions(['items:read']);
      const updaterToken = await createTokenWithPermissions(['items:update']);
      const path = `/api/items/${itemId}/units`;
      const body = { unitId: secondaryUnit.id, conversionFactor: 2 };

      await authorized(readerToken, 'get', path).expect(200);
      await authorized(readerToken, 'post', path).send(body).expect(403);
      await authorized(readerToken, 'patch', `${path}/${secondaryUnit.id}`)
        .send({ conversionFactor: 3 })
        .expect(403);
      await authorized(
        readerToken,
        'delete',
        `${path}/${secondaryUnit.id}`,
      ).expect(403);
      await authorized(updaterToken, 'get', path).expect(403);
      await authorized(updaterToken, 'post', path).send(body).expect(201);
      await authorized(updaterToken, 'patch', `${path}/${secondaryUnit.id}`)
        .send({ conversionFactor: 3 })
        .expect(200);
      await authorized(
        updaterToken,
        'delete',
        `${path}/${secondaryUnit.id}`,
      ).expect(204);
    });
  });

  describe('create and list', () => {
    it('lists the secondary units of an item in the order they were added, with the unit reference', async () => {
      const itemId = await createItem();
      const boxUnit = await createUnit();
      const palletUnit = await createUnit();

      await authorized(adminToken, 'post', `/api/items/${itemId}/units`)
        .send({ unitId: boxUnit.id, conversionFactor: 12 })
        .expect(201);
      await authorized(adminToken, 'post', `/api/items/${itemId}/units`)
        .send({ unitId: palletUnit.id, conversionFactor: 0.25 })
        .expect(201);

      const itemUnits = await listItemUnits(itemId);

      expect(itemUnits).toHaveLength(2);
      expect(itemUnits[0]).toMatchObject({
        unit: { id: boxUnit.id, code: boxUnit.code },
        conversionFactor: 12,
      });
      expect(itemUnits[1]).toMatchObject({
        unit: { id: palletUnit.id },
        conversionFactor: 0.25,
      });
      expect(itemUnits[0].unit).not.toHaveProperty('status');
    });

    it('returns an empty list for an item with no secondary unit', async () => {
      const itemId = await createItem();

      await expect(listItemUnits(itemId)).resolves.toEqual([]);
    });

    it('keeps the secondary units of one item apart from another', async () => {
      const itemId = await createItem();
      const otherItemId = await createItem();
      const secondaryUnit = await createUnit();
      await authorized(adminToken, 'post', `/api/items/${itemId}/units`)
        .send({ unitId: secondaryUnit.id, conversionFactor: 5 })
        .expect(201);

      await expect(listItemUnits(otherItemId)).resolves.toEqual([]);
    });

    it('rejects the base unit of the item with 409 E263', async () => {
      const itemId = await createItem();

      const response = await authorized(
        adminToken,
        'post',
        `/api/items/${itemId}/units`,
      )
        .send({ unitId: baseUnit.id, conversionFactor: 1 })
        .expect(409);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E263 });
      await expect(listItemUnits(itemId)).resolves.toEqual([]);
    });

    it('rejects a unit that is already declared with 409 E263', async () => {
      const itemId = await createItem();
      const secondaryUnit = await createUnit();
      const path = `/api/items/${itemId}/units`;
      await authorized(adminToken, 'post', path)
        .send({ unitId: secondaryUnit.id, conversionFactor: 2 })
        .expect(201);

      const response = await authorized(adminToken, 'post', path)
        .send({ unitId: secondaryUnit.id, conversionFactor: 9 })
        .expect(409);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E263 });
      const itemUnits = await listItemUnits(itemId);
      expect(itemUnits).toHaveLength(1);
      expect(itemUnits[0].conversionFactor).toBe(2);
    });

    it('answers 404 E011 for a unit that does not exist', async () => {
      const itemId = await createItem();

      const response = await authorized(
        adminToken,
        'post',
        `/api/items/${itemId}/units`,
      )
        .send({ unitId: randomUUID(), conversionFactor: 2 })
        .expect(404);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E011 });
    });

    it('answers 404 E007 for an item that does not exist', async () => {
      const secondaryUnit = await createUnit();
      const path = `/api/items/${randomUUID()}/units`;

      const listed = await authorized(adminToken, 'get', path).expect(404);
      const created = await authorized(adminToken, 'post', path)
        .send({ unitId: secondaryUnit.id, conversionFactor: 2 })
        .expect(404);

      expect(listed.body).toMatchObject({ errorCode: ErrorCode.E007 });
      expect(created.body).toMatchObject({ errorCode: ErrorCode.E007 });
    });

    it('treats a soft-deleted item as missing', async () => {
      const itemId = await createItem();
      await authorized(adminToken, 'delete', `/api/items/${itemId}`).expect(
        204,
      );

      const response = await authorized(
        adminToken,
        'get',
        `/api/items/${itemId}/units`,
      ).expect(404);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E007 });
    });

    it.each([
      ['a missing conversion factor', (unitId: string) => ({ unitId })],
      [
        'a zero conversion factor',
        (unitId: string) => ({ unitId, conversionFactor: 0 }),
      ],
      [
        'a negative conversion factor',
        (unitId: string) => ({ unitId, conversionFactor: -2 }),
      ],
      [
        'a conversion factor that is not a number',
        (unitId: string) => ({ unitId, conversionFactor: 'hai' }),
      ],
      ['a missing unit id', () => ({ conversionFactor: 2 })],
      [
        'a unit id that is not a uuid',
        () => ({ unitId: 'khong-phai-uuid', conversionFactor: 2 }),
      ],
    ])('rejects %s with 422', async (_case, buildBody) => {
      const itemId = await createItem();
      const secondaryUnit = await createUnit();

      await authorized(adminToken, 'post', `/api/items/${itemId}/units`)
        .send(buildBody(secondaryUnit.id))
        .expect(422);
    });

    it('answers 400 for an item id that is not a uuid', async () => {
      await authorized(adminToken, 'get', '/api/items/not-a-uuid/units').expect(
        400,
      );
    });
  });

  describe('update', () => {
    it('changes the conversion factor of the declared unit', async () => {
      const itemId = await createItem();
      const secondaryUnit = await createUnit();
      const path = `/api/items/${itemId}/units`;
      await authorized(adminToken, 'post', path)
        .send({ unitId: secondaryUnit.id, conversionFactor: 2 })
        .expect(201);

      await authorized(adminToken, 'patch', `${path}/${secondaryUnit.id}`)
        .send({ conversionFactor: 7.5 })
        .expect(200);

      const itemUnits = await listItemUnits(itemId);
      expect(itemUnits[0].conversionFactor).toBe(7.5);
    });

    it('answers 404 E262 for a unit the item has not declared, even a real one', async () => {
      const itemId = await createItem();
      const otherUnit = await createUnit();

      const response = await authorized(
        adminToken,
        'patch',
        `/api/items/${itemId}/units/${otherUnit.id}`,
      )
        .send({ conversionFactor: 3 })
        .expect(404);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E262 });
    });

    it('answers 404 E007 for an item that does not exist', async () => {
      const response = await authorized(
        adminToken,
        'patch',
        `/api/items/${randomUUID()}/units/${randomUUID()}`,
      )
        .send({ conversionFactor: 3 })
        .expect(404);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E007 });
    });

    it.each([
      ['a missing conversion factor', {}],
      ['a zero conversion factor', { conversionFactor: 0 }],
      ['a negative conversion factor', { conversionFactor: -1 }],
    ])('rejects %s with 422', async (_case, body) => {
      const itemId = await createItem();
      const secondaryUnit = await createUnit();
      const path = `/api/items/${itemId}/units`;
      await authorized(adminToken, 'post', path)
        .send({ unitId: secondaryUnit.id, conversionFactor: 2 })
        .expect(201);

      await authorized(adminToken, 'patch', `${path}/${secondaryUnit.id}`)
        .send(body)
        .expect(422);
    });
  });

  describe('delete', () => {
    it('removes the declared unit and lets it be declared again', async () => {
      const itemId = await createItem();
      const secondaryUnit = await createUnit();
      const path = `/api/items/${itemId}/units`;
      await authorized(adminToken, 'post', path)
        .send({ unitId: secondaryUnit.id, conversionFactor: 2 })
        .expect(201);

      await authorized(
        adminToken,
        'delete',
        `${path}/${secondaryUnit.id}`,
      ).expect(204);

      await expect(listItemUnits(itemId)).resolves.toEqual([]);
      await authorized(adminToken, 'post', path)
        .send({ unitId: secondaryUnit.id, conversionFactor: 4 })
        .expect(201);
    });

    it('answers 404 E262 for a unit the item has not declared', async () => {
      const itemId = await createItem();
      const otherUnit = await createUnit();

      const response = await authorized(
        adminToken,
        'delete',
        `/api/items/${itemId}/units/${otherUnit.id}`,
      ).expect(404);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E262 });
    });

    it('answers 404 E007 for an item that does not exist', async () => {
      const response = await authorized(
        adminToken,
        'delete',
        `/api/items/${randomUUID()}/units/${randomUUID()}`,
      ).expect(404);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E007 });
    });

    // `item_units.unitId` là FK restrict mà `UnitsService` không kiểm trước: lỗi FK phải ra 409.
    it('blocks deleting a unit that an item declares as a secondary unit with 409 E242', async () => {
      const itemId = await createItem();
      const secondaryUnit = await createUnit();
      await authorized(adminToken, 'post', `/api/items/${itemId}/units`)
        .send({ unitId: secondaryUnit.id, conversionFactor: 2 })
        .expect(201);

      const response = await authorized(
        adminToken,
        'delete',
        `/api/units/${secondaryUnit.id}`,
      ).expect(409);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E242 });
      expect(await listItemUnits(itemId)).toHaveLength(1);
    });
  });
});
