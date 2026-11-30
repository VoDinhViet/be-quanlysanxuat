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

// `file-type` chỉ có bản ESM nên jest không nạp được; file này chỉ cần nhận ra ảnh PNG.
jest.mock('../src/api/files/util/file-type', () => ({
  detectFileType: () => Promise.resolve({ mime: 'image/png', ext: 'png' }),
}));

type ItemSummary = { id: string; code: string };
type BomNode = { id: string; code: string; itemId: string | null };
type IssueRow = {
  itemId: string;
  code: string;
  revision: string;
  name: string;
  unit: { id: string; code: string; name: string };
  image: { id: string; url: string } | null;
  requiredQty: number;
};
type Page<TRecord> = {
  data: TRecord[];
  pagination: { totalRecords: number; totalPages: number; currentPage: number };
};

const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

describe('Item issues: exploded direct demand (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let unitId: string;
  let clientId: string;
  let imageFileId: string;
  const tag = `IS${Date.now().toString(36).toUpperCase()}`;
  let counter = 0;

  const asAdmin = (method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${adminToken}`);

  const nextCode = (label: string) => `${tag}-${label}${++counter}`;

  const findByCode = async (code: string) => {
    const page = await asAdmin('get', `/api/items?q=${code}&limit=50`).expect(
      200,
    );
    return (page.body as Page<ItemSummary>).data.find(
      (item) => item.code === code,
    )!;
  };

  const createFinishedGood = async (name = 'Thành phẩm thử') => {
    const code = nextCode('FG');
    await asAdmin('post', '/api/items')
      .send({ code, name, unitId, clientId })
      .expect(204);
    return findByCode(code);
  };

  const createMaterial = async (label: string, extra: object = {}) => {
    const code = nextCode(label);
    await asAdmin('post', '/api/items')
      .send({ code, name: `Vật tư ${code}`, type: 'DIRECT', unitId, ...extra })
      .expect(204);
    return findByCode(code);
  };

  const getBom = async (itemId: string) =>
    (await asAdmin('get', `/api/items/${itemId}/bom`).expect(200))
      .body as BomNode[];

  const addNode = async (itemId: string, body: object, label: string) => {
    await asAdmin('post', `/api/items/${itemId}/bom/items`)
      .send(body)
      .expect(204);
    const tree = await getBom(itemId);
    return tree.find((node) => node.code === label)!;
  };

  const addComponent = (
    itemId: string,
    code: string,
    quantity: number,
    parentId?: string,
  ) =>
    addNode(
      itemId,
      { type: 'COMPONENT', code, name: code, quantity, parentId },
      code,
    );

  const addMaterialLeaf = async (
    itemId: string,
    material: ItemSummary,
    quantity: number,
    options: { parentId?: string; isOffStructure?: boolean } = {},
  ) => {
    await asAdmin('post', `/api/items/${itemId}/bom/items`)
      .send({ type: 'DIRECT', itemId: material.id, quantity, ...options })
      .expect(204);
    return (await getBom(itemId)).find((node) => node.itemId === material.id)!;
  };

  const getIssues = async (itemId: string, query = '') =>
    (await asAdmin('get', `/api/items/${itemId}/issues?${query}`).expect(200))
      .body as Page<IssueRow>;

  const requiredQtyByCode = (page: Page<IssueRow>) =>
    Object.fromEntries(
      page.data.map((issue) => [issue.code, issue.requiredQty]),
    );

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

    const units = await asAdmin('get', '/api/units').expect(200);
    unitId = (units.body as { id: string }[])[0].id;
    const clients = await asAdmin('get', '/api/clients?limit=1').expect(200);
    clientId = (clients.body as Page<{ id: string }>).data[0].id;
    const upload = await asAdmin('post', '/api/files?type=PRODUCT_IMAGE')
      .attach('file', PNG_SIGNATURE, 'anh.png')
      .expect(201);
    imageFileId = (upload.body as { id: string }).id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('explosion', () => {
    let finishedGood: ItemSummary;
    let bolt: ItemSummary;
    let nut: ItemSummary;
    let washer: ItemSummary;

    beforeAll(async () => {
      finishedGood = await createFinishedGood();
      bolt = await createMaterial('A', { imageFileId });
      nut = await createMaterial('B');
      washer = await createMaterial('C');

      // Cây: KHUNG(x2) > THANH(x3) > bolt(x0.5); KHUNG có thêm nut ngoài cấu trúc (x1.25);
      // VO(x4) > bolt(x1); washer ngay dưới Cấp 0 ngoài cấu trúc (x0.1).
      const frame = await addComponent(finishedGood.id, 'KHUNG', 2);
      const bar = await addComponent(finishedGood.id, 'THANH', 3, frame.id);
      await addMaterialLeaf(finishedGood.id, bolt, 0.5, { parentId: bar.id });
      await addMaterialLeaf(finishedGood.id, nut, 1.25, {
        parentId: frame.id,
        isOffStructure: true,
      });
      const shell = await addComponent(finishedGood.id, 'VO', 4);
      await asAdmin('post', `/api/items/${finishedGood.id}/bom/items`)
        .send({
          type: 'DIRECT',
          itemId: bolt.id,
          quantity: 1,
          parentId: shell.id,
        })
        .expect(204);
      await addMaterialLeaf(finishedGood.id, washer, 0.1, {
        isOffStructure: true,
      });
    });

    it('multiplies the quantities down the chain and merges one material found in several places', async () => {
      const page = await getIssues(finishedGood.id);

      expect(requiredQtyByCode(page)).toEqual({
        [bolt.code]: 7,
        [nut.code]: 2.5,
        [washer.code]: 0.1,
      });
      expect(page.pagination.totalRecords).toBe(3);
    });

    it('returns only the response fields, sorted by code', async () => {
      const page = await getIssues(finishedGood.id);

      expect(page.data.map((issue) => issue.code)).toEqual(
        [bolt.code, nut.code, washer.code].sort(),
      );
      expect(Object.keys(page.data[0]).sort()).toEqual([
        'code',
        'image',
        'itemId',
        'name',
        'requiredQty',
        'revision',
        'unit',
      ]);
      expect(page.data[0]).toMatchObject({
        itemId: bolt.id,
        revision: 'R01',
        unit: { id: unitId },
      });
    });

    it('shows the image of a material that has one and null for one that has not', async () => {
      const page = await getIssues(finishedGood.id);

      const withImage = page.data.find((issue) => issue.itemId === bolt.id)!;
      const withoutImage = page.data.find((issue) => issue.itemId === nut.id)!;
      expect(withImage.image?.id).toBe(imageFileId);
      expect(withImage.image?.url).toEqual(expect.any(String));
      expect(withoutImage.image).toBeNull();
    });

    it('searches the materials by code or name without caring for accents', async () => {
      const byCode = await getIssues(
        finishedGood.id,
        `q=${encodeURIComponent(nut.code)}`,
      );
      expect(byCode.data.map((issue) => issue.itemId)).toEqual([nut.id]);
      expect(byCode.pagination.totalRecords).toBe(1);

      const byName = await getIssues(
        finishedGood.id,
        `q=${encodeURIComponent(`vat tu ${washer.code}`.toLowerCase())}`,
      );
      expect(byName.data.map((issue) => issue.itemId)).toEqual([washer.id]);

      const nothing = await getIssues(finishedGood.id, `q=${tag}-KHONGCO`);
      expect(nothing.data).toEqual([]);
      expect(nothing.pagination.totalRecords).toBe(0);
    });

    it('pages the merged rows', async () => {
      const first = await getIssues(finishedGood.id, 'limit=2&page=1');
      const second = await getIssues(finishedGood.id, 'limit=2&page=2');
      const beyond = await getIssues(finishedGood.id, 'limit=2&page=3');

      expect(first.data).toHaveLength(2);
      expect(first.pagination).toMatchObject({
        totalRecords: 3,
        totalPages: 2,
        currentPage: 1,
      });
      expect(second.data).toHaveLength(1);
      expect(
        [...first.data, ...second.data].map((issue) => issue.code),
      ).toEqual([bolt.code, nut.code, washer.code].sort());
      expect(beyond.data).toEqual([]);
      expect(beyond.pagination.totalRecords).toBe(3);
    });

    it('follows a quantity edit of a node', async () => {
      const target = await createFinishedGood();
      const frame = await addComponent(target.id, 'KHUNG', 2);
      const leaf = await addMaterialLeaf(target.id, bolt, 3, {
        parentId: frame.id,
      });
      expect((await getIssues(target.id)).data[0].requiredQty).toBe(6);

      await asAdmin('patch', `/api/items/${target.id}/bom/items/${leaf.id}`)
        .send({ quantity: 5 })
        .expect(204);

      expect((await getIssues(target.id)).data[0].requiredQty).toBe(10);
    });

    it('stops counting a node once it is deleted, and its whole subtree with it', async () => {
      const target = await createFinishedGood();
      const frame = await addComponent(target.id, 'KHUNG', 2);
      await addMaterialLeaf(target.id, bolt, 3, { parentId: frame.id });
      expect(await getIssues(target.id)).toMatchObject({
        pagination: { totalRecords: 1 },
      });

      await asAdmin(
        'delete',
        `/api/items/${target.id}/bom/items/${frame.id}`,
      ).expect(204);

      expect((await getIssues(target.id)).data).toEqual([]);
    });
  });

  describe('rounding', () => {
    it('rounds each step to 6 decimals so the sums carry no floating-point noise', async () => {
      const finishedGood = await createFinishedGood();
      const material = await createMaterial('R');
      const first = await addComponent(finishedGood.id, 'LOT1', 3);
      const second = await addComponent(finishedGood.id, 'LOT2', 3);
      await addMaterialLeaf(finishedGood.id, material, 0.1, {
        parentId: first.id,
      });
      await asAdmin('post', `/api/items/${finishedGood.id}/bom/items`)
        .send({
          type: 'DIRECT',
          itemId: material.id,
          quantity: 0.2,
          parentId: second.id,
        })
        .expect(204);

      const page = await getIssues(finishedGood.id);

      // 3 x 0.1 + 3 x 0.2 cộng thô ra 0.9000000000000001.
      expect(page.data[0].requiredQty).toBe(0.9);
    });

    it('keeps six decimals of a fractional quantity', async () => {
      const finishedGood = await createFinishedGood();
      const material = await createMaterial('S');
      await asAdmin('post', `/api/items/${finishedGood.id}/bom/items`)
        .send({ type: 'DIRECT', itemId: material.id, quantity: 0.123456 })
        .expect(204);

      const page = await getIssues(finishedGood.id);

      expect(page.data[0].requiredQty).toBe(0.123456);
    });
  });

  describe('empty and rejected cases', () => {
    it('returns an empty page for an item without a BOM', async () => {
      const finishedGood = await createFinishedGood();

      const page = await getIssues(finishedGood.id);

      expect(page.data).toEqual([]);
      expect(page.pagination.totalRecords).toBe(0);
    });

    it('returns an empty page when the BOM holds structure nodes only', async () => {
      const finishedGood = await createFinishedGood();
      await addComponent(finishedGood.id, 'KHUNG', 2);

      expect((await getIssues(finishedGood.id)).data).toEqual([]);
    });

    it('answers 404 E007 for an item that does not exist or was deleted', async () => {
      const missing = await asAdmin(
        'get',
        `/api/items/${randomUUID()}/issues`,
      ).expect(404);
      expect(missing.body).toMatchObject({ errorCode: ErrorCode.E007 });

      const finishedGood = await createFinishedGood();
      await asAdmin('delete', `/api/items/${finishedGood.id}`).expect(204);
      await asAdmin('get', `/api/items/${finishedGood.id}/issues`).expect(404);
    });

    it('answers 422 for a bad page query', async () => {
      const finishedGood = await createFinishedGood();

      await asAdmin(
        'get',
        `/api/items/${finishedGood.id}/issues?limit=0`,
      ).expect(422);
      await asAdmin(
        'get',
        `/api/items/${finishedGood.id}/issues?page=x`,
      ).expect(422);
    });

    it('answers 401 without a token', async () => {
      await request(app.getHttpServer())
        .get(`/api/items/${randomUUID()}/issues`)
        .expect(401);
    });
  });
});
