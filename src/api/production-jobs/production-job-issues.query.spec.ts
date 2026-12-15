import { HttpStatus } from '@nestjs/common';
import { vi } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  ItemType,
  productionJobIssues,
  ProductionJobLogAction,
  productionJobLogs,
  productionJobs,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import {
  addJobIssues,
  removeJobIssue,
  updateJobIssue,
} from './production-job-issues.query.js';

const chain = (result: unknown): object => chainable(result) as object;

// Chỉ phần kiểm tra, mã lỗi, nội dung log và những gì được ghi. Việc một dòng vật tư thuộc Job khác
// bị coi là không tồn tại (E282) và lọc `deletedAt` của hàng nằm trong SQL nên cần DB.

const jobId = 'job-1';
const userId = 'user-1';

const itemRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'item-1',
  code: 'VT-1',
  name: 'Thép tấm',
  type: ItemType.SUPPLY,
  unitId: 'unit-kg',
  imageFileId: 'img-1' as string | null,
  ...overrides,
});

const unitRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'unit-kg',
  code: 'KG',
  name: 'Kilogram',
  ...overrides,
});

// Thứ tự select trùng thứ tự `addJobIssues` gọi: item, vật tư đã có, đơn vị, rồi hai bảng chiều.
function buildTx(selectResults: unknown[][], foundIssue: unknown = undefined) {
  const queue = [...selectResults];
  const inserts: { table: unknown; values: unknown }[] = [];
  const updates: { table: unknown; values: unknown }[] = [];
  const deletes: unknown[] = [];

  const tx = {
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
    query: {
      productionJobIssues: {
        findFirst: vi.fn().mockResolvedValue(foundIssue),
      },
    },
  };

  return { tx: tx as never, txMock: tx, inserts, updates, deletes };
}

const issueEditedLog = (content: string) => ({
  table: productionJobLogs,
  values: {
    productionJobId: jobId,
    action: ProductionJobLogAction.ITEMS_EDITED,
    content,
    performedBy: userId,
  },
});

const editedStamp = {
  table: productionJobs,
  values: { snapshotEditedAt: expect.any(Date) as Date },
};

describe('production-job-issues.query', () => {
  describe('addJobIssues', () => {
    const lines = [
      { itemId: 'item-1', requiredQty: 3 },
      { itemId: 'item-2', requiredQty: 4.5 },
    ];

    const happyPathSelects = () => [
      [
        itemRow({ id: 'item-1', code: 'VT-1', unitId: 'unit-kg' }),
        itemRow({
          id: 'item-2',
          code: 'VT-2',
          name: 'Bu lông',
          unitId: 'unit-cai',
          imageFileId: null,
        }),
      ],
      [],
      [unitRow(), unitRow({ id: 'unit-cai', code: 'CAI', name: 'Cái' })],
      [
        { id: 'ji-1', itemId: 'item-1', code: 'VT-1', name: 'Thép tấm' },
        { id: 'ji-2', itemId: 'item-2', code: 'VT-2', name: 'Bu lông' },
      ],
      [
        { id: 'ju-1', unitId: 'unit-kg', code: 'KG', name: 'Kilogram' },
        { id: 'ju-2', unitId: 'unit-cai', code: 'CAI', name: 'Cái' },
      ],
    ];

    it('rejects a repeated item in the request with 409 E281 before reading anything', async () => {
      const { tx, txMock, inserts, updates } = buildTx([]);

      await expect(
        addJobIssues(tx, {
          jobId,
          userId,
          lines: [
            { itemId: 'item-1', requiredQty: 1 },
            { itemId: 'item-1', requiredQty: 2 },
          ],
        }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E281 },
      });
      expect(txMock.select).not.toHaveBeenCalled();
      expect(inserts).toEqual([]);
      expect(updates).toEqual([]);
    });

    it('rejects a missing item with 404 E007 and writes nothing', async () => {
      const { tx, inserts, updates } = buildTx([[itemRow()]]);

      await expect(
        addJobIssues(tx, { jobId, userId, lines }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E007 },
      });
      expect(inserts).toEqual([]);
      expect(updates).toEqual([]);
    });

    it('rejects an FG item with 400 E283 and writes nothing', async () => {
      const { tx, inserts, updates } = buildTx([
        [
          itemRow({ id: 'item-1' }),
          itemRow({ id: 'item-2', type: ItemType.FG }),
        ],
      ]);

      await expect(
        addJobIssues(tx, { jobId, userId, lines }),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E283 },
      });
      expect(inserts).toEqual([]);
      expect(updates).toEqual([]);
    });

    it('checks the missing item (E007) before the item type (E283)', async () => {
      const { tx } = buildTx([[itemRow({ id: 'item-2', type: ItemType.FG })]]);

      await expect(
        addJobIssues(tx, { jobId, userId, lines }),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E007 } });
    });

    it('rejects an item the job already has with 409 E281 and writes nothing', async () => {
      const { tx, txMock, inserts, updates } = buildTx([
        [itemRow({ id: 'item-1' }), itemRow({ id: 'item-2' })],
        [{ id: 'issue-existing' }],
      ]);

      await expect(
        addJobIssues(tx, { jobId, userId, lines }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E281 },
      });
      // Item, rồi vật tư đã có: dừng trước khi đọc đơn vị.
      expect(txMock.select).toHaveBeenCalledTimes(2);
      expect(inserts).toEqual([]);
      expect(updates).toEqual([]);
    });

    it('checks the item type (E283) before whether the job already has the item', async () => {
      const { tx, txMock } = buildTx([
        [
          itemRow({ id: 'item-1', type: ItemType.FG }),
          itemRow({ id: 'item-2' }),
        ],
      ]);

      await expect(
        addJobIssues(tx, { jobId, userId, lines }),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E283 } });
      expect(txMock.select).toHaveBeenCalledTimes(1);
    });

    it('inserts one issue per line with the requested quantity and no per-unit quantity', async () => {
      const { tx, inserts } = buildTx(happyPathSelects());

      await addJobIssues(tx, { jobId, userId, lines });

      const issueInsert = inserts.find(
        (insert) => insert.table === productionJobIssues,
      );
      expect(issueInsert?.values).toEqual([
        {
          productionJobId: jobId,
          itemId: 'item-1',
          productionJobItemId: 'ji-1',
          productionJobUnitId: 'ju-1',
          imageFileId: 'img-1',
          unitQty: null,
          requiredQty: 3,
        },
        {
          productionJobId: jobId,
          itemId: 'item-2',
          productionJobItemId: 'ji-2',
          productionJobUnitId: 'ju-2',
          imageFileId: null,
          unitQty: null,
          requiredQty: 4.5,
        },
      ]);
    });

    it('stamps snapshotEditedAt and logs ITEMS_EDITED naming each item and quantity', async () => {
      const { tx, inserts, updates } = buildTx(happyPathSelects());

      await addJobIssues(tx, { jobId, userId, lines });

      expect(updates).toEqual([editedStamp]);
      expect(inserts.at(-1)).toEqual(
        issueEditedLog('Thêm 2 vật tư: VT-1 (SL 3), VT-2 (SL 4.5)'),
      );
    });
  });

  describe('updateJobIssue', () => {
    const storedIssue = {
      id: 'issue-1',
      requiredQty: 2,
      jobItem: { code: 'VT-1' },
    };

    it('rejects an unknown issue with 404 E282 and writes nothing', async () => {
      const { tx, inserts, updates } = buildTx([], undefined);

      await expect(
        updateJobIssue(tx, {
          jobId,
          issueId: 'issue-1',
          requiredQty: 5,
          userId,
        }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E282 },
      });
      expect(inserts).toEqual([]);
      expect(updates).toEqual([]);
    });

    it('sets the new required quantity, stamps the job and logs old and new quantity', async () => {
      const { tx, inserts, updates } = buildTx([], storedIssue);

      await updateJobIssue(tx, {
        jobId,
        issueId: 'issue-1',
        requiredQty: 5,
        userId,
      });

      expect(updates).toEqual([
        { table: productionJobIssues, values: { requiredQty: 5 } },
        editedStamp,
      ]);
      expect(inserts).toEqual([issueEditedLog('Sửa vật tư VT-1: SL 2 → 5')]);
    });
  });

  describe('removeJobIssue', () => {
    it('rejects an unknown issue with 404 E282 and deletes nothing', async () => {
      const { tx, deletes, inserts, updates } = buildTx([], undefined);

      await expect(
        removeJobIssue(tx, { jobId, issueId: 'issue-1', userId }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E282 },
      });
      expect(deletes).toEqual([]);
      expect(inserts).toEqual([]);
      expect(updates).toEqual([]);
    });

    it('deletes the issue, stamps the job and logs the removed quantity', async () => {
      const { tx, deletes, inserts, updates } = buildTx([], {
        id: 'issue-1',
        requiredQty: 2,
        jobItem: { code: 'VT-1' },
      });

      await removeJobIssue(tx, { jobId, issueId: 'issue-1', userId });

      expect(deletes).toEqual([productionJobIssues]);
      expect(updates).toEqual([editedStamp]);
      expect(inserts).toEqual([issueEditedLog('Xoá vật tư VT-1 (SL 2)')]);
    });
  });
});
