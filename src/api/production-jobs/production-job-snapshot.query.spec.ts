import { vi } from 'vitest';

import { ProductionJobBomItemType } from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { buildJobPlan } from './production-job-snapshot.query.js';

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
  describe('buildJobPlan', () => {
    it('answers an empty plan after one read when the item has no BOM', async () => {
      const { db, dbMock } = buildDb(planSelectResults({ bom: false }));

      const plan = await buildJobPlan(db, job);

      expect(plan).toEqual({ bomItems: [], operations: [], issues: [] });
      expect(dbMock.select).toHaveBeenCalledTimes(1);
    });

    it('explodes the planned quantity down the tree from the job quantity', async () => {
      const { db } = buildDb(
        planSelectResults({
          baseBomItems: [
            baseBomItem({ id: 'bi-a', quantity: 2 }),
            baseBomItem({
              id: 'bi-a1',
              parentId: 'bi-a',
              quantity: 3,
              level: 2,
            }),
            baseBomItem({ id: 'bi-b', quantity: 0.5, sortOrder: 1 }),
          ],
        }),
      );

      const plan = await buildJobPlan(db, job);

      expect(
        plan.bomItems.map((bomItem) => [bomItem.code, bomItem.plannedQuantity]),
      ).toEqual([
        ['CT-A', 20],
        ['CT-A', 60],
        ['CT-A', 5],
      ]);
    });

    it('points each node at the new id of its parent and each root at null', async () => {
      const { db } = buildDb(
        planSelectResults({
          baseBomItems: [
            baseBomItem({ id: 'bi-a' }),
            baseBomItem({ id: 'bi-a1', parentId: 'bi-a', level: 2 }),
          ],
        }),
      );

      const plan = await buildJobPlan(db, job);

      const [root, child] = plan.bomItems;
      expect(root.parentId).toBeNull();
      expect(child.parentId).toBe(root.id);
      expect(root.id).not.toBe('bi-a');
      expect(root.productionJobId).toBe(job.id);
    });

    it('maps SUPPLY nodes to SUPPLY and the others to COMPONENT', async () => {
      const { db } = buildDb(
        planSelectResults({
          baseBomItems: [
            baseBomItem({ id: 'bi-a', type: 'COMPONENT' }),
            baseBomItem({ id: 'bi-d', type: 'SUPPLY', sortOrder: 1 }),
          ],
        }),
      );

      const plan = await buildJobPlan(db, job);

      expect(plan.bomItems.map((bomItem) => bomItem.itemType)).toEqual([
        ProductionJobBomItemType.COMPONENT,
        ProductionJobBomItemType.SUPPLY,
      ]);
    });

    it('takes code, name, revision and image from the linked item, else from the node', async () => {
      const { db } = buildDb(
        planSelectResults({
          baseBomItems: [
            baseBomItem({
              id: 'bi-a',
              itemId: 'item-a',
              imageFileId: 'img-node',
              item: itemRow({
                id: 'item-a',
                code: 'ITEM-A',
                name: 'Hàng A',
                revision: 'C',
                imageFileId: 'img-item',
              }),
            }),
            baseBomItem({
              id: 'bi-b',
              code: 'NODE-B',
              name: 'Tên node B',
              imageFileId: 'img-node-b',
              sortOrder: 1,
            }),
          ],
        }),
      );

      const plan = await buildJobPlan(db, job);

      expect(plan.bomItems[0]).toMatchObject({
        code: 'ITEM-A',
        name: 'Hàng A',
        revision: 'C',
        imageFileId: 'img-item',
        itemId: 'item-a',
      });
      expect(plan.bomItems[1]).toMatchObject({
        code: 'NODE-B',
        name: 'Tên node B',
        revision: null,
        imageFileId: 'img-node-b',
      });
    });

    it('throws when a node comes before its parent, instead of planning a wrong quantity', async () => {
      const { db } = buildDb(
        planSelectResults({
          baseBomItems: [
            baseBomItem({ id: 'bi-a1', parentId: 'bi-a', level: 2 }),
            baseBomItem({ id: 'bi-a' }),
          ],
        }),
      );

      await expect(buildJobPlan(db, job)).rejects.toThrow(
        'BOM item bi-a1 đứng trước node cha bi-a khi nổ cấp',
      );
    });

    describe('FG node', () => {
      it('adds one last FG node when level 0 has operations, planned at the job quantity', async () => {
        const { db } = buildDb(
          planSelectResults({
            baseBomItems: [
              baseBomItem({ id: 'bi-a', sortOrder: 0 }),
              baseBomItem({ id: 'bi-b', sortOrder: 4 }),
            ],
            hasRoutingStep: true,
            routingSteps: [routingStep()],
          }),
        );

        const plan = await buildJobPlan(db, job);

        const fgNode = plan.bomItems.at(-1)!;
        expect(fgNode).toMatchObject({
          itemType: ProductionJobBomItemType.FG,
          parentId: null,
          code: 'TP-1',
          name: 'Thành phẩm 1',
          revision: 'B',
          quantity: 1,
          plannedQuantity: 10,
          sortOrder: 5,
          level: 0,
          itemId: 'item-fg',
          imageFileId: 'img-fg',
        });
        expect(plan.bomItems).toHaveLength(3);
      });

      it('places the FG node at sort order 0 when the BOM has no node', async () => {
        const { db } = buildDb(
          planSelectResults({
            hasRoutingStep: true,
            routingSteps: [routingStep()],
          }),
        );

        const plan = await buildJobPlan(db, job);

        expect(plan.bomItems).toHaveLength(1);
        expect(plan.bomItems[0].sortOrder).toBe(0);
      });

      it('adds no FG node when level 0 has no operations', async () => {
        const { db } = buildDb(
          planSelectResults({
            baseBomItems: [baseBomItem({ id: 'bi-a' })],
          }),
        );

        const plan = await buildJobPlan(db, job);

        expect(
          plan.bomItems.some(
            (bomItem) => bomItem.itemType === ProductionJobBomItemType.FG,
          ),
        ).toBe(false);
      });
    });

    describe('operations', () => {
      it('attaches node steps to their job node and level 0 steps to the FG node', async () => {
        const { db } = buildDb(
          planSelectResults({
            baseBomItems: [baseBomItem({ id: 'bi-a' })],
            hasRoutingStep: true,
            nodeSteps: [
              nodeStep({ note: 'Cắt theo bản vẽ', type: 'OUTSOURCE' }),
            ],
            routingSteps: [routingStep({ sortOrder: 3 })],
          }),
        );

        const plan = await buildJobPlan(db, job);

        const [componentNode, fgNode] = plan.bomItems;
        expect(plan.operations).toEqual([
          {
            id: expect.any(String) as string,
            productionJobBomItemId: componentNode.id,
            operationId: 'op-cut',
            code: 'CAT',
            name: 'Cắt',
            type: 'OUTSOURCE',
            sortOrder: 0,
            note: 'Cắt theo bản vẽ',
          },
          {
            id: expect.any(String) as string,
            productionJobBomItemId: fgNode.id,
            operationId: 'op-assemble',
            code: 'LAP',
            name: 'Lắp ráp',
            type: 'INHOUSE',
            sortOrder: 3,
            note: null,
          },
        ]);
      });

      it('skips the node steps read when the BOM has no node', async () => {
        const { db, dbMock } = buildDb(
          planSelectResults({
            hasRoutingStep: true,
            routingSteps: [routingStep()],
          }),
        );

        await buildJobPlan(db, job);

        // BOM, node, bước FG, item FG, công đoạn Cấp 0: không có truy vấn công đoạn của node.
        expect(dbMock.select).toHaveBeenCalledTimes(5);
      });
    });

    describe('material needs', () => {
      const supplyBomItem = (
        id: string,
        itemId: string,
        code: string,
        quantity: number,
        overrides: Record<string, unknown> = {},
      ) =>
        baseBomItem({
          id,
          type: 'SUPPLY',
          quantity,
          itemId,
          item: itemRow({ id: itemId, code }),
          ...overrides,
        });

      it('sums the planned quantity of SUPPLY nodes by item and sorts by item code', async () => {
        const { db } = buildDb(
          planSelectResults({
            baseBomItems: [
              baseBomItem({ id: 'bi-a', quantity: 2 }),
              supplyBomItem('bi-d1', 'item-z', 'VT-Z', 3, {
                parentId: 'bi-a',
                level: 2,
              }),
              supplyBomItem('bi-d2', 'item-a', 'VT-A', 1, { sortOrder: 1 }),
              supplyBomItem('bi-d3', 'item-z', 'VT-Z', 0.5, { sortOrder: 2 }),
            ],
            units: [unitRow()],
          }),
        );

        const plan = await buildJobPlan(db, job);

        expect(
          plan.issues.map((issue) => [issue.item.code, issue.requiredQty]),
        ).toEqual([
          ['VT-A', 10],
          ['VT-Z', 65],
        ]);
        expect(plan.issues[0].unit).toMatchObject({ id: 'unit-kg' });
      });

      it('leaves COMPONENT nodes out of the needs', async () => {
        const { db, dbMock } = buildDb(
          planSelectResults({
            baseBomItems: [
              baseBomItem({
                id: 'bi-a',
                itemId: 'item-a',
                item: itemRow({ id: 'item-a', code: 'CT-A' }),
              }),
            ],
          }),
        );

        const plan = await buildJobPlan(db, job);

        expect(plan.issues).toEqual([]);
        // BOM, node, bước FG, công đoạn node, công đoạn Cấp 0: không đọc bảng đơn vị.
        expect(dbMock.select).toHaveBeenCalledTimes(5);
      });

      it('rounds only the total to 6 decimals so floating-point noise is trimmed', async () => {
        const { db } = buildDb(
          planSelectResults({
            baseBomItems: [
              supplyBomItem('bi-d1', 'item-a', 'VT-A', 0.01),
              supplyBomItem('bi-d2', 'item-a', 'VT-A', 0.02, { sortOrder: 1 }),
            ],
            units: [unitRow()],
          }),
        );

        const plan = await buildJobPlan(db, { ...job, quantity: 10 });

        expect(plan.issues).toHaveLength(1);
        expect(plan.issues[0].requiredQty).toBe(0.3);
      });

      it('drops a need that rounds to 0 because the table requires a positive quantity', async () => {
        const { db } = buildDb(
          planSelectResults({
            baseBomItems: [
              supplyBomItem('bi-d1', 'item-a', 'VT-A', 1e-9),
              supplyBomItem('bi-d2', 'item-b', 'VT-B', 2, { sortOrder: 1 }),
            ],
            units: [unitRow()],
          }),
        );

        const plan = await buildJobPlan(db, { ...job, quantity: 1 });

        expect(plan.issues.map((issue) => issue.item.code)).toEqual(['VT-B']);
      });
    });
  });
});
