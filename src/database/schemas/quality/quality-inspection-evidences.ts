import { index, pgEnum, pgTable, unique, uuid } from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { qualityInspectionResults } from './quality-inspection-results.js';
import { createdAtColumn, idColumn } from '../_shared/columns.js';

/**
 * Hai bộ file đính kèm mỗi lần kiểm (`quality_inspection_results`): bằng chứng kiểm tra
 * (`QC_EVIDENCE`) và bằng chứng xử lý (`DISPOSITION_EVIDENCE`).
 */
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
    ...idColumn,
    qualityInspectionResultId: uuid('quality_inspection_result_id')
      .notNull()
      .references(() => qualityInspectionResults.id, { onDelete: 'cascade' }),
    // `restrict`, không `cascade` — file là bằng chứng QC đã confirm, xoá `files` không được kéo
    // theo mất dấu vết. `FilesService.deleteFile` phải tự kiểm trước khi xoá cứng.
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    kind: qualityEvidenceKindEnum('kind').notNull(),
    ...createdAtColumn,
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
