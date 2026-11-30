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

type ItemCategory = {
  id: string;
  code: string;
  name: string;
  description: string | null;
};
type Page<TRecord> = { data: TRecord[] };

describe('Item categories (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let departmentId: string;
  let positionId: string;
  let unitId: string;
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
    const roleCode = nextName('ICR').toUpperCase();
    await authorized(adminToken, 'post', '/api/roles')
      .send({ code: roleCode, name: roleCode, permissions })
      .expect(204);
    const roles = await authorized(
      adminToken,
      'get',
      `/api/roles?q=${roleCode}`,
    );
    const [role] = roles.body as { id: string }[];

    const username = nextName('icu');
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

  const createItemCategory = async (
    overrides: Partial<{ name: string; description: string }> = {},
  ) => {
    const code = nextName('NVT').toUpperCase();
    const body = { code, name: `Nhóm ${code}`, ...overrides };
    await authorized(adminToken, 'post', '/api/item-categories')
      .send(body)
      .expect(204);
    const found = await authorized(
      adminToken,
      'get',
      `/api/item-categories?q=${code}`,
    ).expect(200);
    return (found.body as ItemCategory[])[0];
  };

  // Vật tư DIRECT gắn nhóm; trả id để xoá mềm hoặc gỡ nhóm.
  const createDirectItem = async (itemCategoryId: string) => {
    const code = nextName('VT').toUpperCase();
    await authorized(adminToken, 'post', '/api/items')
      .send({
        name: `Vật tư ${code}`,
        code,
        type: 'DIRECT',
        unitId,
        itemCategoryId,
      })
      .expect(204);
    const found = await authorized(
      adminToken,
      'get',
      `/api/items?q=${code}`,
    ).expect(200);
    return (found.body as Page<{ id: string }>).data[0].id;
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
    const units = await request(app.getHttpServer())
      .get('/api/units')
      .expect(200);
    unitId = (units.body as { id: string }[])[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('access control', () => {
    it('keeps the read routes public and rejects the write routes without a token', async () => {
      const category = await createItemCategory();
      const server = request(app.getHttpServer());

      await server.get('/api/item-categories').expect(200);
      await server.get(`/api/item-categories/${category.id}`).expect(200);
      await server.post('/api/item-categories').send({}).expect(401);
      await server
        .patch(`/api/item-categories/${category.id}`)
        .send({})
        .expect(401);
      await server.delete(`/api/item-categories/${category.id}`).expect(401);
    });

    it('rejects each write route with 403 when the user lacks its permission', async () => {
      const category = await createItemCategory();
      const readerToken = await createTokenWithPermissions(['items:read']);
      const creatorToken = await createTokenWithPermissions(['items:create']);
      const path = `/api/item-categories/${category.id}`;

      await authorized(readerToken, 'post', '/api/item-categories')
        .send({ code: nextName('X'), name: 'X' })
        .expect(403);
      await authorized(readerToken, 'patch', path)
        .send({ name: 'Đổi' })
        .expect(403);
      await authorized(readerToken, 'delete', path).expect(403);
      // `items:create` không thay được `items:update` ở sửa và xoá.
      await authorized(creatorToken, 'patch', path)
        .send({ name: 'Đổi' })
        .expect(403);
      await authorized(creatorToken, 'delete', path).expect(403);
    });

    it('lets a user with the matching permission write', async () => {
      const creatorToken = await createTokenWithPermissions(['items:create']);
      const updaterToken = await createTokenWithPermissions(['items:update']);
      const code = nextName('NVT').toUpperCase();

      await authorized(creatorToken, 'post', '/api/item-categories')
        .send({ code, name: 'Nhóm cấp quyền' })
        .expect(204);
      const [category] = (
        await authorized(adminToken, 'get', `/api/item-categories?q=${code}`)
      ).body as ItemCategory[];
      await authorized(
        updaterToken,
        'patch',
        `/api/item-categories/${category.id}`,
      )
        .send({ name: 'Đã đổi' })
        .expect(204);
      await authorized(
        updaterToken,
        'delete',
        `/api/item-categories/${category.id}`,
      ).expect(204);
    });
  });

  describe('create', () => {
    it('stores the category with its description', async () => {
      const category = await createItemCategory({
        description: 'Ghi chú nhóm',
      });

      expect(category).toMatchObject({ description: 'Ghi chú nhóm' });
    });

    it('trims the code and the name', async () => {
      const code = nextName('NVT').toUpperCase();

      await authorized(adminToken, 'post', '/api/item-categories')
        .send({ code: `  ${code}  `, name: '  Nhóm cắt khoảng trắng  ' })
        .expect(204);

      const [category] = (
        await authorized(adminToken, 'get', `/api/item-categories?q=${code}`)
      ).body as ItemCategory[];
      expect(category).toMatchObject({
        code,
        name: 'Nhóm cắt khoảng trắng',
      });
    });

    it('rejects a duplicate code with 409 E324', async () => {
      const category = await createItemCategory();

      const response = await authorized(
        adminToken,
        'post',
        '/api/item-categories',
      )
        .send({ code: category.code, name: 'Trùng mã' })
        .expect(409);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E324 });
    });

    it.each([
      ['a missing code', { name: 'Thiếu mã' }],
      ['a missing name', { code: 'THIEUTEN' }],
      ['a code over 50 characters', { code: 'A'.repeat(51), name: 'Dài' }],
      ['a name over 255 characters', { code: 'DAI', name: 'A'.repeat(256) }],
      [
        'a description over 500 characters',
        { code: 'DAI2', name: 'Dài', description: 'A'.repeat(501) },
      ],
    ])('rejects %s with 422', async (_case, body) => {
      await authorized(adminToken, 'post', '/api/item-categories')
        .send(body)
        .expect(422);
    });
  });

  describe('list', () => {
    it('finds a category by code and by accent-insensitive name, sorted by name', async () => {
      const tag = nextName('LOC').toUpperCase();
      const zeta = await createItemCategory({ name: `Zeta nhóm ${tag}` });
      const alpha = await createItemCategory({ name: `Alpha nhóm ${tag}` });

      const byCode = await authorized(
        adminToken,
        'get',
        `/api/item-categories?q=${zeta.code.toLowerCase()}`,
      ).expect(200);
      const byName = await authorized(
        adminToken,
        'get',
        `/api/item-categories?q=${encodeURIComponent(`nhom ${tag.toLowerCase()}`)}`,
      ).expect(200);

      expect((byCode.body as ItemCategory[]).map(({ id }) => id)).toEqual([
        zeta.id,
      ]);
      expect((byName.body as ItemCategory[]).map(({ id }) => id)).toEqual([
        alpha.id,
        zeta.id,
      ]);
    });

    it('returns an empty list when nothing matches', async () => {
      const response = await authorized(
        adminToken,
        'get',
        `/api/item-categories?q=khongco${codeSuffix}`,
      ).expect(200);

      expect(response.body).toEqual([]);
    });
  });

  describe('detail', () => {
    it('returns the response fields of the category', async () => {
      const category = await createItemCategory({ description: 'Mô tả' });

      const response = await authorized(
        adminToken,
        'get',
        `/api/item-categories/${category.id}`,
      ).expect(200);

      expect(response.body).toMatchObject({
        id: category.id,
        code: category.code,
        description: 'Mô tả',
      });
    });

    it('answers 404 E323 for an unknown id', async () => {
      const response = await authorized(
        adminToken,
        'get',
        `/api/item-categories/${randomUUID()}`,
      ).expect(404);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E323 });
    });

    it('answers 400 for an id that is not a uuid', async () => {
      await authorized(
        adminToken,
        'get',
        '/api/item-categories/not-a-uuid',
      ).expect(400);
    });
  });

  describe('update', () => {
    it('changes only the fields that were sent and can clear the description', async () => {
      const category = await createItemCategory({ description: 'Có mô tả' });

      await authorized(
        adminToken,
        'patch',
        `/api/item-categories/${category.id}`,
      )
        .send({ name: 'Tên mới', description: null })
        .expect(204);

      const detail = await authorized(
        adminToken,
        'get',
        `/api/item-categories/${category.id}`,
      ).expect(200);
      expect(detail.body).toMatchObject({
        code: category.code,
        name: 'Tên mới',
        description: null,
      });
    });

    it('accepts the unchanged code of the category itself', async () => {
      const category = await createItemCategory();

      await authorized(
        adminToken,
        'patch',
        `/api/item-categories/${category.id}`,
      )
        .send({ code: category.code, name: 'Giữ mã' })
        .expect(204);
    });

    it('rejects a code that another category holds with 409 E324', async () => {
      const category = await createItemCategory();
      const other = await createItemCategory();

      const response = await authorized(
        adminToken,
        'patch',
        `/api/item-categories/${category.id}`,
      )
        .send({ code: other.code })
        .expect(409);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E324 });
    });

    it('answers 404 E323 for an unknown id', async () => {
      const response = await authorized(
        adminToken,
        'patch',
        `/api/item-categories/${randomUUID()}`,
      )
        .send({ name: 'Không có' })
        .expect(404);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E323 });
    });

    it('rejects a name over 255 characters with 422', async () => {
      const category = await createItemCategory();

      await authorized(
        adminToken,
        'patch',
        `/api/item-categories/${category.id}`,
      )
        .send({ name: 'A'.repeat(256) })
        .expect(422);
    });

    it('accepts an empty body and changes nothing', async () => {
      const category = await createItemCategory();

      await authorized(
        adminToken,
        'patch',
        `/api/item-categories/${category.id}`,
      )
        .send({})
        .expect(204);

      const detail = await authorized(
        adminToken,
        'get',
        `/api/item-categories/${category.id}`,
      ).expect(200);
      expect(detail.body).toMatchObject({ name: category.name });
    });
  });

  describe('delete', () => {
    it('hard deletes an unused category', async () => {
      const category = await createItemCategory();

      await authorized(
        adminToken,
        'delete',
        `/api/item-categories/${category.id}`,
      ).expect(204);

      await authorized(
        adminToken,
        'get',
        `/api/item-categories/${category.id}`,
      ).expect(404);
    });

    it('answers 404 E323 for an unknown id', async () => {
      const response = await authorized(
        adminToken,
        'delete',
        `/api/item-categories/${randomUUID()}`,
      ).expect(404);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E323 });
    });

    it('blocks the delete with 409 E325 while an item uses the category, even a soft-deleted one', async () => {
      const category = await createItemCategory();
      const itemId = await createDirectItem(category.id);
      const path = `/api/item-categories/${category.id}`;

      const blocked = await authorized(adminToken, 'delete', path).expect(409);
      expect(blocked.body).toMatchObject({ errorCode: ErrorCode.E325 });

      // Item xoá mềm vẫn giữ FK nên nhóm vẫn bị chặn xoá.
      await authorized(adminToken, 'delete', `/api/items/${itemId}`).expect(
        204,
      );
      const stillBlocked = await authorized(adminToken, 'delete', path).expect(
        409,
      );
      expect(stillBlocked.body).toMatchObject({ errorCode: ErrorCode.E325 });
      await authorized(adminToken, 'get', path).expect(200);
    });

    it('allows the delete once the item no longer points at the category', async () => {
      const category = await createItemCategory();
      const itemId = await createDirectItem(category.id);
      await authorized(adminToken, 'patch', `/api/items/${itemId}`)
        .send({ itemCategoryId: null })
        .expect(204);

      await authorized(
        adminToken,
        'delete',
        `/api/item-categories/${category.id}`,
      ).expect(204);
    });
  });
});
