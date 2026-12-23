import { and, eq, ne } from 'drizzle-orm';

import {
  qualityInspections,
  QualityInspectionDecision,
  QualityInspectionStatus,
} from '../../database/schemas/index.js';

export function isActiveFailedInspection() {
  return and(
    eq(qualityInspections.decision, QualityInspectionDecision.FAIL),
    ne(qualityInspections.status, QualityInspectionStatus.CANCELLED),
  );
}
