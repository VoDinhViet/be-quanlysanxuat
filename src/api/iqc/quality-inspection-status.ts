import {
  IqcStatus,
  OqcStatus,
  QualityInspectionStatus,
} from '../../database/schemas/index.js';

export function mapToQualityInspectionStatus(
  status: IqcStatus | OqcStatus,
): QualityInspectionStatus {
  switch (status) {
    case IqcStatus.NOT_INSPECTED:
    case OqcStatus.NOT_INSPECTED:
      return QualityInspectionStatus.DRAFT;
    case IqcStatus.PENDING:
    case OqcStatus.PENDING:
      return QualityInspectionStatus.PENDING;
    case IqcStatus.WAITING_RETURN:
    case OqcStatus.REWORK:
      return QualityInspectionStatus.IN_PROGRESS;
    case IqcStatus.COMPLETED:
    case OqcStatus.COMPLETED:
      return QualityInspectionStatus.COMPLETED;
  }
}
