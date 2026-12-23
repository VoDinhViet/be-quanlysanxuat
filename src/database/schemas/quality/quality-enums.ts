import { pgEnum } from 'drizzle-orm/pg-core';

export enum QualityInspectionType {
  IQC = 'IQC',
  OQC = 'OQC',
}

export const qualityInspectionTypeEnum = pgEnum('quality_inspection_type', [
  QualityInspectionType.IQC,
  QualityInspectionType.OQC,
]);

export enum QualityInspectionStatus {
  DRAFT = 'DRAFT',
  PENDING = 'PENDING',
  IN_PROGRESS = 'IN_PROGRESS',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
}

export const qualityInspectionStatusEnum = pgEnum('quality_inspection_status', [
  QualityInspectionStatus.DRAFT,
  QualityInspectionStatus.PENDING,
  QualityInspectionStatus.IN_PROGRESS,
  QualityInspectionStatus.COMPLETED,
  QualityInspectionStatus.CANCELLED,
]);

export enum QualityInspectionDecision {
  PENDING = 'PENDING',
  PASS = 'PASS',
  FAIL = 'FAIL',
  HOLD = 'HOLD',
  PARTIAL = 'PARTIAL',
}

export const qualityInspectionDecisionEnum = pgEnum(
  'quality_inspection_decision',
  [
    QualityInspectionDecision.PENDING,
    QualityInspectionDecision.PASS,
    QualityInspectionDecision.FAIL,
    QualityInspectionDecision.HOLD,
    QualityInspectionDecision.PARTIAL,
  ],
);

export enum QualityInspectionOriginType {
  INVENTORY_RECEIPT = 'INVENTORY_RECEIPT',
  OUTSOURCING_RECEIPT_ITEM = 'OUTSOURCING_RECEIPT_ITEM',
  MANUAL = 'MANUAL',
}

export const qualityInspectionOriginTypeEnum = pgEnum(
  'quality_inspection_origin_type',
  [
    QualityInspectionOriginType.INVENTORY_RECEIPT,
    QualityInspectionOriginType.OUTSOURCING_RECEIPT_ITEM,
    QualityInspectionOriginType.MANUAL,
  ],
);

export const qualityDispositionEnum = pgEnum('quality_disposition', [
  'CONCESSION',
  'SORT',
  'RETURN',
  'ACCEPT',
  'REWORK',
  'SCRAP',
]);

export enum QcKind {
  INCOMING = 'INCOMING',
  OUTGOING = 'OUTGOING',
}

export enum IqcResult {
  PASS = 'PASS',
  FAIL = 'FAIL',
}

export enum IqcDisposition {
  CONCESSION = 'CONCESSION',
  SORT = 'SORT',
  RETURN = 'RETURN',
}

export enum OqcDisposition {
  ACCEPT = 'ACCEPT',
  REWORK = 'REWORK',
  SCRAP = 'SCRAP',
  SORT = 'SORT',
}

export enum IqcStatus {
  NOT_INSPECTED = 'NOT_INSPECTED',
  PENDING = 'PENDING',
  WAITING_RETURN = 'WAITING_RETURN',
  COMPLETED = 'COMPLETED',
}

export enum OqcStatus {
  NOT_INSPECTED = 'NOT_INSPECTED',
  PENDING = 'PENDING',
  REWORK = 'REWORK',
  COMPLETED = 'COMPLETED',
}
