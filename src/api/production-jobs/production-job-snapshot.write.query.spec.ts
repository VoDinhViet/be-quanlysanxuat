import { vi } from 'vitest';

import {
  productionJobBomItems,
  productionJobIssues,
  productionJobItems,
  productionJobOperations,
  productionJobs,
  productionJobUnits,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import {
  clearJobSnapshot,
  createJobSnapshot,
  dimensionKey,
  getOrCreateJobItemIds,
  getOrCreateJobUnitIds,
} from './production-job-snapshot.query.js';

const chain = (result: unknown): object => chainable(result) as object;

// Chỉ phần tính trên bộ nhớ (nổ cấp SL, dựng node FG, gộp nhu cầu vật tư, con trỏ bước kế tiếp,
// lọc Job sửa chữa). Câu SQL đọc BOM/công đoạn (join, `deletedAt`, thứ tự) và `ON CONFLICT` cần DB.

const job = { id: 'job-1', itemId: 'item-fg', quantity: 10 };

const itemRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'item-x',
  code: 'VT-X',
  name: 'Vật tư X',
  revision: null,
  imageFileId: null,
  unitId: 'unit-kg',
  ...overrides,
});

const unitRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'unit-kg',
  code: 'KG',
  name: 'Kilogram',
  ...overrides,
});

const baseBomItem = (overrides: Record<string, unknown> = {}) => ({
  id: 'bi-a',
  parentId: null as string | null,
  type: 'COMPONENT',
  code: 'CT-A',
  name: 'Chi tiết A',
  quantity: 1,
  sortOrder: 0,
  level: 1,
  itemId: null as string | null,
  imageFileId: null as string | null,
  item: null as ReturnType<typeof itemRow> | null,
  ...overrides,
});

const nodeStep = (overrides: Record<string, unknown> = {}) => ({
  bomItemId: 'bi-a',
  operationId: 'op-cut',
  type: 'INHOUSE',
  sortOrder: 0,
  note: null as string | null,
  operation: { code: 'CAT', name: 'Cắt' },
  ...overrides,
});

const routingStep = (overrides: Record<string, unknown> = {}) => ({
  operationId: 'op-assemble',
  type: 'INHOUSE',
  sortOrder: 0,
  note: null as string | null,
  operation: { code: 'LAP', name: 'Lắp ráp' },
  ...overrides,
});

type PlanData = {
  bom?: boolean;
  baseBomItems?: unknown[];
  hasRoutingStep?: boolean;
  nodeSteps?: unknown[];
  routingSteps?: unknown[];
  units?: unknown[];
};

// Thứ tự select trùng thứ tự `buildJobPlan` gọi: BOM, node, bước FG, (item FG), công đoạn, đơn vị.
function planSelectResults({
  bom = true,
  baseBomItems = [],
  hasRoutingStep = false,
  nodeSteps = [],
  routingSteps = [],
  units = [],
}: PlanData): unknown[][] {
  if (!bom) return [[]];
  const results: unknown[][] = [
    [{ id: 'bom-1' }],
    baseBomItems,
    hasRoutingStep ? [{ id: 'route-1' }] : [],
  ];
  if (hasRoutingStep) {
    results.push([
      itemRow({
        id: 'item-fg',
        code: 'TP-1',
        name: 'Thành phẩm 1',
        revision: 'B',
        imageFileId: 'img-fg',
      }),
    ]);
  }
  if (baseBomItems.length) results.push(nodeSteps);
  results.push(routingSteps);
  if (units.length) results.push(units);
  return results;
}

function buildDb(selectResults: unknown[][]) {
  const queue = [...selectResults];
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

  return {
    db: db as never,
    dbMock: db,
    inserts,
    updates,
    deletes,
    insertedInto,
  };
}

describe('production-job-snapshot.query', () => {
  describe('createJobSnapshot', () => {
    // Cây: A (2 bước) có con A1 (1 bước); node FG có 2 bước.
    const treeData = (): PlanData => ({
      baseBomItems: [
        baseBomItem({ id: 'bi-a', quantity: 1 }),
        baseBomItem({ id: 'bi-a1', parentId: 'bi-a', level: 2 }),
      ],
      hasRoutingStep: true,
      nodeSteps: [
        nodeStep({
          bomItemId: 'bi-a',
          operationId: 'op-cut',
          sortOrder: 0,
          operation: { code: 'CAT', name: 'Cắt' },
        }),
        nodeStep({
          bomItemId: 'bi-a',
          operationId: 'op-weld',
          sortOrder: 1,
          operation: { code: 'HAN', name: 'Hàn' },
        }),
        nodeStep({
          bomItemId: 'bi-a1',
          operationId: 'op-turn',
          sortOrder: 0,
          operation: { code: 'TIEN', name: 'Tiện' },
        }),
      ],
      routingSteps: [
        routingStep({ operationId: 'op-assemble', sortOrder: 0 }),
        routingStep({
          operationId: 'op-pack',
          sortOrder: 1,
          operation: { code: 'DG', name: 'Đóng gói' },
        }),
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

    it('writes nothing but the stamp for an item without BOM', async () => {
      const { db, inserts, updates } = buildDb(
        planSelectResults({ bom: false }),
      );

      await createJobSnapshot(db, job);

      expect(inserts).toEqual([]);
      expect(updates).toEqual([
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
      const { db, insertedInto } = buildDb(planSelectResults(treeData()));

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
      const data = treeData();
      data.nodeSteps = [
        nodeStep({
          bomItemId: 'bi-a1',
          operationId: 'op-turn',
          operation: { code: 'TIEN', name: 'Tiện' },
        }),
      ];
      const { db, insertedInto } = buildDb(planSelectResults(data));

      await createJobSnapshot(db, job);

      expect(
        successorNameByName(insertedInto(productionJobOperations)),
      ).toMatchObject({ Tiện: 'Lắp ráp' });
    });

    it('writes the job id, node ids and plan fields of every operation', async () => {
      const { db, insertedInto } = buildDb(planSelectResults(treeData()));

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
      const { db, updates } = buildDb(planSelectResults(treeData()));

      await createJobSnapshot(db, job);

      expect(updates).toEqual([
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
      const item = itemRow({
        id: 'item-d',
        code: 'VT-D',
        name: 'Vật tư D',
        imageFileId: 'img-d',
      });
      const data: PlanData = {
        baseBomItems: [
          baseBomItem({
            id: 'bi-d',
            type: 'SUPPLY',
            quantity: 0.5,
            itemId: 'item-d',
            item,
          }),
        ],
        units: [unitRow()],
      };
      const { db, insertedInto } = buildDb([
        ...planSelectResults(data),
        [
          {
            id: 'job-item-1',
            itemId: 'item-d',
            code: 'VT-D',
            name: 'Vật tư D',
          },
        ],
        [{ id: 'job-unit-1', unitId: 'unit-kg', code: 'KG', name: 'Kilogram' }],
      ]);

      await createJobSnapshot(db, job);

      expect(insertedInto(productionJobIssues)).toEqual([
        {
          productionJobId: job.id,
          itemId: 'item-d',
          productionJobItemId: 'job-item-1',
          productionJobUnitId: 'job-unit-1',
          imageFileId: 'img-d',
          unitQty: 0.5,
          requiredQty: 5,
        },
      ]);
    });

    describe('rework job', () => {
      it('keeps the chosen operations plus the last FG operation and writes no material needs', async () => {
        const data = treeData();
        data.baseBomItems = [
          ...(data.baseBomItems ?? []),
          baseBomItem({
            id: 'bi-d',
            type: 'SUPPLY',
            itemId: 'item-d',
            item: itemRow({ id: 'item-d', code: 'VT-D' }),
            sortOrder: 2,
          }),
        ];
        data.units = [unitRow()];
        const { db, insertedInto, dbMock } = buildDb(planSelectResults(data));

        await createJobSnapshot(db, job, { operationIds: ['op-cut'] });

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
        const { db, insertedInto } = buildDb(planSelectResults(treeData()));

        await createJobSnapshot(db, job, { operationIds: ['op-cut'] });

        expect(
          successorNameByName(insertedInto(productionJobOperations)),
        ).toEqual({ Cắt: 'Đóng gói', 'Đóng gói': null });
      });

      it('keeps only the chosen operations when the BOM has no FG node', async () => {
        const data = treeData();
        data.hasRoutingStep = false;
        data.routingSteps = [];
        const { db, insertedInto } = buildDb(planSelectResults(data));

        await createJobSnapshot(db, job, { operationIds: ['op-weld'] });

        expect(
          insertedInto(productionJobOperations)!.map(
            (operation) => operation.name,
          ),
        ).toEqual(['Hàn']);
      });

      it('writes no operation when none is chosen and the FG node does not exist', async () => {
        const data = treeData();
        data.hasRoutingStep = false;
        data.routingSteps = [];
        const { db, insertedInto } = buildDb(planSelectResults(data));

        await createJobSnapshot(db, job, { operationIds: [] });

        expect(insertedInto(productionJobOperations)).toBeUndefined();
      });
    });
  });

  describe('clearJobSnapshot', () => {
    it('deletes operations first, then issues, then nodes, because operations reference the nodes', async () => {
      const { db, deletes } = buildDb([]);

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
      const { db, inserts } = buildDb([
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
      const { db, inserts } = buildDb([[]]);

      await getOrCreateJobItemIds(db, [
        { item: { id: 'item-a', code: 'A', name: 'Tên cũ' } },
        { item: { id: 'item-a', code: 'A', name: 'Tên mới' } },
      ]);

      expect(inserts[0].values).toHaveLength(2);
    });
  });

  describe('getOrCreateJobUnitIds', () => {
    it('inserts each distinct (unit, code, name) once ordered by unit id, then maps keys to ids', async () => {
      const { db, inserts } = buildDb([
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
