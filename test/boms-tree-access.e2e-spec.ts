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

type BomNode = {
  id: string;
  parentId: string | null;
  type: 'COMPONENT' | 'DIRECT';
  itemId: string | null;
  code: string;
  name: string;
  revision: string | null;
  quantity: number;
  level: number;
  sortOrder: number;
  path: number[];
  isOffStructure: boolean;
  unit: { id: string } | null;
  image: unknown;
  operations: { id: string; sortOrder: number; operation: { id: string } }[];
};
type DirectNode = {
  id: string;
  itemId: string;
  code: string;
  revision: string | null;
  name: string;
  quantity: number;
  unit: { id: string } | null;
};
type Page<TRecord> = {
  data: TRecord[];
  pagination: {
    limit: number;
    currentPage: number;
    totalRecords: number;
    totalPages: number;
  };
};
type ErrorBody = { errorCode?: string };

describe('BOM tree, directs and access (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let unitId: string;
  let otherUnitId: string;
  let clientId: string;
  let departmentId: string;
  let positionId: string;
  const codeSuffix =
    `${Date.now().toString(36)}${randomUUID().slice(0, 4)}`.toUpperCase();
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

  const nextCode = (prefix: string) => `${prefix}${codeSuffix}${++counter}`;

  const createItem = async (type: 'FG' | 'DIRECT', extra = {}) => {
    const code = nextCode(type === 'FG' ? 'TF' : 'TD');
    await asAdmin('post', '/api/items')
      .send({
        name: `Hàng thử ${code}`,
        code,
        type,
        unitId,
        ...(type === 'FG' ? { clientId } : {}),
        ...extra,
      })
      .expect(204);
    const found = await asAdmin('get', `/api/items?q=${code}`).expect(200);
    const [item] = (found.body as Page<{ id: string }>).data;
    return { id: item.id, code };
  };

  const getTree = async (itemId: string) =>
    (await asAdmin('get', `/api/items/${itemId}/bom`).expect(200))
      .body as BomNode[];

  const addNode = (itemId: string, body: object) =>
    asAdmin('post', `/api/items/${itemId}/bom/items`).send(body);

  const addComponent = async (itemId: string, code: string, extra = {}) => {
    await addNode(itemId, {
      type: 'COMPONENT',
      code,
      name: `Cụm ${code}`,
      quantity: 1,
      ...extra,
    }).expect(204);
    return (await getTree(itemId)).find((node) => node.code === code)!;
  };

  const addDirect = async (
    itemId: string,
    directItemId: string,
    extra: { parentId?: string } & Record<string, unknown> = {},
  ) => {
    await addNode(itemId, {
      type: 'DIRECT',
      itemId: directItemId,
      quantity: 1,
      ...extra,
    }).expect(204);
    return (await getTree(itemId)).find(
      (node) =>
        node.itemId === directItemId &&
        node.parentId === (extra.parentId ?? null),
    )!;
  };

  const createOperation = async (type: 'INHOUSE' | 'OUTSOURCE' = 'INHOUSE') => {
    const code = nextCode('OP');
    await asAdmin('post', '/api/operations')
      .send({ code, name: `Công đoạn ${code}`, type })
      .expect(204);
    const found = await asAdmin('get', `/api/operations?q=${code}`).expect(200);
    return (found.body as Page<{ id: string }>).data[0].id;
  };

  const login = (identifier: string) =>
    request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier, password: '123456' });

  const createTokenWithPermissions = async (permissions: string[]) => {
    const roleCode = nextCode('BR');
    await asAdmin('post', '/api/roles')
      .send({ code: roleCode, name: roleCode, permissions })
      .expect(204);
    const roles = await asAdmin('get', `/api/roles?q=${roleCode}`).expect(200);
    const [role] = roles.body as { id: string }[];

    const username = nextCode('bu').toLowerCase();
    await asAdmin('post', '/api/users')
      .send({
        fullName: `Người thử ${username}`,
        gender: 'OTHER',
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
    const response = await login(username).expect(200);
    return (response.body as { accessToken: string }).accessToken;
  };

  const errorCodeOf = (response: { body: unknown }) =>
    (response.body as ErrorBody).errorCode;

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
      (await login('admin').expect(200)).body as {
        accessToken: string;
      }
    ).accessToken;

    const units = await asAdmin('get', '/api/units').expect(200);
    [{ id: unitId }, { id: otherUnitId }] = units.body as { id: string }[];
    const clients = await asAdmin('get', '/api/clients?limit=1').expect(200);
    clientId = (clients.body as Page<{ id: string }>).data[0].id;

    const profile = await asAdmin('get', '/api/users/me').expect(200);
    departmentId = (profile.body as { departmentId: string }).departmentId;
    const positions = await request(app.getHttpServer()).get(
      `/api/positions?departmentId=${departmentId}&limit=1`,
    );
    positionId = (positions.body as Page<{ id: string }>).data[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('reading the tree', () => {
    it('answers 404 E007 for an unknown product', async () => {
      const response = await asAdmin(
        'get',
        `/api/items/${randomUUID()}/bom`,
      ).expect(404);

      expect(errorCodeOf(response)).toBe(ErrorCode.E007);
    });

    it('answers 400 for an id that is not a UUID', async () => {
      await asAdmin('get', '/api/items/not-a-uuid/bom').expect(400);
    });

    it('returns an empty array for a product with no BOM', async () => {
      const product = await createItem('FG');

      expect(await getTree(product.id)).toEqual([]);
    });

    it('returns an empty array for a product that has only Level 0 steps', async () => {
      const product = await createItem('FG');
      const operationId = await createOperation();
      await asAdmin('post', `/api/items/${product.id}/operations`)
        .send({ operationId })
        .expect(201);

      expect(await getTree(product.id)).toEqual([]);
    });

    it('never lists Level 0 and starts the first sibling path at [1]', async () => {
      const product = await createItem('FG');
      const node = await addComponent(product.id, nextCode('A'));

      const tree = await getTree(product.id);

      expect(tree).toHaveLength(1);
      expect(tree[0]).toMatchObject({ id: node.id, level: 1, path: [1] });
      expect(tree[0].parentId).toBeNull();
    });

    it('lists the tree depth-first, siblings by sortOrder then creation order', async () => {
      const product = await createItem('FG');
      const second = await addComponent(product.id, nextCode('S'), {
        sortOrder: 5,
      });
      const first = await addComponent(product.id, nextCode('F'), {
        sortOrder: 1,
      });
      const firstChildB = await addComponent(product.id, nextCode('B'), {
        parentId: first.id,
        sortOrder: 2,
      });
      const firstChildA = await addComponent(product.id, nextCode('A'), {
        parentId: first.id,
        sortOrder: 1,
      });
      const deepest = await addComponent(product.id, nextCode('D'), {
        parentId: firstChildA.id,
      });
      const tied = await addComponent(product.id, nextCode('T'), {
        sortOrder: 5,
      });

      const tree = await getTree(product.id);

      expect(tree.map((node) => [node.id, node.path])).toEqual([
        [first.id, [1]],
        [firstChildA.id, [1, 1]],
        [deepest.id, [1, 1, 1]],
        [firstChildB.id, [1, 2]],
        [second.id, [2]],
        [tied.id, [3]],
      ]);
      expect(tree.map((node) => node.level)).toEqual([1, 2, 3, 2, 1, 1]);
    });

    it('reads DIRECT code, name, revision and unit from the item and the COMPONENT unit from the node', async () => {
      const product = await createItem('FG');
      const material = await createItem('DIRECT', {
        revision: 'R07',
        unitId: otherUnitId,
      });
      const parent = await addComponent(product.id, nextCode('P'), { unitId });
      await addDirect(product.id, material.id, {
        parentId: parent.id,
        quantity: 0.25,
      });

      const tree = await getTree(product.id);

      const parentNode = tree.find((node) => node.id === parent.id)!;
      const materialNode = tree.find((node) => node.itemId === material.id)!;
      expect(parentNode).toMatchObject({ revision: null, itemId: null });
      expect(parentNode.unit?.id).toBe(unitId);
      expect(materialNode).toMatchObject({
        type: 'DIRECT',
        code: material.code,
        name: `Hàng thử ${material.code}`,
        revision: 'R07',
        quantity: 0.25,
        level: 2,
        operations: [],
      });
      expect(materialNode.unit?.id).toBe(otherUnitId);
    });

    it('treats two revisions of the same code as two different DIRECT items', async () => {
      const product = await createItem('FG');
      const code = nextCode('REV');
      for (const revision of ['R01', 'R02']) {
        await asAdmin('post', '/api/items')
          .send({
            name: `Vật tư ${revision}`,
            code,
            revision,
            type: 'DIRECT',
            unitId,
          })
          .expect(204);
      }
      const found = await asAdmin('get', `/api/items?q=${code}`).expect(200);
      const materials = (found.body as Page<{ id: string; revision: string }>)
        .data;
      expect(materials).toHaveLength(2);

      for (const material of materials) {
        await addDirect(product.id, material.id, { isOffStructure: true });
      }

      const tree = await getTree(product.id);
      expect(tree.map((node) => node.revision).sort()).toEqual(['R01', 'R02']);
    });

    it('lists the steps of a node by sortOrder and drops deleted ones', async () => {
      const product = await createItem('FG');
      const node = await addComponent(product.id, nextCode('P'));
      const [cutting, welding, painting] = [
        await createOperation(),
        await createOperation(),
        await createOperation(),
      ];
      const stepsPath = `/api/items/${product.id}/bom/items/${node.id}/operations`;
      await asAdmin('post', stepsPath)
        .send({ operationId: painting, sortOrder: 3 })
        .expect(201);
      await asAdmin('post', stepsPath)
        .send({ operationId: cutting, sortOrder: 1 })
        .expect(201);
      const weldingStep = await asAdmin('post', stepsPath)
        .send({ operationId: welding, sortOrder: 2 })
        .expect(201);

      const before = (await getTree(product.id))[0].operations;
      await asAdmin(
        'delete',
        `${stepsPath}/${(weldingStep.body as { id: string }).id}`,
      ).expect(204);
      const after = (await getTree(product.id))[0].operations;

      expect(before.map((step) => step.operation.id)).toEqual([
        cutting,
        welding,
        painting,
      ]);
      expect(after.map((step) => step.operation.id)).toEqual([
        cutting,
        painting,
      ]);
    });

    it('puts an off-structure DIRECT first under Level 0 or right after its owner with the owner path', async () => {
      const product = await createItem('FG');
      const rootMaterial = await createItem('DIRECT');
      const ownerMaterial = await createItem('DIRECT');
      const owner = await addComponent(product.id, nextCode('O'));
      const next = await addComponent(product.id, nextCode('N'));
      await addDirect(product.id, ownerMaterial.id, {
        parentId: owner.id,
        isOffStructure: true,
      });
      await addDirect(product.id, rootMaterial.id, { isOffStructure: true });

      const tree = await getTree(product.id);

      expect(tree.map((node) => [node.itemId ?? node.id, node.path])).toEqual([
        [rootMaterial.id, []],
        [owner.id, [1]],
        [ownerMaterial.id, [1]],
        [next.id, [2]],
      ]);
      expect(tree.filter((node) => node.isOffStructure)).toHaveLength(2);
    });

    it('drops a deleted subtree from the tree', async () => {
      const product = await createItem('FG');
      const branch = await addComponent(product.id, nextCode('B'));
      await addComponent(product.id, nextCode('C'), { parentId: branch.id });
      const kept = await addComponent(product.id, nextCode('K'));
      await asAdmin(
        'delete',
        `/api/items/${product.id}/bom/items/${branch.id}`,
      ).expect(204);

      const tree = await getTree(product.id);

      expect(tree.map((node) => [node.id, node.path])).toEqual([
        [kept.id, [1]],
      ]);
    });
  });

  describe('listing the DIRECT children of a node', () => {
    const directsPath = (itemId: string, bomItemId: string) =>
      `/api/items/${itemId}/bom/items/${bomItemId}/directs`;

    let product: { id: string };
    let parent: BomNode;
    let screw: { id: string; code: string };
    let bolt: { id: string; code: string };
    let washer: { id: string; code: string };

    beforeAll(async () => {
      product = await createItem('FG');
      parent = await addComponent(product.id, nextCode('DP'));
      const directSuffix = nextCode('X');
      const makeMaterial = async (name: string, extra = {}) => {
        const code = nextCode('DM');
        await asAdmin('post', '/api/items')
          .send({
            name: `${name} ${directSuffix}`,
            code,
            type: 'DIRECT',
            unitId,
            ...extra,
          })
          .expect(204);
        const found = await asAdmin('get', `/api/items?q=${code}`).expect(200);
        return { id: (found.body as Page<{ id: string }>).data[0].id, code };
      };
      screw = await makeMaterial('Vít inox', { revision: 'R03' });
      bolt = await makeMaterial('Bu lông');
      washer = await makeMaterial('Long đen');
      await addDirect(product.id, screw.id, {
        parentId: parent.id,
        sortOrder: 2,
        quantity: 0.5,
      });
      await addDirect(product.id, bolt.id, {
        parentId: parent.id,
        sortOrder: 1,
        isOffStructure: true,
      });
      await addDirect(product.id, washer.id, {
        parentId: parent.id,
        sortOrder: 3,
        isOffStructure: true,
      });
    });

    it('lists the DIRECT children of the node by sortOrder with item data', async () => {
      const response = await asAdmin(
        'get',
        directsPath(product.id, parent.id),
      ).expect(200);

      const page = response.body as Page<DirectNode>;
      expect(page.data.map((direct) => direct.itemId)).toEqual([
        bolt.id,
        screw.id,
        washer.id,
      ]);
      expect(page.data[1]).toMatchObject({
        code: screw.code,
        revision: 'R03',
        quantity: 0.5,
      });
      expect(page.data[1].unit?.id).toBe(unitId);
      expect(page.pagination).toMatchObject({ totalRecords: 3, totalPages: 1 });
    });

    it('does not list grandchildren or COMPONENT children', async () => {
      const grandchildParent = await addComponent(product.id, nextCode('GP'));
      const child = await addComponent(product.id, nextCode('GC'), {
        parentId: grandchildParent.id,
      });
      const deepMaterial = await createItem('DIRECT');
      await addDirect(product.id, deepMaterial.id, {
        parentId: child.id,
      });

      const response = await asAdmin(
        'get',
        directsPath(product.id, grandchildParent.id),
      ).expect(200);

      expect((response.body as Page<DirectNode>).data).toEqual([]);
    });

    it('paginates with limit and page and reports the total', async () => {
      const secondPage = await asAdmin(
        'get',
        `${directsPath(product.id, parent.id)}?limit=2&page=2`,
      ).expect(200);

      const page = secondPage.body as Page<DirectNode>;
      expect(page.data.map((direct) => direct.itemId)).toEqual([washer.id]);
      expect(page.pagination).toMatchObject({
        limit: 2,
        currentPage: 2,
        totalRecords: 3,
        totalPages: 2,
      });
    });

    it('searches the item code and name regardless of accents and case', async () => {
      const byName = await asAdmin(
        'get',
        `${directsPath(product.id, parent.id)}?q=${encodeURIComponent('VIT INOX')}`,
      ).expect(200);
      const byCode = await asAdmin(
        'get',
        `${directsPath(product.id, parent.id)}?q=${bolt.code.toLowerCase()}`,
      ).expect(200);
      const noMatch = await asAdmin(
        'get',
        `${directsPath(product.id, parent.id)}?q=khong-co-vat-tu-nay`,
      ).expect(200);

      expect(
        (byName.body as Page<DirectNode>).data.map((direct) => direct.itemId),
      ).toEqual([screw.id]);
      expect(
        (byCode.body as Page<DirectNode>).data.map((direct) => direct.itemId),
      ).toEqual([bolt.id]);
      expect((noMatch.body as Page<DirectNode>).pagination.totalRecords).toBe(
        0,
      );
    });

    it('stops listing a node once it is deleted', async () => {
      const ownProduct = await createItem('FG');
      const ownParent = await addComponent(ownProduct.id, nextCode('OWN'));
      const kept = await createItem('DIRECT');
      const gone = await createItem('DIRECT');
      await addDirect(ownProduct.id, kept.id, {
        parentId: ownParent.id,
        isOffStructure: true,
      });
      const goneNode = await addDirect(ownProduct.id, gone.id, {
        parentId: ownParent.id,
        isOffStructure: true,
      });
      await asAdmin(
        'delete',
        `/api/items/${ownProduct.id}/bom/items/${goneNode.id}`,
      ).expect(204);

      const response = await asAdmin(
        'get',
        directsPath(ownProduct.id, ownParent.id),
      ).expect(200);

      const page = response.body as Page<DirectNode>;
      expect(page.data.map((direct) => direct.itemId)).toEqual([kept.id]);
      expect(page.pagination.totalRecords).toBe(1);
    });

    it.each([
      ['a limit of 0', 'limit=0'],
      ['a page of 0', 'page=0'],
      ['a fractional limit', 'limit=1.5'],
    ])('rejects %s with 422', async (_label, query) => {
      await asAdmin(
        'get',
        `${directsPath(product.id, parent.id)}?${query}`,
      ).expect(422);
    });

    it('answers 404 E051 for a node that does not exist', async () => {
      const response = await asAdmin(
        'get',
        directsPath(product.id, randomUUID()),
      ).expect(404);

      expect(errorCodeOf(response)).toBe(ErrorCode.E051);
    });

    it('answers 404 E051 for a node of another product', async () => {
      const otherProduct = await createItem('FG');

      const response = await asAdmin(
        'get',
        directsPath(otherProduct.id, parent.id),
      ).expect(404);

      expect(errorCodeOf(response)).toBe(ErrorCode.E051);
    });

    it('answers 404 E051 for a deleted node', async () => {
      const doomed = await addComponent(product.id, nextCode('DEL'));
      await asAdmin(
        'delete',
        `/api/items/${product.id}/bom/items/${doomed.id}`,
      ).expect(204);

      const response = await asAdmin(
        'get',
        directsPath(product.id, doomed.id),
      ).expect(404);

      expect(errorCodeOf(response)).toBe(ErrorCode.E051);
    });
  });

  describe('access control', () => {
    let readerToken: string;
    let managerToken: string;
    let strangerToken: string;
    let product: { id: string };
    let node: BomNode;

    beforeAll(async () => {
      readerToken = await createTokenWithPermissions(['items:read']);
      managerToken = await createTokenWithPermissions(['items:bom-manage']);
      strangerToken = await createTokenWithPermissions(['departments:read']);
      product = await createItem('FG');
      node = await addComponent(product.id, nextCode('AC'));
    });

    it('rejects every BOM and directs route without a token', async () => {
      const server = request(app.getHttpServer());
      const bomPath = `/api/items/${product.id}/bom`;

      await server.get(bomPath).expect(401);
      await server.post(`${bomPath}/items`).send({}).expect(401);
      await server.patch(`${bomPath}/items/${node.id}`).send({}).expect(401);
      await server.delete(`${bomPath}/items/${node.id}`).expect(401);
      await server.get(`${bomPath}/items/${node.id}/directs`).expect(401);
    });

    it('rejects a bad token with 401', async () => {
      await request(app.getHttpServer())
        .get(`/api/items/${product.id}/bom`)
        .set('Authorization', 'Bearer not-a-token')
        .expect(401);
    });

    it('lets items:read read the tree and the directs but not write', async () => {
      const bomPath = `/api/items/${product.id}/bom`;

      await authorized(readerToken, 'get', bomPath).expect(200);
      await authorized(
        readerToken,
        'get',
        `${bomPath}/items/${node.id}/directs`,
      ).expect(200);
      await authorized(readerToken, 'post', `${bomPath}/items`)
        .send({ type: 'COMPONENT', code: 'N', name: 'N', quantity: 1 })
        .expect(403);
      await authorized(readerToken, 'patch', `${bomPath}/items/${node.id}`)
        .send({ note: 'x' })
        .expect(403);
      await authorized(
        readerToken,
        'delete',
        `${bomPath}/items/${node.id}`,
      ).expect(403);
    });

    it('lets items:bom-manage write but not read', async () => {
      const bomPath = `/api/items/${product.id}/bom`;

      await authorized(managerToken, 'get', bomPath).expect(403);
      await authorized(
        managerToken,
        'get',
        `${bomPath}/items/${node.id}/directs`,
      ).expect(403);
      await authorized(managerToken, 'post', `${bomPath}/items`)
        .send({
          type: 'COMPONENT',
          code: nextCode('MG'),
          name: 'Do quản lý thêm',
          quantity: 1,
        })
        .expect(204);
      await authorized(managerToken, 'patch', `${bomPath}/items/${node.id}`)
        .send({ note: 'quản lý sửa' })
        .expect(204);
      const doomed = await addComponent(product.id, nextCode('MGD'));
      await authorized(
        managerToken,
        'delete',
        `${bomPath}/items/${doomed.id}`,
      ).expect(204);
    });

    it('rejects a user with unrelated permissions on every route with 403', async () => {
      const bomPath = `/api/items/${product.id}/bom`;

      await authorized(strangerToken, 'get', bomPath).expect(403);
      await authorized(strangerToken, 'post', `${bomPath}/items`)
        .send({})
        .expect(403);
      await authorized(strangerToken, 'patch', `${bomPath}/items/${node.id}`)
        .send({})
        .expect(403);
      await authorized(
        strangerToken,
        'delete',
        `${bomPath}/items/${node.id}`,
      ).expect(403);
      await authorized(
        strangerToken,
        'get',
        `${bomPath}/items/${node.id}/directs`,
      ).expect(403);
    });
  });
});
