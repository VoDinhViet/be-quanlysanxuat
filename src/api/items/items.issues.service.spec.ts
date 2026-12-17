// Nạp trước `ItemRefResDto`: `item.res.dto` và `item-ref.res.dto` import vòng nhau, nạp `item.res.dto`
// trước thì `PickType` nhận class chưa khai báo.
import './dto/item-ref.res.dto.js';

import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { OrderBy } from '../../constants/app.constant.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { BomType } from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { ItemsService } from './items.service.js';

const itemId = 'finished-good-id';

const component = (id: string, parentId: string | null, quantity: number) => ({
  id,
  parentId,
  itemId: null,
  quantity,
  type: BomType.COMPONENT,
});
const supply = (
  id: string,
  parentId: string | null,
  materialId: string,
  quantity: number,
) => ({ id, parentId, itemId: materialId, quantity, type: BomType.SUPPLY });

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

  /** Ba lần `db.select` theo thứ tự service gọi: header BOM, cây node, rồi thông tin vật tư. */
  const stubBom = (
    treeNodes: unknown[],
    materialRows: unknown[] = [],
    bomRows: { id: string }[] = [{ id: 'bom-id' }],
  ) => {
    mockDb.select
      .mockReturnValueOnce(chainable(bomRows))
      .mockReturnValueOnce(chainable(treeNodes))
      .mockReturnValueOnce(chainable(materialRows));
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

  it('returns an empty page for an item without a BOM header', async () => {
    mockDb.select.mockReturnValueOnce(chainable([]));

    const issues = await service.getItemIssues(itemId, page);

    expect(issues.data).toEqual([]);
    expect(issues.pagination.totalRecords).toBe(0);
    expect(mockDb.select).toHaveBeenCalledTimes(1);
  });

  it('returns an empty page when the BOM holds no SUPPLY node, without reading item rows', async () => {
    mockDb.select
      .mockReturnValueOnce(chainable([{ id: 'bom-id' }]))
      .mockReturnValueOnce(chainable([component('c1', null, 2)]));

    const issues = await service.getItemIssues(itemId, page);

    expect(issues.data).toEqual([]);
    expect(issues.pagination.totalRecords).toBe(0);
    expect(mockDb.select).toHaveBeenCalledTimes(2);
  });

  it('multiplies the quantity down the chain of parents', async () => {
    stubBom(
      [
        component('c1', null, 2),
        component('c2', 'c1', 3),
        supply('d1', 'c2', 'bolt-id', 4),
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

  it('takes a SUPPLY directly under Level 0 at its own quantity', async () => {
    stubBom(
      [supply('d1', null, 'bolt-id', 2.5)],
      [materialRow('bolt-id', 'BL-01')],
    );

    const issues = await service.getItemIssues(itemId, page);

    expect(issues.data[0].requiredQty).toBe(2.5);
  });

  it('sums one material found at several places of the tree into a single row', async () => {
    stubBom(
      [
        component('c1', null, 2),
        component('c2', null, 5),
        supply('d1', 'c1', 'bolt-id', 3),
        supply('d2', 'c2', 'bolt-id', 1),
        supply('d3', 'c2', 'nut-id', 2),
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
        component('c1', null, 3),
        supply('d1', 'c1', 'bolt-id', 0.1),
        supply('d2', 'c1', 'bolt-id', 0.2),
      ],
      [materialRow('bolt-id', 'BL-01')],
    );

    const issues = await service.getItemIssues(itemId, page);

    // 3 x 0.1 + 3 x 0.2 cộng thô ra 0.9000000000000001.
    expect(issues.data[0].requiredQty).toBe(0.9);
  });

  it('pages the merged list, counting the merged rows rather than the tree nodes', async () => {
    stubBom(
      [
        supply('d1', null, 'a-id', 1),
        supply('d2', null, 'b-id', 1),
        supply('d3', null, 'b-id', 1),
        supply('d4', null, 'c-id', 1),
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
