import {
  buildBomItemPaths,
  collectBomSubtreeIds,
  compareBomPaths,
} from './bom-tree.js';

describe('buildBomItemPaths', () => {
  it('numbers the nodes directly under Level 0 as siblings starting from [1]', () => {
    const paths = buildBomItemPaths([
      { id: 'a', parentId: null },
      { id: 'b', parentId: null },
    ]);

    expect(paths.get('a')).toEqual([1]);
    expect(paths.get('b')).toEqual([2]);
  });

  it('extends the parent path by the rank among its own siblings', () => {
    const paths = buildBomItemPaths([
      { id: 'a', parentId: null },
      { id: 'b', parentId: null },
      { id: 'a1', parentId: 'a' },
      { id: 'b1', parentId: 'b' },
      { id: 'b2', parentId: 'b' },
      { id: 'b2x', parentId: 'b2' },
    ]);

    expect(paths.get('a1')).toEqual([1, 1]);
    expect(paths.get('b1')).toEqual([2, 1]);
    expect(paths.get('b2')).toEqual([2, 2]);
    expect(paths.get('b2x')).toEqual([2, 2, 1]);
  });

  it('keeps the order of the input among siblings regardless of how levels interleave', () => {
    const paths = buildBomItemPaths([
      { id: 'a', parentId: null },
      { id: 'b', parentId: null },
      { id: 'b1', parentId: 'b' },
      { id: 'a1', parentId: 'a' },
    ]);

    expect(paths.get('a1')).toEqual([1, 1]);
    expect(paths.get('b1')).toEqual([2, 1]);
  });

  it('gives no path to a node whose parent is missing from the input', () => {
    const paths = buildBomItemPaths([{ id: 'orphan', parentId: 'ghost' }]);

    expect(paths.has('orphan')).toBe(false);
  });

  it('returns an empty map for an empty tree', () => {
    expect(buildBomItemPaths([]).size).toBe(0);
  });
});

describe('collectBomSubtreeIds', () => {
  const nodes = [
    { id: 'a', parentId: null },
    { id: 'a1', parentId: 'a' },
    { id: 'a1x', parentId: 'a1' },
    { id: 'a2', parentId: 'a' },
    { id: 'b', parentId: null },
    { id: 'b1', parentId: 'b' },
  ];

  it('returns the root and every descendant at any depth', () => {
    expect(collectBomSubtreeIds(nodes, 'a').sort()).toEqual(
      ['a', 'a1', 'a1x', 'a2'].sort(),
    );
  });

  it('does not reach into sibling branches', () => {
    expect(collectBomSubtreeIds(nodes, 'b').sort()).toEqual(['b', 'b1']);
  });

  it('returns just the node for a leaf', () => {
    expect(collectBomSubtreeIds(nodes, 'a1x')).toEqual(['a1x']);
  });

  it('still returns the id of a node that is not in the list', () => {
    expect(collectBomSubtreeIds(nodes, 'unknown')).toEqual(['unknown']);
  });
});

describe('compareBomPaths', () => {
  it('orders by the first differing rank', () => {
    expect(compareBomPaths([1, 5], [2, 1])).toBeLessThan(0);
    expect(compareBomPaths([2, 1], [1, 5])).toBeGreaterThan(0);
  });

  it('puts a parent before its own children', () => {
    expect(compareBomPaths([1], [1, 1])).toBeLessThan(0);
    expect(compareBomPaths([1, 1], [1])).toBeGreaterThan(0);
  });

  it('treats identical paths as equal', () => {
    expect(compareBomPaths([1, 2], [1, 2])).toBe(0);
  });

  it('sorts a flat list into depth-first order', () => {
    const paths = [[2], [1, 2], [1], [2, 1], [1, 1]];

    expect([...paths].sort(compareBomPaths)).toEqual([
      [1],
      [1, 1],
      [1, 2],
      [2],
      [2, 1],
    ]);
  });
});
