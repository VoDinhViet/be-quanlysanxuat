import { ErrorDetailDto } from './error-detail.dto.js';

export class ErrorDto {
  timestamp: string;

  statusCode: number;

  error: string;

  errorCode?: string;

  message: string;

  details?: ErrorDetailDto[];
}
