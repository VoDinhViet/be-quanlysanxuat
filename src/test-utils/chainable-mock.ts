import { vi, type Mock } from 'vitest';

export function chainable<T>(result: T): any {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'then') {
          return (resolve: (value: T) => void) => resolve(result);
        }
        return vi.fn(() => chainable(result));
      },
    },
  );
}

export function chainableMock<T>(result: T): Mock {
  return vi.fn(() => chainable(result));
}

export type QueryMockArgs = {
  where?: unknown;
  limit?: number;
  offset?: number;
  orderBy?: unknown;
  with?: unknown;
  columns?: unknown;
  extras?: unknown;
};
