import { Response } from 'express';
import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ValidationError } from 'class-validator';
import { STATUS_CODES } from 'http';
import postgres from 'postgres';
import { ErrorDetailDto } from '../common/dto/error-detail.dto.js';
import { ErrorDto } from '../common/dto/error.dto.js';
import { extractPostgresError } from '../common/utils/postgres-error.js';
import { AllConfigType } from '../config/config.type.js';
import { ErrorCode } from '../constants/error-code.constant.js';
import { AppException } from '../exceptions/app.exception.js';
import { Environment } from '../constants/app.constant.js';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);
  // Chỉ bật ngoài production; đọc một lần vì môi trường không đổi khi đang chạy.
  private readonly debug: boolean;

  constructor(configService: ConfigService<AllConfigType>) {
    this.debug =
      configService.getOrThrow('app.nodeEnv', { infer: true }) !==
      Environment.PRODUCTION;
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    let error: ErrorDto;
    const pgError = extractPostgresError(exception);

    if (exception instanceof AppException) {
      error = this.handleAppException(exception);
    } else if (
      exception instanceof UnprocessableEntityException ||
      exception instanceof BadRequestException
    ) {
      error = this.handleValidationException(exception);
    } else if (exception instanceof PayloadTooLargeException) {
      // Multer's own FileInterceptor pre-transforms a MulterError(LIMIT_FILE_SIZE)
      // into this exact exception type before it ever reaches this filter.
      error = this.handlePayloadTooLargeException(exception);
    } else if (exception instanceof UnsupportedMediaTypeException) {
      // `uploadToDisk` từ chối định dạng nhận ra được nhưng không nằm trong allowlist (vd. AVIF, HEIC).
      error = this.handleUnsupportedMediaTypeException(exception);
    } else if (exception instanceof HttpException) {
      error = this.handleHttpException(exception);
    } else if (pgError) {
      error = this.handleDatabaseError(pgError);
    } else {
      error = this.handleError(exception as Error);
    }

    if (this.debug) {
      this.logger.debug({
        ...error,
        stack: exception instanceof Error ? exception.stack : undefined,
        trace: exception,
      });
    }

    response.status(error.statusCode).json(error);
  }

  private handleAppException(exception: AppException): ErrorDto {
    const r = exception.getResponse() as Record<string, any>;
    const statusCode = exception.getStatus();

    const errorRes: ErrorDto = {
      timestamp: new Date().toISOString(),
      statusCode,
      error: STATUS_CODES[statusCode] || 'Error',
      errorCode: r.errorCode as string,
      message: (r.message as string) || 'Error',
      details: r.details as ErrorDetailDto[] | undefined,
    };

    this.logger.debug(exception);
    return errorRes;
  }

  /** Một ValidationError lồng (DTO con) trải thành từng lỗi lá, `property` là đường dẫn đầy đủ. */
  private flattenValidationError(
    error: ValidationError,
    parentPath = '',
  ): ErrorDetailDto[] {
    const property = parentPath
      ? `${parentPath}.${error.property}`
      : error.property || 'validation';
    const ownMessage = Object.values(error.constraints ?? {})[0];
    const ownDetails = ownMessage
      ? [{ property, code: 'invalid', message: ownMessage }]
      : [];
    const childDetails = (error.children ?? []).flatMap((child) =>
      this.flattenValidationError(child, property),
    );
    const details = [...ownDetails, ...childDetails];

    return details.length > 0
      ? details
      : [{ property, code: 'invalid', message: 'Error' }];
  }

  private handleValidationException(
    exception: UnprocessableEntityException | BadRequestException,
  ): ErrorDto {
    const r = exception.getResponse() as Record<string, unknown>;
    const statusCode = exception.getStatus();

    let details: ErrorDetailDto[] = [];

    if (Array.isArray(r.message)) {
      details = r.message.flatMap((msg: unknown) =>
        typeof msg === 'string'
          ? [{ property: 'validation', code: 'invalid', message: msg }]
          : this.flattenValidationError(msg as ValidationError),
      );
    }

    const errorRes: ErrorDto = {
      timestamp: new Date().toISOString(),
      statusCode,
      error: STATUS_CODES[statusCode] || 'Bad Request',
      message: 'Validation failed',
      details,
    };

    this.logger.debug(exception);
    return errorRes;
  }

  private handleHttpException(exception: HttpException): ErrorDto {
    const statusCode = exception.getStatus();
    const r = exception.getResponse() as Record<string, unknown> | string;

    const errorRes: ErrorDto = {
      timestamp: new Date().toISOString(),
      statusCode,
      error: STATUS_CODES[statusCode] || 'Error',
      message: this.scrubFilePathLeak(
        typeof r === 'string' ? r : (r.message as string) || exception.message,
      ),
    };

    this.logger.debug(exception);
    return errorRes;
  }

  /** Lỗi hệ thống file (`ENOENT: ... open '/...'`) mang nguyên văn đường dẫn đĩa — không để lọt ra
   * client. `serveFile` đã đổi file thiếu thành 404 sạch; đây là lưới an toàn thứ hai. */
  private scrubFilePathLeak(message: string): string {
    if (/ENOENT|no such file or directory/i.test(message)) {
      return 'Không tìm thấy tệp.';
    }
    return message;
  }

  private handlePayloadTooLargeException(
    exception: PayloadTooLargeException,
  ): ErrorDto {
    const statusCode = exception.getStatus();

    const errorRes: ErrorDto = {
      timestamp: new Date().toISOString(),
      statusCode,
      error: STATUS_CODES[statusCode] || 'Payload Too Large',
      errorCode: ErrorCode.E017,
      message: exception.message,
    };

    this.logger.debug(exception);
    return errorRes;
  }

  private handleUnsupportedMediaTypeException(
    exception: UnsupportedMediaTypeException,
  ): ErrorDto {
    const statusCode = exception.getStatus();

    this.logger.debug(exception);
    return {
      timestamp: new Date().toISOString(),
      statusCode,
      error: STATUS_CODES[statusCode] || 'Unsupported Media Type',
      errorCode: ErrorCode.E350,
      message: exception.message,
    };
  }

  private handleDatabaseError(error: postgres.PostgresError): ErrorDto {
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal database error';

    // Postgres unique constraint violation
    if (error.code === '23505') {
      status = HttpStatus.CONFLICT;
      message = error.detail || 'Data already exists';
    }
    // Postgres foreign key violation
    else if (error.code === '23503') {
      status = HttpStatus.BAD_REQUEST;
      message = error.detail || 'Foreign key violation';
    }
    // Postgres not-null violation: `IsOptional` của validator cho `null` lọt qua ở trường tùy chọn
    // không khai báo `nullable`, rồi `.set()`/`.values()` ghi thẳng `null` vào cột bắt buộc.
    else if (error.code === '23502') {
      status = HttpStatus.BAD_REQUEST;
      message = error.column_name
        ? `Trường "${error.column_name}" không được để trống.`
        : 'Có trường bắt buộc đang để trống.';
    }

    const errorRes: ErrorDto = {
      timestamp: new Date().toISOString(),
      statusCode: status,
      error: STATUS_CODES[status] || 'Database Error',
      message,
    };

    this.logger.error(error);
    return errorRes;
  }

  /** drizzle-orm ném `Error('No values to set')` (nguyên văn, không có `errorCode`/status riêng)
   * khi `.set({})` nhận payload rỗng — xảy ra khi `ValidationPipe` whitelist đã loại sạch field lạ
   * của một `PATCH`. Không phải lỗi máy chủ, nên trả 400 thay vì rơi xuống 500 mặc định. */
  private isEmptyUpdatePayloadError(error: Error): boolean {
    return error?.message === 'No values to set';
  }

  private handleError(error: Error): ErrorDto {
    if (this.isEmptyUpdatePayloadError(error)) {
      const statusCode = HttpStatus.BAD_REQUEST;
      return {
        timestamp: new Date().toISOString(),
        statusCode,
        error: STATUS_CODES[statusCode] || 'Bad Request',
        errorCode: ErrorCode.V004,
        message: 'Không có trường hợp lệ nào để cập nhật.',
      };
    }

    const statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    const errorRes: ErrorDto = {
      timestamp: new Date().toISOString(),
      statusCode,
      error: STATUS_CODES[statusCode] || 'Internal Server Error',
      message: this.scrubFilePathLeak(
        error?.message || 'An unexpected error occurred',
      ),
    };

    this.logger.error(error);
    return errorRes;
  }
}
