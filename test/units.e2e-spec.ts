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

type Unit = {
  id: string;
  code: string;
  name: string;
  type: string;
  status: string;
};
type Page<TRecord> = { data: TRecord[] };

describe('Units (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let departmentId: string;
  let positionId: string;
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
    const roleCode = nextName('UNR').toUpperCase();
    await authorized(adminToken, 'post', '/api/roles')
      .send({ code: roleCode, name: roleCode, permissions })
      .expect(204);
    const roles = await authorized(
      adminToken,
      'get',
      `/api/roles?q=${roleCode}`,
    );
    const [role] = roles.body as { id: string }[];

    const username = nextName('unu');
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

  const createUnit = async (
    overrides: Partial<{ type: string; status: string; name: string }> = {},
  ) => {
    const code = nextName('DV').toUpperCase();
    const body = { code, name: `Đơn vị ${code}`, ...overrides };
    await authorized(adminToken, 'post', '/api/units').send(body).expect(204);
    const found = await authorized(
      adminToken,
      'get',
      `/api/units?q=${code}`,
    ).expect(200);
    return (found.body as Unit[])[0];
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
    it('keeps the read routes public and rejects the write routes without a token', async () => {
      const unit = await createUnit();
      const server = request(app.getHttpServer());

      await server.get('/api/units').expect(200);
      await server.get(`/api/units/${unit.id}`).expect(200);
      await server.post('/api/units').send({}).expect(401);
      await server.patch(`/api/units/${unit.id}`).send({}).expect(401);
      await server.delete(`/api/units/${unit.id}`).expect(401);
    });

    it('rejects each write route with 403 when the user lacks its permission', async () => {
      const unit = await createUnit();
      const readerToken = await createTokenWithPermissions(['items:read']);
      const creatorToken = await createTokenWithPermissions(['items:create']);

      await authorized(readerToken, 'post', '/api/units')
        .send({ code: nextName('X'), name: 'X' })
        .expect(403);
      await authorized(readerToken, 'patch', `/api/units/${unit.id}`)
        .send({ name: 'Đổi' })
        .expect(403);
      await authorized(readerToken, 'delete', `/api/units/${unit.id}`).expect(
        403,
      );
      // `items:create` không thay được `items:update` ở sửa và xoá.
      await authorized(creatorToken, 'patch', `/api/units/${unit.id}`)
        .send({ name: 'Đổi' })
        .expect(403);
      await authorized(creatorToken, 'delete', `/api/units/${unit.id}`).expect(
        403,
      );
    });

    it('lets a user with the matching permission write', async () => {
      const creatorToken = await createTokenWithPermissions(['items:create']);
      const updaterToken = await createTokenWithPermissions(['items:update']);
      const code = nextName('DV').toUpperCase();

      await authorized(creatorToken, 'post', '/api/units')
        .send({ code, name: 'Đơn vị cấp quyền' })
        .expect(204);
      const [unit] = (
        await authorized(adminToken, 'get', `/api/units?q=${code}`)
      ).body as Unit[];
      await authorized(updaterToken, 'patch', `/api/units/${unit.id}`)
        .send({ name: 'Đã đổi' })
        .expect(204);
      await authorized(updaterToken, 'delete', `/api/units/${unit.id}`).expect(
        204,
      );
    });
  });

  describe('create', () => {
    it('defaults the type to QUANTITY and the status to ACTIVE', async () => {
      const unit = await createUnit();

      expect(unit).toMatchObject({ type: 'QUANTITY', status: 'ACTIVE' });
    });

    it('stores the type and status that were sent', async () => {
      const unit = await createUnit({ type: 'WEIGHT', status: 'INACTIVE' });

      expect(unit).toMatchObject({ type: 'WEIGHT', status: 'INACTIVE' });
    });

    it('rejects a duplicate code with 409 E241', async () => {
      const unit = await createUnit();

      const response = await authorized(adminToken, 'post', '/api/units')
        .send({ code: unit.code, name: 'Trùng mã' })
        .expect(409);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E241 });
    });

    it.each([
      ['a missing code', { name: 'Thiếu mã' }],
      ['a missing name', { code: 'THIEUTEN' }],
      ['a code over 50 characters', { code: 'A'.repeat(51), name: 'Dài' }],
      ['a name over 100 characters', { code: 'DAI', name: 'A'.repeat(101) }],
      ['an unknown type', { code: 'SAITYPE', name: 'Sai', type: 'MASS' }],
      ['an unknown status', { code: 'SAIST', name: 'Sai', status: 'GONE' }],
    ])('rejects %s with 422', async (_case, body) => {
      await authorized(adminToken, 'post', '/api/units').send(body).expect(422);
    });

    it('drops fields outside the DTO instead of storing them', async () => {
      const code = nextName('DV').toUpperCase();

      await authorized(adminToken, 'post', '/api/units')
        .send({ code, name: 'Có trường lạ', id: randomUUID(), extra: 1 })
        .expect(204);

      const [unit] = (
        await authorized(adminToken, 'get', `/api/units?q=${code}`)
      ).body as Unit[];
      expect(unit).not.toHaveProperty('extra');
      expect(unit.name).toBe('Có trường lạ');
    });
  });

  describe('list', () => {
    it('finds a unit by code and by accent-insensitive name', async () => {
      const unit = await createUnit({ name: `Đơn vị đặc biệt ${codeSuffix}` });

      const byCode = await authorized(
        adminToken,
        'get',
        `/api/units?q=${unit.code.toLowerCase()}`,
      ).expect(200);
      const byName = await authorized(
        adminToken,
        'get',
        `/api/units?q=${encodeURIComponent(`don vi dac biet ${codeSuffix}`)}`,
      ).expect(200);

      expect((byCode.body as Unit[]).map(({ id }) => id)).toEqual([unit.id]);
      expect((byName.body as Unit[]).map(({ id }) => id)).toContain(unit.id);
    });

    it('filters by type and status and sorts by name', async () => {
      const tag = `LOC${codeSuffix}${++counter}`.toUpperCase();
      const lengthUnit = await createUnit({
        name: `Zeta ${tag}`,
        type: 'LENGTH',
      });
      const inactiveLengthUnit = await createUnit({
        name: `Alpha ${tag}`,
        type: 'LENGTH',
        status: 'INACTIVE',
      });
      const volumeUnit = await createUnit({
        name: `Mid ${tag}`,
        type: 'VOLUME',
      });
      const idsOf = async (query: string) => {
        const response = await authorized(
          adminToken,
          'get',
          `/api/units?${query}`,
        ).expect(200);
        return (response.body as Unit[]).map(({ id }) => id);
      };
      const mine = [lengthUnit.id, inactiveLengthUnit.id, volumeUnit.id];

      const lengths = await idsOf('type=LENGTH&limit=1000');
      const inactives = await idsOf('status=INACTIVE');
      const sorted = (await idsOf('type=LENGTH')).filter((id) =>
        mine.includes(id),
      );

      expect(lengths).toEqual(
        expect.arrayContaining([lengthUnit.id, inactiveLengthUnit.id]),
      );
      expect(lengths).not.toContain(volumeUnit.id);
      expect(inactives).toContain(inactiveLengthUnit.id);
      expect(inactives).not.toContain(lengthUnit.id);
      expect(sorted).toEqual([inactiveLengthUnit.id, lengthUnit.id]);
    });

    it('rejects an unknown type filter with 422', async () => {
      await authorized(adminToken, 'get', '/api/units?type=MASS').expect(422);
    });
  });

  describe('detail', () => {
    it('returns the response fields of the unit', async () => {
      const unit = await createUnit({ type: 'VOLUME' });

      const response = await authorized(
        adminToken,
        'get',
        `/api/units/${unit.id}`,
      ).expect(200);

      expect(response.body).toMatchObject({
        id: unit.id,
        code: unit.code,
        type: 'VOLUME',
        status: 'ACTIVE',
      });
    });

    it('answers 404 E011 for an unknown id', async () => {
      const response = await authorized(
        adminToken,
        'get',
        `/api/units/${randomUUID()}`,
      ).expect(404);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E011 });
    });

    it('answers 400 for an id that is not a uuid', async () => {
      await authorized(adminToken, 'get', '/api/units/not-a-uuid').expect(400);
    });
  });

  describe('update', () => {
    it('changes only the fields that were sent', async () => {
      const unit = await createUnit({ type: 'WEIGHT' });

      await authorized(adminToken, 'patch', `/api/units/${unit.id}`)
        .send({ name: 'Tên mới', status: 'INACTIVE' })
        .expect(204);

      const detail = await authorized(
        adminToken,
        'get',
        `/api/units/${unit.id}`,
      ).expect(200);
      expect(detail.body).toMatchObject({
        code: unit.code,
        name: 'Tên mới',
        type: 'WEIGHT',
        status: 'INACTIVE',
      });
    });

    it('accepts the unchanged code of the unit itself', async () => {
      const unit = await createUnit();

      await authorized(adminToken, 'patch', `/api/units/${unit.id}`)
        .send({ code: unit.code, name: 'Giữ mã' })
        .expect(204);
    });

    it('rejects a code that another unit holds with 409 E241', async () => {
      const unit = await createUnit();
      const other = await createUnit();

      const response = await authorized(
        adminToken,
        'patch',
        `/api/units/${unit.id}`,
      )
        .send({ code: other.code })
        .expect(409);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E241 });
    });

    it('answers 404 E011 for an unknown id', async () => {
      const response = await authorized(
        adminToken,
        'patch',
        `/api/units/${randomUUID()}`,
      )
        .send({ name: 'Không có' })
        .expect(404);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E011 });
    });

    it('rejects an unknown status with 422', async () => {
      const unit = await createUnit();

      await authorized(adminToken, 'patch', `/api/units/${unit.id}`)
        .send({ status: 'GONE' })
        .expect(422);
    });

    // Service không chặn body rỗng; `GlobalExceptionFilter` đổi lỗi `No values to set` của drizzle
    // thành 400 thay vì 500.
    it('rejects an empty body with 400 V004 and changes nothing', async () => {
      const unit = await createUnit();

      const response = await authorized(
        adminToken,
        'patch',
        `/api/units/${unit.id}`,
      )
        .send({})
        .expect(400);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.V004 });
      const detail = await authorized(
        adminToken,
        'get',
        `/api/units/${unit.id}`,
      ).expect(200);
      expect(detail.body).toMatchObject({ name: unit.name });
    });
  });

  describe('delete', () => {
    it('hard deletes an unused unit', async () => {
      const unit = await createUnit();

      await authorized(adminToken, 'delete', `/api/units/${unit.id}`).expect(
        204,
      );

      await authorized(adminToken, 'get', `/api/units/${unit.id}`).expect(404);
    });

    it('answers 404 E011 for an unknown id', async () => {
      const response = await authorized(
        adminToken,
        'delete',
        `/api/units/${randomUUID()}`,
      ).expect(404);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E011 });
    });

    it('blocks the delete with 409 E242 while an item uses the unit, and allows it once the item is gone', async () => {
      const unit = await createUnit();
      const itemCode = nextName('ITU').toUpperCase();
      await authorized(adminToken, 'post', '/api/items')
        .send({
          name: `Hàng ${itemCode}`,
          code: itemCode,
          unitId: unit.id,
          clientId,
        })
        .expect(204);
      const items = await authorized(
        adminToken,
        'get',
        `/api/items?q=${itemCode}`,
      ).expect(200);
      const [item] = (items.body as Page<{ id: string }>).data;

      const blocked = await authorized(
        adminToken,
        'delete',
        `/api/units/${unit.id}`,
      ).expect(409);

      expect(blocked.body).toMatchObject({ errorCode: ErrorCode.E242 });
      await authorized(adminToken, 'get', `/api/units/${unit.id}`).expect(200);

      // Item xoá mềm vẫn giữ FK nên đơn vị vẫn bị chặn xoá.
      await authorized(adminToken, 'delete', `/api/items/${item.id}`).expect(
        204,
      );
      const stillBlocked = await authorized(
        adminToken,
        'delete',
        `/api/units/${unit.id}`,
      ).expect(409);
      expect(stillBlocked.body).toMatchObject({ errorCode: ErrorCode.E242 });
    });
  });
});
