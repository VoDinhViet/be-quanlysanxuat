import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import {
  PurchaseRequestStatus,
  purchaseRequestItems,
  purchaseRequests,
} from '../../database/schemas';
import { AppException } from '../../exceptions/app.exception';
import { chainable, chainableMock } from '../../test-utils/chainable-mock';
import { PdfRendererService } from '../../templates/pdf-renderer.service';
import { PurchaseRequestsService } from './purchase-requests.service';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên jest không nạp được.
jest.mock('../../templates/pdf-renderer.service', () => ({
  PdfRendererService: class {},
}));

const userId = 'user-id';
const purchaseRequestId = 'purchase-request-id';
const purchaseRequestItemId = 'purchase-request-item-id';

const {
  DRAFT,
  PENDING_APPROVAL: PENDING,
  APPROVED,
  REJECTED,
} = PurchaseRequestStatus;

describe('PurchaseRequestsService status flow and edit gates', () => {
  let service: PurchaseRequestsService;
  let updatedValues: jest.Mock;
  let updatedRequests: unknown[];
  let deleteWhere: jest.Mock;
  let tx: {
    update: jest.Mock;
    delete: jest.Mock;
    select: jest.Mock;
    query: {
      purchaseRequests: { findFirst: jest.Mock };
      purchaseRequestItems: { findFirst: jest.Mock };
    };
  };
  let mockDb: {
    update: jest.Mock;
    delete: jest.Mock;
    transaction: jest.Mock;
    query: { purchaseRequests: { findFirst: jest.Mock } };
  };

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
  const storedStatus = (status: PurchaseRequestStatus | undefined) => {
    const stored = status && { id: purchaseRequestId, status };
    mockDb.query.purchaseRequests.findFirst.mockResolvedValue(stored);
    tx.query.purchaseRequests.findFirst.mockResolvedValue(stored);
  };
  // UPDATE có điều kiện trạng thái trả mảng rỗng khi một request khác đã chen vào trước.
  const losesTheRace = () => {
    updatedRequests = [];
    mockDb.update.mockReturnValue({ set: chainableMock(updatedRequests) });
  };
  const noWrites = () => {
    expect(mockDb.update).not.toHaveBeenCalled();
    expect(mockDb.delete).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.delete).not.toHaveBeenCalled();
  };

  beforeEach(async () => {
    updatedRequests = [{ id: purchaseRequestId }];
    updatedValues = chainableMock(updatedRequests);
    deleteWhere = chainableMock(undefined);
    tx = {
      update: jest.fn(() => ({ set: updatedValues })),
      delete: jest.fn(() => ({ where: deleteWhere })),
      select: jest.fn(),
      query: {
        purchaseRequests: { findFirst: jest.fn() },
        purchaseRequestItems: {
          findFirst: jest.fn().mockResolvedValue({ id: purchaseRequestItemId }),
        },
      },
    };
    mockDb = {
      update: jest.fn(() => ({ set: updatedValues })),
      delete: jest.fn(() => ({ where: deleteWhere })),
      transaction: jest.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
      query: { purchaseRequests: { findFirst: jest.fn() } },
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseRequestsService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: PdfRendererService, useValue: { render: jest.fn() } },
      ],
    }).compile();
    service = moduleRef.get(PurchaseRequestsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  describe('sendPurchaseRequest', () => {
    it.each([DRAFT, REJECTED])(
      'sends a %s request and records the sender',
      async (status) => {
        storedStatus(status);
        jest.useFakeTimers().setSystemTime(new Date('2026-12-01T03:00:00Z'));

        await service.sendPurchaseRequest(purchaseRequestId, userId);

        expect(mockDb.update).toHaveBeenCalledWith(purchaseRequests);
        expect(updatedValues).toHaveBeenCalledWith({
          status: PENDING,
          sentBy: userId,
          sentAt: new Date('2026-12-01T03:00:00Z'),
        });
      },
    );

    it.each([PENDING, APPROVED])(
      'rejects a %s request with 409 E114 and writes nothing',
      async (status) => {
        storedStatus(status);

        const error = await errorOf(
          service.sendPurchaseRequest(purchaseRequestId, userId),
        );

        expect(error).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E114,
        });
        noWrites();
      },
    );

    it('rejects an unknown request with 404 E112', async () => {
      storedStatus(undefined);

      const error = await errorOf(
        service.sendPurchaseRequest(purchaseRequestId, userId),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E112,
      });
      noWrites();
    });

    it('answers 409 E114 to the loser of a concurrent send', async () => {
      storedStatus(DRAFT);
      losesTheRace();

      const error = await errorOf(
        service.sendPurchaseRequest(purchaseRequestId, userId),
      );

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E114,
      });
    });
  });

  describe('approvePurchaseRequest', () => {
    it('approves a pending request and records the approver', async () => {
      storedStatus(PENDING);
      jest.useFakeTimers().setSystemTime(new Date('2026-12-02T03:00:00Z'));

      await service.approvePurchaseRequest(purchaseRequestId, userId);

      expect(updatedValues).toHaveBeenCalledWith({
        status: APPROVED,
        approvedBy: userId,
        approvedAt: new Date('2026-12-02T03:00:00Z'),
      });
    });

    it.each([DRAFT, REJECTED, APPROVED])(
      'rejects a %s request with 409 E116 and writes nothing',
      async (status) => {
        storedStatus(status);

        const error = await errorOf(
          service.approvePurchaseRequest(purchaseRequestId, userId),
        );

        expect(error).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E116,
        });
        noWrites();
      },
    );

    it('rejects an unknown request with 404 E112', async () => {
      storedStatus(undefined);

      const error = await errorOf(
        service.approvePurchaseRequest(purchaseRequestId, userId),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E112,
      });
    });

    it('answers 409 E116 to the loser of a concurrent decision', async () => {
      storedStatus(PENDING);
      losesTheRace();

      const error = await errorOf(
        service.approvePurchaseRequest(purchaseRequestId, userId),
      );

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E116,
      });
    });
  });

  describe('rejectPurchaseRequest', () => {
    it('rejects a pending request with the reason and the rejecter', async () => {
      storedStatus(PENDING);
      jest.useFakeTimers().setSystemTime(new Date('2026-12-02T04:00:00Z'));

      await service.rejectPurchaseRequest(
        purchaseRequestId,
        { reason: 'Thiếu quy cách' },
        userId,
      );

      expect(updatedValues).toHaveBeenCalledWith({
        status: REJECTED,
        rejectedBy: userId,
        rejectedAt: new Date('2026-12-02T04:00:00Z'),
        rejectionReason: 'Thiếu quy cách',
      });
    });

    it.each([DRAFT, REJECTED, APPROVED])(
      'rejects a %s request with 409 E116 and writes nothing',
      async (status) => {
        storedStatus(status);

        const error = await errorOf(
          service.rejectPurchaseRequest(
            purchaseRequestId,
            { reason: 'Lý do' },
            userId,
          ),
        );

        expect(error).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E116,
        });
        noWrites();
      },
    );

    it('rejects an unknown request with 404 E112', async () => {
      storedStatus(undefined);

      const error = await errorOf(
        service.rejectPurchaseRequest(
          purchaseRequestId,
          { reason: 'Lý do' },
          userId,
        ),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E112,
      });
    });

    it('answers 409 E116 to the loser of a concurrent decision', async () => {
      storedStatus(PENDING);
      losesTheRace();

      const error = await errorOf(
        service.rejectPurchaseRequest(
          purchaseRequestId,
          { reason: 'Lý do' },
          userId,
        ),
      );

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E116,
      });
    });
  });

  describe('deletePurchaseRequest', () => {
    it.each([DRAFT, REJECTED])('deletes a %s request', async (status) => {
      storedStatus(status);

      await service.deletePurchaseRequest(purchaseRequestId);

      expect(mockDb.delete).toHaveBeenCalledWith(purchaseRequests);
      expect(mockDb.transaction).not.toHaveBeenCalled();
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it.each([PENDING, APPROVED])(
      'rejects a %s request with 409 E114 and deletes nothing',
      async (status) => {
        storedStatus(status);

        const error = await errorOf(
          service.deletePurchaseRequest(purchaseRequestId),
        );

        expect(error).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E114,
        });
        noWrites();
      },
    );

    it('rejects an unknown request with 404 E112', async () => {
      storedStatus(undefined);

      const error = await errorOf(
        service.deletePurchaseRequest(purchaseRequestId),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E112,
      });
      noWrites();
    });
  });

  describe('updatePurchaseRequestNote', () => {
    it.each([DRAFT, PENDING, APPROVED, REJECTED])(
      'updates the note of a %s request',
      async (status) => {
        storedStatus(status);

        await service.updatePurchaseRequestNote(purchaseRequestId, {
          note: 'Ghi chú mới',
        });

        expect(mockDb.update).toHaveBeenCalledWith(purchaseRequests);
        expect(updatedValues).toHaveBeenCalledWith({ note: 'Ghi chú mới' });
      },
    );

    it('clears the note with null', async () => {
      storedStatus(DRAFT);

      await service.updatePurchaseRequestNote(purchaseRequestId, {
        note: null,
      });

      expect(updatedValues).toHaveBeenCalledWith({ note: null });
    });

    it('rejects an unknown request with 404 E112', async () => {
      storedStatus(undefined);

      const error = await errorOf(
        service.updatePurchaseRequestNote(purchaseRequestId, { note: 'x' }),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E112,
      });
      noWrites();
    });
  });

  describe('updatePurchaseRequestNeededDate', () => {
    const neededDate = new Date('2026-12-30T00:00:00Z');

    it('changes the date of a draft without touching the status', async () => {
      storedStatus(DRAFT);

      await service.updatePurchaseRequestNeededDate(purchaseRequestId, {
        neededDate,
      });

      expect(tx.update).toHaveBeenCalledTimes(1);
      expect(updatedValues).toHaveBeenCalledWith({ neededDate });
    });

    it('moves a rejected request back to draft first, then changes the date', async () => {
      storedStatus(REJECTED);

      await service.updatePurchaseRequestNeededDate(purchaseRequestId, {
        neededDate,
      });

      const writtenValues = updatedValues.mock.calls.map(
        (call: unknown[]) => call[0],
      );
      expect(writtenValues).toEqual([{ status: DRAFT }, { neededDate }]);
    });

    it.each([PENDING, APPROVED])(
      'rejects a %s request with 409 E114 and writes nothing',
      async (status) => {
        storedStatus(status);

        const error = await errorOf(
          service.updatePurchaseRequestNeededDate(purchaseRequestId, {
            neededDate,
          }),
        );

        expect(error).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E114,
        });
        noWrites();
      },
    );

    it('rejects an unknown request with 404 E112', async () => {
      storedStatus(undefined);

      const error = await errorOf(
        service.updatePurchaseRequestNeededDate(purchaseRequestId, {
          neededDate,
        }),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E112,
      });
    });
  });

  describe('updatePurchaseRequestItem', () => {
    it('updates the quantity and note of a line of a draft', async () => {
      storedStatus(DRAFT);

      await service.updatePurchaseRequestItem(
        purchaseRequestId,
        purchaseRequestItemId,
        { quantity: 7, note: 'Đổi SL' },
      );

      expect(tx.update).toHaveBeenCalledWith(purchaseRequestItems);
      expect(updatedValues).toHaveBeenCalledWith({
        quantity: 7,
        note: 'Đổi SL',
      });
    });

    it('moves a rejected request back to draft and then updates the line', async () => {
      storedStatus(REJECTED);

      await service.updatePurchaseRequestItem(
        purchaseRequestId,
        purchaseRequestItemId,
        { quantity: 3 },
      );

      const writtenValues = updatedValues.mock.calls.map(
        (call: unknown[]) => call[0],
      );
      expect(writtenValues).toEqual([{ status: DRAFT }, { quantity: 3 }]);
    });

    it('writes nothing for an empty body on a draft', async () => {
      storedStatus(DRAFT);

      await service.updatePurchaseRequestItem(
        purchaseRequestId,
        purchaseRequestItemId,
        {},
      );

      expect(tx.update).not.toHaveBeenCalled();
    });

    it.each([PENDING, APPROVED])(
      'rejects a %s request with 409 E114 before looking at the line',
      async (status) => {
        storedStatus(status);

        const error = await errorOf(
          service.updatePurchaseRequestItem(
            purchaseRequestId,
            purchaseRequestItemId,
            { quantity: 1 },
          ),
        );

        expect(error).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E114,
        });
        expect(tx.query.purchaseRequestItems.findFirst).not.toHaveBeenCalled();
        noWrites();
      },
    );

    it('rejects an unknown request with 404 E112', async () => {
      storedStatus(undefined);

      const error = await errorOf(
        service.updatePurchaseRequestItem(
          purchaseRequestId,
          purchaseRequestItemId,
          { quantity: 1 },
        ),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E112,
      });
    });

    it('rejects a line of another request with 404 E113', async () => {
      storedStatus(DRAFT);
      tx.query.purchaseRequestItems.findFirst.mockResolvedValue(undefined);

      const error = await errorOf(
        service.updatePurchaseRequestItem(
          purchaseRequestId,
          purchaseRequestItemId,
          { quantity: 1 },
        ),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E113,
      });
      noWrites();
    });
  });

  describe('deletePurchaseRequestItem', () => {
    const lineCount = (total: number) =>
      tx.select.mockReturnValue(chainable([{ total }]));

    it('deletes a line when others remain', async () => {
      storedStatus(DRAFT);
      lineCount(2);

      await service.deletePurchaseRequestItem(
        purchaseRequestId,
        purchaseRequestItemId,
      );

      expect(tx.delete).toHaveBeenCalledWith(purchaseRequestItems);
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('moves a rejected request back to draft when deleting a line', async () => {
      storedStatus(REJECTED);
      lineCount(3);

      await service.deletePurchaseRequestItem(
        purchaseRequestId,
        purchaseRequestItemId,
      );

      expect(updatedValues).toHaveBeenCalledWith({ status: DRAFT });
      expect(tx.delete).toHaveBeenCalledWith(purchaseRequestItems);
    });

    it('refuses to delete the last line with 409 E115', async () => {
      storedStatus(DRAFT);
      lineCount(1);

      const error = await errorOf(
        service.deletePurchaseRequestItem(
          purchaseRequestId,
          purchaseRequestItemId,
        ),
      );

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E115,
      });
      noWrites();
    });

    it.each([PENDING, APPROVED])(
      'rejects a %s request with 409 E114 and deletes nothing',
      async (status) => {
        storedStatus(status);

        const error = await errorOf(
          service.deletePurchaseRequestItem(
            purchaseRequestId,
            purchaseRequestItemId,
          ),
        );

        expect(error).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E114,
        });
        noWrites();
      },
    );

    it('rejects an unknown line with 404 E113', async () => {
      storedStatus(DRAFT);
      tx.query.purchaseRequestItems.findFirst.mockResolvedValue(undefined);

      const error = await errorOf(
        service.deletePurchaseRequestItem(
          purchaseRequestId,
          purchaseRequestItemId,
        ),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E113,
      });
      expect(tx.select).not.toHaveBeenCalled();
    });

    it('rejects an unknown request with 404 E112', async () => {
      storedStatus(undefined);

      const error = await errorOf(
        service.deletePurchaseRequestItem(
          purchaseRequestId,
          purchaseRequestItemId,
        ),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E112,
      });
    });
  });
});
