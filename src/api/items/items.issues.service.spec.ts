import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { OrderBy } from '../../constants/app.constant.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { ItemType } from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { ItemsService } from './items.service.js';

const itemId = 'finished-good-id';

const bomLine = (
  itemType: ItemType,
  productId: string,
  lineItemId: string,
  quantity: number,
) => ({
  id: `${productId}-${lineItemId}`,
  productId,
  itemId: lineItemId,
  itemType,
  quantity,
  productOperationId: null,
});
const subProduct = (
  productId: string,
  subProductId: string,
  quantity: number,
) => bomLine(ItemType.FG, productId, subProductId, quantity);
const supply = (productId: string, materialId: string, quantity: number) =>
  bomLine(ItemType.SUPPLY, productId, materialId, quantity);

const materialRow = (materialId: string, code: string) => ({
  itemId: materialId,
  code,
  revision: 'R01',
  name: `Vật tư ${code}`,
  unit: { id: 'unit-id', code: 'CAI', name: 'Cái' },
  image: null,
});

describe('ItemsService.getItemIssues', () => {
  let service: ItemsService;
  let mockDb: { select: Mock; query: { items: { findFirst: Mock } } };

  /** `db.select` theo thứ tự service gọi: dòng BOM từng cấp sản phẩm con, rồi thông tin vật tư. */
  const stubBom = (
    linesPerLevel: unknown[][],
    materialRows: unknown[] = [],
  ) => {
    for (const lines of linesPerLevel) {
      mockDb.select.mockReturnValueOnce(chainable(lines));
    }
    mockDb.select.mockReturnValueOnce(chainable(materialRows));
  };

  const page = { limit: 20, page: 1, order: OrderBy.ASC };

  beforeEach(async () => {
    mockDb = {
      select: vi.fn(),
      query: {
        items: { findFirst: vi.fn().mockResolvedValue({ id: itemId }) },
      },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        ItemsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles: vi.fn() } },
      ],
    }).compile();
    service = moduleRef.get(ItemsService);
  });

  it('answers 404 E007 when the item does not exist and reads no BOM', async () => {
    mockDb.query.items.findFirst.mockResolvedValue(undefined);

    await expect(service.getItemIssues(itemId, page)).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      response: { errorCode: ErrorCode.E007 },
    });
    expect(mockDb.select).not.toHaveBeenCalled();
  });

  it('returns an empty page for a product without BOM lines, reading lines once', async () => {
    mockDb.select.mockReturnValueOnce(chainable([]));

    const issues = await service.getItemIssues(itemId, page);

    expect(issues.data).toEqual([]);
    expect(issues.pagination.totalRecords).toBe(0);
    expect(mockDb.select).toHaveBeenCalledTimes(1);
  });

  it('returns an empty page when the BOM holds only empty sub-products, without reading item rows', async () => {
    mockDb.select
      .mockReturnValueOnce(chainable([subProduct(itemId, 'p1', 2)]))
      .mockReturnValueOnce(chainable([]));

    const issues = await service.getItemIssues(itemId, page);

    expect(issues.data).toEqual([]);
    expect(issues.pagination.totalRecords).toBe(0);
    expect(mockDb.select).toHaveBeenCalledTimes(2);
  });

  it('multiplies the quantity down the chain of sub-products', async () => {
    stubBom(
      [
        [subProduct(itemId, 'p1', 2)],
        [subProduct('p1', 'p2', 3)],
        [supply('p2', 'bolt-id', 4)],
      ],
      [materialRow('bolt-id', 'BL-01')],
    );

    const issues = await service.getItemIssues(itemId, page);

    expect(issues.data).toHaveLength(1);
    expect(issues.data[0]).toMatchObject({
      itemId: 'bolt-id',
      code: 'BL-01',
      revision: 'R01',
      requiredQty: 24,
      unit: { id: 'unit-id', code: 'CAI', name: 'Cái' },
      image: null,
    });
  });

  it('takes a supply of the product itself at its own quantity', async () => {
    stubBom(
      [[supply(itemId, 'bolt-id', 2.5)]],
      [materialRow('bolt-id', 'BL-01')],
    );

    const issues = await service.getItemIssues(itemId, page);

    expect(issues.data[0].requiredQty).toBe(2.5);
  });

  it('sums one material found at several places of the structure into a single row', async () => {
    stubBom(
      [
        [subProduct(itemId, 'p1', 2), subProduct(itemId, 'p2', 5)],
        [
          supply('p1', 'bolt-id', 3),
          supply('p2', 'bolt-id', 1),
          supply('p2', 'nut-id', 2),
        ],
      ],
      [materialRow('bolt-id', 'BL-01'), materialRow('nut-id', 'DAI-01')],
    );

    const issues = await service.getItemIssues(itemId, page);

    expect(
      issues.data.map(({ itemId: materialId, requiredQty }) => [
        materialId,
        requiredQty,
      ]),
    ).toEqual([
      ['bolt-id', 11],
      ['nut-id', 10],
    ]);
    expect(issues.pagination.totalRecords).toBe(2);
  });

  it('rounds each step to 6 decimals so floating-point noise never reaches the response', async () => {
    stubBom(
      [
        [subProduct(itemId, 'p1', 3)],
        [supply('p1', 'bolt-id', 0.1), supply('p1', 'bolt-id', 0.2)],
      ],
      [materialRow('bolt-id', 'BL-01')],
    );

    const issues = await service.getItemIssues(itemId, page);

    // 3 x 0.1 + 3 x 0.2 cộng thô ra 0.9000000000000001.
    expect(issues.data[0].requiredQty).toBe(0.9);
  });

  it('pages the merged list, counting the merged rows rather than the BOM lines', async () => {
    stubBom(
      [
        [
          supply(itemId, 'a-id', 1),
          supply(itemId, 'b-id', 1),
          supply(itemId, 'b-id', 1),
          supply(itemId, 'c-id', 1),
        ],
      ],
      [
        materialRow('a-id', 'A'),
        materialRow('b-id', 'B'),
        materialRow('c-id', 'C'),
      ],
    );

    const issues = await service.getItemIssues(itemId, {
      limit: 2,
      page: 2,
      order: OrderBy.ASC,
    });

    expect(issues.data.map((issue) => issue.code)).toEqual(['C']);
    expect(issues.pagination).toMatchObject({
      totalRecords: 3,
      totalPages: 2,
      currentPage: 2,
      previousPage: 1,
    });
  });
});
