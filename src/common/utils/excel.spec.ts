import { HttpStatus } from '@nestjs/common';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { AppException } from '../../exceptions/app.exception.js';
import { ensureExportWithinLimit, EXPORT_ROW_LIMIT } from './excel.js';

describe('ensureExportWithinLimit', () => {
  it('lets a list with exactly the limit through', () => {
    expect(() => ensureExportWithinLimit(EXPORT_ROW_LIMIT)).not.toThrow();
  });

  it('rejects a list over the limit with E336 and 422', () => {
    let thrown: unknown;
    try {
      ensureExportWithinLimit(EXPORT_ROW_LIMIT + 1);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AppException);
    expect((thrown as AppException).getStatus()).toBe(
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
    expect((thrown as AppException).getResponse()).toMatchObject({
      errorCode: ErrorCode.E336,
    });
  });
});
