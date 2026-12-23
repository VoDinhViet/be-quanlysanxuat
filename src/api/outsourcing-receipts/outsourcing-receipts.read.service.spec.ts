import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { OrderBy } from '../../constants/app.constant.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { AppException } from '../../exceptions/app.exception.js';
import { OutsourcingOrderStatus } from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { IqcService } from '../iqc/iqc.service.js';
import {
  returnedQuantityByReceiptIdSubquery,
  returnedQuantityByReceiptItemIdSubquery,
  totalQuantityByReceiptIdSubquery,
} from './outsourcing-receipts.query.js';
import { receivedQuantityByOrderItemIdSubquery } from './outsourcing-received-quantity.query.js';
import { OutsourcingReceiptsService } from './outsourcing-receipts.service.js';

vi.mock('../iqc/iqc.service.js', () => ({ IqcService: class {} }));
vi.mock('./outsourcing-receipts.query.js', async () => ({
  ...(await vi.importActual<object>('./outsourcing-receipts.query.js')),
  returnedQuantityByReceiptIdSubquery: vi.fn(),
  returnedQuantityByReceiptItemIdSubquery: vi.fn(),
  totalQuantityByReceiptIdSubquery: vi.fn(),
}));
vi.mock('./outsourcing-received-quantity.query.js', async () => ({
  ...(await vi.importActual<object>(
    './outsourcing-received-quantity.query.js',
  )),
  receivedQuantityByOrderItemIdSubquery: vi.fn(),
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
  let findReceipt: Mock;
  let mockDb: {
    query: { outsourcingReceipts: { findFirst: Mock } };
    select: Mock;
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    findReceipt = vi.fn();
    mockDb = {
      query: { outsourcingReceipts: { findFirst: findReceipt } },
      select: vi.fn((): unknown => chainable([])),
    };
    vi.mocked(receivedQuantityByOrderItemIdSubquery).mockReturnValue({
      outsourcingOrderItemId: 'order-item-column',
      receivedQuantity: 'received-column',
    } as never);
    vi.mocked(returnedQuantityByReceiptIdSubquery).mockReturnValue({
      outsourcingReceiptId: 'returned-receipt-column',
      returnedQuantity: 'returned-column',
    } as never);
    vi.mocked(returnedQuantityByReceiptItemIdSubquery).mockReturnValue({
      outsourcingReceiptItemId: 'returned-receipt-item-column',
      returnedQuantity: 'returned-item-column',
    } as never);
    vi.mocked(totalQuantityByReceiptIdSubquery).mockReturnValue({
      outsourcingReceiptId: 'receipt-column',
      totalQuantity: 'total-column',
    } as never);

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutsourcingReceiptsService,
        { provide: getDrizzleToken(), useValue: mockDb },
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
        order: OrderBy.ASC,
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
        order: OrderBy.ASC,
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
              outsourcingOrder: {
                id: 'order-1',
                code: 'GC-1',
                status: OutsourcingOrderStatus.SENT,
                sendDate: new Date('2026-12-01'),
              },
              supplier: { id: 'supplier-1', code: 'NCC01', name: 'NCC A' },
              jobCode: null,
              itemCode: 'PART-1',
              itemName: 'Part 1',
              item: nullItem,
              unit: null,
              operationCode: 'CUT',
              operationName: 'Cắt',
              quantity: 10,
              receivedQuantity: 0,
              weight: null,
              area: null,
            },
          ]),
        )
        .mockReturnValueOnce(chainable([{ total: 1 }]));

      const page = await service.getPendingOrderItems({
        limit: 10,
        order: OrderBy.ASC,
        page: 1,
      });

      expect(page.data[0].item).toBeNull();
      expect(page.data[0].unit).toBeNull();
    });
  });
});
