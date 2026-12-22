import { vi, type Mock } from 'vitest';

import { DocumentType } from '../../common/utils/document-sequence.js';
import {
  ProductionJobLogAction,
  ProductionJobStatus,
  productionJobLogs,
  productionJobs,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { createProductionReceiptForJob } from '../inventory-receipts/inventory-receipts.write.js';
import { countPendingJobOperations } from '../production-jobs/production-jobs.query.js';
import {
  closeJobIfQcCovered,
  generateOqcCode,
  getInspectedQuantityByBomItemId,
  getInspectedQuantityByOperationId,
  getJobFinalOperation,
  getJobQcCoverage,
  getOqcRequestableQuantity,
  getReceivableOqcQuantitiesByJobId,
} from './oqc.query.js';

vi.mock('../inventory-receipts/inventory-receipts.write.js');
vi.mock('../production-jobs/production-jobs.query.js');
vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));

import { generateDocumentCode } from '../../common/utils/document-sequence.js';

const jobId = 'job-id';
const userId = 'user-id';
const operationId = 'operation-id';

// Mỗi lần `select` trả về kết quả kế tiếp: thứ tự khớp thứ tự các câu truy vấn trong hàm.
const dbSelecting = (...queryResults: unknown[][]) => {
  const select = vi.fn();
  queryResults.forEach((queryResult) =>
    select.mockReturnValueOnce(chainable(queryResult)),
  );
  return { select };
};

const finalOperation = (overrides: Record<string, unknown> = {}) => ({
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
  finalCompleted: 1,
  hasFinalAssembly: true,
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

describe('getJobFinalOperation', () => {
  it('returns the first row of the query', async () => {
    const db = dbSelecting([finalOperation()]);

    await expect(getJobFinalOperation(db as never, jobId)).resolves.toEqual(
      finalOperation(),
    );
  });

  it('returns undefined for an unknown job', async () => {
    const db = dbSelecting([]);

    await expect(
      getJobFinalOperation(db as never, jobId),
    ).resolves.toBeUndefined();
  });
});

describe('getOqcRequestableQuantity', () => {
  it('is completed quantity minus inspected quantity of the final operation', async () => {
    const db = dbSelecting([finalOperation()], [{ total: 30 }]);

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
    const db = dbSelecting([finalOperation({ operationId: null })]);

    await expect(getOqcRequestableQuantity(db as never, jobId)).resolves.toBe(
      0,
    );
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it('never goes below 0 when more is inspected than completed', async () => {
    const db = dbSelecting([finalOperation()], [{ total: 120 }]);

    await expect(getOqcRequestableQuantity(db as never, jobId)).resolves.toBe(
      0,
    );
  });

  it('treats a null completed quantity as 0', async () => {
    const db = dbSelecting(
      [finalOperation({ completedQuantity: null })],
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
      coverage({ total: 5, open: 2, openIqc: 1, finalCompleted: 3 }),
    ]);

    await expect(getJobQcCoverage(db as never, jobId)).resolves.toEqual({
      total: 5,
      open: 2,
      openIqc: 1,
      finalCompleted: 3,
      hasFinalAssembly: true,
    });
  });

  it('defaults to zero counts and no final assembly when no row comes back', async () => {
    const db = dbSelecting([]);

    await expect(getJobQcCoverage(db as never, jobId)).resolves.toEqual({
      total: 0,
      open: 0,
      openIqc: 0,
      finalCompleted: 0,
      hasFinalAssembly: false,
    });
  });

  it('treats a null bool_or (job without operations) as no final assembly', async () => {
    const db = dbSelecting([coverage({ hasFinalAssembly: null })]);

    await expect(getJobQcCoverage(db as never, jobId)).resolves.toMatchObject({
      hasFinalAssembly: false,
    });
  });
});

describe('closeJobIfQcCovered', () => {
  let tx: { select: Mock; update: Mock; insert: Mock };
  let setValues: Mock;
  let insertValues: Mock;
  let closedJobs: { id: string }[];

  // Thứ tự select trong hàm: bao phủ QC, công đoạn cuối, SL đã xin QC của công đoạn cuối,
  // rồi SL đạt cho phiếu nhập kho.
  const arrangeTx = (...queryResults: unknown[][]) => {
    tx = {
      ...dbSelecting(...queryResults),
      update: vi.fn(() => ({ set: setValues })),
      insert: vi.fn(() => ({ values: insertValues })),
    };
  };

  beforeEach(() => {
    closedJobs = [{ id: jobId }];
    setValues = vi.fn(() => ({
      where: () => ({ returning: () => Promise.resolve(closedJobs) }),
    }));
    insertValues = vi.fn().mockResolvedValue(undefined);
    vi.mocked(countPendingJobOperations).mockResolvedValue(0);
    vi.mocked(createProductionReceiptForJob).mockResolvedValue(undefined);
  });

  const expectJobUntouched = () => {
    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.insert).not.toHaveBeenCalled();
    expect(createProductionReceiptForJob).not.toHaveBeenCalled();
  };

  it('moves a fully covered job to WAITING_DELIVERY and logs it once', async () => {
    arrangeTx(
      [coverage()],
      [finalOperation({ completedQuantity: 100 })],
      [{ total: 100 }],
      [{ total: 90 }],
    );

    await closeJobIfQcCovered(tx as never, jobId, userId);

    expect(tx.update).toHaveBeenCalledWith(productionJobs);
    expect(setValues).toHaveBeenCalledWith({
      status: ProductionJobStatus.WAITING_DELIVERY,
    });
    expect(tx.insert).toHaveBeenCalledWith(productionJobLogs);
    expect(insertValues).toHaveBeenCalledWith({
      productionJobId: jobId,
      action: ProductionJobLogAction.WAITING_DELIVERY,
      content: expect.any(String) as string,
      performedBy: null,
    });
  });

  it('tops up the receipt with the passed OQC quantity when the job has an OQC operation', async () => {
    arrangeTx(
      [coverage()],
      [finalOperation()],
      [{ total: 100 }],
      [{ okQty: 88, ngQty: 2 }],
    );

    await closeJobIfQcCovered(tx as never, jobId, userId);

    expect(createProductionReceiptForJob).toHaveBeenCalledWith(
      tx,
      jobId,
      userId,
      { okQty: 88, ngQty: 2 },
    );
  });

  it('lets the receipt follow the job quantity when the job has no OQC operation', async () => {
    arrangeTx([coverage()], [finalOperation({ operationId: null })]);

    await closeJobIfQcCovered(tx as never, jobId, userId);

    expect(createProductionReceiptForJob).toHaveBeenCalledWith(
      tx,
      jobId,
      userId,
      undefined,
    );
    expect(tx.select).toHaveBeenCalledTimes(2);
  });

  it('does nothing when no QC row exists', async () => {
    arrangeTx([coverage({ total: 0 })], [finalOperation()]);

    await closeJobIfQcCovered(tx as never, jobId, userId);

    expectJobUntouched();
  });

  it('does nothing while a QC row is still open', async () => {
    arrangeTx([coverage({ open: 1 })], [finalOperation()]);

    await closeJobIfQcCovered(tx as never, jobId, userId);

    expectJobUntouched();
  });

  it('does nothing while an operation is still pending', async () => {
    arrangeTx([coverage()], [finalOperation()]);
    vi.mocked(countPendingJobOperations).mockResolvedValue(1);

    await closeJobIfQcCovered(tx as never, jobId, userId);

    expect(countPendingJobOperations).toHaveBeenCalledWith(tx, jobId);
    expectJobUntouched();
  });

  it('does nothing while completed units have not all been requested for OQC', async () => {
    arrangeTx(
      [coverage()],
      [finalOperation({ completedQuantity: 100 })],
      [{ total: 60 }],
    );

    await closeJobIfQcCovered(tx as never, jobId, userId);

    expectJobUntouched();
  });

  it('writes nothing more when the job was already moved on by an earlier call', async () => {
    closedJobs = [];
    arrangeTx([coverage()], [finalOperation()], [{ total: 100 }]);

    await closeJobIfQcCovered(tx as never, jobId, userId);

    expect(tx.update).toHaveBeenCalledTimes(1);
    expect(tx.insert).not.toHaveBeenCalled();
    expect(createProductionReceiptForJob).not.toHaveBeenCalled();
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
