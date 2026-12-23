import {
  ItemOperationLogAction,
  ItemOperationStepLevel,
  type itemOperationLogs,
  type OperationType,
} from '../../database/schemas/index.js';

type LoggedStep = {
  id: string;
  operationId: string;
  operationCode: string;
  operationName: string;
  type: OperationType;
  sortOrder: number;
  note: string | null;
};

type LoggedEvent =
  | {
      action: ItemOperationLogAction.CREATED | ItemOperationLogAction.DELETED;
    }
  | { action: ItemOperationLogAction.COPIED; sourceItemCode: string }
  | { action: ItemOperationLogAction.UPDATED; changes: string };

type StepChanges = {
  type?: OperationType;
  sortOrder?: number;
  note?: string | null;
};

export function buildItemOperationLog(
  params: LoggedEvent & {
    itemId: string;
    step: LoggedStep;
    performedBy: string;
  },
): typeof itemOperationLogs.$inferInsert {
  const { itemId, step, performedBy, action } = params;

  return {
    itemId,
    action,
    stepLevel: ItemOperationStepLevel.ROUTING,
    stepId: step.id,
    operationId: step.operationId,
    content: describeEvent(params, step),
    performedBy,
  };
}

export function describeStepChanges(
  step: Pick<LoggedStep, 'type' | 'sortOrder' | 'note'>,
  changes: StepChanges,
): string | null {
  const changeDescriptions: string[] = [];

  if (changes.sortOrder !== undefined && changes.sortOrder !== step.sortOrder) {
    changeDescriptions.push(`STT ${step.sortOrder} → ${changes.sortOrder}`);
  }
  if (changes.type !== undefined && changes.type !== step.type) {
    changeDescriptions.push(`loại ${step.type} → ${changes.type}`);
  }
  if (changes.note !== undefined && changes.note !== step.note) {
    changeDescriptions.push(
      `ghi chú "${step.note ?? ''}" → "${changes.note ?? ''}"`,
    );
  }

  return changeDescriptions.length > 0 ? changeDescriptions.join('; ') : null;
}

function describeEvent(event: LoggedEvent, step: LoggedStep): string {
  const operationName = `${step.operationCode} - ${step.operationName}`;
  const noteSuffix = step.note ? `, ghi chú: ${step.note}` : '';
  const operationDetail = `${operationName} (STT ${step.sortOrder}, ${step.type}${noteSuffix})`;

  switch (event.action) {
    case ItemOperationLogAction.CREATED:
      return `Thêm công đoạn ${operationDetail}`;
    case ItemOperationLogAction.COPIED:
      return `Sao chép công đoạn ${operationDetail} từ sản phẩm ${event.sourceItemCode}`;
    case ItemOperationLogAction.UPDATED:
      return `Sửa công đoạn ${operationName}: ${event.changes}`;
    case ItemOperationLogAction.DELETED:
      return `Xoá công đoạn ${operationDetail}`;
  }
}
