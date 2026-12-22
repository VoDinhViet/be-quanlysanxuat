import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { vi, type Mock } from 'vitest';

import { chainable } from '../../test-utils/chainable-mock.js';
import { jobIssueDemandSubquery } from '../inventory/item-stock.query.js';
import { InventoryRequisitionLinesService } from './inventory-requisition-lines.service.js';

// Các truy vấn con tổng hợp là SQL; ở đây thay bằng bản giả để chỉ còn lại phần tính trong service.
vi.mock('../inventory/available-quantity.query.js', () => ({
  availableQuantityByItemSubquery: vi.fn(() => ({
    itemId: 'available.itemId',
    availableQuantity: 'available.availableQuantity',
  })),
}));
vi.mock('../inventory/item-stock.query.js', async () => ({
  ...(await vi.importActual<object>('../inventory/item-stock.query.js')),
  jobIssueDemandSubquery: vi.fn(() => ({
    itemId: 'demand.itemId',
    bomDemand: 'demand.bomDemand',
  })),
}));
vi.mock('./inventory-requisitions.query.js', async () => ({
  ...(await vi.importActual<object>('./inventory-requisitions.query.js')),
  issuedQuantityByJobItemSubquery: vi.fn(() => ({
    productionJobId: 'issued.productionJobId',
    itemId: 'issued.itemId',
    quantity: 'issued.quantity',
  })),
  reservedQuantitySubquery: vi.fn(() => ({
    itemId: 'reserved.itemId',
    reservedQuantity: 'reserved.reservedQuantity',
  })),
  requisitionStockColumns: vi.fn(() => ({})),
}));

const jobId = 'job-id';

const pickerRow = (overrides: Record<string, unknown> = {}) => ({
  item: { id: 'item-id', code: 'VT-1', revision: 'A', name: 'Thép tấm' },
  unit: { id: 'unit-id', code: 'KG', name: 'Kg' },
  imageFile: { id: null },
  bomQuantity: null as number | null,
  issuedQuantity: null as number | null,
  awaitingIssueQuantity: null as number | null,
  operationQuantity: null as number | null,
  onHand: 20,
  reservedQuantity: 5,
  issuableQuantity: 15,
  availableQuantity: 12,
  ...overrides,
});

describe('InventoryRequisitionLinesService', () => {
  let service: InventoryRequisitionLinesService;
  let selectMock: Mock;

  // Truy vấn con "Chờ xuất" và vật tư theo công đoạn luôn được dựng trước; có `productionJobId` thì
  // `where` dựng thêm một truy vấn con BOM. Mỗi cái tiêu thụ một lần `select` trước truy vấn trang.
  const givenPickerRows = (
    pickerRows: unknown[],
    total = pickerRows.length,
    options: { withJob?: boolean } = {},
  ) => {
    selectMock.mockReset();
    selectMock
      .mockReturnValueOnce(chainable([]))
      .mockReturnValueOnce(chainable([]));
    if (options.withJob) {
      selectMock.mockReturnValueOnce(chainable([]));
    }
    selectMock
      .mockReturnValueOnce(chainable(pickerRows))
      .mockReturnValueOnce(chainable([{ total }]));
  };
  const pickerQuery = (overrides: Record<string, unknown> = {}) =>
    ({ limit: 20, page: 1, ...overrides }) as never;

  beforeEach(async () => {
    selectMock = vi.fn();
    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryRequisitionLinesService,
        { provide: getDrizzleToken(), useValue: { select: selectMock } },
      ],
    }).compile();
    service = moduleRef.get(InventoryRequisitionLinesService);
  });

  describe('getRequisitionLines', () => {
    it('answers the stored lines as the query returns them', async () => {
      const storedLines = [{ id: 'line-1' }, { id: 'line-2' }];
      selectMock.mockReturnValue(chainable(storedLines));

      expect(
        await service.getRequisitionLines('requisition-id', {
          productionJobId: jobId,
        }),
      ).toEqual(storedLines);
    });

    it('measures the BOM demand of the job of the requisition', async () => {
      selectMock.mockReturnValue(chainable([]));

      await service.getRequisitionLines('requisition-id', {
        productionJobId: jobId,
      });

      expect(jobIssueDemandSubquery).toHaveBeenLastCalledWith(
        expect.anything(),
        { productionJobId: jobId },
      );
    });

    it('measures the BOM demand of no job for a requisition without one', async () => {
      selectMock.mockReturnValue(chainable([]));

      await service.getRequisitionLines('requisition-id', {
        productionJobId: null,
      });

      expect(jobIssueDemandSubquery).toHaveBeenLastCalledWith(
        expect.anything(),
        { productionJobId: null },
      );
    });
  });

  describe('getRequisitionPickerLines', () => {
    describe('without a job', () => {
      it('leaves every BOM figure null and never marks a line fully issued', async () => {
        givenPickerRows([pickerRow()]);

        const page = await service.getRequisitionPickerLines(pickerQuery());

        expect(page.data[0]).toMatchObject({
          bomQuantity: null,
          issuedQuantity: null,
          suggestedQuantity: null,
          remainingBom: null,
          isFullyIssued: false,
        });
      });

      it('keeps the stock figures of the line', async () => {
        givenPickerRows([pickerRow()]);

        const page = await service.getRequisitionPickerLines(pickerQuery());

        expect(page.data[0]).toMatchObject({
          onHand: 20,
          reservedQuantity: 5,
          issuableQuantity: 15,
          availableQuantity: 12,
          image: null,
        });
      });
    });

    describe('with a job', () => {
      const jobQuery = () => pickerQuery({ productionJobId: jobId });

      it('suggests the remaining BOM when stock covers it', async () => {
        givenPickerRows(
          [
            pickerRow({
              bomQuantity: 10,
              issuedQuantity: 4,
              issuableQuantity: 15,
            }),
          ],
          1,
          { withJob: true },
        );

        const page = await service.getRequisitionPickerLines(jobQuery());

        expect(page.data[0]).toMatchObject({
          bomQuantity: 10,
          issuedQuantity: 4,
          remainingBom: 6,
          suggestedQuantity: 6,
          isFullyIssued: false,
        });
      });

      it('suggests what can be issued when stock is below the remaining BOM', async () => {
        givenPickerRows(
          [
            pickerRow({
              bomQuantity: 10,
              issuedQuantity: 4,
              issuableQuantity: 2,
            }),
          ],
          1,
          { withJob: true },
        );

        const page = await service.getRequisitionPickerLines(jobQuery());

        expect(page.data[0]).toMatchObject({
          remainingBom: 6,
          suggestedQuantity: 2,
        });
      });

      it('suggests zero, never a negative, when held stock exceeds on-hand', async () => {
        givenPickerRows(
          [
            pickerRow({
              bomQuantity: 10,
              issuedQuantity: 0,
              issuableQuantity: -3,
            }),
          ],
          1,
          { withJob: true },
        );

        const page = await service.getRequisitionPickerLines(jobQuery());

        expect(page.data[0]).toMatchObject({
          remainingBom: 10,
          suggestedQuantity: 0,
        });
      });

      it('counts an item never issued as issued zero', async () => {
        givenPickerRows(
          [pickerRow({ bomQuantity: 10, issuedQuantity: null })],
          1,
          { withJob: true },
        );

        const page = await service.getRequisitionPickerLines(jobQuery());

        expect(page.data[0]).toMatchObject({
          issuedQuantity: 0,
          remainingBom: 10,
          isFullyIssued: false,
        });
      });

      it('marks an item fully issued with nothing left to suggest', async () => {
        givenPickerRows(
          [
            pickerRow({
              bomQuantity: 10,
              issuedQuantity: 10,
              issuableQuantity: 15,
            }),
          ],
          1,
          { withJob: true },
        );

        const page = await service.getRequisitionPickerLines(jobQuery());

        expect(page.data[0]).toMatchObject({
          remainingBom: 0,
          suggestedQuantity: 0,
          isFullyIssued: true,
        });
      });

      it('clamps the remaining BOM at zero when more was issued than the BOM', async () => {
        givenPickerRows(
          [pickerRow({ bomQuantity: 10, issuedQuantity: 12 })],
          1,
          { withJob: true },
        );

        const page = await service.getRequisitionPickerLines(jobQuery());

        expect(page.data[0]).toMatchObject({
          remainingBom: 0,
          suggestedQuantity: 0,
          isFullyIssued: true,
        });
      });
    });

    it('computes each line on its own', async () => {
      givenPickerRows(
        [
          pickerRow({ bomQuantity: 10, issuedQuantity: 10 }),
          pickerRow({ bomQuantity: 8, issuedQuantity: 1, issuableQuantity: 4 }),
        ],
        2,
        { withJob: true },
      );

      const page = await service.getRequisitionPickerLines(
        pickerQuery({ productionJobId: jobId }),
      );

      expect(page.data.map((line) => line.isFullyIssued)).toEqual([
        true,
        false,
      ]);
      expect(page.data.map((line) => line.suggestedQuantity)).toEqual([0, 4]);
    });

    it('builds the pagination from the count of items', async () => {
      givenPickerRows([pickerRow()], 45);

      const page = await service.getRequisitionPickerLines(
        pickerQuery({ limit: 20, page: 2 }),
      );

      expect(page.pagination).toMatchObject({
        limit: 20,
        currentPage: 2,
        totalRecords: 45,
        totalPages: 3,
        nextPage: 3,
        previousPage: 1,
      });
    });

    it('answers an empty page when no item matches', async () => {
      givenPickerRows([], 0);

      const page = await service.getRequisitionPickerLines(pickerQuery());

      expect(page.data).toEqual([]);
      expect(page.pagination.totalRecords).toBe(0);
    });

    it('builds the BOM subquery only when a job is given', async () => {
      givenPickerRows([pickerRow()]);
      await service.getRequisitionPickerLines(pickerQuery());
      expect(selectMock).toHaveBeenCalledTimes(4);

      givenPickerRows([pickerRow()], 1, { withJob: true });
      await service.getRequisitionPickerLines(
        pickerQuery({ productionJobId: jobId }),
      );
      expect(selectMock).toHaveBeenCalledTimes(5);
    });
  });
});
