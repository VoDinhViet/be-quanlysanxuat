import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  InventoryRequisitionStatus,
  InventoryRequisitionType,
} from '../../database/schemas/index.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { InventoryRequisitionLinesService } from './inventory-requisition-lines.service.js';
import { InventoryRequisitionsService } from './inventory-requisitions.service.js';

const requisitionId = 'requisition-id';
const jobId = 'job-id';

const storedRequisition = (overrides: Record<string, unknown> = {}) => ({
  id: requisitionId,
  code: 'MR-2026-0001',
  requisitionDate: new Date('2026-12-05T03:00:00Z'),
  type: InventoryRequisitionType.PRODUCTION,
  status: InventoryRequisitionStatus.DRAFT,
  department: null,
  productionOrder: null,
  productionJob: null,
  productionJobOperation: null,
  productionJobId: jobId,
  reason: null,
  note: null,
  inventoryIssue: null,
  creatorBy: null,
  senderBy: null,
  sentAt: null,
  approverBy: null,
  approvedAt: null,
  rejecterBy: null,
  rejectedAt: null,
  rejectionReason: null,
  issuerBy: null,
  issuedAt: null,
  createdAt: new Date('2026-12-05T02:00:00Z'),
  updatedAt: new Date('2026-12-05T02:00:00Z'),
  // Cột nội bộ của bảng, không có trong DTO trả ra.
  createdBy: 'creator-user-id',
  inventoryIssueId: 'issue-id',
  ...overrides,
});

describe('InventoryRequisitionsService reads', () => {
  let service: InventoryRequisitionsService;
  let findManyRequisitions: Mock;
  let findFirstRequisition: Mock;
  let selectMock: Mock;
  let requisitionLinesService: { getRequisitionLines: Mock };

  beforeEach(async () => {
    findManyRequisitions = vi.fn().mockResolvedValue([storedRequisition()]);
    findFirstRequisition = vi.fn().mockResolvedValue(storedRequisition());
    selectMock = chainableMock([{ total: 12 }]);
    requisitionLinesService = {
      getRequisitionLines: vi.fn().mockResolvedValue([]),
    };
    const mockDb = {
      query: {
        inventoryRequisitions: {
          findMany: findManyRequisitions,
          findFirst: findFirstRequisition,
        },
      },
      select: selectMock,
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryRequisitionsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        {
          provide: InventoryRequisitionLinesService,
          useValue: requisitionLinesService,
        },
      ],
    }).compile();
    service = moduleRef.get(InventoryRequisitionsService);
  });

  describe('getInventoryRequisitions', () => {
    const listQuery = (overrides: Record<string, unknown> = {}) =>
      ({ limit: 10, page: 2, ...overrides }) as never;

    it('forwards the page window to the query and builds the pagination from the count', async () => {
      const page = await service.getInventoryRequisitions(listQuery());

      const [findManyArgs] = findManyRequisitions.mock.calls[0] as [
        { limit: number; offset: number },
      ];
      expect(findManyArgs).toMatchObject({ limit: 10, offset: 10 });
      expect(page.pagination).toMatchObject({
        limit: 10,
        currentPage: 2,
        totalRecords: 12,
        totalPages: 2,
        previousPage: 1,
      });
    });

    it('answers only the fields of the list DTO', async () => {
      const page = await service.getInventoryRequisitions(listQuery());

      expect(page.data).toHaveLength(1);
      expect(page.data[0]).toMatchObject({
        id: requisitionId,
        code: 'MR-2026-0001',
        type: InventoryRequisitionType.PRODUCTION,
        status: InventoryRequisitionStatus.DRAFT,
      });
      expect(page.data[0]).not.toHaveProperty('createdBy');
      expect(page.data[0]).not.toHaveProperty('inventoryIssueId');
    });

    it('answers an empty page when nothing matches', async () => {
      findManyRequisitions.mockResolvedValue([]);
      selectMock.mockImplementation((): unknown => chainable([{ total: 0 }]));

      const page = await service.getInventoryRequisitions(
        listQuery({ page: 1 }),
      );

      expect(page.data).toEqual([]);
      expect(page.pagination.totalRecords).toBe(0);
    });

    it('also searches the order code and job code when a keyword is given', async () => {
      await service.getInventoryRequisitions(listQuery({ q: 'MR-1' }));

      // Hai truy vấn con (mã đơn hàng của LSX, mã Job) cộng một truy vấn đếm.
      expect(selectMock).toHaveBeenCalledTimes(3);
    });

    it('runs only the count query when there is no keyword', async () => {
      await service.getInventoryRequisitions(listQuery());

      expect(selectMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('getInventoryRequisition', () => {
    it('rejects an unknown requisition with 404 E223 without reading lines', async () => {
      findFirstRequisition.mockResolvedValue(undefined);

      await expect(
        service.getInventoryRequisition(requisitionId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E223 },
      });
      expect(
        requisitionLinesService.getRequisitionLines,
      ).not.toHaveBeenCalled();
    });

    it('reads the lines of the requisition scoped to its job', async () => {
      await service.getInventoryRequisition(requisitionId);

      expect(requisitionLinesService.getRequisitionLines).toHaveBeenCalledWith(
        requisitionId,
        { productionJobId: jobId },
      );
    });

    it('scopes the lines to no job for a requisition without one', async () => {
      findFirstRequisition.mockResolvedValue(
        storedRequisition({
          type: InventoryRequisitionType.OTHER,
          productionJobId: null,
        }),
      );

      await service.getInventoryRequisition(requisitionId);

      expect(requisitionLinesService.getRequisitionLines).toHaveBeenCalledWith(
        requisitionId,
        { productionJobId: null },
      );
    });

    it('answers the requisition with its lines and hides the internal columns', async () => {
      requisitionLinesService.getRequisitionLines.mockResolvedValue([
        {
          id: 'line-id',
          item: { id: 'item-id', code: 'VT-1', revision: 'A', name: 'Thép' },
          unit: { id: 'unit-id', code: 'KG', name: 'Kg' },
          imageFile: { id: null },
          quantity: 5,
          bomQuantity: 10,
          issuedQuantity: 2,
          awaitingIssueQuantity: 0,
          onHand: 20,
          reservedQuantity: 3,
          issuableQuantity: 17,
          availableQuantity: 15,
          note: 'Cắt ngắn',
        },
      ]);

      const requisition = await service.getInventoryRequisition(requisitionId);

      expect(requisition).toMatchObject({
        id: requisitionId,
        code: 'MR-2026-0001',
        status: InventoryRequisitionStatus.DRAFT,
      });
      expect(requisition).not.toHaveProperty('createdBy');
      expect(requisition).not.toHaveProperty('inventoryIssueId');
      expect(requisition.items).toHaveLength(1);
      expect(requisition.items[0]).toMatchObject({
        quantity: 5,
        bomQuantity: 10,
        issuedQuantity: 2,
        awaitingIssueQuantity: 0,
        onHand: 20,
        reservedQuantity: 3,
        issuableQuantity: 17,
        availableQuantity: 15,
        note: 'Cắt ngắn',
        image: null,
      });
    });
  });
});
