import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import { AppException } from '../../exceptions/app.exception';
import { chainable } from '../../test-utils/chainable-mock';
import { OutsourcingOrdersService } from './outsourcing-orders.service';
import {
  receivedQuantityByOrderIdSubquery,
  sentQuantityByJobOperationSubquery,
  sentQuantityByOrderIdSubquery,
  sentQuantityByOtherOrdersSubquery,
} from './outsourcing-orders.query';

jest.mock('./outsourcing-orders.query', () => ({
  ...jest.requireActual<object>('./outsourcing-orders.query'),
  sentQuantityByJobOperationSubquery: jest.fn(),
  sentQuantityByOtherOrdersSubquery: jest.fn(),
  sentQuantityByOrderIdSubquery: jest.fn(),
  receivedQuantityByOrderIdSubquery: jest.fn(),
}));

const orderId = 'outsourcing-order-id';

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

describe('OutsourcingOrdersService read', () => {
  let service: OutsourcingOrdersService;
  let mockDb: { select: jest.Mock };

  // Thứ tự `select`: nhóm đọc bình thường chạy song song, danh sách rồi tổng.
  const queueSelects = (...selectResults: unknown[]) => {
    for (const selectResult of selectResults) {
      mockDb.select.mockReturnValueOnce(chainable(selectResult));
    }
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockDb = { select: jest.fn((): unknown => chainable([])) };
    const sentSubquery = {
      productionJobOperationId: 'job-operation-column',
      sentQuantity: 'sent-quantity-column',
    };
    jest
      .mocked(sentQuantityByJobOperationSubquery)
      .mockReturnValue(sentSubquery as never);
    jest
      .mocked(sentQuantityByOtherOrdersSubquery)
      .mockReturnValue(sentSubquery as never);
    // Hai subquery tổng theo phiếu tự gọi `db.select` nên thế bằng cột giả để thứ tự `select` còn nguyên.
    jest.mocked(sentQuantityByOrderIdSubquery).mockReturnValue({
      outsourcingOrderId: 'order-column',
      totalQuantity: 'total-column',
    } as never);
    jest.mocked(receivedQuantityByOrderIdSubquery).mockReturnValue({
      outsourcingOrderId: 'order-column',
      receivedQuantity: 'received-column',
    } as never);

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutsourcingOrdersService,
        { provide: DRIZZLE, useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(OutsourcingOrdersService);
  });

  describe('getOutsourcingOrder', () => {
    it('rejects an unknown order with 404 E165', async () => {
      queueSelects([]);

      expect(await errorOf(service.getOutsourcingOrder(orderId))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E165,
      });
    });

    it('reports whether an OS-IN that is not cancelled still points at the order', async () => {
      queueSelects([{ id: orderId }], [{ one: 1 }]);

      const outsourcingOrder = await service.getOutsourcingOrder(orderId);

      expect(outsourcingOrder.hasActiveReceipts).toBe(true);
    });

    it('reports no active receipt when every OS-IN is cancelled or none exists', async () => {
      queueSelects([{ id: orderId }], []);

      const outsourcingOrder = await service.getOutsourcingOrder(orderId);

      expect(outsourcingOrder.hasActiveReceipts).toBe(false);
    });
  });

  describe('getOrderItems', () => {
    it('rejects an unknown order with 404 E165 before reading the lines', async () => {
      queueSelects([]);

      expect(await errorOf(service.getOrderItems(orderId))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E165,
      });
      expect(sentQuantityByOtherOrdersSubquery).not.toHaveBeenCalled();
    });

    it('excludes the order itself when it reads what other orders already sent', async () => {
      queueSelects([{ id: orderId }], []);

      await service.getOrderItems(orderId);

      expect(sentQuantityByOtherOrdersSubquery).toHaveBeenCalledWith(
        mockDb,
        orderId,
      );
    });
  });

  describe('getOutsourceableOperations', () => {
    it('reports the total of the count query next to the page', async () => {
      queueSelects([], [{ total: 7 }]);

      const page = await service.getOutsourceableOperations({
        limit: 5,
        offset: 0,
        page: 1,
      });

      expect(page.pagination.totalRecords).toBe(7);
    });

    it('counts what every live order sent when no order is being edited', async () => {
      queueSelects([], [{ total: 0 }]);

      await service.getOutsourceableOperations({
        limit: 5,
        offset: 0,
      } as never);

      expect(sentQuantityByJobOperationSubquery).toHaveBeenCalledWith(mockDb);
      expect(sentQuantityByOtherOrdersSubquery).not.toHaveBeenCalled();
    });

    it('leaves out the order being edited so its own quantity is not counted twice', async () => {
      queueSelects([], [{ total: 0 }]);

      await service.getOutsourceableOperations({
        limit: 5,
        offset: 0,
        excludeOutsourcingOrderId: orderId,
      } as never);

      expect(sentQuantityByOtherOrdersSubquery).toHaveBeenCalledWith(
        mockDb,
        orderId,
      );
      expect(sentQuantityByJobOperationSubquery).not.toHaveBeenCalled();
    });
  });

  describe('getOutsourcingOrders', () => {
    it('reports the total of the count query next to the page', async () => {
      queueSelects([], [{ total: 12 }]);

      const page = await service.getOutsourcingOrders({
        limit: 10,
        offset: 0,
        page: 1,
      });

      expect(page.pagination.totalRecords).toBe(12);
    });
  });
});
