import { sql } from 'drizzle-orm';
import {
  index,
  pgEnum,
  pgTable,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { qualityInspectionResults } from './quality-inspection-results.js';

export enum QualityEvidenceKind {
  QC_EVIDENCE = 'QC_EVIDENCE',
  DISPOSITION_EVIDENCE = 'DISPOSITION_EVIDENCE',
}

export const qualityEvidenceKindEnum = pgEnum('quality_evidence_kind', [
  QualityEvidenceKind.QC_EVIDENCE,
  QualityEvidenceKind.DISPOSITION_EVIDENCE,
]);

export const qualityInspectionEvidences = pgTable(
  'quality_inspection_evidences',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    qualityInspectionResultId: uuid('quality_inspection_result_id')
      .notNull()
      .references(() => qualityInspectionResults.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    kind: qualityEvidenceKindEnum('kind').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_quality_inspection_evidences_file_id').on(table.fileId),
    index('idx_quality_inspection_evidences_result_id_kind').on(
      table.qualityInspectionResultId,
      table.kind,
    ),
    unique('uq_quality_inspection_evidences_result_file_kind').on(
      table.qualityInspectionResultId,
      table.fileId,
      table.kind,
    ),
  ],
);

export type QualityInspectionEvidenceSelect =
  typeof qualityInspectionEvidences.$inferSelect;
