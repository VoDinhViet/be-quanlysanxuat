import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import {
  PurchaseRequestStatus,
  purchaseRequestItems,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { PurchaseRequestsService } from './purchase-requests.service.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

const userId = 'user-id';
const purchaseRequestId = 'purchase-request-id';
const purchaseRequestItemId = 'purchase-request-item-id';

describe('PurchaseRequestsService purchasable marking', () => {
  let service: PurchaseRequestsService;
  let updatedValues: Mock;
  let tx: { select: Mock; update: Mock };

  const errorOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      const exception = error as AppException;
      return {
        status: exception.getStatus(),
        errorCode: (exception.getResponse() as { errorCode?: string })
          .errorCode,
      };
    }
    throw new Error('expected the call to throw');
  };
  // Thứ tự select của service: phiếu, dòng (khoá), dòng PO đang mở, dòng RFQ chưa duyệt.
  const queueSelects = (...selectResults: unknown[]) => {
    for (const selectResult of selectResults) {
      tx.select.mockReturnValueOnce(chainable(selectResult));
    }
  };
  const approvedRequest = [{ status: PurchaseRequestStatus.APPROVED }];
  const activeLine = [{ cancelledAt: null }];
  const cancelledLine = [{ cancelledAt: new Date('2026-12-01T00:00:00Z') }];
  const markNotPurchasable = () =>
    service.updatePurchaseRequestItemPurchasable(
      purchaseRequestId,
      purchaseRequestItemId,
      { requiresPurchase: false },
      userId,
    );

  beforeEach(async () => {
    updatedValues = chainableMock(undefined);
    tx = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: updatedValues })),
    };
    const mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseRequestsService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: PdfRendererService, useValue: { render: vi.fn() } },
      ],
    }).compile();
    service = moduleRef.get(PurchaseRequestsService);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('rejects an unknown request with 404 E112', async () => {
    queueSelects([]);

    const error = await errorOf(markNotPurchasable());

    expect(error).toEqual({
      status: HttpStatus.NOT_FOUND,
      errorCode: ErrorCode.E112,
    });
    expect(tx.update).not.toHaveBeenCalled();
  });

  it.each([
    PurchaseRequestStatus.DRAFT,
    PurchaseRequestStatus.PENDING_APPROVAL,
    PurchaseRequestStatus.REJECTED,
  ])(
    'rejects a %s request with 409 E298 before reading the line',
    async (status) => {
      queueSelects([{ status }]);

      const error = await errorOf(markNotPurchasable());

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E298,
      });
      expect(tx.select).toHaveBeenCalledTimes(1);
      expect(tx.update).not.toHaveBeenCalled();
    },
  );

  it('rejects a line of another request with 404 E113', async () => {
    queueSelects(approvedRequest, []);

    const error = await errorOf(markNotPurchasable());

    expect(error).toEqual({
      status: HttpStatus.NOT_FOUND,
      errorCode: ErrorCode.E113,
    });
    expect(tx.update).not.toHaveBeenCalled();
  });

  describe('marking a line as not purchased', () => {
    it('stamps the time and the user when nothing else holds the line', async () => {
      vi.useFakeTimers().setSystemTime(new Date('2026-12-03T05:00:00Z'));
      queueSelects(approvedRequest, activeLine, [], []);

      await markNotPurchasable();

      expect(tx.update).toHaveBeenCalledWith(purchaseRequestItems);
      expect(updatedValues).toHaveBeenCalledWith({
        cancelledAt: new Date('2026-12-03T05:00:00Z'),
        cancelledBy: userId,
      });
    });

    it('rejects a line on an open purchase order with 409 E125', async () => {
      queueSelects(approvedRequest, activeLine, [
        { id: 'purchase-order-line' },
      ]);

      const error = await errorOf(markNotPurchasable());

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E125,
      });
      expect(tx.select).toHaveBeenCalledTimes(3);
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('rejects a line on a draft or pending quotation with 409 E299', async () => {
      queueSelects(approvedRequest, activeLine, [], [{ id: 'allocation' }]);

      const error = await errorOf(markNotPurchasable());

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E299,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('keeps the original user and time of a line already marked', async () => {
      queueSelects(approvedRequest, cancelledLine);

      await markNotPurchasable();

      expect(tx.select).toHaveBeenCalledTimes(2);
      expect(tx.update).not.toHaveBeenCalled();
    });
  });

  describe('marking a line as purchased again', () => {
    const markPurchasable = () =>
      service.updatePurchaseRequestItemPurchasable(
        purchaseRequestId,
        purchaseRequestItemId,
        { requiresPurchase: true },
        userId,
      );

    it('clears the cancellation columns without looking at orders', async () => {
      queueSelects(approvedRequest, cancelledLine);

      await markPurchasable();

      expect(updatedValues).toHaveBeenCalledWith({
        cancelledAt: null,
        cancelledBy: null,
        cancellationReason: null,
      });
      expect(tx.select).toHaveBeenCalledTimes(2);
    });

    it('is still gated by the approved status', async () => {
      queueSelects([{ status: PurchaseRequestStatus.REJECTED }]);

      const error = await errorOf(markPurchasable());

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E298,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });
  });
});
