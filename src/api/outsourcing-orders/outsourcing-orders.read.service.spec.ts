import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { OrderBy } from '../../constants/app.constant.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  OutsourcingOrderOrigin,
  OutsourcingOrderStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { receivedQuantityByOrderIdSubquery } from '../outsourcing-receipts/outsourcing-received-quantity.query.js';
import { OutsourcingOrdersService } from './outsourcing-orders.service.js';
import {
  sentQuantityByJobOperationSubquery,
  sentQuantityByOrderIdSubquery,
  sentQuantityByOtherOrdersSubquery,
} from './outsourcing-orders.query.js';

vi.mock('./outsourcing-orders.query.js', async () => ({
  ...(await vi.importActual<object>('./outsourcing-orders.query.js')),
  sentQuantityByJobOperationSubquery: vi.fn(),
  sentQuantityByOtherOrdersSubquery: vi.fn(),
  sentQuantityByOrderIdSubquery: vi.fn(),
}));
vi.mock(
  '../outsourcing-receipts/outsourcing-received-quantity.query.js',
  async () => ({
    ...(await vi.importActual<object>(
      '../outsourcing-receipts/outsourcing-received-quantity.query.js',
    )),
    receivedQuantityByOrderIdSubquery: vi.fn(),
  }),
);

const orderId = 'outsourcing-order-id';

const storedOutsourcingOrder = () => ({
  id: orderId,
  code: 'GC-1',
  supplier: { id: 'supplier-id', code: 'NCC01', name: 'Nhà cung cấp A' },
  sendDate: new Date('2026-12-01'),
  expectedReturnDate: null,
  origin: OutsourcingOrderOrigin.MANUAL,
  status: OutsourcingOrderStatus.DRAFT,
  totalQuantity: 0,
  receivedQuantity: 0,
  remainingQuantity: 0,
  note: null,
  creatorBy: null,
  createdAt: new Date('2026-12-01'),
  updatedAt: new Date('2026-12-01'),
  posterBy: null,
  postedAt: null,
  submittedAt: null,
  approverBy: null,
  approvedAt: null,
  rejecterBy: null,
  rejectedAt: null,
  rejectionReason: null,
});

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
  let mockDb: { select: Mock };

  const queueSelects = (...selectResults: unknown[]) => {
    for (const selectResult of selectResults) {
      mockDb.select.mockReturnValueOnce(chainable(selectResult));
    }
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    mockDb = { select: vi.fn((): unknown => chainable([])) };
    const sentSubquery = {
      productionJobOperationId: 'job-operation-column',
      sentQuantity: 'sent-quantity-column',
    };
    vi.mocked(sentQuantityByJobOperationSubquery).mockReturnValue(
      sentSubquery as never,
    );
    vi.mocked(sentQuantityByOtherOrdersSubquery).mockReturnValue(
      sentSubquery as never,
    );
    vi.mocked(sentQuantityByOrderIdSubquery).mockReturnValue({
      outsourcingOrderId: 'order-column',
      totalQuantity: 'total-column',
    } as never);
    vi.mocked(receivedQuantityByOrderIdSubquery).mockReturnValue({
      outsourcingOrderId: 'order-column',
      receivedQuantity: 'received-column',
    } as never);

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutsourcingOrdersService,
        { provide: getDrizzleToken(), useValue: mockDb },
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
      queueSelects([storedOutsourcingOrder()], [{ one: 1 }]);

      const outsourcingOrder = await service.getOutsourcingOrder(orderId);

      expect(outsourcingOrder.hasActiveReceipts).toBe(true);
    });

    it('reports no active receipt when every OS-IN is cancelled or none exists', async () => {
      queueSelects([storedOutsourcingOrder()], []);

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
        order: OrderBy.ASC,
        page: 1,
      });

      expect(page.pagination.totalRecords).toBe(7);
    });

    it('counts what every live order sent when no order is being edited', async () => {
      queueSelects([], [{ total: 0 }]);

      await service.getOutsourceableOperations({
        limit: 5,
      } as never);

      expect(sentQuantityByJobOperationSubquery).toHaveBeenCalledWith(mockDb);
      expect(sentQuantityByOtherOrdersSubquery).not.toHaveBeenCalled();
    });

    it('leaves out the order being edited so its own quantity is not counted twice', async () => {
      queueSelects([], [{ total: 0 }]);

      await service.getOutsourceableOperations({
        limit: 5,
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
        order: OrderBy.ASC,
        page: 1,
      });

      expect(page.pagination.totalRecords).toBe(12);
    });
  });
});
