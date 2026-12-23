import { HttpException, HttpStatus } from '@nestjs/common';
import { ErrorDetailDto } from '../common/dto/error-detail.dto.js';
import { ErrorCode } from '../constants/error-code.constant.js';

export class AppException extends HttpException {
  constructor(
    errorCode: ErrorCode,
    status: HttpStatus = HttpStatus.BAD_REQUEST,
    message?: string,
    details?: ErrorDetailDto[],
  ) {
    super({ errorCode, message, details }, status);
  }
}
