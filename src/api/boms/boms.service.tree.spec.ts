import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import {
  BomType,
  ItemType,
  OperationType,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { UnitsService } from '../units/units.service.js';
import { BomsService } from './boms.service.js';

const itemId = 'fg-item-id';
const bomId = 'bom-id';
const createdAt = new Date('2026-01-01T00:00:00Z');

const treeNode = (overrides: Record<string, unknown>) => ({
  parentId: null,
  type: BomType.COMPONENT,
  itemId: null,
  code: 'CODE',
  name: 'Tên',
  revision: null,
  image: null,
  unit: null,
  quantity: 1,
  level: 1,
  sortOrder: 0,
  note: null,
  isOffStructure: false,
  ...overrides,
});

const stepOf = (bomItemId: string, id: string, sortOrder: number) => ({
  bomItemId,
  id,
  type: OperationType.INHOUSE,
  sortOrder,
  note: null,
  createdAt,
  updatedAt: createdAt,
  operation: {
    id: `operation-${id}`,
    code: `OP-${id}`,
    name: `Công đoạn ${id}`,
    type: OperationType.INHOUSE,
    note: 'cột thừa không được lộ ra',
  },
});

describe('BomsService.getBomItems', () => {
  let service: BomsService;
  let mockDb: {
    query: { items: { findFirst: Mock }; boms: { findFirst: Mock } };
    select: Mock;
  };

  const stubTree = (activeBomItems: unknown[], steps: unknown[] = []) => {
    mockDb.query.boms.findFirst.mockResolvedValue({ id: bomId });
    mockDb.select
      .mockReturnValueOnce(chainable(activeBomItems))
      .mockReturnValueOnce(chainable(steps));
  };

  beforeEach(async () => {
    mockDb = {
      query: {
        items: {
          findFirst: vi
            .fn()
            .mockResolvedValue({ id: itemId, type: ItemType.FG }),
        },
        boms: { findFirst: vi.fn() },
      },
      select: vi.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        BomsService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: FilesService, useValue: {} },
        { provide: UnitsService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(BomsService);
  });

  it('answers 404 E007 for a missing product without reading the BOM', async () => {
    mockDb.query.items.findFirst.mockResolvedValue(undefined);

    await expect(service.getBomItems(itemId)).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      response: { errorCode: ErrorCode.E007 },
    });
    expect(mockDb.select).not.toHaveBeenCalled();
  });

  it('returns an empty array without reading nodes when the product has no BOM header', async () => {
    mockDb.query.boms.findFirst.mockResolvedValue(undefined);

    await expect(service.getBomItems(itemId)).resolves.toEqual([]);
    expect(mockDb.select).not.toHaveBeenCalled();
  });

  it('returns the tree depth-first with a 1-based path per node, even though the query sorts by level', async () => {
    stubTree([
      treeNode({ id: 'a', code: 'A', sortOrder: 0 }),
      treeNode({ id: 'b', code: 'B', sortOrder: 1 }),
      treeNode({ id: 'a1', parentId: 'a', level: 2, code: 'A1' }),
      treeNode({ id: 'b1', parentId: 'b', level: 2, code: 'B1' }),
      treeNode({ id: 'a1x', parentId: 'a1', level: 3, code: 'A1X' }),
    ]);

    const tree = await service.getBomItems(itemId);

    expect(tree.map((node) => [node.id, node.path])).toEqual([
      ['a', [1]],
      ['a1', [1, 1]],
      ['a1x', [1, 1, 1]],
      ['b', [2]],
      ['b1', [2, 1]],
    ]);
  });

  it('exposes revision and the SUPPLY shape but never the Level 0 row', async () => {
    stubTree([
      treeNode({ id: 'a', code: 'A' }),
      treeNode({
        id: 'm',
        parentId: 'a',
        level: 2,
        type: BomType.SUPPLY,
        itemId: 'supply-item-id',
        code: 'VT-1',
        name: 'Vật tư',
        revision: 'R02',
        quantity: 0.5,
      }),
    ]);

    const tree = await service.getBomItems(itemId);

    const material = tree.find((node) => node.id === 'm');
    expect(material).toMatchObject({
      type: BomType.SUPPLY,
      itemId: 'supply-item-id',
      code: 'VT-1',
      revision: 'R02',
      quantity: 0.5,
      level: 2,
      operations: [],
      isOffStructure: false,
    });
    expect(tree.map((node) => node.id)).toEqual(['a', 'm']);
  });

  it('puts an off-structure SUPPLY under Level 0 first and under a node right after its owner without shifting sibling numbers', async () => {
    stubTree([
      treeNode({ id: 'a', code: 'A' }),
      treeNode({ id: 'b', code: 'B', sortOrder: 1 }),
      treeNode({
        id: 'off-root',
        type: BomType.SUPPLY,
        itemId: 'supply-1',
        isOffStructure: true,
      }),
      treeNode({
        id: 'off-a',
        parentId: 'a',
        level: 2,
        type: BomType.SUPPLY,
        itemId: 'supply-2',
        isOffStructure: true,
      }),
    ]);

    const tree = await service.getBomItems(itemId);

    expect(tree.map((node) => [node.id, node.path])).toEqual([
      ['off-root', []],
      ['a', [1]],
      ['off-a', [1]],
      ['b', [2]],
    ]);
  });

  it('attaches each node steps in the order the query returned them and gives off-structure nodes none', async () => {
    stubTree(
      [
        treeNode({ id: 'a', code: 'A' }),
        treeNode({ id: 'b', code: 'B', sortOrder: 1 }),
        treeNode({
          id: 'off-a',
          parentId: 'a',
          level: 2,
          type: BomType.SUPPLY,
          itemId: 'supply-2',
          isOffStructure: true,
        }),
      ],
      [stepOf('a', 's1', 1), stepOf('a', 's2', 2), stepOf('b', 's3', 1)],
    );

    const tree = await service.getBomItems(itemId);

    const stepIdsByNodeId = Object.fromEntries(
      tree.map((node) => [node.id, node.operations.map((step) => step.id)]),
    );
    expect(stepIdsByNodeId).toEqual({
      a: ['s1', 's2'],
      'off-a': [],
      b: ['s3'],
    });
    expect(tree[0].operations[0].operation).toEqual({
      id: 'operation-s1',
      code: 'OP-s1',
      name: 'Công đoạn s1',
      type: OperationType.INHOUSE,
    });
  });
});
