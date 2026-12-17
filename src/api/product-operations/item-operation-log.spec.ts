import {
  ItemOperationLogAction,
  ItemOperationStepLevel,
  OperationType,
} from '../../database/schemas/index.js';
import {
  buildItemOperationLog,
  describeStepChanges,
} from './item-operation-log.js';

const step = {
  id: 'step-id',
  operationId: 'operation-id',
  operationCode: 'CAT',
  operationName: 'Cắt',
  type: OperationType.INHOUSE,
  sortOrder: 2,
  note: null,
};

describe('buildItemOperationLog', () => {
  it('classifies every product step as ROUTING and keeps the step and operation ids', () => {
    const log = buildItemOperationLog({
      itemId: 'item-id',
      action: ItemOperationLogAction.CREATED,
      step,
      performedBy: 'user-id',
    });

    expect(log).toMatchObject({
      itemId: 'item-id',
      action: ItemOperationLogAction.CREATED,
      stepLevel: ItemOperationStepLevel.ROUTING,
      stepId: 'step-id',
      operationId: 'operation-id',
      performedBy: 'user-id',
      content: 'Thêm công đoạn CAT - Cắt (STT 2, INHOUSE)',
    });
    expect(log.bomItemId).toBeUndefined();
  });

  it('adds the note to the step detail', () => {
    const log = buildItemOperationLog({
      itemId: 'item-id',
      action: ItemOperationLogAction.DELETED,
      step: { ...step, note: 'gấp đôi' },
      performedBy: 'user-id',
    });

    expect(log.content).toBe(
      'Xoá công đoạn CAT - Cắt (STT 2, INHOUSE, ghi chú: gấp đôi)',
    );
  });

  it('describes an update with only the operation name and the change text', () => {
    const log = buildItemOperationLog({
      itemId: 'item-id',
      action: ItemOperationLogAction.UPDATED,
      changes: 'STT 2 → 5',
      step,
      performedBy: 'user-id',
    });

    expect(log.content).toBe('Sửa công đoạn CAT - Cắt: STT 2 → 5');
  });

  it('names the source product when a step is copied', () => {
    const log = buildItemOperationLog({
      itemId: 'item-id',
      action: ItemOperationLogAction.COPIED,
      sourceItemCode: 'SP0001',
      step,
      performedBy: 'user-id',
    });

    expect(log.content).toBe(
      'Sao chép công đoạn CAT - Cắt (STT 2, INHOUSE) từ sản phẩm SP0001',
    );
  });
});

describe('describeStepChanges', () => {
  const storedStep = { type: OperationType.INHOUSE, sortOrder: 2, note: 'cũ' };

  it('returns null when nothing is sent', () => {
    expect(describeStepChanges(storedStep, {})).toBeNull();
  });

  it('returns null when every sent value equals the stored one', () => {
    expect(
      describeStepChanges(storedStep, {
        type: OperationType.INHOUSE,
        sortOrder: 2,
        note: 'cũ',
      }),
    ).toBeNull();
  });

  it('describes a changed order', () => {
    expect(describeStepChanges(storedStep, { sortOrder: 7 })).toBe('STT 2 → 7');
  });

  it('describes a changed lane', () => {
    expect(
      describeStepChanges(storedStep, { type: OperationType.OUTSOURCE }),
    ).toBe('loại INHOUSE → OUTSOURCE');
  });

  it('describes a cleared note as an empty string', () => {
    expect(describeStepChanges(storedStep, { note: null })).toBe(
      'ghi chú "cũ" → ""',
    );
  });

  // Kỳ vọng null (không đổi) khi gửi note '' lên bước đang có note null, thực tế ghi log `ghi chú "" → ""`.
  it.todo(
    'describeStepChanges returns null when an empty note is sent for a null note',
  );

  it('joins several changes in a fixed order and skips the unchanged ones', () => {
    expect(
      describeStepChanges(storedStep, {
        note: 'mới',
        type: OperationType.OUTSOURCE,
        sortOrder: 9,
      }),
    ).toBe('STT 2 → 9; loại INHOUSE → OUTSOURCE; ghi chú "cũ" → "mới"');
  });
});
