import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import { AppException } from '../../exceptions/app.exception';
import { chainable } from '../../test-utils/chainable-mock';
import { IqcService } from '../iqc/iqc.service';
import {
  receivedQuantityByOrderItemIdSubquery,
  returnedQuantityByReceiptIdSubquery,
  returnedQuantityByReceiptItemIdSubquery,
  totalQuantityByReceiptIdSubquery,
} from './outsourcing-receipts.query';
import { OutsourcingReceiptsService } from './outsourcing-receipts.service';

jest.mock('../iqc/iqc.service', () => ({ IqcService: class {} }));
jest.mock('./outsourcing-receipts.query', () => ({
  ...jest.requireActual<object>('./outsourcing-receipts.query'),
  receivedQuantityByOrderItemIdSubquery: jest.fn(),
  returnedQuantityByReceiptIdSubquery: jest.fn(),
  returnedQuantityByReceiptItemIdSubquery: jest.fn(),
  totalQuantityByReceiptIdSubquery: jest.fn(),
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

describe('OutsourcingReceiptsService read', () => {
  let service: OutsourcingReceiptsService;
  let findReceipt: jest.Mock;
  let mockDb: {
    query: { outsourcingReceipts: { findFirst: jest.Mock } };
    select: jest.Mock;
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    findReceipt = jest.fn();
    mockDb = {
      query: { outsourcingReceipts: { findFirst: findReceipt } },
      select: jest.fn((): unknown => chainable([])),
    };
    // Các subquery tự gọi `db.select`, thế bằng cột giả để thứ tự `select` của service còn nguyên.
    jest.mocked(receivedQuantityByOrderItemIdSubquery).mockReturnValue({
      outsourcingOrderItemId: 'order-item-column',
      receivedQuantity: 'received-column',
    } as never);
    jest.mocked(returnedQuantityByReceiptIdSubquery).mockReturnValue({
      outsourcingReceiptId: 'returned-receipt-column',
      returnedQuantity: 'returned-column',
    } as never);
    jest.mocked(returnedQuantityByReceiptItemIdSubquery).mockReturnValue({
      outsourcingReceiptItemId: 'returned-receipt-item-column',
      returnedQuantity: 'returned-item-column',
    } as never);
    jest.mocked(totalQuantityByReceiptIdSubquery).mockReturnValue({
      outsourcingReceiptId: 'receipt-column',
      totalQuantity: 'total-column',
    } as never);

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutsourcingReceiptsService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: IqcService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(OutsourcingReceiptsService);
  });

  describe('getOutsourcingReceipt', () => {
    it('rejects an unknown receipt with 404 E170', async () => {
      findReceipt.mockResolvedValue(undefined);

      expect(await errorOf(service.getOutsourcingReceipt(receiptId))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E170,
      });
    });
  });

  describe('getReceiptItems', () => {
    it('rejects an unknown receipt with 404 E170 before reading the lines', async () => {
      findReceipt.mockResolvedValue(undefined);

      expect(await errorOf(service.getReceiptItems(receiptId))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E170,
      });
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('reads the lines of a receipt that exists', async () => {
      findReceipt.mockResolvedValue({ id: receiptId });

      expect(await service.getReceiptItems(receiptId)).toEqual([]);
      expect(mockDb.select).toHaveBeenCalledTimes(1);
    });
  });

  describe('lists', () => {
    it('reports the total of the count query next to the page of receipts', async () => {
      mockDb.select
        .mockReturnValueOnce(chainable([]))
        .mockReturnValueOnce(chainable([{ total: 9 }]));

      const page = await service.getOutsourcingReceipts({
        limit: 10,
        offset: 0,
        page: 1,
      });

      expect(page.pagination.totalRecords).toBe(9);
    });

    it('reports the total of the count query next to the page of pending lines', async () => {
      mockDb.select
        .mockReturnValueOnce(chainable([]))
        .mockReturnValueOnce(chainable([{ total: 3 }]));

      const page = await service.getPendingOrderItems({
        limit: 10,
        offset: 0,
        page: 1,
      });

      expect(page.pagination.totalRecords).toBe(3);
    });

    it('returns a null item for a component line without a linked item', async () => {
      const nullItem = { id: null, code: null, name: null, revision: 'A' };
      mockDb.select
        .mockReturnValueOnce(
          chainable([
            {
              id: 'line-1',
              itemCode: 'PART-1',
              itemName: 'Part 1',
              item: nullItem,
              unit: null,
            },
          ]),
        )
        .mockReturnValueOnce(chainable([{ total: 1 }]));

      const page = await service.getPendingOrderItems({
        limit: 10,
        offset: 0,
        page: 1,
      });

      expect(page.data[0].item).toBeNull();
      expect(page.data[0].unit).toBeNull();
    });
  });
});
