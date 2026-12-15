import { vi } from 'vitest';

import { chainable } from '../../test-utils/chainable-mock.js';
import type { Database } from '../../database/database.type.js';
import {
  getNcrRefById,
  getNcrRefsByQualityInspectionId,
  getNcrRequestedReinspectionQty,
  getNcrTrace,
  getNcrTransferredQtyByJobId,
  getReceiptShortageQtyByJobId,
} from './ncrs.query.js';

// Giả `db.select` trả lần lượt các kết quả xếp sẵn, theo đúng thứ tự hàm gọi.
const buildDb = (...selectResults: unknown[][]) => {
  const select = vi.fn();
  for (const selectResult of selectResults) {
    select.mockReturnValueOnce(chainable(selectResult));
  }

  return { select, asDb: { select } as unknown as Database };
};

describe('getNcrTransferredQtyByJobId', () => {
  it('returns the NG total minus the quantity already re-inspected', async () => {
    const { asDb } = buildDb([{ total: 10 }], [{ total: 4 }]);

    expect(await getNcrTransferredQtyByJobId(asDb, 'job-id')).toBe(6);
  });

  it('returns the whole NG total when nothing was re-inspected', async () => {
    const { asDb } = buildDb([{ total: 10 }], [{ total: 0 }]);

    expect(await getNcrTransferredQtyByJobId(asDb, 'job-id')).toBe(10);
  });

  it('never goes below zero when re-inspected lots outweigh the NG total', async () => {
    const { asDb } = buildDb([{ total: 3 }], [{ total: 5 }]);

    expect(await getNcrTransferredQtyByJobId(asDb, 'job-id')).toBe(0);
  });

  it('treats a missing aggregate row as zero', async () => {
    const { asDb } = buildDb([], []);

    expect(await getNcrTransferredQtyByJobId(asDb, 'job-id')).toBe(0);
  });

  it('runs exactly two aggregates: NG of the job NCRs and re-inspected lots', async () => {
    const { select, asDb } = buildDb([{ total: 1 }], [{ total: 0 }]);

    await getNcrTransferredQtyByJobId(asDb, 'job-id');

    expect(select).toHaveBeenCalledTimes(2);
  });
});

describe('getNcrRequestedReinspectionQty', () => {
  it('returns the requested total', async () => {
    const { asDb } = buildDb([{ total: 7 }]);

    expect(await getNcrRequestedReinspectionQty(asDb, 'ncr-id')).toBe(7);
  });

  it('returns zero when no row comes back', async () => {
    const { asDb } = buildDb([]);

    expect(await getNcrRequestedReinspectionQty(asDb, 'ncr-id')).toBe(0);
  });
});

describe('getReceiptShortageQtyByJobId', () => {
  it('returns the shortage total of the job', async () => {
    const { asDb } = buildDb([{ total: 3 }]);

    expect(await getReceiptShortageQtyByJobId(asDb, 'job-id')).toBe(3);
  });

  it('returns zero when no row comes back', async () => {
    const { asDb } = buildDb([]);

    expect(await getReceiptShortageQtyByJobId(asDb, 'job-id')).toBe(0);
  });
});

describe('getNcrRefById', () => {
  it('returns the NCR reference', async () => {
    const ncrRef = { id: 'ncr-id', code: 'NCR-2026-00001', status: 'OPEN' };
    const { asDb } = buildDb([ncrRef]);

    expect(await getNcrRefById(asDb, 'ncr-id')).toBe(ncrRef);
  });

  it('returns null, not undefined, for an unknown NCR', async () => {
    const { asDb } = buildDb([]);

    expect(await getNcrRefById(asDb, 'ncr-id')).toBeNull();
  });
});

describe('getNcrRefsByQualityInspectionId', () => {
  it('returns the NCRs spawned by the inspection as the query gives them', async () => {
    const ncrRefs = [{ id: 'a' }, { id: 'b' }];
    const { asDb } = buildDb(ncrRefs);

    expect(await getNcrRefsByQualityInspectionId(asDb, 'oqc-id')).toBe(ncrRefs);
  });
});

describe('getNcrTrace', () => {
  const sourceInspection = { id: 'oqc-id', code: 'OQC-2026-00001' };
  const parentNcr = { id: 'parent-id', code: 'NCR-2026-00000' };
  const childNcrs = [{ id: 'child-id', code: 'NCR-2026-00002' }];
  const reinspections = [{ id: 'reoqc-id', code: 'OQC-2026-00002' }];

  it('gathers the source OQC, parent NCR, child NCRs and re-inspections', async () => {
    // Thứ tự select: OQC nguồn, NCR cha, NCR con, OQC lại.
    const { asDb } = buildDb(
      [sourceInspection],
      [parentNcr],
      childNcrs,
      reinspections,
    );

    const trace = await getNcrTrace(asDb, {
      id: 'ncr-id',
      qualityInspectionId: 'oqc-id',
      parentNcrId: 'parent-id',
    });

    expect(trace).toEqual({
      qualityInspection: sourceInspection,
      parentNcr,
      childNcrs,
      reinspections,
    });
  });

  it('skips the source OQC and parent lookups for a manual root NCR', async () => {
    const { select, asDb } = buildDb([], reinspections);

    const trace = await getNcrTrace(asDb, {
      id: 'ncr-id',
      qualityInspectionId: null,
      parentNcrId: null,
    });

    expect(select).toHaveBeenCalledTimes(2);
    expect(trace).toEqual({
      qualityInspection: null,
      parentNcr: null,
      childNcrs: [],
      reinspections,
    });
  });

  it('reports a missing source OQC row as null', async () => {
    const { asDb } = buildDb([], [], []);

    const trace = await getNcrTrace(asDb, {
      id: 'ncr-id',
      qualityInspectionId: 'oqc-id',
      parentNcrId: null,
    });

    expect(trace.qualityInspection).toBeNull();
  });
});
