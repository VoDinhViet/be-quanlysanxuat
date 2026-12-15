import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

import {
  QualityInspectionDecision,
  QualityInspectionStatus,
} from '../../database/schemas/index.js';
import { isActiveFailedInspection } from './iqc.predicate.js';

describe('isActiveFailedInspection', () => {
  const rendered = new PgDialect().sqlToQuery(
    isActiveFailedInspection() as SQL,
  );

  it('keeps FAIL inspections', () => {
    expect(rendered.sql).toContain('"quality_inspections"."decision" = $1');
    expect(rendered.params[0]).toBe(QualityInspectionDecision.FAIL);
  });

  it('drops cancelled inspections', () => {
    expect(rendered.sql).toContain('"quality_inspections"."status" <> $2');
    expect(rendered.params[1]).toBe(QualityInspectionStatus.CANCELLED);
  });

  it('requires both conditions together and nothing else', () => {
    expect(rendered.sql).toContain(' and ');
    expect(rendered.params).toHaveLength(2);
  });
});
