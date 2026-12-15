import { vi, type Mock } from 'vitest';

import {
  OutsourcingOrderStatus,
  outsourcingOrders,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import {
  hasActiveReceiptsForOrder,
  RECEIVING_STATUSES,
  recomputeOutsourcingOrderStatus,
} from './outsourcing-orders.query.js';

const orderId = 'outsourcing-order-id';

describe('RECEIVING_STATUSES', () => {
  it('lists the states from which goods can come back, not the approval flow nor CANCELLED', () => {
    expect([...RECEIVING_STATUSES]).toEqual([
      OutsourcingOrderStatus.SENT,
      OutsourcingOrderStatus.PARTIAL,
      OutsourcingOrderStatus.WAITING_QC,
      OutsourcingOrderStatus.COMPLETED,
    ]);
  });
});

describe('recomputeOutsourcingOrderStatus', () => {
  let tx: { select: Mock; update: Mock };
  let setValues: Mock;

  // Thứ tự đọc của hàm: phiếu, rồi SL gửi, SL nhận, SL trả (song song), cuối cùng IQC còn treo.
  const queueReads = (
    status: OutsourcingOrderStatus | null,
    quantities?: {
      sent: number;
      received: number;
      returned?: number;
      hasPendingIqc?: boolean;
    },
  ) => {
    tx.select.mockReturnValueOnce(
      chainable(status === null ? [] : [{ status }]),
    );
    if (!quantities) {
      return;
    }
    tx.select
      .mockReturnValueOnce(chainable([{ sentQuantity: quantities.sent }]))
      .mockReturnValueOnce(
        chainable([{ receivedQuantity: quantities.received }]),
      )
      .mockReturnValueOnce(
        chainable([{ returnedQuantity: quantities.returned ?? 0 }]),
      )
      .mockReturnValueOnce(
        chainable(quantities.hasPendingIqc ? [{ one: 1 }] : []),
      );
  };
  const recompute = () => recomputeOutsourcingOrderStatus(tx as never, orderId);
  const writtenStatus = () =>
    (setValues.mock.calls[0] as { status: OutsourcingOrderStatus }[])[0].status;

  beforeEach(() => {
    setValues = vi.fn((): unknown => chainable(undefined));
    tx = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
    };
  });

  it('does nothing for an order that does not exist', async () => {
    queueReads(null);

    await recompute();

    expect(tx.select).toHaveBeenCalledTimes(1);
    expect(tx.update).not.toHaveBeenCalled();
  });

  it.each([
    OutsourcingOrderStatus.DRAFT,
    OutsourcingOrderStatus.PENDING_APPROVAL,
    OutsourcingOrderStatus.APPROVED,
    OutsourcingOrderStatus.REJECTED,
    OutsourcingOrderStatus.CANCELLED,
  ])('leaves an order in %s alone and reads no quantity', async (status) => {
    queueReads(status);

    await recompute();

    expect(tx.select).toHaveBeenCalledTimes(1);
    expect(tx.update).not.toHaveBeenCalled();
  });

  describe.each([
    OutsourcingOrderStatus.SENT,
    OutsourcingOrderStatus.PARTIAL,
    OutsourcingOrderStatus.WAITING_QC,
    OutsourcingOrderStatus.COMPLETED,
  ])('for an order now in %s', (current) => {
    it('goes back to SENT when nothing has been received', async () => {
      queueReads(current, { sent: 10, received: 0 });

      await recompute();

      expect(tx.update).toHaveBeenCalledWith(outsourcingOrders);
      expect(writtenStatus()).toBe(OutsourcingOrderStatus.SENT);
    });

    it('is PARTIAL when less than the sent quantity has been received', async () => {
      queueReads(current, { sent: 10, received: 4 });

      await recompute();

      expect(writtenStatus()).toBe(OutsourcingOrderStatus.PARTIAL);
    });

    it('is COMPLETED when everything is received and no IQC is pending', async () => {
      queueReads(current, { sent: 10, received: 10 });

      await recompute();

      expect(writtenStatus()).toBe(OutsourcingOrderStatus.COMPLETED);
    });

    it('is WAITING_QC when everything is received but an IQC is still open', async () => {
      queueReads(current, { sent: 10, received: 10, hasPendingIqc: true });

      await recompute();

      expect(writtenStatus()).toBe(OutsourcingOrderStatus.WAITING_QC);
    });
  });

  describe('quantities', () => {
    it('subtracts the quantity returned to the supplier, so a full return reopens the order as PARTIAL', async () => {
      queueReads(OutsourcingOrderStatus.COMPLETED, {
        sent: 10,
        received: 10,
        returned: 3,
      });

      await recompute();

      expect(writtenStatus()).toBe(OutsourcingOrderStatus.PARTIAL);
    });

    it('goes back to SENT when everything received was returned', async () => {
      queueReads(OutsourcingOrderStatus.COMPLETED, {
        sent: 10,
        received: 10,
        returned: 10,
      });

      await recompute();

      expect(writtenStatus()).toBe(OutsourcingOrderStatus.SENT);
    });

    it('floors the received quantity at zero when more was returned than received', async () => {
      queueReads(OutsourcingOrderStatus.PARTIAL, {
        sent: 10,
        received: 2,
        returned: 5,
      });

      await recompute();

      expect(writtenStatus()).toBe(OutsourcingOrderStatus.SENT);
    });

    it('counts a receipt above the sent quantity as complete', async () => {
      queueReads(OutsourcingOrderStatus.PARTIAL, { sent: 10, received: 12 });

      await recompute();

      expect(writtenStatus()).toBe(OutsourcingOrderStatus.COMPLETED);
    });

    it('does not look for a pending IQC while quantity is still missing', async () => {
      queueReads(OutsourcingOrderStatus.SENT, {
        sent: 10,
        received: 6,
        hasPendingIqc: true,
      });

      await recompute();

      // Phiếu, 3 tổng SL, không có truy vấn IQC thứ năm.
      expect(tx.select).toHaveBeenCalledTimes(4);
      expect(writtenStatus()).toBe(OutsourcingOrderStatus.PARTIAL);
    });

    it('looks for a pending IQC once the quantity is complete', async () => {
      queueReads(OutsourcingOrderStatus.PARTIAL, { sent: 10, received: 10 });

      await recompute();

      expect(tx.select).toHaveBeenCalledTimes(5);
    });
  });
});

describe('hasActiveReceiptsForOrder', () => {
  it.each([
    ['an uncancelled OS-IN points at a line of the order', [{ one: 1 }], true],
    ['no uncancelled OS-IN points at the order', [], false],
  ] as const)('is %s', async (_label, foundRows, expected) => {
    const db = { select: vi.fn((): unknown => chainable(foundRows)) };

    expect(await hasActiveReceiptsForOrder(db as never, orderId)).toBe(
      expected,
    );
  });
});
