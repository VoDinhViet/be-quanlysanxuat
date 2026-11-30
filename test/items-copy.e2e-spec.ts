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

type ItemDetail = {
  id: string;
  code: string;
  revision: string;
  name: string;
  type: string;
  status: string;
  note: string | null;
  unit: { id: string };
  client: { id: string } | null;
  supplier: { id: string } | null;
  itemCategory: { id: string } | null;
  clonedFrom: { id: string; code: string; revision: string } | null;
  image: { id: string } | null;
  files: { file: { id: string } }[];
};
type BomNode = {
  id: string;
  parentId: string | null;
  type: string;
  itemId: string | null;
  code: string;
  name: string;
  quantity: number;
  level: number;
  operations: {
    id: string;
    type: string;
    sortOrder: number;
    note: string | null;
    operation: { id: string };
  }[];
};
type RoutingStep = {
  id: string;
  type: string;
  sortOrder: number;
  note: string | null;
  operation: { id: string };
};
type Page<TRecord> = { data: TRecord[] };

const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const PDF_CONTENT = Buffer.from('%PDF-1.4\n% e2e');

describe('Items copy (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let unitId: string;
  let clientId: string;
  let supplierId: string;
  let inhouseOperationId: string;
  let outsourceOperationId: string;
  let imageFileId: string;
  let documentFileId: string;
  let materialId: string;
  const tag = `IC${Date.now().toString(36).toUpperCase()}`;
  let counter = 0;

  const asAdmin = (method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${adminToken}`);

  const nextCode = (label: string) => `${tag}-${label}${++counter}`;

  const findByCode = async (code: string, revision?: string) => {
    const page = await asAdmin('get', `/api/items?q=${code}&limit=50`).expect(
      200,
    );
    return (page.body as Page<ItemDetail>).data.find(
      (item) => item.code === code && (!revision || item.revision === revision),
    )!;
  };

  const createItem = async (
    body: Record<string, unknown> & { code: string },
  ) => {
    await asAdmin('post', '/api/items').send(body).expect(204);
    return findByCode(body.code);
  };

  const getDetail = async (itemId: string) =>
    (await asAdmin('get', `/api/items/${itemId}`).expect(200))
      .body as ItemDetail;

  const getBom = async (itemId: string) =>
    (await asAdmin('get', `/api/items/${itemId}/bom`).expect(200))
      .body as BomNode[];

  const getRouting = async (itemId: string) =>
    (
      (await asAdmin('get', `/api/items/${itemId}/operations`).expect(200))
        .body as Page<RoutingStep>
    ).data;

  const addBomNode = async (itemId: string, body: object) => {
    await asAdmin('post', `/api/items/${itemId}/bom/items`)
      .send(body)
      .expect(204);
    return getBom(itemId);
  };

  const createOperation = async (type: string, label: string) => {
    const code = nextCode(label);
    await asAdmin('post', '/api/operations')
      .send({ code, name: `Công đoạn ${code}`, type })
      .expect(204);
    const page = await asAdmin('get', `/api/operations?q=${code}`).expect(200);
    return (page.body as Page<{ id: string }>).data[0].id;
  };

  const uploadFile = async (type: string, content: Buffer, name: string) => {
    const response = await asAdmin('post', `/api/files?type=${type}`)
      .attach('file', content, name)
      .expect(201);
    return (response.body as { id: string }).id;
  };

  /** FG có cây 3 tầng (KHUNG > THANH > vật tư), một công đoạn trên THANH, một công đoạn Cấp 0. */
  const createFinishedGoodWithBom = async () => {
    const finishedGood = await createItem({
      code: nextCode('FG'),
      name: 'Khung máy có BOM',
      unitId,
      clientId,
      note: 'ghi chú gốc',
      imageFileId,
      fileIds: [documentFileId],
    });
    const [frame] = await addBomNode(finishedGood.id, {
      type: 'COMPONENT',
      code: 'KHUNG',
      name: 'Khung',
      quantity: 1,
    });
    const afterBar = await addBomNode(finishedGood.id, {
      type: 'COMPONENT',
      code: 'THANH',
      name: 'Thanh',
      quantity: 4,
      parentId: frame.id,
    });
    const bar = afterBar.find((node) => node.code === 'THANH')!;
    await addBomNode(finishedGood.id, {
      type: 'DIRECT',
      itemId: materialId,
      quantity: 2.5,
      parentId: bar.id,
    });
    await asAdmin(
      'post',
      `/api/items/${finishedGood.id}/bom/items/${bar.id}/operations`,
    )
      .send({ operationId: inhouseOperationId, sortOrder: 1, note: 'hàn' })
      .expect(201);
    await asAdmin('post', `/api/items/${finishedGood.id}/operations`)
      .send({ operationId: outsourceOperationId, sortOrder: 2, note: 'sơn' })
      .expect(201);
    return finishedGood;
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

    const units = await asAdmin('get', '/api/units').expect(200);
    unitId = (units.body as { id: string }[])[0].id;
    const clients = await asAdmin('get', '/api/clients?limit=1').expect(200);
    clientId = (clients.body as Page<{ id: string }>).data[0].id;
    const suppliers = await asAdmin('get', '/api/suppliers?limit=1').expect(
      200,
    );
    supplierId = (suppliers.body as Page<{ id: string }>).data[0].id;

    inhouseOperationId = await createOperation('INHOUSE', 'OPA');
    outsourceOperationId = await createOperation('OUTSOURCE', 'OPB');
    imageFileId = await uploadFile('PRODUCT_IMAGE', PNG_SIGNATURE, 'anh.png');
    documentFileId = await uploadFile(
      'ITEM_DOCUMENT',
      PDF_CONTENT,
      'ban-ve.pdf',
    );
    materialId = (
      await createItem({
        code: nextCode('VT'),
        name: 'Bu lông dùng chung',
        type: 'DIRECT',
        unitId,
      })
    ).id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('copying a finished good', () => {
    let source: ItemDetail;
    let copy: ItemDetail;

    beforeAll(async () => {
      source = await createFinishedGoodWithBom();
      await asAdmin('post', `/api/items/${source.id}/copy`)
        .send({ revision: 'R02' })
        .expect(201);
      copy = await findByCode(source.code, 'R02');
    });

    it('keeps the code and takes the new revision, remembering where it came from', async () => {
      const detail = await getDetail(copy.id);

      expect(detail).toMatchObject({
        code: source.code,
        revision: 'R02',
        name: source.name,
        type: 'FG',
        status: 'ACTIVE',
        note: 'ghi chú gốc',
        unit: { id: unitId },
        client: { id: clientId },
        clonedFrom: { id: source.id, code: source.code, revision: 'R01' },
      });
      expect(detail.id).not.toBe(source.id);
    });

    it('carries the image and the attachments over', async () => {
      const detail = await getDetail(copy.id);

      expect(detail.image?.id).toBe(imageFileId);
      expect(detail.files.map((link) => link.file.id)).toEqual([
        documentFileId,
      ]);
    });

    it('rebuilds the BOM tree with new node ids, the same shape and quantities', async () => {
      const sourceTree = await getBom(source.id);
      const copiedTree = await getBom(copy.id);

      const shape = (nodes: BomNode[]) =>
        nodes.map((node) => ({
          code: node.code,
          type: node.type,
          itemId: node.itemId,
          quantity: node.quantity,
          level: node.level,
          parentCode:
            nodes.find((candidate) => candidate.id === node.parentId)?.code ??
            null,
        }));
      expect(copiedTree).toHaveLength(3);
      expect(shape(copiedTree)).toEqual(shape(sourceTree));
      const sourceIds = new Set(sourceTree.map((node) => node.id));
      expect(copiedTree.some((node) => sourceIds.has(node.id))).toBe(false);
    });

    it('points the DIRECT leaf of the copy at the same material', async () => {
      const copiedTree = await getBom(copy.id);

      const leaf = copiedTree.find((node) => node.type === 'DIRECT')!;
      expect(leaf.itemId).toBe(materialId);
      expect(leaf.quantity).toBe(2.5);
    });

    it('copies the steps of the node and the Level-0 routing', async () => {
      const copiedTree = await getBom(copy.id);
      const copiedBar = copiedTree.find((node) => node.code === 'THANH')!;

      expect(
        copiedBar.operations.map((step) => ({
          operationId: step.operation.id,
          type: step.type,
          sortOrder: step.sortOrder,
          note: step.note,
        })),
      ).toEqual([
        {
          operationId: inhouseOperationId,
          type: 'INHOUSE',
          sortOrder: 1,
          note: 'hàn',
        },
      ]);
      const routing = await getRouting(copy.id);
      expect(
        routing.map((step) => ({
          operationId: step.operation.id,
          type: step.type,
          sortOrder: step.sortOrder,
          note: step.note,
        })),
      ).toEqual([
        {
          operationId: outsourceOperationId,
          type: 'OUTSOURCE',
          sortOrder: 2,
          note: 'sơn',
        },
      ]);
    });

    it('leaves the source BOM untouched', async () => {
      const sourceTree = await getBom(source.id);

      expect(sourceTree).toHaveLength(3);
      expect(await getRouting(source.id)).toHaveLength(1);
    });

    it('makes the copy independent: removing a node of the copy keeps the source node', async () => {
      const independentCopy = await (async () => {
        await asAdmin('post', `/api/items/${source.id}/copy`)
          .send({ revision: 'R03' })
          .expect(201);
        return findByCode(source.code, 'R03');
      })();
      const copiedTree = await getBom(independentCopy.id);
      const copiedFrame = copiedTree.find((node) => node.code === 'KHUNG')!;

      await asAdmin(
        'delete',
        `/api/items/${independentCopy.id}/bom/items/${copiedFrame.id}`,
      ).expect(204);

      expect(await getBom(independentCopy.id)).toEqual([]);
      expect(await getBom(source.id)).toHaveLength(3);
    });

    it('lets the copy be edited without touching the source item', async () => {
      await asAdmin('patch', `/api/items/${copy.id}`)
        .send({ name: 'Tên bản sao' })
        .expect(204);

      expect((await getDetail(source.id)).name).toBe(source.name);
    });

    it('copies an item that has a header and no node but routing steps', async () => {
      const routingOnly = await createItem({
        code: nextCode('FG'),
        name: 'Chỉ có công đoạn Cấp 0',
        unitId,
        clientId,
      });
      await asAdmin('post', `/api/items/${routingOnly.id}/operations`)
        .send({ operationId: inhouseOperationId, sortOrder: 0 })
        .expect(201);

      await asAdmin('post', `/api/items/${routingOnly.id}/copy`)
        .send({ revision: 'R02' })
        .expect(201);

      const routingCopy = await findByCode(routingOnly.code, 'R02');
      expect(await getRouting(routingCopy.id)).toHaveLength(1);
      expect(await getBom(routingCopy.id)).toEqual([]);
    });

    it('copies an item that has no BOM at all', async () => {
      const bare = await createItem({
        code: nextCode('FG'),
        name: 'Chưa có BOM',
        unitId,
        clientId,
      });

      await asAdmin('post', `/api/items/${bare.id}/copy`)
        .send({ revision: 'R02' })
        .expect(201);

      const bareCopy = await findByCode(bare.code, 'R02');
      expect(await getBom(bareCopy.id)).toEqual([]);
      expect(await getRouting(bareCopy.id)).toEqual([]);
    });

    it('ignores a soft-deleted node of the source', async () => {
      const withRemoved = await createFinishedGoodWithBom();
      const tree = await getBom(withRemoved.id);
      const directLeaf = tree.find((node) => node.type === 'DIRECT')!;
      await asAdmin(
        'delete',
        `/api/items/${withRemoved.id}/bom/items/${directLeaf.id}`,
      ).expect(204);

      await asAdmin('post', `/api/items/${withRemoved.id}/copy`)
        .send({ revision: 'R02' })
        .expect(201);

      const removedCopy = await findByCode(withRemoved.code, 'R02');
      expect((await getBom(removedCopy.id)).map((node) => node.code)).toEqual([
        'KHUNG',
        'THANH',
      ]);
    });
  });

  describe('rejected copies', () => {
    it('requires a revision for a finished good (400 E277)', async () => {
      const item = await createItem({
        code: nextCode('FG'),
        name: 'Thiếu phiên bản',
        unitId,
        clientId,
      });

      const response = await asAdmin('post', `/api/items/${item.id}/copy`)
        .send({})
        .expect(400);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E277 });
    });

    it('rejects the revision the source already has, and a revision copied twice (409 E008)', async () => {
      const item = await createItem({
        code: nextCode('FG'),
        name: 'Trùng phiên bản',
        unitId,
        clientId,
      });

      const sameRevision = await asAdmin('post', `/api/items/${item.id}/copy`)
        .send({ revision: 'R01' })
        .expect(409);
      expect(sameRevision.body).toMatchObject({ errorCode: ErrorCode.E008 });

      await asAdmin('post', `/api/items/${item.id}/copy`)
        .send({ revision: 'R02' })
        .expect(201);
      const twice = await asAdmin('post', `/api/items/${item.id}/copy`)
        .send({ revision: 'R02' })
        .expect(409);
      expect(twice.body).toMatchObject({ errorCode: ErrorCode.E008 });
    });

    it('writes no item when the copy is rejected', async () => {
      const item = await createItem({
        code: nextCode('FG'),
        name: 'Không để lại bản thừa',
        unitId,
        clientId,
      });

      await asAdmin('post', `/api/items/${item.id}/copy`).send({}).expect(400);
      await asAdmin('post', `/api/items/${item.id}/copy`)
        .send({ revision: 'R01' })
        .expect(409);

      const page = await asAdmin('get', `/api/items?q=${item.code}`).expect(
        200,
      );
      expect((page.body as Page<ItemDetail>).data).toHaveLength(1);
    });

    it('answers 404 E007 for a source that does not exist or was deleted', async () => {
      const missing = await asAdmin('post', `/api/items/${randomUUID()}/copy`)
        .send({ revision: 'R02' })
        .expect(404);
      expect(missing.body).toMatchObject({ errorCode: ErrorCode.E007 });

      const item = await createItem({
        code: nextCode('FG'),
        name: 'Đã xoá',
        unitId,
        clientId,
      });
      await asAdmin('delete', `/api/items/${item.id}`).expect(204);
      await asAdmin('post', `/api/items/${item.id}/copy`)
        .send({ revision: 'R02' })
        .expect(404);
    });

    it('answers 422 for a revision, code or name over the limit', async () => {
      const item = await createItem({
        code: nextCode('FG'),
        name: 'Quá dài',
        unitId,
        clientId,
      });

      await asAdmin('post', `/api/items/${item.id}/copy`)
        .send({ revision: 'R'.repeat(51) })
        .expect(422);
      await asAdmin('post', `/api/items/${item.id}/copy`)
        .send({ code: 'C'.repeat(51) })
        .expect(422);
      await asAdmin('post', `/api/items/${item.id}/copy`)
        .send({ name: 'N'.repeat(256) })
        .expect(422);
    });
  });

  describe('copying a DIRECT item ("create a similar material")', () => {
    let source: ItemDetail;

    beforeAll(async () => {
      const categoryCode = nextCode('NHOM');
      await asAdmin('post', '/api/item-categories')
        .send({ code: categoryCode, name: categoryCode })
        .expect(204);
      const categories = await asAdmin(
        'get',
        `/api/item-categories?q=${categoryCode}`,
      ).expect(200);
      const [category] = categories.body as { id: string }[];

      source = await createItem({
        code: nextCode('VT'),
        revision: 'R05',
        name: 'Bu lông M10',
        type: 'DIRECT',
        unitId,
        supplierId,
        itemCategoryId: category.id,
        minStock: 20,
        fileIds: [documentFileId],
      });
    });

    it('takes the new code, keeps the name, and goes back to revision R01', async () => {
      const newCode = nextCode('VT');
      await asAdmin('post', `/api/items/${source.id}/copy`)
        .send({ code: newCode })
        .expect(201);

      const copy = await getDetail((await findByCode(newCode)).id);

      expect(copy).toMatchObject({
        code: newCode,
        revision: 'R01',
        name: 'Bu lông M10',
        type: 'DIRECT',
        supplier: { id: supplierId },
        clonedFrom: { id: source.id },
      });
      expect(copy.itemCategory).not.toBeNull();
      expect(copy.files.map((link) => link.file.id)).toEqual([documentFileId]);
    });

    it('takes a new name when one is sent, and ignores a revision in the request', async () => {
      const newCode = nextCode('VT');
      await asAdmin('post', `/api/items/${source.id}/copy`)
        .send({ code: newCode, name: 'Bu lông M12', revision: 'R09' })
        .expect(201);

      const copy = await findByCode(newCode);

      expect(copy).toMatchObject({ name: 'Bu lông M12', revision: 'R01' });
    });

    it('has no BOM of its own', async () => {
      const newCode = nextCode('VT');
      await asAdmin('post', `/api/items/${source.id}/copy`)
        .send({ code: newCode })
        .expect(201);

      const copy = await findByCode(newCode);

      expect(await getBom(copy.id)).toEqual([]);
    });

    it('requires a new code (400 E276)', async () => {
      const response = await asAdmin('post', `/api/items/${source.id}/copy`)
        .send({ revision: 'R06' })
        .expect(400);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E276 });
    });

    it('rejects a code that is taken at revision R01 (409 E008)', async () => {
      const takenCode = nextCode('VT');
      await createItem({
        code: takenCode,
        name: 'Đã có',
        type: 'DIRECT',
        unitId,
      });

      const response = await asAdmin('post', `/api/items/${source.id}/copy`)
        .send({ code: takenCode })
        .expect(409);

      expect(response.body).toMatchObject({ errorCode: ErrorCode.E008 });
    });
  });
});
