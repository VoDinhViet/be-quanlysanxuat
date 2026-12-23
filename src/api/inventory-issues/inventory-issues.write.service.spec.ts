import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { DocumentType } from '../../common/utils/document-sequence.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  InventoryDocumentStatus,
  inventoryIssueItems,
  InventoryIssueType,
  inventoryIssues,
  ItemType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import { InventoryIssuesService } from './inventory-issues.service.js';

vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));
vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));

import { generateDocumentCode } from '../../common/utils/document-sequence.js';

const issueId = 'issue-id';
const userId = 'user-id';
const materialId = 'material-id';
const finishedGoodId = 'finished-good-id';
const materialUnitId = 'material-base-unit-id';
const finishedGoodUnitId = 'finished-good-base-unit-id';
const orderItemId = 'order-item-id';
const issueCode = 'PXK-2026-0007';

const draftIssue = (overrides: Record<string, unknown> = {}) => ({
  id: issueId,
  code: issueCode,
  status: InventoryDocumentStatus.DRAFT,
  issueType: InventoryIssueType.SALES,
  outboundOrderId: null,
  ...overrides,
});

const materialLine = (overrides: Record<string, unknown> = {}) => ({
  itemId: materialId,
  quantity: 5,
  ...overrides,
});

const issueBody = (overrides: Record<string, unknown> = {}) => ({
  issueType: InventoryIssueType.SALES,
  issueDate: new Date('2026-12-01T03:00:00Z'),
  note: 'Xuất bán lẻ',
  items: [materialLine()],
  ...overrides,
});

describe('InventoryIssuesService create, update and delete', () => {
  let service: InventoryIssuesService;
  let mockDb: {
    query: Record<string, Record<string, Mock>>;
    select: Mock;
    delete: Mock;
    transaction: Mock;
  };
  let tx: { select: Mock; insert: Mock; update: Mock; delete: Mock };
  let insertValues: Mock;
  let setValues: Mock;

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
  const insertedInto = (table: unknown) =>
    (tx.insert.mock.calls as unknown[][]).flatMap((call, position) =>
      call[0] === table
        ? [(insertValues.mock.calls[position] as unknown[])[0]]
        : [],
    );
  const updatedValues = (table: unknown) =>
    (tx.update.mock.calls as unknown[][]).flatMap((call, position) =>
      call[0] === table
        ? [(setValues.mock.calls[position] as unknown[])[0]]
        : [],
    );
  const expectNothingWritten = () => {
    expect(mockDb.transaction).not.toHaveBeenCalled();
    expect(mockDb.delete).not.toHaveBeenCalled();
  };

  beforeEach(async () => {
    insertValues = vi.fn(() =>
      Object.assign(Promise.resolve(undefined), {
        returning: () => Promise.resolve([{ id: issueId }]),
      }),
    );
    setValues = chainableMock(undefined);
    tx = {
      select: chainableMock([draftIssue()]),
      insert: vi.fn(() => ({ values: insertValues })),
      update: vi.fn(() => ({ set: setValues })),
      delete: vi.fn((): unknown => chainable(undefined)),
    };
    mockDb = {
      query: {
        items: {
          findMany: vi.fn().mockResolvedValue([
            { id: materialId, type: ItemType.SUPPLY, unitId: materialUnitId },
            {
              id: finishedGoodId,
              type: ItemType.FG,
              unitId: finishedGoodUnitId,
            },
          ]),
        },
        orderItems: {
          findMany: vi
            .fn()
            .mockResolvedValue([{ id: orderItemId, itemId: finishedGoodId }]),
        },
        productionOrders: { findFirst: vi.fn().mockResolvedValue({}) },
        productionJobs: { findFirst: vi.fn().mockResolvedValue({}) },
        departments: { findFirst: vi.fn().mockResolvedValue({}) },
        users: { findFirst: vi.fn().mockResolvedValue({}) },
        inventoryIssues: {
          findFirst: vi.fn().mockResolvedValue(draftIssue()),
        },
      },
      select: chainableMock([]),
      delete: vi.fn((): unknown => chainable([{ id: issueId }])),
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    (generateDocumentCode as Mock).mockReset();
    (generateDocumentCode as Mock).mockResolvedValue(issueCode);

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryIssuesService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: InventoryPostingService, useValue: {} },
        { provide: FilesService, useValue: {} },
        { provide: PdfRendererService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(InventoryIssuesService);
  });

  describe('createInventoryIssue', () => {
    it('rejects a hand-made PRODUCTION issue with E234 before any lookup', async () => {
      const failure = await errorOf(
        service.createInventoryIssue(
          issueBody({ issueType: InventoryIssueType.PRODUCTION }),
          userId,
        ),
      );

      expect(failure).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E234,
      });
      expect(mockDb.query.items.findMany).not.toHaveBeenCalled();
      expectNothingWritten();
    });

    it.each([InventoryIssueType.SALES, InventoryIssueType.RETURN] as const)(
      'accepts a hand-made %s issue',
      async (issueType) => {
        await service.createInventoryIssue(issueBody({ issueType }), userId);

        expect(insertedInto(inventoryIssues)).toEqual([
          expect.objectContaining({ issueType }),
        ]);
      },
    );

    it('rejects a line whose item does not exist with E100 and writes nothing', async () => {
      const failure = await errorOf(
        service.createInventoryIssue(
          issueBody({
            items: [materialLine(), materialLine({ itemId: 'missing-item' })],
          }),
          userId,
        ),
      );

      expect(failure).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E100,
      });
      expectNothingWritten();
    });

    it('checks the items before the production order, job, department and requester', async () => {
      await errorOf(
        service.createInventoryIssue(
          issueBody({
            productionOrderId: 'order-id',
            items: [materialLine({ itemId: 'missing-item' })],
          }),
          userId,
        ),
      );

      expect(mockDb.query.productionOrders.findFirst).not.toHaveBeenCalled();
    });

    it('rejects an order line on a non-FG item with E107', async () => {
      const failure = await errorOf(
        service.createInventoryIssue(
          issueBody({
            items: [materialLine({ orderItemId })],
          }),
          userId,
        ),
      );

      expect(failure).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E107,
      });
      expectNothingWritten();
    });

    it('rejects an order line that does not exist with E107', async () => {
      mockDb.query.orderItems.findMany.mockResolvedValue([]);

      const failure = await errorOf(
        service.createInventoryIssue(
          issueBody({
            items: [materialLine({ itemId: finishedGoodId, orderItemId })],
          }),
          userId,
        ),
      );

      expect(failure).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E107,
      });
      expectNothingWritten();
    });

    it('rejects an order line that belongs to another item with E107', async () => {
      mockDb.query.orderItems.findMany.mockResolvedValue([
        { id: orderItemId, itemId: 'another-finished-good-id' },
      ]);

      const failure = await errorOf(
        service.createInventoryIssue(
          issueBody({
            items: [materialLine({ itemId: finishedGoodId, orderItemId })],
          }),
          userId,
        ),
      );

      expect(failure).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E107,
      });
      expectNothingWritten();
    });

    it('does not look up order lines when no line carries an orderItemId', async () => {
      await service.createInventoryIssue(issueBody(), userId);

      expect(mockDb.query.orderItems.findMany).not.toHaveBeenCalled();
    });

    it.each([
      ['productionOrderId', 'productionOrders'],
      ['productionJobId', 'productionJobs'],
      ['departmentId', 'departments'],
      ['requestedBy', 'users'],
    ] as const)(
      'rejects an unknown %s with E107 and writes nothing',
      async (field, table) => {
        mockDb.query[table].findFirst.mockResolvedValue(undefined);

        const failure = await errorOf(
          service.createInventoryIssue(
            issueBody({ [field]: 'unknown-id' }),
            userId,
          ),
        );

        expect(failure).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E107,
        });
        expectNothingWritten();
      },
    );

    it('skips the reference lookups for the fields the body leaves out', async () => {
      await service.createInventoryIssue(issueBody(), userId);

      expect(mockDb.query.productionOrders.findFirst).not.toHaveBeenCalled();
      expect(mockDb.query.productionJobs.findFirst).not.toHaveBeenCalled();
      expect(mockDb.query.departments.findFirst).not.toHaveBeenCalled();
      expect(mockDb.query.users.findFirst).not.toHaveBeenCalled();
    });

    it('creates the issue and its lines in one transaction', async () => {
      await service.createInventoryIssue(
        issueBody({ departmentId: 'department-id' }),
        userId,
      );

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      const [issueValues] = insertedInto(inventoryIssues) as Record<
        string,
        unknown
      >[];
      expect(issueValues).toMatchObject({
        issueType: InventoryIssueType.SALES,
        departmentId: 'department-id',
        note: 'Xuất bán lẻ',
        code: issueCode,
        createdBy: userId,
      });
      expect(issueValues).not.toHaveProperty('status');
      expect(issueValues).not.toHaveProperty('items');
    });

    it('draws the code from the INVENTORY_ISSUE sequence of the Vietnam year of the issue date', async () => {
      await service.createInventoryIssue(
        issueBody({ issueDate: new Date('2026-12-31T20:00:00Z') }),
        userId,
      );

      expect(generateDocumentCode).toHaveBeenCalledWith(
        tx,
        DocumentType.INVENTORY_ISSUE,
        2027,
      );
    });

    it('links each line to the new issue and defaults the unit to the item base unit', async () => {
      await service.createInventoryIssue(
        issueBody({
          items: [
            materialLine(),
            materialLine({
              itemId: finishedGoodId,
              unitId: 'box-unit-id',
              orderItemId,
              note: 'Giao đợt 1',
            }),
          ],
        }),
        userId,
      );

      expect(insertedInto(inventoryIssueItems)).toEqual([
        [
          { itemId: materialId, quantity: 5, issueId, unitId: materialUnitId },
          {
            itemId: finishedGoodId,
            unitId: 'box-unit-id',
            quantity: 5,
            orderItemId,
            note: 'Giao đợt 1',
            issueId,
          },
        ],
      ]);
    });

    it('does not touch stock', async () => {
      await service.createInventoryIssue(issueBody(), userId);

      expect(tx.update).not.toHaveBeenCalled();
    });
  });

  describe('updateInventoryIssue', () => {
    it('rejects an unknown issue with E096', async () => {
      mockDb.query.inventoryIssues.findFirst.mockResolvedValue(undefined);

      const failure = await errorOf(
        service.updateInventoryIssue(issueId, issueBody()),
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
      mockDb.query.inventoryIssues.findFirst.mockResolvedValue(
        draftIssue({ status }),
      );

      const failure = await errorOf(
        service.updateInventoryIssue(issueId, issueBody()),
      );

      expect(failure).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E098,
      });
      expectNothingWritten();
    });

    it('rejects an issue generated from a delivery order with E319 before the body checks', async () => {
      mockDb.query.inventoryIssues.findFirst.mockResolvedValue(
        draftIssue({ outboundOrderId: 'outbound-order-id' }),
      );

      const failure = await errorOf(
        service.updateInventoryIssue(
          issueId,
          issueBody({ issueType: InventoryIssueType.PRODUCTION }),
        ),
      );

      expect(failure).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E319,
      });
      expect(mockDb.query.items.findMany).not.toHaveBeenCalled();
      expectNothingWritten();
    });

    it('rejects switching the type to PRODUCTION with E234', async () => {
      const failure = await errorOf(
        service.updateInventoryIssue(
          issueId,
          issueBody({ issueType: InventoryIssueType.PRODUCTION }),
        ),
      );

      expect(failure).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E234,
      });
      expectNothingWritten();
    });

    it('allows a body without issueType', async () => {
      await service.updateInventoryIssue(
        issueId,
        issueBody({ issueType: undefined }),
      );

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
    });

    it('rejects an unknown item with E100 and keeps the old lines', async () => {
      const failure = await errorOf(
        service.updateInventoryIssue(
          issueId,
          issueBody({
            items: [materialLine({ itemId: 'missing-item' })],
          }),
        ),
      );

      expect(failure).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E100,
      });
      expectNothingWritten();
    });

    it('rejects an unknown department with E107 and keeps the old lines', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue(undefined);

      const failure = await errorOf(
        service.updateInventoryIssue(
          issueId,
          issueBody({ departmentId: 'unknown-id' }),
        ),
      );

      expect(failure).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E107,
      });
      expectNothingWritten();
    });

    it('updates the header, then replaces the lines, in one transaction', async () => {
      await service.updateInventoryIssue(
        issueId,
        issueBody({
          items: [
            materialLine({ quantity: 9 }),
            materialLine({ itemId: finishedGoodId, unitId: 'box-unit-id' }),
          ],
        }),
      );

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      const [headerValues] = updatedValues(inventoryIssues) as Record<
        string,
        unknown
      >[];
      expect(headerValues).toMatchObject({
        issueType: InventoryIssueType.SALES,
        note: 'Xuất bán lẻ',
      });
      expect(headerValues).not.toHaveProperty('items');
      expect(headerValues).not.toHaveProperty('status');
      expect(
        (tx.delete.mock.calls as unknown[][]).map((call) => call[0]),
      ).toEqual([inventoryIssueItems]);
      expect(insertedInto(inventoryIssueItems)).toEqual([
        [
          { itemId: materialId, quantity: 9, issueId, unitId: materialUnitId },
          {
            itemId: finishedGoodId,
            quantity: 5,
            issueId,
            unitId: 'box-unit-id',
          },
        ],
      ]);
      const [updateOrder] = tx.update.mock.invocationCallOrder;
      const [deleteOrder] = tx.delete.mock.invocationCallOrder;
      const [insertOrder] = tx.insert.mock.invocationCallOrder;
      expect(updateOrder).toBeLessThan(deleteOrder);
      expect(deleteOrder).toBeLessThan(insertOrder);
    });

    it('writes nothing with E098 when the issue was posted before the lock was taken', async () => {
      tx.select = chainableMock([
        draftIssue({ status: InventoryDocumentStatus.POSTED }),
      ]);

      const failure = await errorOf(
        service.updateInventoryIssue(issueId, issueBody()),
      );

      expect(failure).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E098,
      });
      expect(tx.update).not.toHaveBeenCalled();
      expect(tx.delete).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('does not generate a new code', async () => {
      await service.updateInventoryIssue(issueId, issueBody());

      expect(generateDocumentCode).not.toHaveBeenCalled();
    });

    it('replaces the lines without touching the header when the body only has items', async () => {
      await service.updateInventoryIssue(issueId, {
        items: [materialLine({ quantity: 9 })],
      });

      expect(updatedValues(inventoryIssues)).toEqual([]);
      expect(
        (tx.delete.mock.calls as unknown[][]).map((call) => call[0]),
      ).toEqual([inventoryIssueItems]);
      expect(insertedInto(inventoryIssueItems)).toEqual([
        [{ itemId: materialId, quantity: 9, issueId, unitId: materialUnitId }],
      ]);
    });
  });

  describe('deleteInventoryIssue', () => {
    it('rejects an unknown issue with E096', async () => {
      mockDb.query.inventoryIssues.findFirst.mockResolvedValue(undefined);

      const failure = await errorOf(service.deleteInventoryIssue(issueId));

      expect(failure).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E096,
      });
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it.each([
      InventoryDocumentStatus.POSTED,
      InventoryDocumentStatus.CANCELLED,
    ] as const)('rejects a %s issue with E098', async (status) => {
      mockDb.query.inventoryIssues.findFirst.mockResolvedValue(
        draftIssue({ status }),
      );

      const failure = await errorOf(service.deleteInventoryIssue(issueId));

      expect(failure).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E098,
      });
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it('rejects an issue generated from a delivery order with E319 before the requisition lookup', async () => {
      mockDb.query.inventoryIssues.findFirst.mockResolvedValue(
        draftIssue({ outboundOrderId: 'outbound-order-id' }),
      );

      const failure = await errorOf(service.deleteInventoryIssue(issueId));

      expect(failure).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E319,
      });
      expect(mockDb.select).not.toHaveBeenCalled();
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it('rejects an issue generated by a requisition with E235', async () => {
      mockDb.select = chainableMock([{ id: 'requisition-id' }]);

      const failure = await errorOf(service.deleteInventoryIssue(issueId));

      expect(failure).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E235,
      });
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it('rejects with E098 when the issue stopped being a draft before the delete', async () => {
      mockDb.delete = chainableMock([]);

      expect(await errorOf(service.deleteInventoryIssue(issueId))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E098,
      });
    });

    it('deletes a draft issue that no requisition generated', async () => {
      await service.deleteInventoryIssue(issueId);

      expect(
        (mockDb.delete.mock.calls as unknown[][]).map((call) => call[0]),
      ).toEqual([inventoryIssues]);
    });
  });
});
