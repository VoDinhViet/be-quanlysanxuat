import { vi, type Mock } from 'vitest';

import {
  ItemType,
  productionJobBomItems,
  productionJobIssues,
  productionJobItems,
  productionJobOperations,
  productionJobs,
  productionJobUnits,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { loadBomLinesByProductId } from '../boms/product-structure.query.js';
import {
  clearJobSnapshot,
  createJobSnapshot,
  dimensionKey,
  getOrCreateJobItemIds,
  getOrCreateJobUnitIds,
} from './production-job-snapshot.query.js';

vi.mock('../boms/product-structure.query.js', async () => ({
  ...(await vi.importActual<object>('../boms/product-structure.query.js')),
  loadBomLinesByProductId: vi.fn(),
}));

const chain = (result: unknown): object => chainable(result) as object;

// Chỉ phần tính trên bộ nhớ (node, con trỏ bước kế tiếp, liên kết công đoạn, lọc Job sửa chữa).
// Câu SQL đọc dòng BOM/công đoạn và `ON CONFLICT` cần DB.

const job = { id: 'job-1', itemId: 'p-root', quantity: 10, ngPercent: 0 };

const catalogItem = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  code: id.toUpperCase(),
  name: `Tên ${id}`,
  revision: null as string | null,
  imageFileId: null as string | null,
  unitId: 'unit-kg',
  ...overrides,
});

const kgUnit = {
  id: 'unit-kg',
  code: 'KG',
  name: 'Kilogram',
  type: 'WEIGHT',
};

type BomLine = {
  productId: string;
  itemId: string;
  quantity?: number;
  productOperationId?: string | null;
  sortOrder?: number;
};

type ProductOperation = {
  id: string;
  productId: string;
  name: string;
  sortOrder: number;
};

type PlanData = {
  lines?: BomLine[];
  operations?: ProductOperation[];
};

/**
 * Select theo thứ tự `createJobSnapshot` gọi: item, công đoạn sản phẩm, đơn vị, (bảng chiều item,
 * bảng chiều đơn vị khi có vật tư). `extraSelects` nối thêm sau cùng.
 */
function buildDb(
  { lines = [], operations = [] }: PlanData,
  extraSelects: unknown[][] = [],
) {
  const linesByProductId = new Map<string, unknown[]>([[job.itemId, []]]);
  lines.forEach((bomLine, index) => {
    linesByProductId.set(bomLine.productId, [
      ...(linesByProductId.get(bomLine.productId) ?? []),
      {
        id: `line-${index}`,
        itemType: bomLine.itemId.startsWith('p-')
          ? ItemType.FG
          : ItemType.SUPPLY,
        quantity: 1,
        productOperationId: null,
        sortOrder: index,
        ...bomLine,
      },
    ]);
  });
  (loadBomLinesByProductId as Mock).mockResolvedValue(linesByProductId);

  const itemIds = new Set([
    job.itemId,
    ...lines.map((bomLine) => bomLine.itemId),
  ]);
  return mockDb([
    [...itemIds].map((id) => catalogItem(id)),
    operations.map((operation) => ({
      ...operation,
      operationId: `op-${operation.id}`,
      code: operation.id.toUpperCase(),
      type: 'INHOUSE',
      note: null,
    })),
    [kgUnit],
    ...extraSelects,
  ]);
}

/** Db giả: `select` trả lần lượt `selects`, ghi lại insert, update, delete. */
function mockDb(selects: unknown[][]) {
  const queue = [...selects];

  const inserts: { table: unknown; values: unknown }[] = [];
  const updates: { table: unknown; values: unknown }[] = [];
  const deletes: unknown[] = [];

  const db = {
    select: vi.fn(() => chain(queue.shift())),
    insert: vi.fn((table: unknown) => ({
      values: vi.fn((values: unknown) => {
        inserts.push({ table, values });
        return chain(undefined);
      }),
    })),
    update: vi.fn((table: unknown) => ({
      set: vi.fn((values: unknown) => {
        updates.push({ table, values });
        return chain(undefined);
      }),
    })),
    delete: vi.fn((table: unknown) => {
      deletes.push(table);
      return chain(undefined);
    }),
  };

  const insertedInto = (table: unknown) =>
    inserts.find((insert) => insert.table === table)?.values as
      Record<string, unknown>[] | undefined;
  const updatesOf = (table: unknown) =>
    updates.filter((update) => update.table === table);

  return {
    db: db as never,
    dbMock: db,
    inserts,
    deletes,
    updatesOf,
    insertedInto,
  };
}

describe('production-job-snapshot.query', () => {
  describe('createJobSnapshot', () => {
    // Sản phẩm gốc (Lắp ráp, Đóng gói) dùng sản phẩm con A (Cắt, Hàn), A dùng A1 (Tiện).
    const treeData = (links: { a?: string; a1?: string } = {}): PlanData => ({
      lines: [
        { productId: 'p-root', itemId: 'p-a', productOperationId: links.a },
        { productId: 'p-a', itemId: 'p-a1', productOperationId: links.a1 },
      ],
      operations: [
        { id: 'lap', productId: 'p-root', name: 'Lắp ráp', sortOrder: 0 },
        { id: 'dg', productId: 'p-root', name: 'Đóng gói', sortOrder: 1 },
        { id: 'cat', productId: 'p-a', name: 'Cắt', sortOrder: 0 },
        { id: 'han', productId: 'p-a', name: 'Hàn', sortOrder: 1 },
        { id: 'tien', productId: 'p-a1', name: 'Tiện', sortOrder: 0 },
      ],
    });

    const successorNameByName = (
      inserted: Record<string, unknown>[] | undefined,
    ) => {
      const nameById = new Map(
        (inserted ?? []).map((operation) => [
          operation.id as string,
          operation.name as string,
        ]),
      );
      return Object.fromEntries(
        (inserted ?? []).map((operation) => [
          operation.name as string,
          operation.successorId
            ? nameById.get(operation.successorId as string)
            : null,
        ]),
      );
    };

    it('writes nothing but the stamp for a product without BOM', async () => {
      const { db, inserts, updatesOf } = buildDb({});

      await createJobSnapshot(db, job);

      expect(inserts).toEqual([]);
      expect(updatesOf(productionJobs)).toEqual([
        {
          table: productionJobs,
          values: {
            snapshotLoadedAt: expect.any(Date) as Date,
            snapshotEditedAt: null,
          },
        },
      ]);
    });

    it('chains each step to the next in its node, then to the first step of the nearest parent with steps', async () => {
      const { db, insertedInto } = buildDb(treeData());

      await createJobSnapshot(db, job);

      expect(
        successorNameByName(insertedInto(productionJobOperations)),
      ).toEqual({
        Tiện: 'Cắt',
        Cắt: 'Hàn',
        Hàn: 'Lắp ráp',
        'Lắp ráp': 'Đóng gói',
        'Đóng gói': null,
      });
    });

    it('skips a parent without steps and goes up to the next ancestor that has some', async () => {
      const productTree = treeData();
      productTree.operations = productTree.operations!.filter(
        (operation) => operation.productId !== 'p-a',
      );
      const { db, insertedInto } = buildDb(productTree);

      await createJobSnapshot(db, job);

      expect(
        successorNameByName(insertedInto(productionJobOperations)),
      ).toMatchObject({ Tiện: 'Lắp ráp' });
    });

    it('sends the last step of a sub-product to the parent step its BOM line names', async () => {
      const { db, insertedInto } = buildDb(treeData({ a: 'dg', a1: 'han' }));

      await createJobSnapshot(db, job);

      expect(
        successorNameByName(insertedInto(productionJobOperations)),
      ).toEqual({
        Tiện: 'Hàn',
        Cắt: 'Hàn',
        Hàn: 'Đóng gói',
        'Lắp ráp': 'Đóng gói',
        'Đóng gói': null,
      });
    });

    it('inserts the nodes unlinked, then links them once their operations exist', async () => {
      const { db, insertedInto, updatesOf } = buildDb(
        treeData({ a: 'dg', a1: 'han' }),
      );

      await createJobSnapshot(db, job);

      const bomItems = insertedInto(productionJobBomItems)!;
      const operationIdByName = new Map(
        insertedInto(productionJobOperations)!.map((operation) => [
          operation.name,
          operation.id,
        ]),
      );
      expect(
        bomItems.every((bomItem) => bomItem.productionJobOperationId === null),
      ).toBe(true);
      expect(
        updatesOf(productionJobBomItems).map(
          (update) =>
            (update.values as Record<string, unknown>).productionJobOperationId,
        ),
      ).toEqual([
        operationIdByName.get('Đóng gói'),
        operationIdByName.get('Hàn'),
      ]);
    });

    it('writes the job id, node ids and plan fields of every operation', async () => {
      const { db, insertedInto } = buildDb(treeData());

      await createJobSnapshot(db, job);

      const bomItems = insertedInto(productionJobBomItems)!;
      const operations = insertedInto(productionJobOperations)!;
      expect(bomItems).toHaveLength(3);
      expect(operations).toHaveLength(5);
      const nodeIds = new Set(bomItems.map((bomItem) => bomItem.id));
      for (const operation of operations) {
        expect(operation.productionJobId).toBe(job.id);
        expect(nodeIds.has(operation.productionJobBomItemId)).toBe(true);
      }
    });

    it('stamps snapshotLoadedAt and clears snapshotEditedAt after the inserts', async () => {
      const { db, updatesOf } = buildDb(treeData());

      await createJobSnapshot(db, job);

      expect(updatesOf(productionJobs)).toEqual([
        {
          table: productionJobs,
          values: {
            snapshotLoadedAt: expect.any(Date) as Date,
            snapshotEditedAt: null,
          },
        },
      ]);
    });

    it('writes the material needs with their dimension ids and the per-unit quantity', async () => {
      const { db, insertedInto } = buildDb(
        { lines: [{ productId: 'p-root', itemId: 'vt-d', quantity: 0.5 }] },
        [
          [
            {
              id: 'job-item-1',
              itemId: 'vt-d',
              code: 'VT-D',
              name: 'Tên vt-d',
            },
          ],
          [
            {
              id: 'job-unit-1',
              unitId: 'unit-kg',
              code: 'KG',
              name: 'Kilogram',
            },
          ],
        ],
      );

      await createJobSnapshot(db, job);

      expect(insertedInto(productionJobIssues)).toEqual([
        {
          productionJobId: job.id,
          itemId: 'vt-d',
          productionJobItemId: 'job-item-1',
          productionJobUnitId: 'job-unit-1',
          imageFileId: null,
          unitQty: 0.5,
          requiredQty: 5,
        },
      ]);
    });

    describe('rework job', () => {
      it('keeps the chosen operations plus the last FG operation and writes no material needs', async () => {
        const productTree = treeData();
        productTree.lines = [
          ...productTree.lines!,
          { productId: 'p-root', itemId: 'vt-d' },
        ];
        const { db, insertedInto, dbMock } = buildDb(productTree);

        await createJobSnapshot(db, job, { operationIds: ['op-cat'] });

        const operations = insertedInto(productionJobOperations)!;
        expect(operations.map((operation) => operation.name).sort()).toEqual([
          'Cắt',
          'Đóng gói',
        ]);
        expect(insertedInto(productionJobIssues)).toBeUndefined();
        expect(insertedInto(productionJobBomItems)).toHaveLength(4);
        // Không ghi bảng chiều vật tư của Job sửa chữa.
        expect(dbMock.insert).not.toHaveBeenCalledWith(productionJobItems);
      });

      it('points the successor at the next kept step, never at a dropped one', async () => {
        const { db, insertedInto } = buildDb(treeData({ a1: 'han' }));

        await createJobSnapshot(db, job, { operationIds: ['op-cat'] });

        expect(
          successorNameByName(insertedInto(productionJobOperations)),
        ).toEqual({ Cắt: 'Đóng gói', 'Đóng gói': null });
      });

      it('leaves a node unlinked when its linked step was dropped', async () => {
        const { db, updatesOf } = buildDb(treeData({ a1: 'han' }));

        await createJobSnapshot(db, job, { operationIds: ['op-cat'] });

        expect(updatesOf(productionJobBomItems)).toEqual([]);
      });

      it('keeps only the chosen operations when the product has no FG node', async () => {
        const productTree = treeData();
        productTree.operations = productTree.operations!.filter(
          (operation) => operation.productId !== 'p-root',
        );
        const { db, insertedInto } = buildDb(productTree);

        await createJobSnapshot(db, job, { operationIds: ['op-han'] });

        expect(
          insertedInto(productionJobOperations)!.map(
            (operation) => operation.name,
          ),
        ).toEqual(['Hàn']);
      });

      it('writes no operation when none is chosen and the FG node does not exist', async () => {
        const productTree = treeData();
        productTree.operations = productTree.operations!.filter(
          (operation) => operation.productId !== 'p-root',
        );
        const { db, insertedInto } = buildDb(productTree);

        await createJobSnapshot(db, job, { operationIds: [] });

        expect(insertedInto(productionJobOperations)).toBeUndefined();
      });
    });
  });

  describe('clearJobSnapshot', () => {
    it('deletes operations first, then issues, then nodes, because operations reference the nodes', async () => {
      const { db, deletes } = mockDb([]);

      await clearJobSnapshot(db, job.id);

      expect(deletes).toEqual([
        productionJobOperations,
        productionJobIssues,
        productionJobBomItems,
      ]);
    });
  });

  describe('dimensionKey', () => {
    it('does not collide when the delimiter appears inside code or name', () => {
      expect(dimensionKey('id', 'a|b', 'c')).not.toBe(
        dimensionKey('id', 'a', 'b|c'),
      );
      expect(dimensionKey('id', 'a', 'b')).toBe(dimensionKey('id', 'a', 'b'));
    });
  });

  describe('getOrCreateJobItemIds', () => {
    it('inserts each distinct (item, code, name) once ordered by item id, then maps keys to ids', async () => {
      const { db, inserts } = mockDb([
        [
          { id: 'ji-1', itemId: 'item-a', code: 'A', name: 'Hàng A' },
          { id: 'ji-2', itemId: 'item-b', code: 'B', name: 'Hàng B' },
          { id: 'ji-3', itemId: 'item-b', code: 'B', name: 'Hàng B cũ' },
        ],
      ]);

      const jobItemIdByKey = await getOrCreateJobItemIds(db, [
        { item: { id: 'item-b', code: 'B', name: 'Hàng B' } },
        { item: { id: 'item-a', code: 'A', name: 'Hàng A' } },
        { item: { id: 'item-b', code: 'B', name: 'Hàng B' } },
      ]);

      expect(inserts).toEqual([
        {
          table: productionJobItems,
          values: [
            { itemId: 'item-a', code: 'A', name: 'Hàng A' },
            { itemId: 'item-b', code: 'B', name: 'Hàng B' },
          ],
        },
      ]);
      expect(jobItemIdByKey).toEqual(
        new Map([
          [dimensionKey('item-a', 'A', 'Hàng A'), 'ji-1'],
          [dimensionKey('item-b', 'B', 'Hàng B'), 'ji-2'],
          [dimensionKey('item-b', 'B', 'Hàng B cũ'), 'ji-3'],
        ]),
      );
    });

    it('keeps a renamed item as its own dimension row', async () => {
      const { db, inserts } = mockDb([[]]);

      await getOrCreateJobItemIds(db, [
        { item: { id: 'item-a', code: 'A', name: 'Tên cũ' } },
        { item: { id: 'item-a', code: 'A', name: 'Tên mới' } },
      ]);

      expect(inserts[0].values).toHaveLength(2);
    });
  });

  describe('getOrCreateJobUnitIds', () => {
    it('inserts each distinct (unit, code, name) once ordered by unit id, then maps keys to ids', async () => {
      const { db, inserts } = mockDb([
        [
          { id: 'ju-1', unitId: 'unit-cai', code: 'CAI', name: 'Cái' },
          { id: 'ju-2', unitId: 'unit-kg', code: 'KG', name: 'Kilogram' },
        ],
      ]);

      const jobUnitIdByKey = await getOrCreateJobUnitIds(db, [
        { unit: { id: 'unit-kg', code: 'KG', name: 'Kilogram' } },
        { unit: { id: 'unit-cai', code: 'CAI', name: 'Cái' } },
        { unit: { id: 'unit-kg', code: 'KG', name: 'Kilogram' } },
      ]);

      expect(inserts).toEqual([
        {
          table: productionJobUnits,
          values: [
            { unitId: 'unit-cai', code: 'CAI', name: 'Cái' },
            { unitId: 'unit-kg', code: 'KG', name: 'Kilogram' },
          ],
        },
      ]);
      expect(jobUnitIdByKey).toEqual(
        new Map([
          [dimensionKey('unit-cai', 'CAI', 'Cái'), 'ju-1'],
          [dimensionKey('unit-kg', 'KG', 'Kilogram'), 'ju-2'],
        ]),
      );
    });
  });
});
