import { vi } from 'vitest';

import { DocumentType } from '../../common/utils/document-sequence.js';
import { ProductionJobStatus } from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import {
  generateOqcCode,
  getInspectedQuantityByBomItemId,
  getInspectedQuantityByOperationId,
  getJobLastStep,
  getJobQcCoverage,
  getOqcRequestableQuantity,
  getReceivableOqcQuantitiesByJobId,
} from './oqc.query.js';

vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));

import { generateDocumentCode } from '../../common/utils/document-sequence.js';

const jobId = 'job-id';
const operationId = 'operation-id';

const dbSelecting = (...queryResults: unknown[][]) => {
  const select = vi.fn();
  queryResults.forEach((queryResult) =>
    select.mockReturnValueOnce(chainable(queryResult)),
  );
  return { select };
};

const lastStep = (overrides: Record<string, unknown> = {}) => ({
  jobStatus: ProductionJobStatus.WAITING_QC,
  operationId,
  completedQuantity: 100,
  bomItemId: 'bom-item-id',
  itemId: 'finished-good-id',
  plannedQuantity: 100,
  ...overrides,
});

const coverage = (overrides: Record<string, unknown> = {}) => ({
  total: 2,
  open: 0,
  openIqc: 0,
  lastStepInspectedCount: 1,
  hasFinishedGoodStep: true,
  ...overrides,
});

afterEach(() => vi.resetAllMocks());

describe('inspected quantity helpers', () => {
  it.each([
    ['operation', getInspectedQuantityByOperationId],
    ['BOM node', getInspectedQuantityByBomItemId],
  ] as const)('returns the summed quantity of a %s', async (_scope, sumOf) => {
    const db = dbSelecting([{ total: 42 }]);

    await expect(sumOf(db as never, 'scope-id')).resolves.toBe(42);
  });

  it.each([
    ['operation', getInspectedQuantityByOperationId],
    ['BOM node', getInspectedQuantityByBomItemId],
  ] as const)('returns 0 when a %s has no row', async (_scope, sumOf) => {
    const db = dbSelecting([]);

    await expect(sumOf(db as never, 'scope-id')).resolves.toBe(0);
  });
});

describe('getJobLastStep', () => {
  it('returns the first row of the query', async () => {
    const db = dbSelecting([lastStep()]);

    await expect(getJobLastStep(db as never, jobId)).resolves.toEqual(
      lastStep(),
    );
  });

  it('returns undefined for an unknown job', async () => {
    const db = dbSelecting([]);

    await expect(getJobLastStep(db as never, jobId)).resolves.toBeUndefined();
  });
});

describe('getOqcRequestableQuantity', () => {
  it('is completed quantity minus inspected quantity of the final operation', async () => {
    const db = dbSelecting([lastStep()], [{ total: 30 }]);

    await expect(getOqcRequestableQuantity(db as never, jobId)).resolves.toBe(
      70,
    );
  });

  it('is 0 for an unknown job', async () => {
    const db = dbSelecting([]);

    await expect(getOqcRequestableQuantity(db as never, jobId)).resolves.toBe(
      0,
    );
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it('is 0 for a job without a usable final operation, without a second query', async () => {
    const db = dbSelecting([lastStep({ operationId: null })]);

    await expect(getOqcRequestableQuantity(db as never, jobId)).resolves.toBe(
      0,
    );
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it('never goes below 0 when more is inspected than completed', async () => {
    const db = dbSelecting([lastStep()], [{ total: 120 }]);

    await expect(getOqcRequestableQuantity(db as never, jobId)).resolves.toBe(
      0,
    );
  });

  it('treats a null completed quantity as 0', async () => {
    const db = dbSelecting(
      [lastStep({ completedQuantity: null })],
      [{ total: 0 }],
    );

    await expect(getOqcRequestableQuantity(db as never, jobId)).resolves.toBe(
      0,
    );
  });
});

describe('getReceivableOqcQuantitiesByJobId', () => {
  it('returns the receivable OK and NG quantities', async () => {
    const db = dbSelecting([{ okQty: 8, ngQty: 2 }]);

    await expect(
      getReceivableOqcQuantitiesByJobId(db as never, jobId),
    ).resolves.toEqual({ okQty: 8, ngQty: 2 });
  });

  it('returns 0 for both when no row comes back', async () => {
    const db = dbSelecting([]);

    await expect(
      getReceivableOqcQuantitiesByJobId(db as never, jobId),
    ).resolves.toEqual({ okQty: 0, ngQty: 0 });
  });
});

describe('getJobQcCoverage', () => {
  it('passes the counts of the query through', async () => {
    const db = dbSelecting([
      coverage({ total: 5, open: 2, openIqc: 1, lastStepInspectedCount: 3 }),
    ]);

    await expect(getJobQcCoverage(db as never, jobId)).resolves.toEqual({
      total: 5,
      open: 2,
      openIqc: 1,
      lastStepInspectedCount: 3,
      hasFinishedGoodStep: true,
    });
  });

  it('defaults to zero counts and no final assembly when no row comes back', async () => {
    const db = dbSelecting([]);

    await expect(getJobQcCoverage(db as never, jobId)).resolves.toEqual({
      total: 0,
      open: 0,
      openIqc: 0,
      lastStepInspectedCount: 0,
      hasFinishedGoodStep: false,
    });
  });

  it('treats a null bool_or (job without operations) as no final assembly', async () => {
    const db = dbSelecting([coverage({ hasFinishedGoodStep: null })]);

    await expect(getJobQcCoverage(db as never, jobId)).resolves.toMatchObject({
      hasFinishedGoodStep: false,
    });
  });
});

describe('generateOqcCode', () => {
  beforeEach(() => {
    vi.mocked(generateDocumentCode).mockResolvedValue('OQC-2026-00001');
  });

  it('numbers an OQC document by the year of the inspection date', async () => {
    const tx = {} as never;

    const code = await generateOqcCode(tx, new Date('2026-06-15T05:00:00Z'));

    expect(code).toBe('OQC-2026-00001');
    expect(generateDocumentCode).toHaveBeenCalledWith(
      tx,
      DocumentType.OQC,
      2026,
    );
  });

  it('takes the year in Vietnam time, so late 31 December UTC already belongs to the next year', async () => {
    await generateOqcCode({} as never, new Date('2026-12-31T18:00:00Z'));

    expect(generateDocumentCode).toHaveBeenCalledWith(
      expect.anything(),
      DocumentType.OQC,
      2027,
    );
  });

  it('keeps the old year until midnight in Vietnam', async () => {
    await generateOqcCode({} as never, new Date('2026-12-31T16:59:00Z'));

    expect(generateDocumentCode).toHaveBeenCalledWith(
      expect.anything(),
      DocumentType.OQC,
      2026,
    );
  });
});
