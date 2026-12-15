import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

import { items, purchaseOrderItems } from '../../database/schemas/index.js';
import { TraceStep } from './traces.constant.js';
import {
  singleItemQuantity,
  toStep,
  toStepIds,
  toStepNodes,
} from './traces.shared.query.js';
import type { TraceStepRow } from './traces.shared.query.js';

const renderSql = (query: SQL) => new PgDialect().sqlToQuery(query);

const stepRow = (overrides: Partial<TraceStepRow> = {}): TraceStepRow => ({
  id: 'step-id-1',
  step: TraceStep.JOB,
  code: 'JOB-1',
  status: 'IN_PROGRESS',
  dueDate: '2026-12-01',
  quantity: 5,
  parentCode: 'LSX-1',
  note: 'VT-1',
  ...overrides,
});

describe('toStepNodes', () => {
  it('drops the internal id and keeps every public field as it is', () => {
    const stepNodes = toStepNodes([stepRow()]);

    expect(stepNodes).toEqual([
      {
        step: TraceStep.JOB,
        code: 'JOB-1',
        status: 'IN_PROGRESS',
        dueDate: '2026-12-01',
        quantity: 5,
        parentCode: 'LSX-1',
        note: 'VT-1',
      },
    ]);
    expect(stepNodes[0]).not.toHaveProperty('id');
  });

  it('keeps null fields as null instead of defaulting them', () => {
    const [stepNode] = toStepNodes([
      stepRow({
        code: null,
        status: null,
        dueDate: null,
        quantity: null,
        parentCode: null,
        note: null,
      }),
    ]);

    expect(stepNode).toEqual({
      step: TraceStep.JOB,
      code: null,
      status: null,
      dueDate: null,
      quantity: null,
      parentCode: null,
      note: null,
    });
  });

  it('keeps a zero quantity (zero is a real value, not "no quantity")', () => {
    const [stepNode] = toStepNodes([stepRow({ quantity: 0 })]);

    expect(stepNode.quantity).toBe(0);
  });

  it('keeps the input order and does not merge steps that share a code', () => {
    const stepNodes = toStepNodes([
      stepRow({ id: 'a', step: TraceStep.ORDER, code: 'SO-1' }),
      stepRow({ id: 'b', step: TraceStep.JOB, code: 'JOB-1' }),
      stepRow({ id: 'c', step: TraceStep.JOB, code: 'JOB-1' }),
    ]);

    expect(stepNodes.map((stepNode) => stepNode.step)).toEqual([
      TraceStep.ORDER,
      TraceStep.JOB,
      TraceStep.JOB,
    ]);
  });

  it('returns an empty list for no steps', () => {
    expect(toStepNodes([])).toEqual([]);
  });
});

describe('toStepIds', () => {
  it('returns the ids in the same order as the steps', () => {
    expect(
      toStepIds([
        stepRow({ id: 'b' }),
        stepRow({ id: 'a' }),
        stepRow({ id: 'c' }),
      ]),
    ).toEqual(['b', 'a', 'c']);
  });

  it('returns an empty list for no steps', () => {
    expect(toStepIds([])).toEqual([]);
  });
});

describe('toStep', () => {
  it('binds the step value as a text parameter', () => {
    const rendered = renderSql(toStep(TraceStep.PURCHASE_ORDER));

    expect(rendered.sql).toBe('$1::text');
    expect(rendered.params).toEqual(['purchase_order']);
  });
});

describe('singleItemQuantity', () => {
  it('sums the quantity only when the document has exactly one distinct item', () => {
    const rendered = renderSql(
      singleItemQuantity(purchaseOrderItems.quantity, items.id),
    );

    expect(rendered.sql).toContain(
      'case when count(distinct "items"."id") = 1',
    );
    expect(rendered.sql).toContain(
      'then sum("purchase_order_items"."quantity")::float8',
    );
    // Không có nhánh else: nhiều mặt hàng thì ra null
    expect(rendered.sql).not.toContain('else');
  });
});

describe('TraceStep', () => {
  it('uses unique snake_case values so the step field is unambiguous', () => {
    const stepValues = Object.values(TraceStep);

    expect(new Set(stepValues).size).toBe(stepValues.length);
    for (const stepValue of stepValues) {
      expect(stepValue).toMatch(/^[a-z]+(_[a-z]+)*$/);
    }
  });
});
