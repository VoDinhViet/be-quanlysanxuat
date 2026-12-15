import {
  IqcStatus,
  OqcStatus,
  QualityInspectionStatus,
} from '../../database/schemas/index.js';
import { mapToQualityInspectionStatus } from './quality-inspection-status.js';

describe('mapToQualityInspectionStatus', () => {
  it.each([
    [IqcStatus.NOT_INSPECTED, QualityInspectionStatus.DRAFT],
    [IqcStatus.PENDING, QualityInspectionStatus.PENDING],
    [IqcStatus.WAITING_RETURN, QualityInspectionStatus.IN_PROGRESS],
    [IqcStatus.COMPLETED, QualityInspectionStatus.COMPLETED],
  ] as const)('maps IQC status %s to the DB status %s', (status, expected) => {
    expect(mapToQualityInspectionStatus(status)).toBe(expected);
  });

  it.each([
    [OqcStatus.NOT_INSPECTED, QualityInspectionStatus.DRAFT],
    [OqcStatus.PENDING, QualityInspectionStatus.PENDING],
    [OqcStatus.REWORK, QualityInspectionStatus.IN_PROGRESS],
    [OqcStatus.COMPLETED, QualityInspectionStatus.COMPLETED],
  ] as const)('maps OQC status %s to the DB status %s', (status, expected) => {
    expect(mapToQualityInspectionStatus(status)).toBe(expected);
  });

  it('never produces CANCELLED, which only the receipt cancellation writes', () => {
    const mapped = [
      ...Object.values(IqcStatus),
      ...Object.values(OqcStatus),
    ].map((status) => mapToQualityInspectionStatus(status));

    expect(mapped).not.toContain(QualityInspectionStatus.CANCELLED);
  });

  it('covers every legacy status of both inspection types', () => {
    const statuses = [...Object.values(IqcStatus), ...Object.values(OqcStatus)];

    for (const status of statuses) {
      expect(Object.values(QualityInspectionStatus)).toContain(
        mapToQualityInspectionStatus(status),
      );
    }
  });
});
