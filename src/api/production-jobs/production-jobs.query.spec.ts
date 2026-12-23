import { vi } from 'vitest';

import { chainable } from '../../test-utils/chainable-mock.js';
import { countOpenJobOperations } from './production-jobs.query.js';

describe('production-jobs.query', () => {
  describe('countOpenJobOperations', () => {
    it('answers the number of operations without a completed date', async () => {
      const tx = { select: vi.fn(() => chainable([{ total: 3 }])) } as never;

      await expect(countOpenJobOperations(tx, 'job-1')).resolves.toBe(3);
    });
  });
});
