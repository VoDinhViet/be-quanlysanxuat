import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import {
  outsourcingReceipts,
  OutsourcingReceiptStatus,
} from '../../database/schemas';
import { AppException } from '../../exceptions/app.exception';
import { chainable } from '../../test-utils/chainable-mock';
import { IqcService } from '../iqc/iqc.service';
import { recomputeOutsourcingOrderStatus } from '../outsourcing-orders/outsourcing-orders.query';
import { recomputeOutsourcedOperationProgress } from '../production-jobs/production-jobs.query';
import { OutsourcingReceiptsService } from './outsourcing-receipts.service';

jest.mock('../iqc/iqc.service', () => ({ IqcService: class {} }));
jest.mock('../outsourcing-orders/outsourcing-orders.query', () => ({
  ...jest.requireActual<object>(
    '../outsourcing-orders/outsourcing-orders.query',
  ),
  recomputeOutsourcingOrderStatus: jest.fn(),
}));
jest.mock('../production-jobs/production-jobs.query', () => ({
  recomputeOutsourcedOperationProgress: jest.fn(),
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
    select: jest.Mock;
    selectDistinct: jest.Mock;
    update: jest.Mock;
  };
  let setValues: jest.Mock;
  let callOrder: string[];

  // Thứ tự đọc: khoá phiếu, IQC đang trỏ vào phiếu (chỉ khi POSTED), rồi (selectDistinct) các
  // phiếu OS-OUT và công đoạn bị ảnh hưởng.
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
    jest.clearAllMocks();
    callOrder = [];
    setValues = jest.fn((): unknown => {
      callOrder.push('cancel receipt');
      return chainable(undefined);
    });
    tx = {
      select: jest.fn(),
      selectDistinct: jest.fn(),
      update: jest.fn(() => ({ set: setValues })),
    };
    const mockDb = {
      transaction: jest.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    jest.mocked(recomputeOutsourcingOrderStatus).mockImplementation(() => {
      callOrder.push('recompute order');
      return Promise.resolve();
    });
    jest.mocked(recomputeOutsourcedOperationProgress).mockImplementation(() => {
      callOrder.push('recompute progress');
      return Promise.resolve();
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutsourcingReceiptsService,
        { provide: DRIZZLE, useValue: mockDb },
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
    expect(jest.mocked(recomputeOutsourcingOrderStatus).mock.calls).toEqual([
      [tx, 'order-1'],
      [tx, 'order-2'],
    ]);
    expect(
      jest.mocked(recomputeOutsourcedOperationProgress).mock.calls,
    ).toEqual([
      [tx, 'op-1'],
      [tx, 'op-2'],
    ]);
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
