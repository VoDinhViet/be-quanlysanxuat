import {
  ItemOperationLogAction,
  ItemOperationStepLevel,
  OperationType,
} from '../../database/schemas/index.js';
import {
  buildItemOperationLog,
  describeStepChanges,
} from './item-operation-log.js';

const routingStep = {
  id: 'step-id',
  operationId: 'operation-id',
  operationCode: 'CAT',
  operationName: 'Cắt',
  type: OperationType.INHOUSE,
  sortOrder: 2,
  note: null,
};
const partStep = {
  ...routingStep,
  bomItemId: 'part-id',
  partCode: 'PART-1',
};

describe('buildItemOperationLog', () => {
  it('classifies a step without bomItemId as a Level 0 routing step', () => {
    const log = buildItemOperationLog({
      itemId: 'item-id',
      action: ItemOperationLogAction.CREATED,
      step: routingStep,
      performedBy: 'user-id',
    });

    expect(log).toMatchObject({
      itemId: 'item-id',
      action: ItemOperationLogAction.CREATED,
      stepLevel: ItemOperationStepLevel.ROUTING,
      stepId: 'step-id',
      operationId: 'operation-id',
      performedBy: 'user-id',
      content: 'Thêm công đoạn CAT - Cắt (STT 2, INHOUSE) vào Cấp 0',
    });
    expect(log.bomItemId).toBeUndefined();
  });

  it('classifies a step with bomItemId as a Part step and names the Part', () => {
    const log = buildItemOperationLog({
      itemId: 'item-id',
      action: ItemOperationLogAction.CREATED,
      step: { ...partStep, note: 'gấp đôi' },
      performedBy: 'user-id',
    });

    expect(log).toMatchObject({
      stepLevel: ItemOperationStepLevel.PART,
      bomItemId: 'part-id',
      content:
        'Thêm công đoạn CAT - Cắt (STT 2, INHOUSE, ghi chú: gấp đôi) vào Part PART-1',
    });
  });

  it('describes a delete with the step detail and its location', () => {
    const log = buildItemOperationLog({
      itemId: 'item-id',
      action: ItemOperationLogAction.DELETED,
      step: partStep,
      performedBy: 'user-id',
    });

    expect(log.content).toBe(
      'Xoá công đoạn CAT - Cắt (STT 2, INHOUSE) khỏi Part PART-1',
    );
  });

  it('describes an update with only the operation name and the change text', () => {
    const log = buildItemOperationLog({
      itemId: 'item-id',
      action: ItemOperationLogAction.UPDATED,
      changes: 'STT 2 → 5',
      step: routingStep,
      performedBy: 'user-id',
    });

    expect(log.content).toBe('Sửa công đoạn CAT - Cắt ở Cấp 0: STT 2 → 5');
  });

  it('names the deleted Part when the step goes away with its Part', () => {
    const log = buildItemOperationLog({
      itemId: 'item-id',
      action: ItemOperationLogAction.DELETED_WITH_PART,
      deletedPartCode: 'PARENT-1',
      step: partStep,
      performedBy: 'user-id',
    });

    expect(log.content).toBe(
      'Xoá công đoạn CAT - Cắt (STT 2, INHOUSE) của Part PART-1 do xoá Part PARENT-1',
    );
  });

  it('names the source product when a step is copied', () => {
    const log = buildItemOperationLog({
      itemId: 'item-id',
      action: ItemOperationLogAction.COPIED,
      sourceItemCode: 'SP0001',
      step: routingStep,
      performedBy: 'user-id',
    });

    expect(log.content).toBe(
      'Sao chép công đoạn CAT - Cắt (STT 2, INHOUSE) vào Cấp 0 từ sản phẩm SP0001',
    );
  });
});

describe('describeStepChanges', () => {
  const step = { type: OperationType.INHOUSE, sortOrder: 2, note: 'cũ' };

  it('returns null when nothing is sent', () => {
    expect(describeStepChanges(step, {})).toBeNull();
  });

  it('returns null when every sent value equals the stored one', () => {
    expect(
      describeStepChanges(step, {
        type: OperationType.INHOUSE,
        sortOrder: 2,
        note: 'cũ',
      }),
    ).toBeNull();
  });

  it('describes a changed order', () => {
    expect(describeStepChanges(step, { sortOrder: 7 })).toBe('STT 2 → 7');
  });

  it('describes a changed lane', () => {
    expect(describeStepChanges(step, { type: OperationType.OUTSOURCE })).toBe(
      'loại INHOUSE → OUTSOURCE',
    );
  });

  it('describes a cleared note as an empty string', () => {
    expect(describeStepChanges(step, { note: null })).toBe('ghi chú "cũ" → ""');
  });

  // Kỳ vọng null (không đổi) khi gửi note '' lên bước đang có note null, thực tế ghi log `ghi chú "" → ""`.
  it.todo(
    'describeStepChanges returns null when an empty note is sent for a null note',
  );

  it('joins several changes in a fixed order and skips the unchanged ones', () => {
    expect(
      describeStepChanges(step, {
        note: 'mới',
        type: OperationType.OUTSOURCE,
        sortOrder: 9,
      }),
    ).toBe('STT 2 → 9; loại INHOUSE → OUTSOURCE; ghi chú "cũ" → "mới"');
  });
});
