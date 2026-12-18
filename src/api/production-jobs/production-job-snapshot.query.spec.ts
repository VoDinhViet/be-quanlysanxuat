import { vi, type Mock } from 'vitest';

import {
  ItemType,
  ProductionJobBomItemType,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { loadBomLinesByProductId } from '../boms/product-structure.query.js';
import { buildJobPlan } from './production-job-snapshot.query.js';

vi.mock('../boms/product-structure.query.js', async () => ({
  ...(await vi.importActual<object>('../boms/product-structure.query.js')),
  loadBomLinesByProductId: vi.fn(),
}));

const chain = (result: unknown): object => chainable(result) as object;

// Chỉ phần tính trên bộ nhớ (bung sản phẩm con, SL nhân dồn, node FG, liên kết công đoạn, gộp nhu
// cầu vật tư). Câu SQL đọc dòng BOM/công đoạn (join, `deletedAt`, thứ tự) cần DB.

const job = { id: 'job-1', itemId: 'p-root', quantity: 10 };

const catalogItem = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  code: id.toUpperCase(),
  name: `Tên ${id}`,
  revision: null as string | null,
  imageFileId: null as string | null,
  unitId: 'unit-kg',
  ...overrides,
});

const kgUnit = { id: 'unit-kg', code: 'KG', name: 'Kilogram' };

const line = (
  productId: string,
  itemId: string,
  overrides: Record<string, unknown> = {},
) => ({
  id: `line-${productId}-${itemId}`,
  productId,
  itemId,
  itemType: itemId.startsWith('p-') ? ItemType.FG : ItemType.SUPPLY,
  quantity: 1,
  productOperationId: null as string | null,
  sortOrder: 0,
  ...overrides,
});

const productOperation = (
  id: string,
  productId: string,
  overrides: Record<string, unknown> = {},
) => ({
  id,
  productId,
  operationId: `op-${id}`,
  code: id.toUpperCase(),
  name: `Công đoạn ${id}`,
  type: 'INHOUSE',
  sortOrder: 0,
  note: null as string | null,
  ...overrides,
});

type PlanData = {
  lines?: ReturnType<typeof line>[];
  items?: ReturnType<typeof catalogItem>[];
  operations?: ReturnType<typeof productOperation>[];
  units?: unknown[];
};

/** Select theo thứ tự `buildJobPlan` gọi: item, công đoạn sản phẩm, (đơn vị khi có vật tư). */
function buildDb({
  lines = [],
  items = [],
  operations = [],
  units = [],
}: PlanData) {
  const linesByProductId = new Map<string, ReturnType<typeof line>[]>([
    [job.itemId, []],
  ]);
  for (const bomLine of lines) {
    linesByProductId.set(bomLine.productId, [
      ...(linesByProductId.get(bomLine.productId) ?? []),
      bomLine,
    ]);
  }
  (loadBomLinesByProductId as Mock).mockResolvedValue(linesByProductId);

  const queue: unknown[][] = [
    [
      catalogItem(job.itemId, { revision: 'B', imageFileId: 'img-root' }),
      ...items,
    ],
    operations,
  ];
  if (units.length) queue.push(units);
  const select = vi.fn(() => chain(queue.shift()));

  return { db: { select } as never, select };
}

describe('production-job-snapshot.query', () => {
  describe('buildJobPlan', () => {
    it('answers an empty plan when the product has no line and no operation', async () => {
      const { db } = buildDb({});

      const plan = await buildJobPlan(db, job);

      expect(plan).toEqual({ bomItems: [], operations: [], issues: [] });
    });

    it('nests the lines of a sub-product under its PRODUCT node and multiplies the planned quantity', async () => {
      const { db } = buildDb({
        lines: [
          line('p-root', 'p-a', { quantity: 2 }),
          line('p-a', 'vt-x', { quantity: 3 }),
          line('p-root', 'vt-y', { quantity: 0.5, sortOrder: 1 }),
        ],
        items: [
          catalogItem('p-a', { revision: 'R01' }),
          catalogItem('vt-x'),
          catalogItem('vt-y'),
        ],
        units: [kgUnit],
      });

      const plan = await buildJobPlan(db, job);

      const [productNode, supplyX, supplyY] = plan.bomItems;
      expect(
        plan.bomItems.map((node) => [
          node.code,
          node.itemType,
          node.level,
          node.plannedQuantity,
        ]),
      ).toEqual([
        ['P-A', ProductionJobBomItemType.PRODUCT, 1, 20],
        ['VT-X', ProductionJobBomItemType.SUPPLY, 2, 60],
        ['VT-Y', ProductionJobBomItemType.SUPPLY, 1, 5],
      ]);
      expect(productNode).toMatchObject({
        parentId: null,
        itemId: 'p-a',
        revision: 'R01',
        productionJobId: job.id,
      });
      expect(supplyX.parentId).toBe(productNode.id);
      expect(supplyY.parentId).toBeNull();
    });

    it('creates separate nodes each time the same sub-product is used', async () => {
      const { db } = buildDb({
        lines: [
          line('p-root', 'p-a', { id: 'line-1' }),
          line('p-root', 'p-a', { id: 'line-2', sortOrder: 1 }),
          line('p-a', 'vt-x'),
        ],
        items: [catalogItem('p-a'), catalogItem('vt-x')],
        units: [kgUnit],
      });

      const plan = await buildJobPlan(db, job);

      const supplies = plan.bomItems.filter(
        (node) => node.itemType === ProductionJobBomItemType.SUPPLY,
      );
      expect(supplies).toHaveLength(2);
      expect(new Set(supplies.map((node) => node.parentId)).size).toBe(2);
      expect(plan.issues[0].requiredQty).toBe(20);
    });

    it('throws on a cycle instead of nesting forever', async () => {
      const { db } = buildDb({
        lines: [line('p-root', 'p-a'), line('p-a', 'p-root')],
        items: [catalogItem('p-a')],
      });

      await expect(buildJobPlan(db, job)).rejects.toThrow(
        'BOM có vòng: p-root → p-a → p-root',
      );
    });

    describe('FG node and operations', () => {
      it('adds one last FG node when the product has operations, planned at the job quantity', async () => {
        const { db } = buildDb({
          lines: [
            line('p-root', 'vt-x', { sortOrder: 0 }),
            line('p-root', 'vt-y', { sortOrder: 4 }),
          ],
          items: [catalogItem('vt-x'), catalogItem('vt-y')],
          operations: [productOperation('lap', 'p-root')],
          units: [kgUnit],
        });

        const plan = await buildJobPlan(db, job);

        expect(plan.bomItems.at(-1)).toMatchObject({
          itemType: ProductionJobBomItemType.FG,
          parentId: null,
          code: 'P-ROOT',
          revision: 'B',
          quantity: 1,
          plannedQuantity: 10,
          sortOrder: 2,
          level: 0,
          itemId: 'p-root',
          imageFileId: 'img-root',
        });
        expect(plan.bomItems).toHaveLength(3);
      });

      it('numbers nodes in assembly order: children first, siblings by step then code, FG last', async () => {
        const { db } = buildDb({
          lines: [
            line('p-root', 'vt-z', { productOperationId: 'han' }),
            line('p-root', 'p-a', { productOperationId: 'han' }),
            line('p-root', 'vt-b', { productOperationId: 'lap' }),
            line('p-a', 'vt-x'),
          ],
          items: [
            catalogItem('vt-z'),
            catalogItem('p-a'),
            catalogItem('vt-b'),
            catalogItem('vt-x'),
          ],
          operations: [
            productOperation('lap', 'p-root'),
            productOperation('han', 'p-root', { sortOrder: 1 }),
          ],
          units: [kgUnit],
        });

        const plan = await buildJobPlan(db, job);

        const codesInAssemblyOrder = plan.bomItems
          .toSorted((left, right) => left.sortOrder! - right.sortOrder!)
          .map((node) => node.code);
        expect(codesInAssemblyOrder).toEqual([
          'VT-B',
          'VT-X',
          'P-A',
          'VT-Z',
          'P-ROOT',
        ]);
        expect(
          plan.bomItems.findIndex((node) => node.code === 'P-A'),
        ).toBeLessThan(plan.bomItems.findIndex((node) => node.code === 'VT-X'));
      });

      it('adds no FG node when the product has no operation', async () => {
        const { db } = buildDb({
          lines: [line('p-root', 'vt-x')],
          items: [catalogItem('vt-x')],
          units: [kgUnit],
        });

        const plan = await buildJobPlan(db, job);

        expect(
          plan.bomItems.some(
            (node) => node.itemType === ProductionJobBomItemType.FG,
          ),
        ).toBe(false);
      });

      it('attaches sub-product steps to its node and puts the FG steps last', async () => {
        const { db } = buildDb({
          lines: [line('p-root', 'p-a')],
          items: [catalogItem('p-a')],
          operations: [
            productOperation('lap', 'p-root', { sortOrder: 3 }),
            productOperation('cat', 'p-a', {
              type: 'OUTSOURCE',
              note: 'Cắt theo bản vẽ',
            }),
          ],
        });

        const plan = await buildJobPlan(db, job);

        const [productNode, fgNode] = plan.bomItems;
        expect(plan.operations).toEqual([
          {
            id: expect.any(String) as string,
            productionJobBomItemId: productNode.id,
            operationId: 'op-cat',
            code: 'CAT',
            name: 'Công đoạn cat',
            type: 'OUTSOURCE',
            sortOrder: 0,
            note: 'Cắt theo bản vẽ',
          },
          {
            id: expect.any(String) as string,
            productionJobBomItemId: fgNode.id,
            operationId: 'op-lap',
            code: 'LAP',
            name: 'Công đoạn lap',
            type: 'INHOUSE',
            sortOrder: 3,
            note: null,
          },
        ]);
      });

      it('links each node to the job step of its owner that the BOM line names', async () => {
        const { db } = buildDb({
          lines: [
            line('p-root', 'p-a', { productOperationId: 'han' }),
            line('p-a', 'vt-x', { productOperationId: 'cat' }),
            line('p-a', 'vt-y', { sortOrder: 1 }),
          ],
          items: [catalogItem('p-a'), catalogItem('vt-x'), catalogItem('vt-y')],
          operations: [
            productOperation('lap', 'p-root'),
            productOperation('han', 'p-root', { sortOrder: 1 }),
            productOperation('cat', 'p-a'),
          ],
          units: [kgUnit],
        });

        const plan = await buildJobPlan(db, job);

        const jobOperationIdOf = (operationId: string) =>
          plan.operations.find((step) => step.operationId === operationId)?.id;
        const [productNode, supplyX, supplyY] = plan.bomItems;
        expect(productNode.productionJobOperationId).toBe(
          jobOperationIdOf('op-han'),
        );
        expect(supplyX.productionJobOperationId).toBe(
          jobOperationIdOf('op-cat'),
        );
        expect(supplyY.productionJobOperationId).toBeNull();
        expect(plan.bomItems.at(-1)?.productionJobOperationId).toBeUndefined();
      });
    });

    describe('material needs', () => {
      it('sums the planned quantity of SUPPLY nodes by item and sorts by item code', async () => {
        const { db } = buildDb({
          lines: [
            line('p-root', 'p-a', { quantity: 2 }),
            line('p-a', 'vt-z', { quantity: 3 }),
            line('p-root', 'vt-a', { sortOrder: 1 }),
            line('p-root', 'vt-z', { quantity: 0.5, sortOrder: 2 }),
          ],
          items: [catalogItem('p-a'), catalogItem('vt-z'), catalogItem('vt-a')],
          units: [kgUnit],
        });

        const plan = await buildJobPlan(db, job);

        expect(
          plan.issues.map((issue) => [issue.item.code, issue.requiredQty]),
        ).toEqual([
          ['VT-A', 10],
          ['VT-Z', 65],
        ]);
        expect(plan.issues[0].unit).toMatchObject({ id: 'unit-kg' });
      });

      it('leaves sub-products out of the needs and skips the units read', async () => {
        const { db, select } = buildDb({
          lines: [line('p-root', 'p-a')],
          items: [catalogItem('p-a')],
        });

        const plan = await buildJobPlan(db, job);

        expect(plan.issues).toEqual([]);
        expect(select).toHaveBeenCalledTimes(2);
      });

      it('rounds only the total to 6 decimals so floating-point noise is trimmed', async () => {
        const { db } = buildDb({
          lines: [
            line('p-root', 'vt-a', { quantity: 0.01 }),
            line('p-root', 'vt-a', { id: 'line-2', quantity: 0.02 }),
          ],
          items: [catalogItem('vt-a')],
          units: [kgUnit],
        });

        const plan = await buildJobPlan(db, job);

        expect(plan.issues).toHaveLength(1);
        expect(plan.issues[0].requiredQty).toBe(0.3);
      });

      it('drops a need that rounds to 0 because the table requires a positive quantity', async () => {
        const { db } = buildDb({
          lines: [
            line('p-root', 'vt-a', { quantity: 1e-9 }),
            line('p-root', 'vt-b', { quantity: 2, sortOrder: 1 }),
          ],
          items: [catalogItem('vt-a'), catalogItem('vt-b')],
          units: [kgUnit],
        });

        const plan = await buildJobPlan(db, { ...job, quantity: 1 });

        expect(plan.issues.map((issue) => issue.item.code)).toEqual(['VT-B']);
      });
    });
  });
});
