import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  outsourcingReceipts,
  OutsourcingReceiptStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { IqcService } from '../iqc/iqc.service.js';
import { recomputeOutsourcingOrderStatus } from '../outsourcing-orders/outsourcing-orders.query.js';
import { syncJobStatus } from '../production-jobs/production-job-status.js';
import { recomputeOutsourcedOperationProgress } from '../production-jobs/production-jobs.query.js';
import { OutsourcingReceiptsService } from './outsourcing-receipts.service.js';

vi.mock('../iqc/iqc.service.js', () => ({ IqcService: class {} }));
vi.mock('../outsourcing-orders/outsourcing-orders.query.js', async () => ({
  ...(await vi.importActual<object>(
    '../outsourcing-orders/outsourcing-orders.query.js',
  )),
  recomputeOutsourcingOrderStatus: vi.fn(),
}));
vi.mock('../production-jobs/production-job-status.js', () => ({
  syncJobStatus: vi.fn(),
}));
vi.mock('../production-jobs/production-jobs.query.js', () => ({
  recomputeOutsourcedOperationProgress: vi.fn(),
}));

const receiptId = 'outsourcing-receipt-id';

const errorOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    const exception = error as AppException;
    return {
      status: exception.getStatus(),
      errorCode: (exception.getResponse() as { errorCode?: string }).errorCode,
    };
  }
  throw new Error('expected the call to throw');
};

describe('OutsourcingReceiptsService cancelOutsourcingReceipt', () => {
  let service: OutsourcingReceiptsService;
  let tx: {
    select: Mock;
    selectDistinct: Mock;
    update: Mock;
  };
  let setValues: Mock;
  let callOrder: string[];

  const queueReads = (
    status: OutsourcingReceiptStatus | null,
    options: {
      linkedIqc?: boolean;
      affected?: {
        outsourcingOrderId: string;
        productionJobOperationId: string | null;
      }[];
    } = {},
  ) => {
    tx.select.mockReturnValueOnce(
      chainable(status === null ? [] : [{ id: receiptId, status }]),
    );
    if (status === OutsourcingReceiptStatus.POSTED) {
      tx.select.mockReturnValueOnce(
        chainable(options.linkedIqc ? [{ id: 'iqc-1' }] : []),
      );
    }
    tx.selectDistinct.mockReturnValueOnce(chainable(options.affected ?? []));
  };
  const cancel = () => service.cancelOutsourcingReceipt(receiptId);

  beforeEach(async () => {
    vi.clearAllMocks();
    callOrder = [];
    setValues = vi.fn((): unknown => {
      callOrder.push('cancel receipt');
      return chainable(undefined);
    });
    tx = {
      select: vi.fn(),
      selectDistinct: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
    };
    const mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    vi.mocked(recomputeOutsourcingOrderStatus).mockImplementation(() => {
      callOrder.push('recompute order');
      return Promise.resolve();
    });
    vi.mocked(recomputeOutsourcedOperationProgress).mockImplementation(() => {
      callOrder.push('recompute progress');
      return Promise.resolve(undefined);
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutsourcingReceiptsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: IqcService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(OutsourcingReceiptsService);
  });

  it('rejects an unknown receipt with 404 E170 and writes nothing', async () => {
    queueReads(null);

    expect(await errorOf(cancel())).toEqual({
      status: HttpStatus.NOT_FOUND,
      errorCode: ErrorCode.E170,
    });
    expect(tx.update).not.toHaveBeenCalled();
    expect(recomputeOutsourcingOrderStatus).not.toHaveBeenCalled();
  });

  it('rejects a receipt that is already cancelled with 409 E098 without looking for IQC', async () => {
    queueReads(OutsourcingReceiptStatus.CANCELLED);

    expect(await errorOf(cancel())).toEqual({
      status: HttpStatus.CONFLICT,
      errorCode: ErrorCode.E098,
    });
    expect(tx.select).toHaveBeenCalledTimes(1);
    expect(tx.update).not.toHaveBeenCalled();
  });

  it('rejects a receipt that already has an IQC with 409 E173 whatever the IQC status', async () => {
    queueReads(OutsourcingReceiptStatus.POSTED, { linkedIqc: true });

    expect(await errorOf(cancel())).toEqual({
      status: HttpStatus.CONFLICT,
      errorCode: ErrorCode.E173,
    });
    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.selectDistinct).not.toHaveBeenCalled();
    expect(recomputeOutsourcingOrderStatus).not.toHaveBeenCalled();
    expect(recomputeOutsourcedOperationProgress).not.toHaveBeenCalled();
  });

  it('cancels a POSTED receipt that has no IQC', async () => {
    queueReads(OutsourcingReceiptStatus.POSTED);

    await cancel();

    expect(tx.update).toHaveBeenCalledWith(outsourcingReceipts);
    expect(setValues).toHaveBeenCalledWith({
      status: OutsourcingReceiptStatus.CANCELLED,
    });
  });

  it('recomputes every affected OS-OUT once and every affected operation once, after the cancel', async () => {
    queueReads(OutsourcingReceiptStatus.POSTED, {
      affected: [
        { outsourcingOrderId: 'order-1', productionJobOperationId: 'op-1' },
        { outsourcingOrderId: 'order-1', productionJobOperationId: 'op-2' },
        { outsourcingOrderId: 'order-2', productionJobOperationId: 'op-1' },
      ],
    });

    await cancel();

    expect(callOrder).toEqual([
      'cancel receipt',
      'recompute order',
      'recompute order',
      'recompute progress',
      'recompute progress',
    ]);
    expect(vi.mocked(recomputeOutsourcingOrderStatus).mock.calls).toEqual([
      [tx, 'order-1'],
      [tx, 'order-2'],
    ]);
    expect(vi.mocked(recomputeOutsourcedOperationProgress).mock.calls).toEqual([
      [tx, 'op-1', null],
      [tx, 'op-2', null],
    ]);
  });

  it('syncs the status of each job whose operation progress was recomputed', async () => {
    vi.mocked(recomputeOutsourcedOperationProgress)
      .mockResolvedValueOnce('job-1')
      .mockResolvedValueOnce(undefined);
    queueReads(OutsourcingReceiptStatus.POSTED, {
      affected: [
        { outsourcingOrderId: 'order-1', productionJobOperationId: 'op-1' },
        { outsourcingOrderId: 'order-1', productionJobOperationId: 'op-2' },
      ],
    });

    await cancel();

    expect(vi.mocked(syncJobStatus).mock.calls).toEqual([[tx, 'job-1', null]]);
  });

  it('skips the progress recompute for source lines with no job operation', async () => {
    queueReads(OutsourcingReceiptStatus.POSTED, {
      affected: [
        { outsourcingOrderId: 'order-1', productionJobOperationId: null },
      ],
    });

    await cancel();

    expect(recomputeOutsourcingOrderStatus).toHaveBeenCalledWith(tx, 'order-1');
    expect(recomputeOutsourcedOperationProgress).not.toHaveBeenCalled();
  });
});
