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

// `file-type` chỉ có bản ESM nên jest không nạp được; file này chỉ cần đoán đúng PDF hay PNG.
jest.mock('../src/api/files/util/file-type', () => ({
  detectFileType: (content: Buffer) =>
    Promise.resolve(
      content.subarray(0, 4).toString() === '%PDF'
        ? { mime: 'application/pdf', ext: 'pdf' }
        : { mime: 'image/png', ext: 'png' },
    ),
}));

type ItemRef = { id: string; code: string; name: string };
type ItemDetail = {
  id: string;
  code: string;
  revision: string;
  name: string;
  type: string;
  status: string;
  note: string | null;
  minStock: number;
  unit: ItemRef;
  client: ItemRef | null;
  supplier: ItemRef | null;
  itemCategory: ItemRef | null;
  creatorBy: { id: string } | null;
  clonedFrom: ItemRef | null;
  image: { id: string; url: string } | null;
  files: { id: string; file: { id: string } }[];
  onHand?: number;
};
type Page<TRecord> = {
  data: TRecord[];
  pagination: {
    limit: number;
    currentPage: number;
    totalRecords: number;
    totalPages: number;
    nextPage?: number;
    previousPage?: number;
  };
};
type ErrorBody = {
  errorCode?: string;
  details?: { property: string; code: string; message: string }[];
};

const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const PDF_CONTENT = Buffer.from('%PDF-1.4\n% e2e');

describe('Items (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let unitId: string;
  let clientId: string;
  let supplierId: string;
  let itemCategoryId: string;
  const tag = `IT${Date.now().toString(36).toUpperCase()}`;
  let counter = 0;

  const authorized = (
    token: string,
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);

  const asAdmin = (method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
    authorized(adminToken, method, path);

  const nextCode = (label: string) => `${tag}-${label}${++counter}`;

  const finishedGoodBody = (code = nextCode('FG')) => ({
    code,
    name: `Khung máy ${code}`,
    unitId,
    clientId,
  });

  const directBody = (code = nextCode('VT')) => ({
    code,
    name: `Bu lông ${code}`,
    type: 'DIRECT',
    unitId,
  });

  const findByCode = async (code: string) => {
    const page = await asAdmin('get', `/api/items?q=${code}&limit=50`).expect(
      200,
    );
    return (page.body as Page<ItemDetail>).data.find(
      (item) => item.code === code,
    );
  };

  const createItem = async (
    body: Record<string, unknown> & { code: string },
  ) => {
    await asAdmin('post', '/api/items').send(body).expect(204);
    return (await findByCode(body.code))!;
  };

  const getDetail = async (itemId: string) =>
    (await asAdmin('get', `/api/items/${itemId}`).expect(200))
      .body as ItemDetail;

  const login = (identifier: string) =>
    request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier, password: '123456' });

  const createTokenWithPermissions = async (permissions: string[]) => {
    const roleCode = `${tag}R${++counter}`;
    await asAdmin('post', '/api/roles')
      .send({ code: roleCode, name: roleCode, permissions })
      .expect(204);
    const roles = await asAdmin('get', `/api/roles?q=${roleCode}`);
    const [role] = roles.body as { id: string }[];

    const profile = await asAdmin('get', '/api/users/me');
    const { departmentId } = profile.body as { departmentId: string };
    const positions = await request(app.getHttpServer()).get(
      `/api/positions?departmentId=${departmentId}&limit=1`,
    );
    const [position] = (positions.body as Page<{ id: string }>).data;

    const username = `${tag}u${++counter}`.toLowerCase();
    await asAdmin('post', '/api/users')
      .send({
        fullName: `Người thử ${username}`,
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
    const loginResponse = await login(username).expect(200);
    return (loginResponse.body as { accessToken: string }).accessToken;
  };

  const uploadFile = async (type: string, content: Buffer, name: string) => {
    const response = await asAdmin('post', `/api/files?type=${type}`)
      .attach('file', content, name)
      .expect(201);
    return (response.body as { id: string }).id;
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

    const units = await asAdmin('get', '/api/units').expect(200);
    unitId = (units.body as { id: string }[])[0].id;
    const clients = await asAdmin('get', '/api/clients?limit=1').expect(200);
    clientId = (clients.body as Page<{ id: string }>).data[0].id;
    const suppliers = await asAdmin('get', '/api/suppliers?limit=1').expect(
      200,
    );
    supplierId = (suppliers.body as Page<{ id: string }>).data[0].id;

    const categoryCode = `${tag}-NHOM`;
    await asAdmin('post', '/api/item-categories')
      .send({ code: categoryCode, name: `Nhóm ${categoryCode}` })
      .expect(204);
    const categories = await asAdmin(
      'get',
      `/api/item-categories?q=${categoryCode}`,
    ).expect(200);
    itemCategoryId = (categories.body as { id: string }[])[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('authentication and permissions', () => {
    const someId = randomUUID();

    // Một vai trò cho mỗi quyền, tạo lười một lần rồi dùng lại cho cả file.
    const tokenByPermissionCache = new Map<string, Promise<string>>();
    const tokenByPermission = (permission: string) => {
      if (!tokenByPermissionCache.has(permission)) {
        tokenByPermissionCache.set(
          permission,
          createTokenWithPermissions([permission]),
        );
      }
      return tokenByPermissionCache.get(permission)!;
    };
    const outsiderTokenPromise = () => tokenByPermission('roles:read');

    const routes = [
      ['get', '/api/items', 'items:read'],
      ['get', '/api/items/options', 'items:read'],
      ['get', '/api/items/export', 'items:read'],
      ['get', '/api/items/import-template', 'items:create'],
      ['post', '/api/items/import', 'items:create'],
      ['get', `/api/items/${someId}`, 'items:read'],
      ['post', '/api/items', 'items:create'],
      ['patch', `/api/items/${someId}`, 'items:update'],
      ['get', `/api/items/${someId}/issues`, 'items:read'],
      ['delete', `/api/items/${someId}`, 'items:delete'],
      ['post', `/api/items/${someId}/copy`, 'items:copy'],
    ] as const;

    it.each(routes)(
      'answers 401 to %s %s without a token',
      async (method, path) => {
        await request(app.getHttpServer())[method](path).expect(401);
      },
    );

    it.each(routes)(
      'answers 401 to %s %s with a malformed token',
      async (method, path) => {
        await authorized('not-a-jwt', method, path).expect(401);
      },
    );

    it.each(routes)(
      'answers 403 to %s %s for a user without any items permission',
      async (method, path) => {
        const outsiderToken = await outsiderTokenPromise();
        await authorized(outsiderToken, method, path).expect(403);
      },
    );

    it.each(routes)(
      'lets a user holding only the permission of %s %s past the guard',
      async (method, path, permission) => {
        const token = await tokenByPermission(permission);
        const response = await authorized(token, method, path).send({
          // Thân hợp lệ để tới được service: tạo thật hoặc 404 vì id không tồn tại.
          ...(path === '/api/items' ? finishedGoodBody() : { revision: 'R9' }),
        });

        expect([401, 403]).not.toContain(response.status);
      },
    );

    it('keeps read-only users out of every write route', async () => {
      const readerToken = await tokenByPermission('items:read');

      await authorized(readerToken, 'get', '/api/items').expect(200);
      await authorized(readerToken, 'get', '/api/items/options').expect(200);
      await authorized(readerToken, 'post', '/api/items')
        .send(finishedGoodBody())
        .expect(403);
      await authorized(readerToken, 'patch', `/api/items/${someId}`)
        .send({ name: 'Mới' })
        .expect(403);
      await authorized(readerToken, 'delete', `/api/items/${someId}`).expect(
        403,
      );
    });
  });

  describe('request validation (422)', () => {
    it.each([
      ['a missing name', { code: 'X1', unitId, clientId }],
      ['a missing unit', { code: 'X1', name: 'Tên', clientId }],
      ['a unit id that is not a uuid', { name: 'Tên', unitId: '123' }],
      ['an unknown type', { name: 'Tên', unitId, type: 'BOM' }],
      ['an unknown status', { name: 'Tên', unitId, status: 'DELETED' }],
      ['a name over 255 characters', { name: 'a'.repeat(256), unitId }],
      [
        'a code over 50 characters',
        { name: 'Tên', unitId, code: 'a'.repeat(51) },
      ],
      ['a negative minimum stock', { name: 'Tên', unitId, minStock: -1 }],
      [
        'a note over 1000 characters',
        { name: 'Tên', unitId, note: 'a'.repeat(1001) },
      ],
      ['a file id that is not a uuid', { name: 'Tên', unitId, fileIds: ['x'] }],
    ])('rejects create with %s', async (_label, body) => {
      const response = await asAdmin('post', '/api/items')
        .send(body)
        .expect(422);

      expect((response.body as ErrorBody).details?.length).toBeGreaterThan(0);
    });

    it('rejects update with a bad field', async () => {
      const item = await createItem(finishedGoodBody());

      await asAdmin('patch', `/api/items/${item.id}`)
        .send({ status: 'BAD', name: 'a'.repeat(256) })
        .expect(422);
    });

    it.each([
      ['limit=0'],
      ['page=0'],
      ['limit=abc'],
      ['status=BAD'],
      ['type=BAD'],
      ['type=FG,BAD'],
      ['clientId=not-a-uuid'],
      ['supplierId=not-a-uuid'],
      ['itemCategoryId=not-a-uuid'],
      ['order=SIDEWAYS'],
    ])('rejects the list query %s', async (query) => {
      await asAdmin('get', `/api/items?${query}`).expect(422);
    });

    it('rejects a bad filter on options and export', async () => {
      await asAdmin('get', '/api/items/options?type=BAD').expect(422);
      await asAdmin('get', '/api/items/export?status=BAD').expect(422);
    });

    it('answers 400 for an id that is not a uuid on every id route', async () => {
      await asAdmin('get', '/api/items/not-a-uuid').expect(400);
      await asAdmin('patch', '/api/items/not-a-uuid').send({}).expect(400);
      await asAdmin('delete', '/api/items/not-a-uuid').expect(400);
      await asAdmin('get', '/api/items/not-a-uuid/issues').expect(400);
      await asAdmin('post', '/api/items/not-a-uuid/copy')
        .send({ revision: 'R2' })
        .expect(400);
    });

    it('drops fields the DTO does not know instead of failing or storing them', async () => {
      const code = nextCode('FG');
      await asAdmin('post', '/api/items')
        .send({ ...finishedGoodBody(code), createdBy: randomUUID(), foo: 'x' })
        .expect(204);

      const item = await getDetail((await findByCode(code))!.id);

      const plainItem = await getDetail(
        (await createItem(finishedGoodBody())).id,
      );
      expect(item.creatorBy?.id).toBe(plainItem.creatorBy?.id);
    });
  });

  describe('code generation', () => {
    it('generates an SP code for a finished good created without a code', async () => {
      const name = `Tự sinh mã ${tag}`;
      await asAdmin('post', '/api/items')
        .send({ name, unitId, clientId })
        .expect(204);

      const page = await asAdmin('get', `/api/items?q=${name}`).expect(200);
      const [item] = (page.body as Page<ItemDetail>).data;

      expect(item.code).toMatch(/^SP\d{4,}$/);
      expect(item.revision).toBe('R01');
      expect(item.type).toBe('FG');
      expect(item.status).toBe('ACTIVE');
    });

    it('continues the SP sequence for the next finished good', async () => {
      const names = [`Dãy số A ${tag}`, `Dãy số B ${tag}`];
      for (const name of names) {
        await asAdmin('post', '/api/items')
          .send({ name, unitId, clientId })
          .expect(204);
      }

      const numbers: number[] = [];
      for (const name of names) {
        const page = await asAdmin('get', `/api/items?q=${name}`).expect(200);
        numbers.push(
          Number((page.body as Page<ItemDetail>).data[0].code.slice(2)),
        );
      }

      expect(numbers[1]).toBeGreaterThan(numbers[0]);
    });

    it('gives parallel creates distinct codes', async () => {
      const names = Array.from(
        { length: 5 },
        (_, index) => `Song song ${index} ${tag}`,
      );

      const responses = await Promise.all(
        names.map((name) =>
          asAdmin('post', '/api/items').send({ name, unitId, clientId }),
        ),
      );

      expect(responses.map((response) => response.status)).toEqual(
        names.map(() => 204),
      );
      const page = await asAdmin('get', `/api/items?q=${tag}&limit=100`).expect(
        200,
      );
      const codes = (page.body as Page<ItemDetail>).data
        .filter((item) => item.name.startsWith('Song song'))
        .map((item) => item.code);
      expect(codes).toHaveLength(5);
      expect(new Set(codes).size).toBe(5);
    });

    it('keeps the code a user typed for a finished good', async () => {
      const code = nextCode('FG');

      const item = await createItem(finishedGoodBody(code));

      expect(item.code).toBe(code);
    });

    it('requires a DIRECT item to carry its own code (400 E276)', async () => {
      const response = await asAdmin('post', '/api/items')
        .send({ name: 'Bu lông không mã', unitId, type: 'DIRECT' })
        .expect(400);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E276 });
    });
  });

  describe('uniqueness of code and revision', () => {
    it('rejects a taken code with the default revision (409 E008)', async () => {
      const code = nextCode('FG');
      await createItem(finishedGoodBody(code));

      const response = await asAdmin('post', '/api/items')
        .send(finishedGoodBody(code))
        .expect(409);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E008 });
    });

    it('treats an explicit R01 as the same revision as the default', async () => {
      const code = nextCode('FG');
      await createItem(finishedGoodBody(code));

      await asAdmin('post', '/api/items')
        .send({ ...finishedGoodBody(code), revision: 'R01' })
        .expect(409);
    });

    it('allows the same code under another revision, and rejects that revision twice', async () => {
      const code = nextCode('FG');
      await createItem(finishedGoodBody(code));

      await asAdmin('post', '/api/items')
        .send({ ...finishedGoodBody(code), revision: 'R02' })
        .expect(204);
      await asAdmin('post', '/api/items')
        .send({ ...finishedGoodBody(code), revision: 'R02' })
        .expect(409);
    });

    it('allows a DIRECT item and a finished good only when their code and revision differ', async () => {
      const code = nextCode('VT');
      await createItem(directBody(code));

      await asAdmin('post', '/api/items')
        .send({ ...finishedGoodBody(code) })
        .expect(409);
    });

    it('rejects an update that collides with another item (409 E008)', async () => {
      const takenCode = nextCode('FG');
      await createItem(finishedGoodBody(takenCode));
      const other = await createItem(finishedGoodBody());

      const response = await asAdmin('patch', `/api/items/${other.id}`)
        .send({ code: takenCode })
        .expect(409);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E008 });
      expect((await getDetail(other.id)).code).toBe(other.code);
    });

    it('rejects a revision change that collides, and accepts a free one', async () => {
      const code = nextCode('FG');
      const first = await createItem(finishedGoodBody(code));
      await asAdmin('post', '/api/items')
        .send({ ...finishedGoodBody(code), revision: 'R02' })
        .expect(204);

      await asAdmin('patch', `/api/items/${first.id}`)
        .send({ revision: 'R02' })
        .expect(409);
      await asAdmin('patch', `/api/items/${first.id}`)
        .send({ revision: 'R03' })
        .expect(204);

      expect((await getDetail(first.id)).revision).toBe('R03');
    });

    it('lets an item be saved again with its own code and revision', async () => {
      const item = await createItem(finishedGoodBody());

      await asAdmin('patch', `/api/items/${item.id}`)
        .send({ code: item.code, revision: item.revision, name: 'Tên khác' })
        .expect(204);
    });

    it('frees the code of a deleted item for reuse', async () => {
      const code = nextCode('FG');
      const deleted = await createItem(finishedGoodBody(code));
      await asAdmin('delete', `/api/items/${deleted.id}`).expect(204);

      const reused = await createItem(finishedGoodBody(code));

      expect(reused.id).not.toBe(deleted.id);
    });
  });

  describe('type and status rules', () => {
    it('requires a client for a finished good (422 E295)', async () => {
      const response = await asAdmin('post', '/api/items')
        .send({ code: nextCode('FG'), name: 'Không khách', unitId })
        .expect(422);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E295 });
    });

    it('does not require a client for a DIRECT item', async () => {
      const item = await createItem(directBody());

      expect(item.client).toBeNull();
      expect(item.type).toBe('DIRECT');
    });

    it('stores the supplier, category and minimum stock of a DIRECT item', async () => {
      const item = await createItem({
        ...directBody(),
        supplierId,
        itemCategoryId,
        minStock: 12.5,
        directGrade: 'SS400',
        specificWeight: 7.85,
      });

      const detail = await getDetail(item.id);

      expect(detail.supplier?.id).toBe(supplierId);
      expect(detail.itemCategory?.id).toBe(itemCategoryId);
      expect(detail.minStock).toBe(12.5);
    });

    it('answers 404 for a unit, client, supplier or category that does not exist', async () => {
      const cases = [
        [{ unitId: randomUUID() }, ErrorCode.E011],
        [{ clientId: randomUUID() }, ErrorCode.E009],
        [{ supplierId: randomUUID() }, ErrorCode.E019],
        [{ itemCategoryId: randomUUID() }, ErrorCode.E323],
      ] as const;

      for (const [override, errorCode] of cases) {
        const response = await asAdmin('post', '/api/items')
          .send({ ...finishedGoodBody(), ...override })
          .expect(404);
        expect(response.body).toMatchObject({ errorCode });
      }
    });

    it('answers 404 on update for a reference that does not exist, leaving the item untouched', async () => {
      const item = await createItem(finishedGoodBody());

      await asAdmin('patch', `/api/items/${item.id}`)
        .send({ name: 'Không đổi', unitId: randomUUID() })
        .expect(404);
      await asAdmin('patch', `/api/items/${item.id}`)
        .send({ itemCategoryId: randomUUID() })
        .expect(404);

      expect((await getDetail(item.id)).name).toBe(item.name);
    });

    it('takes the status given on create and on update, and hides an INACTIVE item from the options only', async () => {
      const code = nextCode('FG');
      const item = await createItem({
        ...finishedGoodBody(code),
        status: 'INACTIVE',
      });
      expect(item.status).toBe('INACTIVE');

      const options = await asAdmin(
        'get',
        `/api/items/options?q=${code}`,
      ).expect(200);
      expect(options.body).toEqual([]);

      await asAdmin('patch', `/api/items/${item.id}`)
        .send({ status: 'ACTIVE' })
        .expect(204);

      const activeOptions = await asAdmin(
        'get',
        `/api/items/options?q=${code}`,
      ).expect(200);
      expect(
        (activeOptions.body as { id: string }[]).map((option) => option.id),
      ).toEqual([item.id]);
    });

    it('clears the supplier, client and category with null', async () => {
      const item = await createItem({
        ...finishedGoodBody(),
        supplierId,
        itemCategoryId,
      });
      expect((await getDetail(item.id)).supplier).not.toBeNull();

      await asAdmin('patch', `/api/items/${item.id}`)
        .send({ supplierId: null, itemCategoryId: null })
        .expect(204);

      const detail = await getDetail(item.id);
      expect(detail.supplier).toBeNull();
      expect(detail.itemCategory).toBeNull();
    });
  });

  describe('detail and update', () => {
    it('returns the relations of the item', async () => {
      const item = await createItem({
        ...finishedGoodBody(),
        note: 'ghi chú',
        supplierId,
      });

      const detail = await getDetail(item.id);

      expect(detail).toMatchObject({
        id: item.id,
        note: 'ghi chú',
        unit: { id: unitId },
        client: { id: clientId },
        supplier: { id: supplierId },
        clonedFrom: null,
        files: [],
        image: null,
      });
      expect(detail.creatorBy).not.toBeNull();
    });

    it('answers 404 E007 for an id that does not exist', async () => {
      const response = await asAdmin(
        'get',
        `/api/items/${randomUUID()}`,
      ).expect(404);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E007 });
    });

    it('answers 404 E007 when updating or deleting an id that does not exist', async () => {
      await asAdmin('patch', `/api/items/${randomUUID()}`)
        .send({ name: 'Mới' })
        .expect(404);
      await asAdmin('delete', `/api/items/${randomUUID()}`).expect(404);
    });

    it('changes only the fields that were sent', async () => {
      const item = await createItem({
        ...finishedGoodBody(),
        note: 'giữ nguyên',
      });

      await asAdmin('patch', `/api/items/${item.id}`)
        .send({ name: 'Tên mới', minStock: 3 })
        .expect(204);

      const detail = await getDetail(item.id);
      expect(detail).toMatchObject({
        name: 'Tên mới',
        minStock: 3,
        note: 'giữ nguyên',
        code: item.code,
      });
    });

    it('clears a nullable text field with null', async () => {
      const item = await createItem({ ...finishedGoodBody(), note: 'xoá đi' });

      await asAdmin('patch', `/api/items/${item.id}`)
        .send({ note: null })
        .expect(204);

      expect((await getDetail(item.id)).note).toBeNull();
    });

    it('accepts an empty body without changing anything', async () => {
      const item = await createItem(finishedGoodBody());

      await asAdmin('patch', `/api/items/${item.id}`).send({}).expect(204);

      expect((await getDetail(item.id)).name).toBe(item.name);
    });

    it('does not let an update reach a deleted item', async () => {
      const item = await createItem(finishedGoodBody());
      await asAdmin('delete', `/api/items/${item.id}`).expect(204);

      await asAdmin('patch', `/api/items/${item.id}`)
        .send({ name: 'Mới' })
        .expect(404);
    });
  });

  describe('image and attachments', () => {
    let imageFileId: string;
    let firstDocumentId: string;
    let secondDocumentId: string;

    beforeAll(async () => {
      imageFileId = await uploadFile('PRODUCT_IMAGE', PNG_SIGNATURE, 'anh.png');
      firstDocumentId = await uploadFile(
        'ITEM_DOCUMENT',
        PDF_CONTENT,
        'ban-ve-1.pdf',
      );
      secondDocumentId = await uploadFile(
        'ITEM_DOCUMENT',
        PDF_CONTENT,
        'ban-ve-2.pdf',
      );
    });

    it('stores the image and the attachments sent on create', async () => {
      const item = await createItem({
        ...finishedGoodBody(),
        imageFileId,
        fileIds: [firstDocumentId, secondDocumentId],
      });

      const detail = await getDetail(item.id);

      expect(detail.image?.id).toBe(imageFileId);
      expect(detail.image?.url).toEqual(expect.any(String));
      expect(detail.files.map((link) => link.file.id).sort()).toEqual(
        [firstDocumentId, secondDocumentId].sort(),
      );
    });

    it('replaces all attachments on update, clears them with [], and leaves them when fileIds is absent', async () => {
      const item = await createItem({
        ...finishedGoodBody(),
        fileIds: [firstDocumentId, secondDocumentId],
      });

      await asAdmin('patch', `/api/items/${item.id}`)
        .send({ fileIds: [secondDocumentId] })
        .expect(204);
      expect(
        (await getDetail(item.id)).files.map((link) => link.file.id),
      ).toEqual([secondDocumentId]);

      await asAdmin('patch', `/api/items/${item.id}`)
        .send({ name: 'Chỉ đổi tên' })
        .expect(204);
      expect((await getDetail(item.id)).files).toHaveLength(1);

      await asAdmin('patch', `/api/items/${item.id}`)
        .send({ fileIds: [] })
        .expect(204);
      expect((await getDetail(item.id)).files).toEqual([]);
    });

    it('swaps and clears the image', async () => {
      const item = await createItem({ ...finishedGoodBody(), imageFileId });
      const otherImageId = await uploadFile(
        'PRODUCT_IMAGE',
        PNG_SIGNATURE,
        'anh-khac.png',
      );

      await asAdmin('patch', `/api/items/${item.id}`)
        .send({ imageFileId: otherImageId })
        .expect(204);
      expect((await getDetail(item.id)).image?.id).toBe(otherImageId);

      await asAdmin('patch', `/api/items/${item.id}`)
        .send({ imageFileId: null })
        .expect(204);

      expect((await getDetail(item.id)).image).toBeNull();
    });

    it('answers 404 E042 for an unknown file id and writes nothing', async () => {
      const code = nextCode('FG');

      const response = await asAdmin('post', '/api/items')
        .send({ ...finishedGoodBody(code), fileIds: [randomUUID()] })
        .expect(404);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E042 });
      expect(await findByCode(code)).toBeUndefined();
    });

    it('answers 404 E042 for an unknown image id on update and keeps the item as it was', async () => {
      const item = await createItem({
        ...finishedGoodBody(),
        fileIds: [firstDocumentId],
      });

      await asAdmin('patch', `/api/items/${item.id}`)
        .send({ name: 'Không đổi', imageFileId: randomUUID() })
        .expect(404);

      const detail = await getDetail(item.id);
      expect(detail.name).toBe(item.name);
      expect(detail.files).toHaveLength(1);
    });

    it('keeps the attachment list of the item when an update sends a bad file id', async () => {
      const item = await createItem({
        ...finishedGoodBody(),
        fileIds: [firstDocumentId],
      });

      await asAdmin('patch', `/api/items/${item.id}`)
        .send({ fileIds: [secondDocumentId, randomUUID()] })
        .expect(404);

      expect(
        (await getDetail(item.id)).files.map((link) => link.file.id),
      ).toEqual([firstDocumentId]);
    });

    it.todo(
      'POST /api/items với fileIds lặp một id: kỳ vọng loại trùng hoặc 422, thực tế 409 E008 (mã trùng) vì uq_item_files_item_file bị bắt nhầm bởi backstop 23505',
    );
  });

  describe('list filters, search, paging and order', () => {
    const listTag = `${tag}L`;
    let finishedGoodAccented: ItemDetail;
    let finishedGoodInactive: ItemDetail;
    let directWithSupplier: ItemDetail;
    let directPlain: ItemDetail;

    beforeAll(async () => {
      finishedGoodAccented = await createItem({
        code: `${listTag}-A`,
        name: `Khung máy hàn ${listTag}`,
        unitId,
        clientId,
      });
      finishedGoodInactive = await createItem({
        code: `${listTag}-B`,
        name: `Vỏ tủ ${listTag}`,
        unitId,
        clientId,
        status: 'INACTIVE',
      });
      directWithSupplier = await createItem({
        code: `${listTag}-C`,
        name: `Bu lông ${listTag}`,
        type: 'DIRECT',
        unitId,
        supplierId,
        itemCategoryId,
      });
      directPlain = await createItem({
        code: `${listTag}-D`,
        name: `Đai ốc ${listTag}`,
        type: 'DIRECT',
        unitId,
      });
    });

    const listIds = async (query: string) => {
      const page = await asAdmin(
        'get',
        `/api/items?q=${listTag}&limit=100${query}`,
      ).expect(200);
      return (page.body as Page<ItemDetail>).data.map((item) => item.id);
    };

    it('lists my four items newest first', async () => {
      const ids = await listIds('');

      expect(ids).toEqual([
        directPlain.id,
        directWithSupplier.id,
        finishedGoodInactive.id,
        finishedGoodAccented.id,
      ]);
    });

    it('matches the code, the name and the revision', async () => {
      const byCode = await asAdmin('get', `/api/items?q=${listTag}-C`).expect(
        200,
      );
      expect(
        (byCode.body as Page<ItemDetail>).data.map((item) => item.id),
      ).toEqual([directWithSupplier.id]);

      const byName = await asAdmin(
        'get',
        `/api/items?q=Vỏ tủ ${listTag}`,
      ).expect(200);
      expect(
        (byName.body as Page<ItemDetail>).data.map((item) => item.id),
      ).toEqual([finishedGoodInactive.id]);

      const code = nextCode('REV');
      const revised = await createItem({
        ...finishedGoodBody(code),
        revision: `RZ${tag}`,
      });
      const byRevision = await asAdmin('get', `/api/items?q=RZ${tag}`).expect(
        200,
      );
      expect(
        (byRevision.body as Page<ItemDetail>).data.map((item) => item.id),
      ).toEqual([revised.id]);
    });

    it('searches without caring for accents or case', async () => {
      const page = await asAdmin(
        'get',
        `/api/items?q=${encodeURIComponent(`khung may han ${listTag.toLowerCase()}`)}`,
      ).expect(200);

      expect(
        (page.body as Page<ItemDetail>).data.map((item) => item.id),
      ).toEqual([finishedGoodAccented.id]);
    });

    it('answers an empty page for a keyword nothing matches', async () => {
      const page = await asAdmin('get', `/api/items?q=${tag}-KHONGCO`).expect(
        200,
      );

      expect((page.body as Page<ItemDetail>).data).toEqual([]);
      expect((page.body as Page<ItemDetail>).pagination.totalRecords).toBe(0);
    });

    it('filters by type, with one value or a comma list', async () => {
      expect((await listIds('&type=FG')).sort()).toEqual(
        [finishedGoodAccented.id, finishedGoodInactive.id].sort(),
      );
      expect((await listIds('&type=DIRECT')).sort()).toEqual(
        [directWithSupplier.id, directPlain.id].sort(),
      );
      expect(await listIds('&type=FG,DIRECT')).toHaveLength(4);
    });

    it('filters by status', async () => {
      expect(await listIds('&status=INACTIVE')).toEqual([
        finishedGoodInactive.id,
      ]);
      expect(await listIds('&status=ACTIVE')).toHaveLength(3);
    });

    it('filters by client, supplier and item category', async () => {
      expect((await listIds(`&clientId=${clientId}`)).sort()).toEqual(
        [finishedGoodAccented.id, finishedGoodInactive.id].sort(),
      );
      expect(await listIds(`&supplierId=${supplierId}`)).toEqual([
        directWithSupplier.id,
      ]);
      expect(await listIds(`&itemCategoryId=${itemCategoryId}`)).toEqual([
        directWithSupplier.id,
      ]);
    });

    it('combines filters with AND', async () => {
      expect(
        await listIds(`&type=DIRECT&status=ACTIVE&supplierId=${supplierId}`),
      ).toEqual([directWithSupplier.id]);
      expect(await listIds(`&type=FG&supplierId=${supplierId}`)).toEqual([]);
    });

    it('pages the matches and reports the totals', async () => {
      const firstPage = await asAdmin(
        'get',
        `/api/items?q=${listTag}&limit=3&page=1`,
      ).expect(200);
      const secondPage = await asAdmin(
        'get',
        `/api/items?q=${listTag}&limit=3&page=2`,
      ).expect(200);
      const beyondPage = await asAdmin(
        'get',
        `/api/items?q=${listTag}&limit=3&page=3`,
      ).expect(200);

      const first = firstPage.body as Page<ItemDetail>;
      const second = secondPage.body as Page<ItemDetail>;
      expect(first.data).toHaveLength(3);
      expect(first.pagination).toMatchObject({
        limit: 3,
        currentPage: 1,
        totalRecords: 4,
        totalPages: 2,
        nextPage: 2,
      });
      expect(second.data).toHaveLength(1);
      expect(second.pagination).toMatchObject({
        currentPage: 2,
        totalRecords: 4,
        previousPage: 1,
      });
      expect([...first.data, ...second.data].map((item) => item.id)).toEqual(
        await listIds(''),
      );
      expect((beyondPage.body as Page<ItemDetail>).data).toEqual([]);
      expect(
        (beyondPage.body as Page<ItemDetail>).pagination.totalRecords,
      ).toBe(4);
    });

    it('counts the matches, not the page, when the page is smaller', async () => {
      const page = await asAdmin(
        'get',
        `/api/items?q=${listTag}&limit=1`,
      ).expect(200);

      expect((page.body as Page<ItemDetail>).pagination).toMatchObject({
        totalRecords: 4,
        totalPages: 4,
      });
    });

    it('leaves a deleted item out of the list and the total', async () => {
      const doomed = await createItem({
        code: `${listTag}-Z`,
        name: `Sắp xoá ${listTag}`,
        unitId,
        clientId,
      });
      expect(await listIds('')).toContain(doomed.id);

      await asAdmin('delete', `/api/items/${doomed.id}`).expect(204);

      expect(await listIds('')).not.toContain(doomed.id);
      const page = await asAdmin('get', `/api/items?q=${listTag}`).expect(200);
      expect((page.body as Page<ItemDetail>).pagination.totalRecords).toBe(4);
    });

    it('adds onHand only when withOnHand is requested, zero for an item without stock', async () => {
      const plain = await asAdmin('get', `/api/items?q=${listTag}-D`).expect(
        200,
      );
      const counted = await asAdmin(
        'get',
        `/api/items?q=${listTag}-D&withOnHand=true`,
      ).expect(200);

      expect((plain.body as Page<ItemDetail>).data[0].onHand).toBeUndefined();
      expect((counted.body as Page<ItemDetail>).data[0].onHand).toBe(0);
    });

    it('ignores the order query: the list is always newest first', async () => {
      const ascending = await listIds('&order=ASC');
      const descending = await listIds('&order=DESC');

      expect(ascending).toEqual(descending);
    });
  });

  describe('options for dropdowns', () => {
    const optionsTag = `${tag}O`;

    beforeAll(async () => {
      await createItem({
        code: `${optionsTag}-1`,
        name: `Zeta ${optionsTag}`,
        unitId,
        clientId,
      });
      await createItem({
        code: `${optionsTag}-2`,
        name: `Alpha ${optionsTag}`,
        type: 'DIRECT',
        unitId,
      });
      await createItem({
        code: `${optionsTag}-3`,
        name: `Mid ${optionsTag}`,
        unitId,
        clientId,
        status: 'INACTIVE',
      });
    });

    it('returns a plain array of ACTIVE items sorted by name, with four fields only', async () => {
      const response = await asAdmin(
        'get',
        `/api/items/options?q=${optionsTag}`,
      ).expect(200);

      const options = response.body as Record<string, unknown>[];
      expect(options.map((option) => option.name)).toEqual([
        `Alpha ${optionsTag}`,
        `Zeta ${optionsTag}`,
      ]);
      expect(Object.keys(options[0]).sort()).toEqual([
        'code',
        'id',
        'name',
        'revision',
      ]);
    });

    it('filters by type', async () => {
      const finishedGoods = await asAdmin(
        'get',
        `/api/items/options?q=${optionsTag}&type=FG`,
      ).expect(200);
      const materials = await asAdmin(
        'get',
        `/api/items/options?q=${optionsTag}&type=DIRECT`,
      ).expect(200);

      expect(
        (finishedGoods.body as { name: string }[]).map((option) => option.name),
      ).toEqual([`Zeta ${optionsTag}`]);
      expect(
        (materials.body as { name: string }[]).map((option) => option.name),
      ).toEqual([`Alpha ${optionsTag}`]);
    });

    it('caps the answer at 100 options', async () => {
      const capTag = `${tag}CAP`;
      const bodies = Array.from({ length: 101 }, (_, index) => ({
        code: `${capTag}-${index}`,
        name: `Vật tư ${capTag} ${index}`,
        type: 'DIRECT',
        unitId,
      }));
      for (let start = 0; start < bodies.length; start += 20) {
        await Promise.all(
          bodies
            .slice(start, start + 20)
            .map((body) =>
              asAdmin('post', '/api/items').send(body).expect(204),
            ),
        );
      }

      const response = await asAdmin(
        'get',
        `/api/items/options?q=${capTag}`,
      ).expect(200);

      expect(response.body as unknown[]).toHaveLength(100);
    }, 60_000);
  });

  describe('delete', () => {
    it('soft-deletes the item: gone from the detail and the list, and a second delete is 404', async () => {
      const item = await createItem(finishedGoodBody());

      await asAdmin('delete', `/api/items/${item.id}`).expect(204);

      await asAdmin('get', `/api/items/${item.id}`).expect(404);
      expect(await findByCode(item.code)).toBeUndefined();
      await asAdmin('delete', `/api/items/${item.id}`).expect(404);
    });
  });
});
