import { HttpStatus } from '@nestjs/common';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { vi } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import type { DbTransaction } from '../../database/database.type.js';
import {
  OperationQuantitySource,
  OperationType,
  productionJobOperationQuantityLogs,
  productionJobOperations,
} from '../../database/schemas/index.js';
import type { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import {
  isCompletedByQuantity,
  recordOperationQuantity,
  type OperationQuantityChange,
} from './production-job-operation-quantity.js';

const change = (
  overrides: Partial<OperationQuantityChange> = {},
): OperationQuantityChange => ({
  productionJobOperationId: 'operation-id',
  completedQuantityDelta: 4,
  rejectedQuantityDelta: -4,
  source: OperationQuantitySource.SPECIAL_ACCEPTANCE,
  ncrId: 'ncr-id',
  userId: 'user-id',
  ...overrides,
});

const sqlOf = (value: unknown) => new PgDialect().sqlToQuery(value as SQL);

const updatedOperation = (overrides: Record<string, unknown> = {}) => ({
  id: 'operation-id',
  type: OperationType.INHOUSE,
  productionJobId: 'job-id',
  productionJobBomItemId: 'bom-item-id',
  completedQuantity: 5,
  completedDate: null as Date | null,
  manualClosedAt: null as Date | null,
  ...overrides,
});

function buildTx(
  operation?: ReturnType<typeof updatedOperation>,
  plan = { plannedQuantity: 10, usesNgThreshold: false, ngPercent: 0 },
) {
  const updatedOperations = operation ? [operation] : [];
  const set = vi.fn<(values: Record<string, unknown>) => unknown>();
  const where = vi.fn<(condition: SQL) => unknown>();
  const values = vi.fn().mockResolvedValue(undefined);
  set.mockReturnValue({ where });
  where.mockReturnValue({
    returning: () => Promise.resolve(updatedOperations),
  });
  const tx = {
    select: vi.fn((): unknown => chainable([plan])),
    update: vi.fn(() => ({ set })),
    insert: vi.fn(() => ({ values })),
  };

  return { tx: tx as never as DbTransaction, txMock: tx, set, where, values };
}

describe('recordOperationQuantity', () => {
  it('adds the deltas to the stored quantities in the database', async () => {
    const { tx, txMock, set } = buildTx(updatedOperation());

    await recordOperationQuantity(tx, change());

    expect(txMock.update).toHaveBeenCalledWith(productionJobOperations);
    const { completedQuantity, rejectedQuantity } = set.mock.calls[0][0];
    expect(sqlOf(completedQuantity)).toMatchObject({
      sql: '"production_job_operations"."completed_quantity" + $1',
      params: [4],
    });
    expect(sqlOf(rejectedQuantity)).toMatchObject({
      sql: '"production_job_operations"."rejected_quantity" + $1',
      params: [-4],
    });
  });

  it('only updates the given operation while its NG stays at zero or more', async () => {
    const { tx, where } = buildTx(updatedOperation());

    await recordOperationQuantity(tx, change());

    const condition = sqlOf(where.mock.calls[0][0]);
    expect(condition.sql).toContain(
      '"production_job_operations"."rejected_quantity" >= ',
    );
    expect(condition.params).toEqual(['operation-id', '4']);
  });

  it.each<[string, Partial<OperationQuantityChange>]>([
    [
      'a worker report',
      {
        source: OperationQuantitySource.WORKER_REPORT,
        rejectedQuantityDelta: 1,
        reportId: 'report-id',
        ncrId: undefined,
      },
    ],
    [
      'an outsourcing receipt without an actor',
      {
        source: OperationQuantitySource.OUTSOURCING_RECEIPT,
        rejectedQuantityDelta: 0,
        ncrId: undefined,
        userId: null,
      },
    ],
    ['a special acceptance', {}],
    ['a remake return', { source: OperationQuantitySource.REMAKE_RETURN }],
  ])('logs %s', async (_, overrides) => {
    const { tx, txMock, values } = buildTx(updatedOperation());
    const { userId, ...quantityLog } = change(overrides);

    await recordOperationQuantity(tx, change(overrides));

    expect(txMock.insert).toHaveBeenCalledWith(
      productionJobOperationQuantityLogs,
    );
    expect(values).toHaveBeenCalledWith({
      ...quantityLog,
      createdBy: userId,
    });
  });

  it('rejects with 400 E379 and logs nothing when the NG would go negative', async () => {
    const { tx, txMock } = buildTx();

    const failure = await recordOperationQuantity(tx, change()).then(
      () => null,
      (error: AppException) => error,
    );

    expect(failure?.getStatus()).toBe(HttpStatus.BAD_REQUEST);
    expect(failure?.getResponse()).toMatchObject({ errorCode: ErrorCode.E379 });
    expect(txMock.insert).not.toHaveBeenCalled();
  });

  it.each([
    [OperationQuantitySource.WORKER_REPORT, true],
    [OperationQuantitySource.OUTSOURCING_RECEIPT, true],
    [OperationQuantitySource.SPECIAL_ACCEPTANCE, false],
    [OperationQuantitySource.REMAKE_RETURN, false],
  ])('after a %s, stamps lastReportedAt: %s', async (source, isStamped) => {
    const { tx, set } = buildTx(updatedOperation());

    await recordOperationQuantity(tx, change({ source }));

    expect('lastReportedAt' in set.mock.calls[0][0]).toBe(isStamped);
  });

  describe('completedDate', () => {
    const firstDate = new Date('2026-11-20T00:00:00Z');
    const completedDatesWritten = (set: ReturnType<typeof buildTx>['set']) =>
      set.mock.calls.slice(1).map(([values]) => values.completedDate);

    beforeEach(() => {
      vi.useFakeTimers({
        now: new Date('2026-12-05T18:00:00Z'),
        toFake: ['Date'],
      });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it.each(Object.values(OperationQuantitySource))(
      'is today in Vietnam when a %s brings the quantity to the plan',
      async (source) => {
        const { tx, set } = buildTx(
          updatedOperation({ completedQuantity: 10 }),
        );

        await recordOperationQuantity(tx, change({ source }));

        expect(completedDatesWritten(set)).toEqual([
          new Date('2026-12-06T00:00:00Z'),
        ]);
      },
    );

    it('stays empty while the quantity is short of the plan', async () => {
      const { tx, set } = buildTx(updatedOperation({ completedQuantity: 9 }));

      await recordOperationQuantity(tx, change());

      expect(completedDatesWritten(set)).toEqual([]);
    });

    it('keeps the first date when the quantity is still at the plan', async () => {
      const { tx, set } = buildTx(
        updatedOperation({ completedQuantity: 10, completedDate: firstDate }),
      );

      await recordOperationQuantity(tx, change());

      expect(completedDatesWritten(set)).toEqual([]);
    });

    it('is cleared when the quantity drops below the plan', async () => {
      const { tx, set } = buildTx(
        updatedOperation({ completedQuantity: 9, completedDate: firstDate }),
      );

      await recordOperationQuantity(tx, change());

      expect(completedDatesWritten(set)).toEqual([null]);
    });

    it('is left alone on an operation closed by hand', async () => {
      const { tx, set } = buildTx(
        updatedOperation({
          completedQuantity: 4,
          completedDate: firstDate,
          manualClosedAt: firstDate,
        }),
      );

      await recordOperationQuantity(tx, change());

      expect(completedDatesWritten(set)).toEqual([]);
    });

    it('is set once the shortfall fits the NG threshold of the job', async () => {
      const { tx, set } = buildTx(updatedOperation({ completedQuantity: 90 }), {
        plannedQuantity: 100,
        usesNgThreshold: true,
        ngPercent: 10,
      });

      await recordOperationQuantity(tx, change());

      expect(completedDatesWritten(set)).toEqual([
        new Date('2026-12-06T00:00:00.000Z'),
      ]);
    });
  });
});

describe('isCompletedByQuantity', () => {
  it.each([
    [false, 0, 10, 10, true],
    [false, 10, 90, 100, false],
    [false, 0, 9.9999, 10, false],
    [false, 0, 0.1 + 0.2, 0.3, true],
    [true, 10, 89, 100, false],
    [true, 10, 90, 100, true],
    [true, 0, 99, 100, false],
    [true, 3.3333, 290, 300, true],
    [true, 100, 0, 100, false],
  ])(
    'NG threshold %s at %s%%, %s of %s: %s',
    (
      usesNgThreshold,
      ngPercent,
      completedQuantity,
      plannedQuantity,
      isCompleted,
    ) => {
      expect(
        isCompletedByQuantity(completedQuantity, {
          usesNgThreshold,
          ngPercent,
          plannedQuantity,
        }),
      ).toBe(isCompleted);
    },
  );
});
