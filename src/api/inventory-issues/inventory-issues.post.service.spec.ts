import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  InventoryDocumentStatus,
  inventoryIssueFiles,
  InventoryIssueType,
  inventoryIssues,
  InventoryReferenceType,
  inventoryRequisitions,
  InventoryRequisitionStatus,
  InventoryTransactionType,
  outboundOrders,
  OutboundOrderStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { FilesService } from '../files/files.service.js';
import { hasPendingIqcForItems } from '../iqc/iqc.query.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import { closeOrdersIfFullyDelivered } from '../outbound-orders/outbound-orders.query.js';
import { InventoryIssuesService } from './inventory-issues.service.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));
vi.mock('../iqc/iqc.query.js', async () => ({
  ...(await vi.importActual<object>('../iqc/iqc.query.js')),
  hasPendingIqcForItems: vi.fn(),
}));
vi.mock('../outbound-orders/outbound-orders.query.js', async () => ({
  ...(await vi.importActual<object>(
    '../outbound-orders/outbound-orders.query.js',
  )),
  closeOrdersIfFullyDelivered: vi.fn(),
}));

const issueId = 'issue-id';
const userId = 'poster-user-id';
const outboundOrderId = 'outbound-order-id';
const issueDate = new Date('2026-12-01T03:00:00Z');

const storedIssue = (overrides: Record<string, unknown> = {}) => ({
  id: issueId,
  status: InventoryDocumentStatus.DRAFT,
  issueType: InventoryIssueType.SALES,
  issueDate,
  outboundOrderId: null,
  ...overrides,
});

const issueLines = [
  { itemId: 'material-1', quantity: 4, orderItemId: null },
  { itemId: 'finished-good-1', quantity: 2.5, orderItemId: 'order-item-1' },
  { itemId: 'finished-good-2', quantity: 1, orderItemId: 'order-item-2' },
];

describe('InventoryIssuesService post and cancel', () => {
  let service: InventoryIssuesService;
  let postDocument: Mock;
  let linkFiles: Mock;
  let findIssueLines: Mock;
  let lockModes: unknown[];
  let selectResults: unknown[][];
  let tx: {
    select: Mock;
    update: Mock;
    insert: Mock;
    query: { inventoryIssueItems: { findMany: Mock } };
  };
  let setValues: Mock;
  let insertValues: Mock;
  let mockDb: { transaction: Mock };

  // Một `tx.select`: `.where()` đọc thẳng được, `.for('update')` ghi lại chế độ khoá.
  const selectOf = (selected: unknown[]) => ({
    from: () => ({
      where: () =>
        Object.assign(Promise.resolve(selected), {
          for: (mode: unknown) => {
            lockModes.push(mode);
            return Promise.resolve(selected);
          },
        }),
    }),
  });
  // Ba lần `tx.select` theo thứ tự service gọi: liên kết DO của phiếu, DO (nếu có), rồi phiếu.
  const queueSelects = (
    issue: Record<string, unknown> | undefined,
    outboundOrder?: { status: OutboundOrderStatus },
  ) => {
    selectResults = [
      [{ outboundOrderId: outboundOrder ? outboundOrderId : null }],
      ...(outboundOrder
        ? [[{ id: outboundOrderId, status: outboundOrder.status }]]
        : []),
      issue ? [issue] : [],
    ];
    for (const selected of selectResults) {
      tx.select.mockReturnValueOnce(selectOf(selected));
    }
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
  const updatedValues = (table: unknown) =>
    (tx.update.mock.calls as unknown[][]).flatMap((call, position) =>
      call[0] === table
        ? [(setValues.mock.calls[position] as unknown[])[0]]
        : [],
    );
  const expectNothingWritten = () => {
    expect(postDocument).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.insert).not.toHaveBeenCalled();
    expect(closeOrdersIfFullyDelivered).not.toHaveBeenCalled();
  };

  beforeEach(async () => {
    lockModes = [];
    postDocument = vi.fn().mockResolvedValue(undefined);
    linkFiles = vi.fn().mockResolvedValue(undefined);
    findIssueLines = vi.fn().mockResolvedValue(issueLines);
    setValues = vi.fn(() => ({ where: () => Promise.resolve(undefined) }));
    insertValues = vi.fn().mockResolvedValue(undefined);
    tx = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
      insert: vi.fn(() => ({ values: insertValues })),
      query: { inventoryIssueItems: { findMany: findIssueLines } },
    };
    mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    (hasPendingIqcForItems as Mock).mockReset();
    (hasPendingIqcForItems as Mock).mockResolvedValue(false);
    (closeOrdersIfFullyDelivered as Mock).mockReset();

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryIssuesService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: InventoryPostingService, useValue: { postDocument } },
        { provide: FilesService, useValue: { linkFiles } },
        { provide: PdfRendererService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(InventoryIssuesService);
  });

  describe('postInventoryIssue', () => {
    it('rejects an unknown issue with E096', async () => {
      queueSelects(undefined);

      const failure = await errorOf(
        service.postInventoryIssue(issueId, {}, userId),
      );

      expect(failure).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E096,
      });
      expectNothingWritten();
    });

    it.each([
      InventoryDocumentStatus.POSTED,
      InventoryDocumentStatus.CANCELLED,
    ] as const)(
      'rejects a %s issue with E098 and posts nothing',
      async (status) => {
        queueSelects(storedIssue({ status }));

        const failure = await errorOf(
          service.postInventoryIssue(issueId, {}, userId),
        );

        expect(failure).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E098,
        });
        expectNothingWritten();
      },
    );

    it('locks the issue row before reading its status', async () => {
      queueSelects(storedIssue());

      await service.postInventoryIssue(issueId, {}, userId);

      expect(lockModes).toEqual(['update']);
    });

    describe('PRODUCTION issues', () => {
      it('rejects with E203 while an item still has a pending IQC', async () => {
        queueSelects(storedIssue({ issueType: InventoryIssueType.PRODUCTION }));
        (hasPendingIqcForItems as Mock).mockResolvedValue(true);

        const failure = await errorOf(
          service.postInventoryIssue(issueId, {}, userId),
        );

        expect(failure).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E203,
        });
        expect(hasPendingIqcForItems).toHaveBeenCalledWith(tx, {
          itemIds: ['material-1', 'finished-good-1', 'finished-good-2'],
        });
        expectNothingWritten();
      });

      it('posts as PRODUCTION_OUT once the IQC is cleared', async () => {
        queueSelects(storedIssue({ issueType: InventoryIssueType.PRODUCTION }));

        await service.postInventoryIssue(issueId, {}, userId);

        const [, document] = postDocument.mock.calls[0] as [
          unknown,
          { lines: { type: InventoryTransactionType }[] },
        ];
        expect(document.lines.map((line) => line.type)).toEqual([
          InventoryTransactionType.PRODUCTION_OUT,
          InventoryTransactionType.PRODUCTION_OUT,
          InventoryTransactionType.PRODUCTION_OUT,
        ]);
      });
    });

    it.each([InventoryIssueType.SALES, InventoryIssueType.RETURN] as const)(
      'does not check the IQC and posts as ISSUE for a %s issue',
      async (issueType) => {
        queueSelects(storedIssue({ issueType }));

        await service.postInventoryIssue(issueId, {}, userId);

        expect(hasPendingIqcForItems).not.toHaveBeenCalled();
        const [, document] = postDocument.mock.calls[0] as [
          unknown,
          { lines: { type: InventoryTransactionType }[] },
        ];
        expect(
          document.lines.every(
            (line) => line.type === InventoryTransactionType.ISSUE,
          ),
        ).toBe(true);
      },
    );

    it('posts every line as a negative quantity, dated by the issue date', async () => {
      queueSelects(storedIssue());

      await service.postInventoryIssue(issueId, {}, userId);

      expect(postDocument).toHaveBeenCalledTimes(1);
      expect(postDocument).toHaveBeenCalledWith(tx, {
        referenceType: InventoryReferenceType.INVENTORY_ISSUE,
        referenceId: issueId,
        transactionDate: issueDate,
        createdBy: userId,
        lines: [
          {
            itemId: 'material-1',
            signedQuantity: -4,
            type: InventoryTransactionType.ISSUE,
            orderItemId: null,
          },
          {
            itemId: 'finished-good-1',
            signedQuantity: -2.5,
            type: InventoryTransactionType.ISSUE,
            orderItemId: 'order-item-1',
          },
          {
            itemId: 'finished-good-2',
            signedQuantity: -1,
            type: InventoryTransactionType.ISSUE,
            orderItemId: 'order-item-2',
          },
        ],
      });
    });

    it('lets the ledger reject insufficient stock and writes nothing after it', async () => {
      queueSelects(storedIssue());
      postDocument.mockRejectedValue(
        new AppException(ErrorCode.E106, HttpStatus.CONFLICT),
      );

      const failure = await errorOf(
        service.postInventoryIssue(issueId, { fileIds: ['file-1'] }, userId),
      );

      expect(failure).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E106,
      });
      expect(tx.update).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
      expect(closeOrdersIfFullyDelivered).not.toHaveBeenCalled();
    });

    it('marks the issue POSTED with the poster, time and note after the ledger write', async () => {
      queueSelects(storedIssue());

      await service.postInventoryIssue(issueId, { note: 'Đã giao đủ' }, userId);

      expect(updatedValues(inventoryIssues)).toEqual([
        {
          status: InventoryDocumentStatus.POSTED,
          issueDate,
          postedBy: userId,
          postedAt: expect.any(Date) as Date,
          postNote: 'Đã giao đủ',
        },
      ]);
      expect(postDocument.mock.invocationCallOrder[0]).toBeLessThan(
        tx.update.mock.invocationCallOrder[0],
      );
    });

    it('stores a null post note when none is sent', async () => {
      queueSelects(storedIssue());

      await service.postInventoryIssue(issueId, {}, userId);

      expect(updatedValues(inventoryIssues)).toEqual([
        expect.objectContaining({ postNote: null }),
      ]);
    });

    it('marks the requisition that generated the issue as ISSUED by the poster', async () => {
      queueSelects(storedIssue());

      await service.postInventoryIssue(issueId, {}, userId);

      expect(updatedValues(inventoryRequisitions)).toEqual([
        {
          status: InventoryRequisitionStatus.ISSUED,
          issuedBy: userId,
          issuedAt: expect.any(Date) as Date,
        },
      ]);
    });

    describe('evidence files', () => {
      it('links the files before the transaction and attaches each once', async () => {
        queueSelects(storedIssue());

        await service.postInventoryIssue(
          issueId,
          { fileIds: ['file-1', 'file-2', 'file-1'] },
          userId,
        );

        expect(linkFiles).toHaveBeenCalledWith(['file-1', 'file-2', 'file-1']);
        expect(linkFiles.mock.invocationCallOrder[0]).toBeLessThan(
          mockDb.transaction.mock.invocationCallOrder[0],
        );
        expect(tx.insert).toHaveBeenCalledWith(inventoryIssueFiles);
        expect(insertValues).toHaveBeenCalledWith([
          { issueId, fileId: 'file-1' },
          { issueId, fileId: 'file-2' },
        ]);
      });

      it('does not open the transaction when a file is invalid', async () => {
        linkFiles.mockRejectedValue(
          new AppException(ErrorCode.E033, HttpStatus.NOT_FOUND),
        );

        await errorOf(
          service.postInventoryIssue(
            issueId,
            { fileIds: ['bad-file'] },
            userId,
          ),
        );

        expect(mockDb.transaction).not.toHaveBeenCalled();
        expectNothingWritten();
      });

      it.each([[undefined], [[] as string[]]])(
        'neither links nor attaches anything for fileIds %j',
        async (fileIds) => {
          queueSelects(storedIssue());

          await service.postInventoryIssue(issueId, { fileIds }, userId);

          expect(linkFiles).not.toHaveBeenCalled();
          expect(tx.insert).not.toHaveBeenCalled();
        },
      );
    });

    describe('issues generated from a delivery order', () => {
      const deliveryIssue = () =>
        storedIssue({ outboundOrderId, issueDate: new Date('2026-11-01') });

      afterEach(() => {
        vi.useRealTimers();
      });

      it('locks the delivery order before the issue', async () => {
        queueSelects(deliveryIssue(), {
          status: OutboundOrderStatus.PENDING_DELIVERY,
        });

        await service.postInventoryIssue(issueId, {}, userId);

        expect(lockModes).toEqual(['update', 'update']);
      });

      it.each([
        OutboundOrderStatus.DRAFT,
        OutboundOrderStatus.DELIVERED,
        OutboundOrderStatus.CANCELLED,
      ] as const)(
        'rejects a delivery order in %s with E237',
        async (status) => {
          queueSelects(deliveryIssue(), { status });

          const failure = await errorOf(
            service.postInventoryIssue(issueId, {}, userId),
          );

          expect(failure).toEqual({
            status: HttpStatus.CONFLICT,
            errorCode: ErrorCode.E237,
          });
          expectNothingWritten();
        },
      );

      it('reports E098 before E237 when the issue is no longer a draft', async () => {
        queueSelects(
          { ...deliveryIssue(), status: InventoryDocumentStatus.POSTED },
          { status: OutboundOrderStatus.DELIVERED },
        );

        const failure = await errorOf(
          service.postInventoryIssue(issueId, {}, userId),
        );

        expect(failure.errorCode).toBe(ErrorCode.E098);
      });

      it('dates the ledger entry and the issue by the real posting day, not the approval day', async () => {
        vi.useFakeTimers({ now: new Date('2026-12-05T08:00:00Z') });
        queueSelects(deliveryIssue(), {
          status: OutboundOrderStatus.PENDING_DELIVERY,
        });

        await service.postInventoryIssue(issueId, {}, userId);

        const postingDay = new Date('2026-12-05T08:00:00Z');
        expect(postDocument).toHaveBeenCalledWith(
          tx,
          expect.objectContaining({ transactionDate: postingDay }),
        );
        expect(updatedValues(inventoryIssues)).toEqual([
          expect.objectContaining({ issueDate: postingDay }),
        ]);
      });

      it('delivers the delivery order and closes the fully delivered sales orders', async () => {
        queueSelects(deliveryIssue(), {
          status: OutboundOrderStatus.PENDING_DELIVERY,
        });

        await service.postInventoryIssue(issueId, {}, userId);

        expect(updatedValues(outboundOrders)).toEqual([
          { status: OutboundOrderStatus.DELIVERED },
        ]);
        // Chỉ dòng có `orderItemId` mới tính vào việc đóng đơn hàng.
        expect(closeOrdersIfFullyDelivered).toHaveBeenCalledWith(tx, [
          'order-item-1',
          'order-item-2',
        ]);
        expect(postDocument.mock.invocationCallOrder[0]).toBeLessThan(
          (closeOrdersIfFullyDelivered as Mock).mock.invocationCallOrder[0],
        );
      });
    });

    it('keeps the issue date and leaves delivery orders alone for a hand-made issue', async () => {
      queueSelects(storedIssue());

      await service.postInventoryIssue(issueId, {}, userId);

      expect(updatedValues(outboundOrders)).toEqual([]);
      expect(closeOrdersIfFullyDelivered).not.toHaveBeenCalled();
    });
  });

  describe('cancelInventoryIssue', () => {
    it('rejects an unknown issue with E096', async () => {
      queueSelects(undefined);

      const failure = await errorOf(
        service.cancelInventoryIssue(issueId, true),
      );

      expect(failure).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E096,
      });
      expectNothingWritten();
    });

    it.each([
      InventoryDocumentStatus.POSTED,
      InventoryDocumentStatus.CANCELLED,
    ] as const)('rejects a %s issue with E098', async (status) => {
      queueSelects(storedIssue({ status }));

      const failure = await errorOf(
        service.cancelInventoryIssue(issueId, true),
      );

      expect(failure).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E098,
      });
      expectNothingWritten();
    });

    it('cancels the issue and the requisition that generated it without touching the ledger', async () => {
      queueSelects(storedIssue());

      await service.cancelInventoryIssue(issueId, false);

      expect(lockModes).toEqual(['update']);
      expect(updatedValues(inventoryIssues)).toEqual([
        { status: InventoryDocumentStatus.CANCELLED },
      ]);
      expect(updatedValues(inventoryRequisitions)).toEqual([
        { status: InventoryRequisitionStatus.CANCELLED },
      ]);
      expect(updatedValues(outboundOrders)).toEqual([]);
      expect(postDocument).not.toHaveBeenCalled();
    });

    describe('issues generated from a delivery order', () => {
      const deliveryIssue = () => storedIssue({ outboundOrderId });

      it('rejects a caller without the delivery order right with E033', async () => {
        queueSelects(deliveryIssue(), {
          status: OutboundOrderStatus.PENDING_DELIVERY,
        });

        const failure = await errorOf(
          service.cancelInventoryIssue(issueId, false),
        );

        expect(failure).toEqual({
          status: HttpStatus.FORBIDDEN,
          errorCode: ErrorCode.E033,
        });
        expectNothingWritten();
      });

      it('rejects a delivery order that is no longer pending delivery with E237', async () => {
        queueSelects(deliveryIssue(), {
          status: OutboundOrderStatus.CANCELLED,
        });

        const failure = await errorOf(
          service.cancelInventoryIssue(issueId, true),
        );

        expect(failure).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E237,
        });
        expectNothingWritten();
      });

      it('checks the status (E098), then the right (E033), then the delivery order (E237)', async () => {
        queueSelects(
          { ...deliveryIssue(), status: InventoryDocumentStatus.POSTED },
          { status: OutboundOrderStatus.CANCELLED },
        );
        expect(
          (await errorOf(service.cancelInventoryIssue(issueId, false)))
            .errorCode,
        ).toBe(ErrorCode.E098);

        queueSelects(deliveryIssue(), {
          status: OutboundOrderStatus.CANCELLED,
        });
        expect(
          (await errorOf(service.cancelInventoryIssue(issueId, false)))
            .errorCode,
        ).toBe(ErrorCode.E033);
      });

      it('cancels the delivery order together with the issue', async () => {
        queueSelects(deliveryIssue(), {
          status: OutboundOrderStatus.PENDING_DELIVERY,
        });

        await service.cancelInventoryIssue(issueId, true);

        expect(lockModes).toEqual(['update', 'update']);
        expect(updatedValues(inventoryIssues)).toEqual([
          { status: InventoryDocumentStatus.CANCELLED },
        ]);
        expect(updatedValues(outboundOrders)).toEqual([
          { status: OutboundOrderStatus.CANCELLED },
        ]);
      });
    });
  });
});
