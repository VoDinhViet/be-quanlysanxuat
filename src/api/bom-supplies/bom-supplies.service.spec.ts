import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { OrderBy } from '../../constants/app.constant.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { BomsService } from '../boms/boms.service.js';
import { BomSuppliesService } from './bom-supplies.service.js';

describe('BomSuppliesService.getBomSupplies', () => {
  let service: BomSuppliesService;
  let mockDb: { select: Mock };
  let bomsService: { ensureParentBomItemExists: Mock };
  const query = { limit: 2, page: 2, order: OrderBy.ASC };

  beforeEach(async () => {
    mockDb = { select: vi.fn() };
    bomsService = {
      ensureParentBomItemExists: vi.fn().mockResolvedValue({}),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        BomSuppliesService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: BomsService, useValue: bomsService },
      ],
    }).compile();
    service = moduleRef.get(BomSuppliesService);
  });

  it('answers 404 E051 when the node is not in this product BOM and reads no row', async () => {
    bomsService.ensureParentBomItemExists.mockRejectedValue(
      new AppException(ErrorCode.E051, HttpStatus.NOT_FOUND),
    );

    await expect(
      service.getBomSupplies('item-id', 'node-id', query),
    ).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      response: { errorCode: ErrorCode.E051 },
    });
    expect(bomsService.ensureParentBomItemExists).toHaveBeenCalledWith(
      'item-id',
      'node-id',
    );
    expect(mockDb.select).not.toHaveBeenCalled();
  });

  it('returns the SUPPLY rows with the page numbers computed from the total', async () => {
    mockDb.select
      .mockReturnValueOnce(
        chainable([
          {
            id: 'supply-node-1',
            itemId: 'item-1',
            code: 'VT-1',
            revision: 'R01',
            name: 'Vít',
            quantity: 0.5,
            note: null,
            image: null,
            unit: null,
            parentId: 'cột thừa không được lộ ra',
          },
        ]),
      )
      .mockReturnValueOnce(chainable([{ total: 5 }]));

    const page = await service.getBomSupplies('item-id', 'node-id', query);

    expect(page.data).toEqual([
      {
        id: 'supply-node-1',
        itemId: 'item-1',
        code: 'VT-1',
        revision: 'R01',
        name: 'Vít',
        quantity: 0.5,
        note: null,
        image: null,
        unit: null,
      },
    ]);
    expect(page.pagination).toMatchObject({
      limit: 2,
      currentPage: 2,
      totalRecords: 5,
      totalPages: 3,
      nextPage: 3,
      previousPage: 1,
    });
  });

  it('returns an empty page for a node with no SUPPLY child', async () => {
    mockDb.select
      .mockReturnValueOnce(chainable([]))
      .mockReturnValueOnce(chainable([{ total: 0 }]));

    const page = await service.getBomSupplies('item-id', 'node-id', query);

    expect(page.data).toEqual([]);
    expect(page.pagination.totalRecords).toBe(0);
  });
});
